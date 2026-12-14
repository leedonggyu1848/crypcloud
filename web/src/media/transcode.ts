import type { VideoInput } from "./videoInput";
import { keyframeIntervalUs } from "./renditions";
import {
  BlobSource,
  CustomSource,
  AppendOnlyStreamTarget,
  Mp4OutputFormat,
  Conversion,
  EncodedPacketSink,
  Input,
  MATROSKA,
  MP4,
  Output,
  QTFF,
  WEBM,
} from "mediabunny";

export type Profile = { maxHeight: number; bitrate: number };
export type VideoPlan = {
  sourceHeight: number;
  codecs: string;
  audio: boolean;
  copyAac?: boolean;
  audioBitrate?: number;
  segments?: number;
  duration: number;
  bytes: number;
  profile?: Profile;
  problem?: string;
};
type Save = (data: ArrayBuffer, index: number) => Promise<void>;
const interval = keyframeIntervalUs / 1_000_000;
const audioRate = 128000;
export const standard = { maxHeight: 720, bitrate: 2500000 };
class UnsupportedTrack extends Error {}
const unsupported =
  "이 기기에서 변환 불가 · WebCodecs 지원 브라우저 또는 H.264/AAC MP4를 사용하세요.";

function open(file: VideoInput) {
  // Only self-contained files. Never resolve playlists or external resources.
  return new Input({
    formats: [MP4, QTFF, WEBM, MATROSKA],
    source:
      file instanceof File
        ? new BlobSource(file, { maxCacheSize: 8 * 1024 * 1024 })
        : new CustomSource({
            getSize: () => file.size,
            read(start, end) {
              let pos = start;
              return new ReadableStream<Uint8Array>({
                async pull(controller) {
                  const next = Math.min(end, pos + 4194304);
                  controller.enqueue(
                    new Uint8Array(await file.read(pos, next)),
                  );
                  pos = next;
                  if (pos === end) controller.close();
                },
              });
            },
          }),
  });
}

export function timeline(duration: number) {
  const count = Math.ceil(duration / interval);
  if (!Number.isFinite(count) || count < 1 || count >= 20000)
    throw Error("재생 시간 범위 초과");
  return Array.from({ length: count }, (_, i) =>
    Math.min(interval, duration - i * interval),
  );
}

// AAC priming affects playlist durations. Verify the actual video access
// point of each standalone fragment against the shared playback timeline.
async function verifyCut(init: Blob, data: ArrayBuffer, index: number) {
  const input = new Input({
    formats: [MP4],
    source: new BlobSource(new Blob([init, data])),
  });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw Error("영상 구간 누락");
    const packet = await new EncodedPacketSink(video).getFirstPacket({
      verifyKeyPackets: true,
    });
    if (
      packet?.type !== "key" ||
      Math.abs(packet.timestamp - (index - 1) * interval) > 0.001
    )
      throw Error("재생 구간 시간 불일치");
  } finally {
    input.dispose();
  }
}

function projection(duration: number, bitrate: number, audioBitrate: number) {
  return (
    Math.ceil(((duration + 1) * (bitrate + audioBitrate) * 1.5) / 8) + 65536
  );
}
// Keep the source clock. HLS muxers may rebase both tracks to whichever
// encoder emits first, including a negative timestamp for AAC priming.
function fragmentedOutput(save: Save, last: number) {
  let header: Uint8Array | undefined,
    init: Blob,
    next = 0;
  const pending: Blob[] = [];
  function start(data: Uint8Array) {
    header = data;
  }
  function finish(data: Uint8Array) {
    if (
      !header ||
      header.byteLength + data.byteLength > 31 * 1024 * 1024 ||
      pending.length >= 3
    )
      throw Error("재생 구간 크기 초과");
    pending.push(new Blob([header.slice(), data.slice()]));
    header = undefined;
  }
  async function drain() {
    while (pending.length && next < last) {
      const part = pending.shift()!;
      const data = await part.arrayBuffer();
      if (next === 0) init = part;
      else await verifyCut(init, data, next);
      await save(data, next++);
    }
  }
  // At an exact boundary, AAC padding can produce a final audio-only moof.
  // Keep it in the last video part instead of emitting a non-seekable part.
  async function close() {
    await drain();
    if (next !== last || !pending.length || pending.length > 2)
      throw Error("재생 구간 누락");
    const tail = new Blob(pending);
    if (tail.size > 31 * 1024 * 1024) throw Error("재생 구간 크기 초과");
    const data = await tail.arrayBuffer();
    await verifyCut(init, data, last);
    await save(data, last);
  }
  return new Output({
    format: new Mp4OutputFormat({
      fastStart: "fragmented",
      minimumFragmentDuration: interval - 1 / 30,
      onFtyp: start,
      onMoov: finish,
      onMoof: start,
      onMdat: finish,
    }),
    // The muxer flushes its stream after every fragment. Backpressure here
    // bounds outstanding uploads. The trailing file index is not an HLS part.
    target: new AppendOnlyStreamTarget(
      new WritableStream({ write: drain, close }),
    ),
  });
}

async function conversion(
  input: Input,
  profile: Profile,
  duration: number,
  save: Save,
) {
  const video = (await input.getPrimaryVideoTrack())!;
  const height = await video.getDisplayHeight();
  const width = await video.getDisplayWidth();
  const scale = Math.min(
    1,
    profile.maxHeight / height,
    Math.ceil((profile.maxHeight * 16) / 9) / width,
  );
  const audio = await input.getPrimaryAudioTrack();
  const copyAac = (await audio?.getCodec()) === "aac";
  const output = fragmentedOutput(save, Math.ceil(duration / interval));
  const job = await Conversion.init({
    input,
    output,
    tracks: "primary",
    showWarnings: false,
    trim: { start: 0, end: duration },
    video: {
      codec: "avc",
      forceTranscode: true,
      width: 2 * Math.floor((width * scale) / 2),
      height: 2 * Math.floor((height * scale) / 2),
      fit: "contain",
      allowTransformationMetadata: false,
      frameRate: 30,
      keyFrameInterval: interval,
      bitrate: profile.bitrate,
    },
    // Specifying a bitrate or a new channel layout forces decoding and encoding.
    audio: copyAac
      ? { codec: "aac" }
      : {
          codec: "aac",
          bitrate: audioRate,
          sampleRate: 48000,
          numberOfChannels: 2,
          forceTranscode: true,
        },
  });
  for (const { track, reason } of job.discardedTracks) {
    if (reason === "no_encodable_target_codec")
      throw new UnsupportedTrack(
        track === audio
          ? "이 브라우저에서 오디오를 AAC로 변환할 수 없습니다."
          : "이 브라우저에서 영상을 H.264로 변환할 수 없습니다.",
      );
  }
  if (!job.isValid || job.discardedTracks.length) throw Error(unsupported);
  return job;
}

function validDuration(duration: number) {
  return duration > 0 && duration <= 19999 * interval;
}
function describeCodecs(
  video: string | null,
  audio: string | null | undefined,
) {
  return (
    (video ?? "미확인") +
    (audio === undefined ? " · 무음" : " / " + (audio ?? "미확인"))
  );
}
async function metadata(input: ReturnType<typeof open>, size: number) {
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw Error("영상 트랙 없음");
  const audio = await input.getPrimaryAudioTrack();
  const v = await video.getCodec(),
    a = await audio?.getCodec();
  const duration = await video.computeDuration();
  return {
    compatible: v === "avc" && (!audio || a === "aac"),
    plan: {
      sourceHeight: await video.getDisplayHeight(),
      codecs: describeCodecs(v, a),
      audio: !!audio,
      copyAac: a === "aac",
      audioBitrate: !audio
        ? 0
        : a === "aac"
          ? (await audio.getAverageBitrate()) || audioRate
          : audioRate,
      duration,
      bytes: Math.ceil(size * 1.05) + 65536,
    },
  };
}
export async function inspect(
  file: VideoInput,
  profile?: Profile,
  server = false,
): Promise<VideoPlan> {
  const input = open(file);
  try {
    const { compatible, plan } = await metadata(input, file.size);
    const { duration } = plan;
    if (server) return plan;
    if (!profile && compatible && (await input.getFormat()) === MP4)
      return plan;
    const target = profile ?? standard;
    if (!validDuration(duration))
      return {
        ...plan,
        bytes: 0,
        problem: "재생 시간이 유효하지 않거나 19,999구간을 초과합니다.",
      };
    try {
      const segments = timeline(duration).length;
      await conversion(input, target, duration, () => Promise.resolve());
      return {
        ...plan,
        profile: target,
        segments,
        bytes: projection(duration, target.bitrate, plan.audioBitrate),
      };
    } catch (error) {
      return {
        ...plan,
        bytes: 0,
        problem:
          error instanceof UnsupportedTrack ? error.message : unsupported,
      };
    }
  } finally {
    input.dispose();
  }
}

export async function transcode(
  file: VideoInput,
  profile: Profile,
  save: Save,
) {
  const input = open(file);
  try {
    const video = (await input.getPrimaryVideoTrack())!;
    const duration = await video.computeDuration();
    const durations = timeline(duration);
    const job = await conversion(input, profile, duration, save);
    await job.execute();
    return durations;
  } finally {
    input.dispose();
  }
}
