type Mode = "auto" | "manual";

interface Selection {
  readonly mode: Mode;
  readonly manual: number;
  readonly level: number;
  readonly generation: number;
  readonly headroom: number;
  readonly slow: boolean;
}

type Observation = { generation: number } & (
  | {
      kind: "verified-network";
      bytes: number;
      elapsedMs: number;
      aheadSeconds: number;
    }
  | { kind: "auth" | "integrity" | "cache" | "aborted" | "error" }
);

function positive(value: number) {
  return Number.isFinite(value) && value > 0;
}

function validTransfer(
  state: Selection,
  sample: Observation,
): sample is Extract<Observation, { kind: "verified-network" }> {
  return (
    sample.generation === state.generation &&
    state.mode === "auto" &&
    sample.kind === "verified-network" &&
    positive(sample.bytes) &&
    positive(sample.elapsedMs) &&
    Number.isFinite(sample.aheadSeconds) &&
    sample.aheadSeconds >= 0
  );
}

// Levels are indices into a fixed ascending ladder of total bits per second.
export function adaptivePolicy(rates: readonly number[]) {
  const ladder = [...rates];
  if (
    !ladder.length ||
    ladder.some((rate, i) => !positive(rate) || rate <= (ladder[i - 1] ?? 0))
  )
    throw new RangeError("Expected increasing positive bitrates");

  const initial: Selection = {
    mode: "auto",
    manual: 0,
    level: 0,
    generation: 0,
    headroom: 0,
    slow: false,
  };

  // Seek and preference changes invalidate every outstanding request.
  function reset(
    state: Selection,
    mode = state.mode,
    manual = state.manual,
  ): Selection {
    if (!Number.isInteger(manual) || manual < 0 || manual >= ladder.length)
      throw new RangeError("Unknown manual level");
    return {
      mode,
      manual,
      level: mode === "manual" ? manual : 0,
      generation: state.generation + 1,
      headroom: 0,
      slow: false,
    };
  }

  // Observe once per completed media fragment, after verification and append.
  function observe(state: Selection, sample: Observation): Selection {
    if (!validTransfer(state, sample)) return state;

    const bps = (sample.bytes * 8000) / sample.elapsedMs;
    const next = ladder[state.level + 1];
    let level = state.level;
    let headroom = 0;
    let slow = false;
    if (sample.aheadSeconds <= 4) level = 0;
    else if (bps < ladder[level]!) {
      // Switching discards the current MSE buffer. With more than two
      // typical fragments left, wait for a second slow transfer.
      if (sample.aheadSeconds > 8 && !state.slow) slow = true;
      else
        level = Math.max(
          0,
          ladder.findLastIndex((rate) => rate <= bps * 0.8),
        );
    } else if (
      next !== undefined &&
      sample.aheadSeconds >= 12 &&
      bps * 0.8 >= next
    ) {
      headroom = state.headroom + 1;
      if (headroom === 3) {
        level++;
        headroom = 0;
      }
    }
    return {
      ...state,
      level,
      headroom,
      slow,
      generation: state.generation + Number(level !== state.level),
    };
  }

  return { initial, reset, observe };
}

interface BufferSize {
  seconds: number;
  bytes: number;
}

// Reserve the whole next fragment before fetching. Include outstanding
// reservations in used. An oversized fragment cannot be admitted even empty.
export function fitsBuffer(
  used: BufferSize,
  next: BufferSize,
  limit: BufferSize,
) {
  return (
    positive(next.seconds) &&
    positive(next.bytes) &&
    positive(limit.seconds) &&
    positive(limit.bytes) &&
    used.seconds >= 0 &&
    used.bytes >= 0 &&
    next.seconds <= limit.seconds - used.seconds &&
    next.bytes <= limit.bytes - used.bytes
  );
}
