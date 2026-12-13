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
  onFailure: (error?: PlaybackError) => void;
};
export interface View {
  active?: Active;
  pending?: Copy;
  temporary?: Copy;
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
  onFailure: Active["onFailure"],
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
    onFailure: (error) => {
      if (!controller.signal.aborted) onFailure(error);
    },
  };
}

function retryPolicy() {
  const retryAt = new Map<string, number>();
  const attempted = new Set<string>();
  let startupRetry: ReturnType<typeof setTimeout> | undefined;
  return {
    cancel() {
      clearTimeout(startupRetry);
    },
    ready(copy: Copy) {
      return performance.now() >= (retryAt.get(copy.id) ?? 0);
    },
    alternate(copies: Copy[], failed: Set<string>) {
      return copies.find(
        (c) => !failed.has(c.id) && !attempted.has(c.id) && this.ready(c),
      );
    },
    attached(copy: Copy) {
      attempted.clear();
      retryAt.delete(copy.id);
    },
    failure(copy: Copy, error: unknown, restart?: () => void) {
      if (!(error instanceof PlaybackError) || error.fatal) return "stop";
      // Only bound the search within a single startup/recovery pass. A
      // failed switch with a working stream may be retried after cooldown.
      if (restart) attempted.add(copy.id);
      const first = !retryAt.has(copy.id);
      retryAt.set(copy.id, performance.now() + 4000);
      if (restart && first) {
        startupRetry = setTimeout(restart, 1000);
        return "retry";
      }
      return "cooldown";
    },
  };
}

function openRendition(
  file: Item,
  copy: Copy,
  activate: (playback: Playback, controller: AbortController) => void,
  unavailable: (copy: Copy, error: unknown) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  async function open() {
    try {
      const playback = await loadRendition(file, copy, signal);
      await playback.segment(0, signal);
      signal.throwIfAborted();
      activate(playback, controller);
    } catch (error) {
      if (signal.aborted) return;
      controller.abort();
      unavailable(copy, error);
    }
  }
  void open();
  return controller;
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
  let temporary: Copy | undefined;
  let preference = "auto";
  let active: Active | undefined;
  let pending: Copy | undefined;
  let request: AbortController | undefined;

  function publish() {
    const view = { active, pending, preference, temporary, choose };
    render({ ...view, failed: new Set(failed) });
  }
  function stop() {
    retry.cancel();
    request?.abort();
    active?.stop();
    active = undefined;
    pending = undefined;
  }
  function fatal() {
    stop();
    publish();
  }
  function choose(id: string) {
    if (!active) return;
    const candidate = copies.find((c) => c.id === id);
    if (id !== "auto" && (!candidate || failed.has(id))) return;
    preference = id;
    request?.abort();
    pending = undefined;
    active.resetTracking();
    if (candidate && candidate !== active.copy) prepare(candidate);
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
            if (retry.ready(copy)) prepare(copy);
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
      recover,
    );
    active?.stop();
    active = next;
    retry.attached(playback.copy);
    if (temporary === playback.copy) temporary = undefined;
    request = undefined;
    pending = undefined;
    publish();
  }
  function recover(error?: PlaybackError) {
    if (!active || error?.fatal) return fatal();
    request?.abort();
    active.stop();
    if (error) retry.failure(active.copy, error);
    else failed.add(active.copy.id);
    active = undefined;
    alternate();
  }
  function alternate() {
    const next = retry.alternate(copies, failed);
    if (!next) return fatal();
    if (preference !== "auto") preference = next.id;
    prepare(next);
  }
  function unavailable(copy: Copy, error: unknown) {
    request = undefined;
    pending = undefined;
    const action = retry.failure(
      copy,
      error,
      active ? undefined : () => prepare(copy),
    );
    if (action === "stop") return fatal();
    if (action === "retry") return;
    temporary = copy;
    if (!active) return alternate();
    if (preference !== "auto") preference = active.copy.id;
    active.resetTracking();
    publish();
  }
  function prepare(copy: Copy) {
    request = openRendition(file, copy, activate, unavailable);
    pending = copy;
    publish();
  }
  alternate();
  return stop;
}
