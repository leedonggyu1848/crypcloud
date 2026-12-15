import type { Conversion } from "mediabunny";
import { stepOf, type Step } from "../api/failureStep";
export function setupFailure(job: Conversion): Step {
  const track = job.discardedTracks[0];
  if (!track) return "CONVERSION_SETUP";
  const video = track.track.isVideoTrack();
  if (track.reason === "undecodable_source_codec")
    return (video ? typeof VideoDecoder : typeof AudioDecoder) === "undefined"
      ? "WEBCODECS_MISSING"
      : "DECODE_UNSUPPORTED";
  if (track.reason === "no_encodable_target_codec") {
    if ((video ? typeof VideoEncoder : typeof AudioEncoder) === "undefined")
      return "WEBCODECS_MISSING";
    return video ? "AVC_UNSUPPORTED" : "AAC_UNSUPPORTED";
  }
  return "CONVERSION_SETUP";
}

export function preparationStep(error: unknown): Step {
  return stepOf(error) ?? "CONVERSION_SETUP";
}
