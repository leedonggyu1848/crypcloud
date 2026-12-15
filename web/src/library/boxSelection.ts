import type { rowLayout } from "./useWindowedRows";

export type Box = { left: number; top: number; width: number; height: number };

export function overlappingIndices(
  box: Box,
  layout: NonNullable<ReturnType<typeof rowLayout>>,
  count: number,
) {
  const { columns, pitch, height, gap, width } = layout;
  const top = box.top - layout.top;
  const left = box.left - layout.left;
  const first = Math.max(0, Math.floor(top / pitch));
  const end = Math.min(
    Math.ceil(count / columns),
    Math.ceil((top + box.height) / pitch),
  );
  const hits: number[] = [];
  for (let row = first; row < end; row++) {
    if (row * pitch + height <= top) continue;
    for (let col = 0; col < columns; col++) {
      const x = col * (width + gap);
      const i = row * columns + col;
      if (i < count && x < left + box.width && x + width > left) hits.push(i);
    }
  }
  return hits;
}
