import { failed } from "../api/diagnostics";
import type { VideoInput } from "./videoInput";
import { inWorker } from "./segmentWorker";
import {
  renditionProfiles,
  videoBitrateForHeight,
  type Quality,
} from "./renditions";
import type { Profile, VideoPlan } from "./transcode";
export async function inspectVideo(
  file: VideoInput,
  signal: AbortSignal,
  profile?: Profile,
  server = false,
): Promise<VideoPlan> {
  try {
    return await inWorker(file, signal, (worker, input) =>
      worker.inspect(input, profile, server),
    );
  } catch (error) {
    signal.throwIfAborted();
    failed(error, "ANALYZE", signal);
    return {
      sourceHeight: 0,
      codecs: "형식 미확인",
      audio: false,
      duration: 0,
      bytes: 0,
      problem: "영상을 읽을 수 없습니다. MP4, MOV, WebM 또는 MKV를 확인하세요.",
    };
  }
}

export type VideoOptions = {
  base: VideoPlan;
  qualities: { height: Quality; plan: VideoPlan }[];
};

function serverPlans(input: VideoPlan): VideoOptions {
  const { duration, audio, sourceHeight } = input;
  const estimate = (rate: number) => ({
    ...input,
    bytes: Math.ceil((duration * (rate + (input.audioBitrate ?? 0))) / 8),
  });
  return {
    base: estimate(videoBitrateForHeight(sourceHeight)),
    qualities: renditionProfiles(sourceHeight, duration, audio).map(
      ({ height, videoBitrate }) => ({ height, plan: estimate(videoBitrate) }),
    ),
  };
}

export async function inspectOptions(
  file: VideoInput,
  signal: AbortSignal,
  server = false,
): Promise<VideoOptions> {
  const base = await inspectVideo(file, signal, undefined, server);
  if (server) return serverPlans(base);
  const qualities: VideoOptions["qualities"] = [];
  for (const { height, videoBitrate } of renditionProfiles(
    base.sourceHeight,
    base.duration,
    base.audio,
  )) {
    const plan = await inspectVideo(
      file,
      signal,
      {
        maxHeight: height,
        bitrate: videoBitrate,
      },
      server,
    );
    qualities.push({ height, plan });
  }
  return { base, qualities };
}
