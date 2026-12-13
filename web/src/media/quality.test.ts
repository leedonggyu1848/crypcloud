import { beforeEach, expect, test, vi } from "vitest";
import type { Item } from "../api/schemas";
import {
  loadRendition,
  PlaybackError,
  type Copy,
  type Playback,
} from "./playback";
import { qualitySession, type View } from "./quality";
import type { StreamEvents } from "./Video";

vi.mock(import("./playback"), async (original) => ({
  ...(await original()),
  loadRendition: vi.fn(),
}));
const file: Item = {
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
const low: Copy = { id: crypto.randomUUID(), height: 360, size: 5e6 };
const high: Copy = { id: crypto.randomUUID(), height: 720, size: 10e6 };
const load = vi.mocked(loadRendition);

function playback(copy: Copy): Playback {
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

async function setup() {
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

function burst(events: StreamEvents, generation = 0) {
  for (const index of [4, 5, 6])
    events.onBuffered(
      { id: low.id, index, generation, bytes: 1e6, elapsedMs: 1000 },
      16,
    );
}

test("ignores startup bursts, cancelled upgrades, stale streams and late failures", async () => {
  const session = await setup();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const first = session.view.active!;
  const old = session.events;
  burst(old);
  expect(load).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(1e9);
  burst(old);
  expect(session.view.pending).toBe(high);
  old.onSeek();
  expect(load.mock.calls[1]![2].aborted).toBe(true);
  expect(session.view.pending).toBeUndefined();
  clock.mockReturnValue(2e9);
  burst(old);
  expect(session.view.pending).toBeUndefined();
  burst(old, 1);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(high));
  expect(load.mock.calls[0]![2].aborted).toBe(true);
  first.onFailure();
  old.onSeek();
  burst(old);
  expect(session.view.active?.copy).toBe(high);
  expect(load).toHaveBeenCalledTimes(3);
  session.stop();
  expect(load.mock.calls[2]![2].aborted).toBe(true);
});

test("manual choice wins over pending and slow transfers and survives seeks", async () => {
  const session = await setup();
  session.view.choose(high.id);
  session.view.choose(low.id);
  expect(load.mock.calls[1]![2].aborted).toBe(true);
  session.view.choose(high.id);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(high));
  session.events.onSeek();
  const slow = {
    id: high.id,
    generation: 1,
    index: 2,
    bytes: 1,
    elapsedMs: 1000,
  };
  session.events.onBuffered(slow, 12);
  expect(session.view.preference).toBe(high.id);
  expect(session.view.pending).toBeUndefined();
  session.view.choose("auto");
  session.events.onBuffered(slow, 12);
  expect(session.view.pending).toBe(low);
  session.stop();
  expect(load.mock.calls.at(-1)![2].aborted).toBe(true);
});

test("a broken target stays unavailable, auth stops the session without fallback", async () => {
  const session = await setup();
  load.mockRejectedValueOnce(new PlaybackError("integrity"));
  session.view.choose(high.id);
  await vi.waitFor(() => expect(session.view.failed.has(high.id)).toBe(true));
  expect(session.view.active?.copy).toBe(low);
  expect(session.view.preference).toBe(low.id);
  session.view.choose("auto");
  vi.spyOn(performance, "now").mockReturnValue(1e9);
  burst(session.events);
  expect(load).toHaveBeenCalledTimes(2);
  session.stop();

  const second = await setup();
  load.mockRejectedValueOnce(new PlaybackError("auth"));
  second.view.choose(high.id);
  await vi.waitFor(() => expect(second.view.active).toBeUndefined());
  expect(load).toHaveBeenCalledTimes(4);
});
