// Ascending order lets the base copy use the first profile covering the source.
export const qualityProfiles = [
  { height: 360, videoBitrate: 800_000 },
  { height: 720, videoBitrate: 2_500_000 },
  { height: 1080, videoBitrate: 5_000_000 },
] as const;

export type Quality = (typeof qualityProfiles)[number]["height"];
export const qualityHeights = qualityProfiles.map(({ height }) => height);

// Direct creation omits the base height. Listings and encoding jobs use zero.
export const BASE_COPY_HEIGHT = 0;
export const copyHeights = [BASE_COPY_HEIGHT, ...qualityHeights] as const;
export const MAX_PLAYBACK_COPIES = copyHeights.length;

export function copyHeight(height: (typeof copyHeights)[number] | undefined) {
  return height ?? BASE_COPY_HEIGHT;
}

export function qualityLabel(height: number) {
  return height ? height + "p" : "기본 MP4";
}
