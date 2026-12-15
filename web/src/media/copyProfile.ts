import type { Profile } from "./transcode";
import {
  EncodedPacketSink,
  canEncodeVideo,
  MP4,
  type ConversionVideoOptions,
  type Input,
  type InputVideoTrack,
} from "mediabunny";
import { keyframeIntervalUs } from "./renditions";
const interval = keyframeIntervalUs / 1_000_000;
const fps = 30;
const framesPerSegment = fps * interval;

function sameTime(actual: number, expected: number) {
  return Math.abs(actual - expected) <= 0.000001;
}

// Copy only a complete 30 fps timeline. An average frame rate alone can
// hide variable timestamps or a missing access point in the middle.
export async function matchesProfile(
  packets: AsyncIterable<{
    timestamp: number;
    duration: number;
    type: string;
    byteLength: number;
  }>,
  duration: number,
  bitrate: number,
) {
  let frames = 0,
    bytes = 0;
  for await (const packet of packets) {
    bytes += packet.byteLength;
    const offset = frames % framesPerSegment;
    // The muxer accepts a keyframe one frame early. That would shift
    // subsequent cuts off the shared timeline.
    if (
      bytes * 8 > bitrate * duration ||
      !sameTime(packet.timestamp, frames / fps) ||
      !sameTime(packet.duration, 1 / fps) ||
      (offset === 0 && packet.type !== "key") ||
      (offset === framesPerSegment - 1 && packet.type === "key")
    )
      return false;
    frames++;
  }
  return frames > 0 && sameTime(frames / fps, duration);
}

// Baseline, Main and High fit the 8-bit 4:2:0 playback target. Reject
// in-band parameter sets (avc3) and profiles such as High 10 and High 4:2:2.
const levels = new Set([10, 11, 12, 13, 20, 21, 22, 30, 31, 32, 40]);
export function compatibleAvc(codec: string | undefined, height: number) {
  const match = /^avc1\.(?:42|4d|64)[0-9a-f]{2}([0-9a-f]{2})$/i.exec(
    codec ?? "",
  );
  if (!match) return false;
  const level = Number.parseInt(match[1]!, 16);
  const maxLevel = height <= 360 ? 30 : height <= 720 ? 31 : 40;
  return levels.has(level) && level <= maxLevel;
}

async function canCopy(
  input: Input,
  width: number,
  height: number,
  video: InputVideoTrack,
  duration: number,
  bitrate: number,
) {
  if (
    width % 2 ||
    height % 2 ||
    (await input.getFormat()) !== MP4 ||
    (await video.getCodedWidth()) !== width ||
    (await video.getCodedHeight()) !== height
  )
    return false;
  if (
    (await video.getRotation()) ||
    (await video.getFlip()) ||
    !compatibleAvc((await video.getDecoderConfig())?.codec, height)
  )
    return false;
  const packets = new EncodedPacketSink(video).packets(undefined, undefined, {
    metadataOnly: true,
  });
  return matchesProfile(packets, duration, bitrate);
}

export async function videoOptions(
  input: Input,
  profile: Profile,
  duration: number,
  accelerate = false,
): Promise<ConversionVideoOptions> {
  const video = (await input.getPrimaryVideoTrack())!;
  const height = await video.getDisplayHeight();
  const width = await video.getDisplayWidth();
  const { width: targetWidth, height: targetHeight } = targetSize(
    width,
    height,
    profile,
  );
  const copyVideo =
    height === profile.maxHeight &&
    width === targetWidth &&
    height === targetHeight &&
    (await canCopy(input, width, height, video, duration, profile.bitrate));
  return copyVideo
    ? { codec: "avc" }
    : {
        codec: "avc",
        forceTranscode: true,
        hardwareAcceleration: accelerate
          ? await acceleration(targetWidth, targetHeight, profile.bitrate)
          : undefined,
        width: targetWidth,
        height: targetHeight,
        fit: "contain",
        allowTransformationMetadata: false,
        frameRate: fps,
        keyFrameInterval: interval,
        bitrate: profile.bitrate,
      };
}

export function targetSize(width: number, height: number, profile: Profile) {
  const scale = Math.min(
    1,
    profile.maxHeight / height,
    Math.ceil((profile.maxHeight * 16) / 9) / width,
  );
  return {
    width: 2 * Math.floor((width * scale) / 2),
    height: 2 * Math.floor((height * scale) / 2),
  };
}

export async function acceleration(
  width: number,
  height: number,
  bitrate: number,
) {
  const hardwareAcceleration = "prefer-hardware";
  const supported = await canEncodeVideo("avc", {
    width,
    height,
    bitrate,
    frameRate: fps,
    hardwareAcceleration,
  }).catch(() => false);
  return supported ? hardwareAcceleration : undefined;
}
