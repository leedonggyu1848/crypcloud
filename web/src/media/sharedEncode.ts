import { mark } from "../api/failureStep";
import { encoded } from "./workerProgress";
import {
  EncodedAudioPacketSource,
  EncodedPacketSink,
  VideoSampleSink,
  type InputVideoTrack,
  VideoSampleSource,
} from "mediabunny";
import { acceleration, targetSize } from "./copyProfile";
import {
  fragmentedOutput,
  open,
  timeline,
  type Profile,
  type Save,
} from "./transcode";
import { keyframeIntervalUs } from "./renditions";
import type { VideoInput } from "./videoInput";

async function encoder(
  width: number,
  height: number,
  upright: boolean,
  profile: Profile,
  software: boolean,
) {
  const size = targetSize(width, height, profile);

  // Let WebCodecs resize directly from the decoded YUV frame when no
  // letterboxing, pixel-aspect correction or rotation is needed.
  const nativeScale = upright && width * size.height === height * size.width;
  return new VideoSampleSource({
    codec: "avc",
    bitrate: profile.bitrate,
    fullCodecString:
      profile.maxHeight <= 360
        ? "avc1.64001e"
        : profile.maxHeight <= 720
          ? "avc1.64001f"
          : "avc1.640028",
    onEncodedPacket(_, meta) {
      const decoder = meta?.decoderConfig;
      if (
        decoder &&
        (decoder.codedWidth !== size.width ||
          decoder.codedHeight !== size.height)
      )
        throw Error("영상 크기 불일치");
    },
    hardwareAcceleration: software
      ? "prefer-software"
      : await acceleration(size.width, size.height, profile.bitrate),
    keyFrameInterval: keyframeIntervalUs / 1_000_000,
    transform: nativeScale
      ? { frameRate: 30 }
      : { ...size, fit: "contain", frameRate: 30 },
    onEncoderConfig(config) {
      if (nativeScale)
        Object.assign(config, size, {
          displayWidth: size.width,
          displayHeight: size.height,
        });
    },
  });
}

async function isUpright(
  track: InputVideoTrack,
  width: number,
  height: number,
) {
  return (
    !(await track.getRotation()) &&
    !(await track.getFlip()) &&
    width === (await track.getCodedWidth()) &&
    height === (await track.getCodedHeight())
  );
}

// One decoded sample stays alive until both encoders have accepted it.
// Feed AAC on the same clock so a slow upload cannot queue the whole soundtrack.
export async function sharedEncode(
  file: VideoInput,
  profiles: Profile[],
  saves: Save[],
  software: boolean,
) {
  const input = open(file);
  try {
    const track = (await input.getPrimaryVideoTrack())!;
    const duration = await track.computeDuration();
    const durations = timeline(duration);
    const width = await track.getDisplayWidth(),
      height = await track.getDisplayHeight();
    const audio = await input.getPrimaryAudioTrack();
    const config = await audio?.getDecoderConfig();
    if (
      (audio && (!config || (await audio.getCodec()) !== "aac")) ||
      (await track.getFirstTimestamp()) !== 0
    )
      throw mark(Error("공유 변환 미지원"), "CONVERSION_SETUP");
    const upright = await isUpright(track, width, height);
    const targets = await Promise.all(
      profiles.map(async (profile, i) => {
        const output = fragmentedOutput(saves[i]!, durations.length);
        const video = await encoder(width, height, upright, profile, software);
        output.addVideoTrack(video, { frameRate: 30 });
        const sound = audio ? new EncodedAudioPacketSource("aac") : undefined;
        if (sound) output.addAudioTrack(sound);
        await output.start();
        return { output, video, sound };
      }),
    );
    const packets = audio && new EncodedPacketSink(audio).packets();
    let next = await packets?.next();
    async function advanceAudio(end: number) {
      while (next && !next.done && next.value.timestamp < end) {
        const packet = next.value;
        if (packet.timestamp >= 0)
          await Promise.all(
            targets.map(({ sound }) =>
              sound!.add(packet, { decoderConfig: config! }),
            ),
          );
        next = await packets!.next();
      }
    }
    for await (const sample of new VideoSampleSink(
      track,
      software ? { hardwareAcceleration: "prefer-software" } : undefined,
    ).samples(0, duration)) {
      try {
        encoded(sample.timestamp);
        await advanceAudio(sample.timestamp);
        await Promise.all(targets.map(({ video }) => video.add(sample)));
      } finally {
        sample.close();
      }
    }
    await advanceAudio(duration);
    await Promise.all(targets.map(({ output }) => output.finalize()));
    return durations;
  } finally {
    input.dispose();
  }
}
