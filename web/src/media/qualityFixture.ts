import { beforeEach, expect, vi } from "vitest";
import type { Item } from "../api/schemas";
import { loadRendition, type Copy, type Playback } from "./playback";
import { qualitySession, type View } from "./quality";
import type { StreamEvents } from "./stream";

export const file: Item = {
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  mode: "PLAIN",
  mime: "video/mp4",
  size: 42,
  name: "movie",
  folderId: null,
  revision: 1,
  thumbnail: false,
  modified: "",
  trashed: null,
  favorite: false,
  playback: null,
};
export const low: Copy = { id: crypto.randomUUID(), height: 360, size: 5e6 };
export const high: Copy = { id: crypto.randomUUID(), height: 720, size: 10e6 };
export const load = vi.mocked(loadRendition);

export function playback(copy: Copy): Playback {
  return {
    copy,
    duration: 40,
    timeline: Array.from({ length: 10 }, (_, i) => ({
      index: i + 1,
      start: 4 * i,
      duration: 4,
    })),
    cachedBytes: 0,
    clear: vi.fn(),
    visible: async () => true,
    segment: async () => new ArrayBuffer(1),
  };
}
beforeEach(() => {
  load.mockReset().mockImplementation(async (_, copy) => playback(copy));
});

export async function setup() {
  let view: View;
  let events: StreamEvents;
  const stop = qualitySession(
    file,
    [high, low],
    (_, callbacks) => {
      events = callbacks;
      return Object.assign(() => () => {}, { preview: async () => new Blob() });
    },
    (v) => {
      view = v;
    },
  );
  await vi.waitFor(() => expect(view.active?.copy).toBe(low));
  return {
    stop,
    get view() {
      return view;
    },
    get events() {
      return events;
    },
  };
}

export function burst(events: StreamEvents, generation = 0) {
  for (const index of [4, 5, 6])
    events.onBuffered(
      { id: low.id, index, generation, bytes: 1e6, elapsedMs: 1000 },
      16,
    );
}
