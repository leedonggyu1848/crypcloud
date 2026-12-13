import type { Item } from "../api/schemas";
import { adaptivePolicy } from "./adaptive";
import {
  loadRendition,
  PlaybackError,
  type Copy,
  type Playback,
} from "./playback";
import type { Stream, StreamEvents, StreamFactory } from "./Video";

type Active = {
  stream: Stream;
  copy: Copy;
  stop: () => void;
  resetTracking: () => void;
  onFailure: () => void;
};
export interface View {
  active?: Active;
  pending?: Copy;
  failed: ReadonlySet<string>;
  preference: string;
  choose: (id: string) => void;
}

// Renditions share the source duration. Use actual aggregate bytes including
// audio. Equal-sized encodes are still independently selectable by hand.
function policyFor(copies: Copy[], duration: number) {
  let last = 0;
  return adaptivePolicy(
    copies.map((copy) => {
      last = Math.max(last + 1, Math.ceil((copy.size * 8) / duration));
      return last;
    }),
  );
}

function measurements(
  copies: Copy[],
  playback: Playback,
  switchTo: (copy: Copy) => void,
  warming: boolean,
) {
  const policy = policyFor(copies, playback.duration);
  const level = copies.indexOf(playback.copy);
  let state = { ...policy.initial, level };
  // A freshly attached loader can fill the entire buffer in a burst.
  // Observe at least one keyframe interval before discarding it for an upgrade.
  let promoteAfter = performance.now() + 4000;
  const events: StreamEvents = {
    onSeek() {
      state = { ...policy.reset(state), level };
      warming = true;
      promoteAfter = performance.now() + 4000;
    },
    onBuffered(sample, aheadSeconds) {
      if (sample.id !== playback.copy.id || !sample.index) return;
      // The first append after a switch/seek starts with an empty MSE
      // buffer. Only use low buffer as a distress signal after that.
      if (warming && aheadSeconds <= 4) {
        warming = false;
        return;
      }
      warming = false;
      const next = policy.observe(state, {
        ...sample,
        generation: state.generation,
        kind: "verified-network",
        aheadSeconds,
      });
      if (next.level > level && performance.now() < promoteAfter) return;
      state = next;
      if (state.level !== level && sample.index < playback.timeline.length)
        switchTo(copies[state.level]!);
    },
  };
  return events;
}

function bindStream(
  playback: Playback,
  createStream: StreamFactory,
  controller: AbortController,
  track: (warming: boolean) => StreamEvents,
  automatic: () => boolean,
  onSeek: () => void,
  fatal: () => void,
): Active {
  const { signal } = controller;
  let events = track(true);
  let generation = 0;
  return {
    copy: playback.copy,
    stream: createStream(playback, {
      onSeek() {
        if (signal.aborted) return;
        generation++;
        events.onSeek();
        onSeek();
      },
      onBuffered(sample, ahead) {
        if (!signal.aborted && automatic() && sample.generation === generation)
          events.onBuffered(sample, ahead);
      },
    }),
    resetTracking() {
      events = track(false);
    },
    stop: () => controller.abort(),
    onFailure: () => {
      if (!controller.signal.aborted) fatal();
    },
  };
}

function retryPolicy() {
  const retryAt = new Map<string, number>();
  return {
    ready(copy: Copy) {
      return performance.now() >= (retryAt.get(copy.id) ?? 0);
    },
    failure(copy: Copy, error: unknown, starting: boolean) {
      if (!(error instanceof PlaybackError) || error.kind === "auth")
        return "stop";
      if (error.kind !== "network") return "exclude";
      const first = !retryAt.has(copy.id);
      retryAt.set(copy.id, performance.now() + 4000);
      return starting && first ? "retry" : "cooldown";
    },
  };
}

export function qualitySession(
  file: Item,
  rows: Copy[],
  createStream: StreamFactory,
  render: (view: View) => void,
) {
  const copies = rows.toSorted(
    (a, b) => a.size - b.size || a.height - b.height,
  );
  const failed = new Set<string>();
  const retry = retryPolicy();
  let startupRetry: ReturnType<typeof setTimeout> | undefined;
  let preference = "auto";
  let active: Active | undefined;
  let pending: Copy | undefined;
  let request: AbortController | undefined;
  let stopped = false;

  function publish() {
    render({ active, pending, preference, failed: new Set(failed), choose });
  }
  function stop() {
    stopped = true;
    clearTimeout(startupRetry);
    request?.abort();
    active?.stop();
  }
  function fatal() {
    stop();
    active = undefined;
    pending = undefined;
    publish();
  }
  function choose(id: string) {
    if (stopped || !active) return;
    const candidate = copies.find((c) => c.id === id);
    if (id !== "auto" && (!candidate || failed.has(id))) return;
    preference = id;
    request?.abort();
    pending = undefined;
    active.resetTracking();
    if (candidate && candidate !== active.copy) void prepare(candidate);
    else publish();
  }
  function activate(playback: Playback, controller: AbortController) {
    const next = bindStream(
      playback,
      createStream,
      controller,
      (warming) =>
        measurements(
          copies.filter((c) => !failed.has(c.id)),
          playback,
          (copy) => {
            if (retry.ready(copy)) void prepare(copy);
            else active?.resetTracking();
          },
          warming,
        ),
      () => preference === "auto" && !pending,
      () => {
        if (pending && preference === "auto") {
          request?.abort();
          pending = undefined;
          publish();
        }
      },
      fatal,
    );
    active?.stop();
    active = next;
  }
  function unavailable(copy: Copy, error: unknown) {
    const action = retry.failure(copy, error, !active);
    if (action === "stop") return fatal();
    if (action === "retry") {
      startupRetry = setTimeout(() => void prepare(copy), 1000);
      return;
    }
    if (action === "exclude") failed.add(copy.id);
    if (!active) {
      const next = copies[copies.indexOf(copy) + 1];
      if (next) void prepare(next);
      else fatal();
      return;
    }
    if (preference !== "auto") preference = active.copy.id;
    active.resetTracking();
    publish();
  }
  async function prepare(copy: Copy) {
    const controller = new AbortController();
    request = controller;
    pending = copy;
    publish();
    const { signal } = controller;
    try {
      const playback = await loadRendition(file, copy, signal);
      await playback.segment(0, signal);
      signal.throwIfAborted();
      activate(playback, controller);
      request = undefined;
      pending = undefined;
      publish();
    } catch (error) {
      if (signal.aborted) return;
      controller.abort();
      request = undefined;
      pending = undefined;
      unavailable(copy, error);
    }
  }
  if (copies.length) void prepare(copies[0]!);
  else fatal();
  return stop;
}
