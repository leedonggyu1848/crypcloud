import { transfer } from "comlink";
import { z } from "zod";
import { describe, getPartUrl, renditions } from "../api/generated/client";
import { ApiError, send } from "../api/http";
import {
  MAX_PLAYBACK_PART_BYTES,
  MAX_PLAYBACK_PARTS,
  PLAYBACK_INIT_PARTS,
} from "../api/playbackLimits";
import { playbackSchema, type Item } from "../api/schemas";
import { sha } from "../shared/binary";
import { copyHeight, MAX_PLAYBACK_COPIES } from "../shared/playbackQuality";
import { keys } from "../vault/keys";
import { renditionSchema, renditionScopes } from "./renditions";

export type Copy = z.infer<typeof renditionSchema>;
export type TransferSample = {
  generation: number;
  id: string;
  index: number;
  bytes: number;
  elapsedMs: number;
};
export const MAX_PART_BYTES = MAX_PLAYBACK_PART_BYTES;
export const MAX_CACHE_BYTES = 32 * 1024 * 1024;
type Kind =
  | "auth"
  | "integrity"
  | "stale"
  | "limit"
  | "network"
  | "missing-copy"
  | "media"
  | "unsupported";
export class PlaybackError extends Error {
  readonly kind: Kind;
  readonly fatal: boolean;
  constructor(kind: Kind, cause?: unknown) {
    super("재생 사본을 불러올 수 없습니다.", { cause });
    this.kind = kind;
    this.fatal =
      kind !== "network" && kind !== "missing-copy" && kind !== "media";
  }
}

type Visibility = (signal: AbortSignal) => Promise<boolean>;
async function apiFailure(
  error: ApiError,
  signal: AbortSignal,
  visible?: Visibility,
): Promise<never> {
  if ([401, 403].includes(error.status)) throw new PlaybackError("auth", error);
  if (error.status === 404 && visible) {
    // A missing part is recoverable only after proving the copy was retired.
    const listed = await visible(signal);
    signal.throwIfAborted();
    throw new PlaybackError(listed ? "integrity" : "missing-copy", error);
  }
  if (error.status === 404) throw new PlaybackError("stale", error);
  if (error.status === 409) throw new PlaybackError("integrity", error);
  throw new PlaybackError("network", error);
}

export async function checked<T>(
  signal: AbortSignal,
  visible: Visibility | undefined,
  job: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  try {
    const value = await job();
    signal.throwIfAborted();
    return value;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof PlaybackError) throw error;
    if (error instanceof ApiError) return apiFailure(error, signal, visible);
    if (error instanceof TypeError) throw new PlaybackError("network", error);
    throw new PlaybackError("integrity", error);
  }
}

const listing = z
  .array(renditionSchema)
  .max(MAX_PLAYBACK_COPIES)
  .refine(
    (rows) =>
      new Set(rows.map((row) => row.id)).size === rows.length &&
      new Set(rows.map((row) => row.height)).size === rows.length,
  );

export function listRenditions(
  item: Item,
  signal: AbortSignal,
): Promise<Copy[]> {
  return checked(signal, undefined, async () =>
    listing.parse(await renditions(item.version, { signal })),
  );
}

const description = z.object({
  manifest: z.string().min(1).max(524288),
  digests: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(PLAYBACK_INIT_PARTS + 1)
    .max(MAX_PLAYBACK_PARTS),
});
const metadata = playbackSchema.extend({
  height: renditionSchema.shape.height.optional(),
});

async function authenticated<T>(job: () => Promise<T>) {
  try {
    return await job();
  } catch (error) {
    throw new PlaybackError("integrity", error);
  }
}

function bufferCapacity(current: number, length: number, expected: number) {
  return !current && Number.isSafeInteger(expected) && expected >= length
    ? expected
    : Math.min(MAX_PART_BYTES, Math.max(length, current * 2));
}

async function bounded(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) throw new PlaybackError("integrity");
  let bytes = new Uint8Array(0);
  let length = 0;
  try {
    const expected = Number(response.headers.get("Content-Length"));
    if (expected > MAX_PART_BYTES) throw new PlaybackError("limit");
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_PART_BYTES) throw new PlaybackError("limit");
      if (length > bytes.length) {
        const capacity = bufferCapacity(bytes.length, length, expected);
        const grown = new Uint8Array(capacity);
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(value, length - value.byteLength);
    }
    if (!length) throw new PlaybackError("integrity");
    return {
      end: performance.now(),
      bytes:
        length === bytes.length ? bytes.buffer : bytes.buffer.slice(0, length),
      length,
    };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function descriptor(
  item: Item,
  copy: Copy,
  signal: AbortSignal,
  visible: Visibility,
) {
  return checked(signal, visible, async () => {
    renditionSchema.parse(copy);
    const { manifest, digests } = description.parse(
      await describe(copy.id, { signal }),
    );
    const text =
      item.mode === "ENCRYPTED"
        ? await authenticated(() =>
            keys().open(
              renditionScopes({ source: item.version, ...copy }).manifest,
              manifest,
            ),
          )
        : manifest;
    const meta = metadata.parse(JSON.parse(text));
    if (
      meta.source !== item.version ||
      meta.id !== copy.id ||
      copyHeight(meta.height) !== copy.height ||
      meta.durations.length + PLAYBACK_INIT_PARTS !== digests.length
    )
      throw new PlaybackError("integrity");
    return { meta, digests };
  });
}

function segmentCache(signal: AbortSignal) {
  const cached = new Map<number, Blob>();
  let retained = 0;
  function clear() {
    cached.clear();
    retained = 0;
  }
  signal.addEventListener("abort", clear, { once: true });
  function retain(index: number, data: ArrayBuffer) {
    if (cached.has(index)) return;
    while (retained + data.byteLength > MAX_CACHE_BYTES) {
      const oldest = cached.keys().next().value;
      if (oldest === undefined) return;
      retained -= cached.get(oldest)!.size;
      cached.delete(oldest);
    }
    cached.set(index, new Blob([data]));
    retained += data.byteLength;
  }
  return {
    get: (index: number) => cached.get(index),
    retain,
    clear,
    get bytes() {
      return retained;
    },
  };
}
function buildTimeline(durations: number[]) {
  let duration = 0;
  const timeline = durations.map((seconds, i) => {
    const start = duration;
    duration += seconds;
    if (duration <= start || duration > Number.MAX_SAFE_INTEGER / 1e6)
      throw new PlaybackError("integrity");
    return { index: i + 1, start, duration: seconds };
  });
  return { timeline, duration };
}
export type Playback = Awaited<ReturnType<typeof loadRendition>>;

// The caller owns the lifetime signal. A request signal only cancels that read.
export async function loadRendition(
  item: Item,
  copy: Copy,
  signal: AbortSignal,
  options?: {
    generation: number;
    onTransfer: (sample: TransferSample) => void;
  },
  onListing?: (rows: Copy[]) => void,
) {
  const context = { source: item.version, id: copy.id, height: copy.height };
  const encrypted = item.mode === "ENCRYPTED";
  async function visible(request: AbortSignal) {
    const abort = AbortSignal.any([signal, request]);
    const rows = await listRenditions(item, abort);
    abort.throwIfAborted();
    const row = rows.find((r) => r.id === copy.id);
    if (row && (row.height !== copy.height || row.size !== copy.size))
      throw new PlaybackError("integrity");
    onListing?.(rows);
    return !!row;
  }
  const { meta, digests } = await descriptor(item, copy, signal, visible);
  const { duration, timeline } = buildTimeline(meta.durations);
  const cache = segmentCache(signal);
  function segment(index: number, request: AbortSignal, measurement = options) {
    const abort = AbortSignal.any([signal, request]);
    return checked(abort, visible, async () => {
      const expected = digests[index];
      if (!Number.isInteger(index) || !expected)
        throw new PlaybackError("integrity");
      const hit = cache.get(index);
      if (hit) {
        if (!(await visible(abort))) throw new PlaybackError("missing-copy");
        return hit.arrayBuffer();
      }
      const start = performance.now();
      const response = await send(getPartUrl(copy.id, index), {
        signal: abort,
      });
      const { end, bytes, length } = await bounded(response, abort);
      if ((await sha(bytes)) !== expected) throw new PlaybackError("integrity");
      abort.throwIfAborted();
      const data = encrypted
        ? await authenticated(() =>
            keys().part(
              "decrypt",
              context,
              meta.salt,
              index,
              transfer(bytes, [bytes]),
            ),
          )
        : bytes;
      abort.throwIfAborted();
      measurement?.onTransfer({
        generation: measurement.generation,
        id: copy.id,
        index,
        bytes: length,
        elapsedMs: end - start,
      });
      abort.throwIfAborted();
      cache.retain(index, data);
      return data;
    });
  }
  return {
    copy,
    duration,
    timeline,
    segment,
    visible,
    get cachedBytes() {
      return cache.bytes;
    },
    clear: cache.clear,
  };
}
