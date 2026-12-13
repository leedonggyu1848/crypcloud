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
  error?: PlaybackError;
  copies: readonly Copy[];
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
      if (error.kind === "missing-copy") return "remove";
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

function sorted(rows: Copy[], previous: Copy[] = []) {
  for (const copy of rows) {
    const known = previous.find((c) => c.id === copy.id);
    if (known && (known.size !== copy.size || known.height !== copy.height))
      throw new PlaybackError("integrity");
  }
  return rows.toSorted((a, b) => a.size - b.size || a.height - b.height);
}

class Session {
  readonly file: Item;
  readonly createStream: StreamFactory;
  readonly render: (view: View) => void;
  readonly failed = new Set<string>();
  readonly retry = retryPolicy();
  copies: Copy[];
  temporary?: Copy;
  preference = "auto";
  private wasAuto = true;
  active?: Active;
  pending?: Copy;
  request?: AbortController;

  constructor(
    file: Item,
    rows: Copy[],
    createStream: StreamFactory,
    render: (view: View) => void,
  ) {
    this.file = file;
    this.copies = sorted(rows);
    this.createStream = createStream;
    this.render = render;
  }
  publish(error?: PlaybackError) {
    const { active, pending, preference, temporary, choose, copies } = this;
    this.render({
      error,
      active,
      pending,
      preference,
      temporary,
      choose,
      copies,
      failed: new Set(this.failed),
    });
  }
  stop = () => {
    this.retry.cancel();
    this.request?.abort();
    this.active?.stop();
    this.active = undefined;
    this.pending = undefined;
  };
  fatal(error?: PlaybackError) {
    this.stop();
    this.publish(error);
  }
  choose = (id: string) => {
    if (!this.active) return;
    const candidate = this.copies.find((c) => c.id === id);
    if (id !== "auto" && (!candidate || this.failed.has(id))) return;
    if (!this.pending || this.preference === "auto")
      this.wasAuto = this.preference === "auto";
    this.preference = id;
    this.request?.abort();
    this.pending = undefined;
    this.active.resetTracking();
    if (candidate && candidate.id !== this.active.copy.id)
      this.prepare(candidate);
    else this.publish();
  };

  // Visibility checks also run for cache hits. Identical listings must not
  // restart the stream, reset promotion history or cancel a pending switch.
  refresh(rows: Copy[]) {
    const next = sorted(rows, this.copies);
    if (
      next.length === this.copies.length &&
      next.every((c, i) => c.id === this.copies[i]?.id)
    )
      return;
    this.copies = next;
    if (!this.listed(this.temporary)) this.temporary = undefined;
    // A 404 recheck reports the listing before classifying the failed read.
    // Wait for that error before replacing a missing active stream.
    if (!this.active || !this.listed(this.active.copy)) return;
    if (this.pending && !this.listed(this.pending)) {
      this.request?.abort();
      this.pending = undefined;
      if (this.preference !== "auto")
        this.preference = this.wasAuto ? "auto" : this.active.copy.id;
    }
    this.active.resetTracking();
    this.publish();
  }
  listed(copy?: Copy) {
    return this.copies.some((c) => c.id === copy?.id);
  }
  activate(playback: Playback, controller: AbortController) {
    const next = bindStream(
      playback,
      this.createStream,
      controller,
      (warming) =>
        measurements(
          this.copies.filter((c) => !this.failed.has(c.id)),
          playback,
          (copy) => {
            if (this.retry.ready(copy)) this.prepare(copy);
            else this.active?.resetTracking();
          },
          warming,
        ),
      () => this.preference === "auto" && !this.pending,
      () => {
        if (this.pending && this.preference === "auto") {
          this.request?.abort();
          this.pending = undefined;
          this.publish();
        }
      },
      (error) => this.recover(error),
    );
    this.active?.stop();
    this.active = next;
    this.retry.attached(playback.copy);
    if (this.temporary?.id === playback.copy.id) this.temporary = undefined;
    this.request = undefined;
    this.pending = undefined;
    this.publish();
  }
  remove(copy: Copy) {
    this.copies = this.copies.filter((c) => c.id !== copy.id);
  }
  recover(error?: PlaybackError) {
    if (!this.active || error?.fatal) return this.fatal(error);
    this.active.stop();
    const { copy } = this.active;
    if (error?.kind === "missing-copy") this.remove(copy);
    else if (error?.kind === "network") this.retry.failure(copy, error);
    // Native decode errors and untyped HLS failures disqualify this copy for the session.
    else this.failed.add(copy.id);
    this.active = undefined;
    if (error?.kind === "missing-copy" && this.listed(this.pending))
      return this.publish();
    this.request?.abort();
    this.alternate(error);
  }
  alternate(error?: PlaybackError) {
    const next = this.retry.alternate(this.copies, this.failed);
    if (!next) return this.fatal(error);
    if (this.preference !== "auto") this.preference = next.id;
    this.prepare(next);
  }
  unavailable(copy: Copy, error: unknown) {
    this.request = undefined;
    this.pending = undefined;
    const action = this.retry.failure(
      copy,
      error,
      this.active ? undefined : () => this.prepare(copy),
    );
    const cause = error instanceof PlaybackError ? error : undefined;
    if (action === "stop") return this.fatal(cause);
    if (action === "retry") return;
    if (action === "remove") this.remove(copy);
    else this.temporary = copy;
    if (!this.active) return this.alternate(cause);
    if (!this.listed(this.active.copy))
      return this.recover(new PlaybackError("missing-copy"));
    if (this.preference !== "auto")
      this.preference =
        action === "remove" && this.wasAuto ? "auto" : this.active.copy.id;
    this.active.resetTracking();
    this.publish();
  }
  prepare(copy: Copy) {
    const controller = new AbortController();
    this.request = controller;
    this.pending = copy;
    this.publish();
    void this.open(copy, controller);
  }
  async open(copy: Copy, controller: AbortController) {
    const { signal } = controller;
    try {
      const playback = await loadRendition(
        this.file,
        copy,
        signal,
        undefined,
        (rows) => {
          if (!signal.aborted) this.refresh(rows);
        },
      );
      await playback.segment(0, signal);
      signal.throwIfAborted();
      this.activate(playback, controller);
    } catch (error) {
      if (signal.aborted) return;
      controller.abort();
      this.unavailable(copy, error);
    }
  }
}

export function qualitySession(
  file: Item,
  rows: Copy[],
  createStream: StreamFactory,
  render: (view: View) => void,
) {
  const session = new Session(file, rows, createStream, render);
  session.alternate();
  return session.stop;
}
