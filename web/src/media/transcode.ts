import { verifyFrame } from "./verifyFrame";
import { ensureAac } from "./aac";
import { encoded } from "./workerProgress";
import { setupFailure, preparationStep } from "./conversionFailure";
import { during, mark, type Step } from "../api/failureStep";
import {
  MAX_PLAYBACK_SEGMENTS,
  MAX_SEGMENT_BYTES,
} from "../api/playbackLimits";
import { videoOptions } from "./copyProfile";
import {
  fallbackProblem,
  SOURCE_READ_BYTES,
  type VideoInput,
} from "./videoInput";
import { keyframeIntervalUs, videoBitrateForHeight } from "./renditions";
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
  ffmpeg?: boolean;
  first?: Step;
};
export type Save = (data: ArrayBuffer, index: number) => Promise<void>;
const interval = keyframeIntervalUs / 1_000_000;
const audioRate = 128000;
const standardHeight = 720;
export const standard = {
  maxHeight: standardHeight,
  bitrate: videoBitrateForHeight(standardHeight),
};

export function open(file: VideoInput) {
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
                  const next = Math.min(end, pos + SOURCE_READ_BYTES);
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
  if (!Number.isFinite(count) || count < 1 || count > MAX_PLAYBACK_SEGMENTS)
    throw mark(Error("재생 시간 범위 초과"), "SEGMENT_TIME");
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
    if (index === 1)
      await during("CONVERSION_RUN", () => verifyFrame(video, packet));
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
export function fragmentedOutput(save: Save, last: number) {
  let header: Uint8Array | undefined,
    init: Blob,
    next = 0;
  const pending: Uint8Array<ArrayBuffer>[] = [];
  function start(data: Uint8Array) {
    header = data;
  }
  function finish(data: Uint8Array) {
    if (
      !header ||
      header.byteLength + data.byteLength > MAX_SEGMENT_BYTES ||
      pending.length >= 3
    )
      throw mark(Error("재생 구간 크기 초과"), "SEGMENT_SIZE");
    const part = new Uint8Array(header.byteLength + data.byteLength);
    part.set(header);
    part.set(data, header.byteLength);
    pending.push(part);
    header = undefined;
  }
  async function drain() {
    while (pending.length && next < last) {
      const part = pending.shift()!;
      const data = part.buffer;
      if (next === 0) init = new Blob([part]);
      else await during("SEGMENT_TIME", () => verifyCut(init, data, next));
      await save(data, next++);
    }
  }
  // At an exact boundary, AAC padding can produce a final audio-only moof.
  // Keep it in the last video part instead of emitting a non-seekable part.
  async function close() {
    await drain();
    if (next !== last || !pending.length || pending.length > 2)
      throw mark(Error("재생 구간 누락"), "SEGMENT_TIME");
    if (
      pending.reduce((size, part) => size + part.byteLength, 0) >
      MAX_SEGMENT_BYTES
    )
      throw mark(Error("재생 구간 크기 초과"), "SEGMENT_SIZE");
    const data =
      pending.length === 1
        ? pending[0]!.buffer
        : await new Blob(pending).arrayBuffer();
    await during("SEGMENT_TIME", () => verifyCut(init, data, last));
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
  accelerate = false,
) {
  const audio = await input.getPrimaryAudioTrack();
  const copyAac = (await audio?.getCodec()) === "aac";
  if (audio && !copyAac) await ensureAac(audioRate);
  const output = fragmentedOutput(save, Math.ceil(duration / interval));
  const job = await Conversion.init({
    input,
    output,
    tracks: "primary",
    showWarnings: false,
    trim: { start: 0, end: duration },
    video: await videoOptions(input, profile, duration, accelerate),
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
  if (!job.isValid || job.discardedTracks.length)
    throw mark(Error("영상 변환 준비 실패"), setupFailure(job));
  return job;
}

function validDuration(duration: number) {
  return duration > 0 && duration <= MAX_PLAYBACK_SEGMENTS * interval;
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
        problem: "재생 시간이 너무 길거나 올바르지 않습니다.",
      };
    const result = {
      ...plan,
      profile: target,
      segments: timeline(duration).length,
      bytes: projection(duration, target.bitrate, plan.audioBitrate),
    };
    try {
      await conversion(input, target, duration, () => Promise.resolve());
      return result;
    } catch (error) {
      const first = preparationStep(error);
      const problem = fallbackProblem(file, result.bytes);
      return problem
        ? { ...plan, bytes: 0, problem, first }
        : { ...result, ffmpeg: true, first };
    }
  } finally {
    input.dispose();
  }
}

export async function transcode(
  file: VideoInput,
  profile: Profile,
  save: Save,
  accelerate = false,
) {
  const input = open(file);
  try {
    const video = (await input.getPrimaryVideoTrack())!;
    const duration = await video.computeDuration();
    const durations = timeline(duration);
    const job = await during("CONVERSION_SETUP", () =>
      conversion(input, profile, duration, save, accelerate),
    );
    job.onProgress = (_, seconds) => encoded(seconds);
    await job.execute();
    return durations;
  } finally {
    input.dispose();
  }
}
