import { adaptivePolicy } from "./adaptive";
import type { Copy, Playback, PlaybackError } from "./playback";
import type { Stream, StreamEvents, StreamFactory } from "./stream";

export type Active = {
  stream: Stream;
  copy: Copy;
  stop: () => void;
  resetTracking: () => void;
  onFailure: (error?: PlaybackError) => void;
};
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

export function measurements(
  copies: Copy[],
  playback: Playback,
  switchTo: (copy: Copy) => void,
  warming: boolean,
) {
  const policy = policyFor(copies, playback.duration);
  const level = copies.findIndex((c) => c.id === playback.copy.id);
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

export function bindStream(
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
