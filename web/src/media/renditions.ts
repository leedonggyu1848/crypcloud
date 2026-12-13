export {
  renditionSchema,
  renditionScopes,
  type RenditionContext,
} from "../vault/rendition";

const profiles = [
  { height: 360, videoBitrate: 800_000 },
  { height: 720, videoBitrate: 2_500_000 },
  { height: 1080, videoBitrate: 5_000_000 },
] as const;

export type Quality = (typeof profiles)[number]["height"];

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
  return profiles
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
