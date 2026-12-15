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

// All encodes must use the same source timestamps and keyframe grid.
export const keyframeIntervalUs = 4_000_000;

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
  const audioBitrate = hasAudio ? 128_000 : 0;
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
