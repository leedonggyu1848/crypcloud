import { expect, test } from "vitest";
import { adaptivePolicy, fitsBuffer } from "./adaptive";

const rates = [1e6, 2e6, 4e6];
const { initial, reset, observe } = adaptivePolicy(rates);
type State = typeof initial;

function download(state: State, mbps = 8, aheadSeconds = 16) {
  return observe(state, {
    kind: "verified-network",
    generation: state.generation,
    bytes: mbps * 125000,
    elapsedMs: 1000,
    aheadSeconds,
  });
}

test("requires sustained headroom and protects a healthy buffer from a single slow sample", () => {
  const warm = download(download(initial));
  expect(warm.level).toBe(0);
  expect(download(warm, 2.49).headroom).toBe(0);
  expect(download(warm, 8, 11).headroom).toBe(0);
  const middle = download(warm, 2.5, 12);
  expect(middle.level).toBe(1);
  expect(download(middle, 2).level).toBe(1);
  const high = download(download(download(middle)));
  expect(high.level).toBe(2);
  const dip = download(high, 3);
  expect(dip.level).toBe(2);
  expect(download(download(dip), 3).level).toBe(2);
  expect(download(dip, 3).level).toBe(1);
  expect(download(high, 0.5, 8).level).toBe(0);
  expect(reset(dip).slow).toBe(false);
  expect(download(high, 8, 4).level).toBe(0);
});

test("seek clears history and preserves a manual choice across mode changes", () => {
  const pinned = reset(initial, "manual", 2);
  expect(download(pinned, 0.1, 0)).toBe(pinned);
  expect(reset(pinned).level).toBe(2);
  const auto = download(download(reset(pinned, "auto")));
  const seek = reset(auto);
  expect(seek.headroom).toBe(0);
  expect(reset(seek, "manual").level).toBe(2);
  let state = auto;
  for (let i = 0; i < 20; i++) state = download(reset(state));
  expect(state.level).toBe(0);
});

test("ignores stale completions after switches and seeks, failures and invalid timings", () => {
  const middle = download(download(download(initial)));
  const slow = {
    kind: "verified-network" as const,
    bytes: 1,
    elapsedMs: 1000,
    aheadSeconds: 1,
    generation: initial.generation,
  };
  expect(observe(middle, slow)).toBe(middle);
  const seek = reset(middle);
  expect(
    observe(seek, {
      ...slow,
      generation: middle.generation,
      bytes: 1e6,
      aheadSeconds: 16,
    }),
  ).toBe(seek);
  for (const kind of [
    "auth",
    "integrity",
    "cache",
    "aborted",
    "error",
  ] as const)
    expect(observe(middle, { kind, generation: middle.generation })).toBe(
      middle,
    );
  for (const invalid of [
    { bytes: 0 },
    { elapsedMs: NaN },
    { aheadSeconds: -1 },
  ])
    expect(
      observe(middle, { ...slow, generation: middle.generation, ...invalid }),
    ).toBe(middle);
});

test("rejects invalid ladders and supports a single quality", () => {
  for (const invalid of [[], [0], [1, 1], [2, 1], [Infinity]])
    expect(() => adaptivePolicy(invalid)).toThrow();
  expect(() => reset(initial, "manual", 3)).toThrow();
  const single = adaptivePolicy([1e6]);
  expect(
    single.observe(single.initial, {
      kind: "verified-network",
      generation: 0,
      bytes: 1e6,
      elapsedMs: 100,
      aheadSeconds: 16,
    }),
  ).toEqual(single.initial);
});

const limit = { seconds: 20, bytes: 8e6 };
test("reserves both time and bytes, including the incoming fragment", () => {
  const used = { seconds: 16, bytes: 6e6 };
  expect(fitsBuffer(used, { seconds: 4, bytes: 2e6 }, limit)).toBe(true);
  expect(fitsBuffer(used, { seconds: 5, bytes: 1 }, limit)).toBe(false);
  expect(fitsBuffer(used, { seconds: 1, bytes: 2e6 + 1 }, limit)).toBe(false);
  expect(
    fitsBuffer({ seconds: 0, bytes: 0 }, { seconds: 1, bytes: 9e6 }, limit),
  ).toBe(false);
});

// Each tick is 100 ms. Retain each fragment's full payload until played.
function simulate(start: State) {
  let state = start;
  const queue: number[] = [];
  let tick = 0,
    ahead = 0,
    retained = 0,
    stalled = 0,
    switches = 0,
    peakBytes = 0,
    peakSeconds = 0;
  const levels: number[] = [];
  function advance() {
    tick++;
    if (!ahead) {
      if (levels.length) stalled++;
      return;
    }
    ahead--;
    if (ahead % 40 === 0) retained -= queue.shift()!;
  }
  for (let i = 0; i < 40; i++) {
    const bytes = (rates[state.level]! * 4) / 8;
    const fragment = { seconds: 4, bytes };
    while (
      !fitsBuffer({ seconds: ahead / 10, bytes: retained }, fragment, limit)
    ) {
      if (!ahead) throw Error("Oversized fragment");
      advance();
    }
    const began = tick;
    let remaining = bytes;
    while (remaining > 0) {
      const mbps = tick >= 300 && tick < 900 ? 1 : 8;
      remaining -= mbps * 12500;
      advance();
    }
    levels.push(state.level);
    queue.push(bytes);
    retained += bytes;
    ahead += 40;
    peakBytes = Math.max(peakBytes, retained);
    peakSeconds = Math.max(peakSeconds, ahead / 10);
    const next = observe(state, {
      kind: "verified-network",
      generation: state.generation,
      bytes,
      elapsedMs: (tick - began) * 100,
      aheadSeconds: ahead / 10,
    });
    if (next.level !== state.level && i < 39) switches++;
    state = next;
  }
  return {
    stallSeconds: stalled / 10,
    switches,
    peakBytes,
    peakSeconds,
    levels: levels.join(""),
  };
}

test("same 160 seconds of media on a wall-clock 8 → 1 → 8 Mbps link", () => {
  const auto = simulate(initial);
  const fixed = simulate(reset(initial, "manual", 2));
  expect({ auto, fixed }).toMatchInlineSnapshot(`
    {
      "auto": {
        "levels": "0000001112222000000000000001112222222222",
        "peakBytes": 8000000,
        "peakSeconds": 19.5,
        "stallSeconds": 4,
        "switches": 5,
      },
      "fixed": {
        "levels": "2222222222222222222222222222222222222222",
        "peakBytes": 8000000,
        "peakSeconds": 14,
        "stallSeconds": 36.5,
        "switches": 0,
      },
    }
  `);
  expect(auto.stallSeconds).toBeLessThan(fixed.stallSeconds);
  for (const result of [auto, fixed]) {
    expect(result.peakBytes).toBeLessThanOrEqual(limit.bytes);
    expect(result.peakSeconds).toBeLessThanOrEqual(limit.seconds);
  }
});
