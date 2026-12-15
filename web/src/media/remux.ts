import {
  MAX_PLAYBACK_PART_BYTES,
  MAX_PLAYBACK_SEGMENTS,
} from "../api/playbackLimits";
import { MAX_ORIGINAL_RANGE_BYTES } from "../transfer/rangeLimit";

type Track = {
  id: number;
  timescale: number;
  samples: { offset: number; size: number; dts: number }[];
};

// Compute once from the index. Each track reads a contiguous byte span,
// including gaps from interleaving, but both tracks share one output part.
export function remuxRanges(tracks: Track[], cuts: number[], fileSize: number) {
  if (cuts.length < 1 || cuts.length > MAX_PLAYBACK_SEGMENTS)
    throw Error("재생 구간 수 초과");
  const cursor = tracks.map(() => 0);
  return cuts.map((cut, i) => {
    let bytes = 16; // Reserve the GCM tag even when protection is changed later.
    return tracks.flatMap(({ samples, timescale, id }, j) => {
      const start = cursor[j]!;
      let end = start,
        first = Infinity,
        last = 0;
      const boundary =
        i === cuts.length - 1 ? Infinity : timescale * cut - 0.01;
      while (end < samples.length && samples[end]!.dts < boundary) {
        const sample = samples[end++]!;
        first = Math.min(first, sample.offset);
        last = Math.max(last, sample.offset + sample.size);
        bytes += sample.size + 16; // duration, size, flags and CTS offset in trun
      }
      if (end === start) return [];
      bytes += 128; // upper bound for MP4Box moof and mdat headers per track
      if (
        first < 0 ||
        last > fileSize ||
        last - first > MAX_ORIGINAL_RANGE_BYTES ||
        bytes > MAX_PLAYBACK_PART_BYTES
      )
        throw Error("영상 구간 크기 초과");
      cursor[j] = end;
      return [{ id, start, end, first, last }];
    });
  });
}
