import { qualityProfiles } from "../shared/playbackQuality";
export type { Quality } from "../shared/playbackQuality";
export {
  renditionSchema,
  renditionScopes,
  type RenditionContext,
} from "../vault/rendition";

export function videoBitrateForHeight(height: number) {
  return (
    qualityProfiles.find((p) => height <= p.height)?.videoBitrate ?? 12_000_000
  );
}

const standardHeight = 720;
export const standardProfile = {
  maxHeight: standardHeight,
  bitrate: videoBitrateForHeight(standardHeight),
};

// All encodes must use the same source timestamps and keyframe grid.
export const frameRate = 30;
export const segmentSeconds = 4;
export const framesPerSegment = frameRate * segmentSeconds;

export const aacBitrate = 128_000;

export function renditionProfiles(
  sourceHeight: number,
  seconds: number,
  hasAudio: boolean,
) {
  if (
    !Number.isSafeInteger(sourceHeight) ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  )
    return [];
  const audioBitrate = hasAudio ? aacBitrate : 0;
  return qualityProfiles
    .filter((p) => p.height <= sourceHeight)
    .map((p) => ({
      ...p,
      audioBitrate,
      // Payload estimate only. The server charges actual uploaded bytes.
      estimatedBytes: Math.ceil(
        ((p.videoBitrate + audioBitrate) * seconds) / 8,
      ),
    }));
}
