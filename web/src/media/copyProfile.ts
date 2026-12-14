import type { Profile } from "./transcode";
import {
  EncodedPacketSink,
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
    (await video.getCodec()) !== "avc" ||
    (await video.getRotation()) ||
    (await video.getFlip())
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
): Promise<ConversionVideoOptions> {
  const video = (await input.getPrimaryVideoTrack())!;
  const height = await video.getDisplayHeight();
  const width = await video.getDisplayWidth();
  const scale = Math.min(
    1,
    profile.maxHeight / height,
    Math.ceil((profile.maxHeight * 16) / 9) / width,
  );
  const copyVideo =
    height === profile.maxHeight &&
    scale === 1 &&
    (await canCopy(input, width, height, video, duration, profile.bitrate));
  return copyVideo
    ? { codec: "avc" }
    : {
        codec: "avc",
        forceTranscode: true,
        width: 2 * Math.floor((width * scale) / 2),
        height: 2 * Math.floor((height * scale) / 2),
        fit: "contain",
        allowTransformationMetadata: false,
        frameRate: fps,
        keyFrameInterval: interval,
        bitrate: profile.bitrate,
      };
}
