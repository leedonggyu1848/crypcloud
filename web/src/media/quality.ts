import type { Item } from "../api/schemas";
import { bindStream, measurements, type Active } from "./qualityTracking";
import {
  loadRendition,
  PlaybackError,
  type Copy,
  type Playback,
} from "./playback";
import type { StreamFactory } from "./stream";

const RETRY_COOLDOWN_MS = 4000;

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
      retryAt.set(copy.id, performance.now() + RETRY_COOLDOWN_MS);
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

function sameListing(current: Copy[], next: Copy[]) {
  return (
    next.length === current.length &&
    next.every((c, i) => c.id === current[i]?.id)
  );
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
    if (sameListing(this.copies, next)) return;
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
    const kind = error?.kind;
    if (kind === "missing-copy") this.remove(copy);
    else if (kind === "network") this.retry.failure(copy, error);
    // Native decode errors and untyped HLS failures disqualify this copy for the session.
    else this.failed.add(copy.id);
    this.active = undefined;
    if (kind === "missing-copy" && this.listed(this.pending))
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
    this.resumeAfterFailure(cause, action === "remove");
  }
  resumeAfterFailure(cause: PlaybackError | undefined, removed: boolean) {
    if (!this.active) return this.alternate(cause);
    if (!this.listed(this.active.copy))
      return this.recover(new PlaybackError("missing-copy"));
    if (this.preference !== "auto")
      this.preference = removed && this.wasAuto ? "auto" : this.active.copy.id;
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
  initial = "auto",
) {
  const session = new Session(file, rows, createStream, render);
  const selected = rows.find((copy) => copy.id === initial);
  if (selected) {
    session.preference = initial;
    session.prepare(selected);
  } else session.alternate();
  return session.stop;
}
