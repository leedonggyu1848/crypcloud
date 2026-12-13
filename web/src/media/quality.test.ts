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
  expect(session.view.pending).toBeUndefined();
  session.events.onBuffered({ ...slow, index: 3 }, 12);
  expect(session.view.pending).toBe(low);
  session.stop();
  expect(load.mock.calls.at(-1)![2].aborted).toBe(true);
});

for (const kind of ["integrity", "auth", "stale", "limit"] as const) {
  test(
    kind +
      " stops both candidate preparation and active playback without fallback",
    async () => {
      const session = await setup();
      load.mockRejectedValueOnce(new PlaybackError(kind));
      session.view.choose(high.id);
      await vi.waitFor(() => expect(session.view.active).toBeUndefined());
      expect(load.mock.calls[0]![2].aborted).toBe(true);
      const second = await setup();
      second.view.active!.onFailure(new PlaybackError(kind));
      expect(second.view.active).toBeUndefined();
      expect(second.view.pending).toBeUndefined();
      expect(load).toHaveBeenCalledTimes(3);
    },
  );
}

test("lost active copy cancels a pending switch and prepares one alternate", async () => {
  const session = await setup();
  session.view.choose(high.id);
  session.view.active!.onFailure();
  expect(load.mock.calls[0]![2].aborted).toBe(true);
  expect(load.mock.calls[1]![2].aborted).toBe(true);
  expect(session.view.active).toBeUndefined();
  expect(session.view.pending).toBe(high);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(high));
  expect(session.view.failed.has(low.id)).toBe(true);
  session.view.active!.onFailure();
  expect(session.view.active).toBeUndefined();
  expect(session.view.pending).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(3);
});

test("a failed downgrade can recover on new evidence after four seconds", async () => {
  const session = await setup();
  session.view.choose(high.id);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(high));
  const clock = vi.spyOn(performance, "now").mockReturnValue(100);
  session.view.choose("auto");
  const target = playback(low);
  target.segment = vi.fn().mockRejectedValue(new PlaybackError("network"));
  load.mockResolvedValueOnce(target);
  const slow = (index: number) =>
    session.events.onBuffered(
      { id: high.id, index, generation: 0, bytes: 1e5, elapsedMs: 1000 },
      3,
    );
  slow(1);
  await vi.waitFor(() => expect(session.view.pending).toBeUndefined());
  expect(session.view.failed.size).toBe(0);
  expect(session.view.active?.copy).toBe(high);
  clock.mockReturnValue(4099);
  slow(2);
  expect(load).toHaveBeenCalledTimes(3);
  clock.mockReturnValue(4100);
  slow(3);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(low));
  expect(load).toHaveBeenCalledTimes(4);
  session.stop();
});

test("recovery can reuse a transiently failed candidate after cooldown", async () => {
  const session = await setup();
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  load.mockRejectedValueOnce(new PlaybackError("network"));
  session.view.choose(high.id);
  await vi.waitFor(() => expect(session.view.temporary).toBe(high));
  clock.mockReturnValue(5000);
  session.view.active!.onFailure();
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(high));
  expect(session.view.temporary).toBeUndefined();
  session.stop();
});

test("cancelled failures cannot block an explicit manual retry", async () => {
  const session = await setup();
  let reject!: (error: Error) => void;
  load.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  session.view.choose(high.id);
  session.view.choose(low.id);
  reject(new PlaybackError("network"));
  await Promise.resolve();
  expect(session.view.failed.size).toBe(0);
  load.mockRejectedValueOnce(new PlaybackError("network"));
  session.view.choose(high.id);
  await vi.waitFor(() => expect(session.view.pending).toBeUndefined());
  expect(session.view.preference).toBe(low.id);
  expect(session.view.failed.size).toBe(0);
  session.view.choose(high.id);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(high));
  session.stop();
});

test("startup retries a transient failure once and cancels the timer on disposal", async () => {
  vi.useFakeTimers();
  try {
    load.mockRejectedValue(new PlaybackError("network"));
    const render = vi.fn<(view: View) => void>();
    const start = () => qualitySession(file, [low], vi.fn(), render);
    const stop = start();
    await vi.advanceTimersByTimeAsync(999);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(1);
    start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(3);
    expect(render.mock.calls.at(-1)![0]).toMatchObject({
      active: undefined,
      pending: undefined,
      failed: new Set(),
    });
  } finally {
    vi.useRealTimers();
  }
});

test("repeated listing callbacks preserve the active stream and consecutive automatic samples", async () => {
  const session = await setup();
  const active = session.view.active;
  const refresh = load.mock.calls[0]![4]!;
  vi.spyOn(performance, "now").mockReturnValue(1e9);
  for (const index of [4, 5, 6]) {
    refresh([{ ...high }, { ...low }]);
    expect(session.view.active).toBe(active);
    session.events.onBuffered(
      { id: low.id, index, generation: 0, bytes: 1e6, elapsedMs: 1000 },
      16,
    );
  }
  await vi.waitFor(() => expect(session.view.active?.copy.id).toBe(high.id));
  refresh([low]);
  expect(session.view.copies).toEqual([low, high]);
  expect(session.view.preference).toBe("auto");
  expect(load).toHaveBeenCalledTimes(2);
  session.stop();
});

test("a missing promotion target leaves the healthy stream running and a new ID eligible", async () => {
  const session = await setup();
  const active = session.view.active;
  const clock = vi.spyOn(performance, "now").mockReturnValue(1e9);
  load.mockImplementationOnce(async (...args) => {
    args[4]?.([{ ...low }]);
    throw new PlaybackError("missing-copy");
  });
  burst(session.events);
  await vi.waitFor(() => expect(session.view.copies).toEqual([low]));
  expect(session.view.active).toBe(active);
  expect(session.view.pending).toBeUndefined();
  expect(session.view.temporary).toBeUndefined();
  expect(session.view.preference).toBe("auto");
  expect(load.mock.calls[0]![2].aborted).toBe(false);
  const replacement = { ...high, id: crypto.randomUUID() };
  load.mock.calls[0]![4]!([replacement, { ...low }]);
  expect(session.view.active).toBe(active);
  clock.mockReturnValue(2e9);
  burst(session.events);
  await vi.waitFor(() =>
    expect(session.view.active?.copy.id).toBe(replacement.id),
  );
  expect(load.mock.calls.map((call) => call[1].id)).toEqual([
    low.id,
    high.id,
    replacement.id,
  ]);
  session.stop();
});

test("a missing active copy recovers only to an ID in the refreshed listing", async () => {
  const session = await setup();
  const replacement = { ...high, id: crypto.randomUUID() };
  load.mock.calls[0]![4]!([replacement]);
  session.view.active!.onFailure(new PlaybackError("missing-copy"));
  expect(session.view.pending).toBe(replacement);
  await vi.waitFor(() => expect(session.view.active?.copy).toBe(replacement));
  expect(session.view.copies).toEqual([replacement]);
  expect(session.view.preference).toBe("auto");
  expect(load).toHaveBeenCalledTimes(2);
  session.stop();
});

test("a retired first descriptor skips network retry and uses the new listing", async () => {
  const replacement = { ...high, id: crypto.randomUUID() };
  load.mockImplementationOnce(async (...args) => {
    args[4]?.([replacement]);
    throw new PlaybackError("missing-copy");
  });
  let view: View;
  const stop = qualitySession(
    file,
    [low, high],
    () => Object.assign(() => () => {}, { preview: async () => new Blob() }),
    (v) => {
      view = v;
    },
  );
  await vi.waitFor(() => expect(view.active?.copy).toBe(replacement));
  expect(load.mock.calls.map((call) => call[1].id)).toEqual([
    low.id,
    replacement.id,
  ]);
  stop();
});

test("retiring a requested manual option preserves the prior auto preference", async () => {
  const session = await setup();
  session.view.choose(high.id);
  load.mock.calls[0]![4]!([low]);
  expect(load.mock.calls[1]![2].aborted).toBe(true);
  expect(session.view.preference).toBe("auto");
  session.stop();
});
