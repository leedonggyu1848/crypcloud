import { checkpointSchema } from "./schemas";
import { uploadProgress } from "./generated/client";
import { ApiError } from "./http";

export type RangeKey = { first: number; salt: string };
export interface Checkpoint {
  version: string;
  keys: RangeKey[];
  time: number;
}
const prefix = "crypcloud:pending:";
const ttl = 24 * 3600 * 1000;

export function prune() {
  for (const name of Object.keys(localStorage)) {
    if (!name.startsWith(prefix)) continue;
    try {
      if (
        Date.now() -
          checkpointSchema.parse(JSON.parse(localStorage.getItem(name)!)).time <
        ttl
      )
        continue;
    } catch {
      /* corrupt record */
    }
    localStorage.removeItem(name);
  }
}

export async function recover(key: string, signal: AbortSignal) {
  const value = localStorage.getItem(key);
  if (!value) return undefined;
  const record = checkpointSchema.parse(JSON.parse(value));

  try {
    const status = await uploadProgress(record.version, { signal });
    return {
      ...record,
      completed: status.completed!,
      published: status.published,
    };
  } catch (error) {
    if (!(error instanceof ApiError) || ![409, 404].includes(error.status))
      throw error;
    localStorage.removeItem(key);
    return undefined;
  }
}

export async function withCheckpoint(
  file: File,
  target: unknown,
  signal: AbortSignal,
  chunk: number,
  sha: (data: ArrayBuffer) => Promise<string>,
  start: (key?: string) => Promise<string>,
) {
  if (file.size <= chunk || !navigator.locks) return start();
  prune();
  // Match the entire file, destination and protection mode before reusing any completed prefix.
  const hashes = [];
  for (let offset = 0; offset < file.size; offset += chunk) {
    signal.throwIfAborted();
    hashes.push(
      await sha(await file.slice(offset, offset + chunk).arrayBuffer()),
    );
  }
  const key =
    prefix +
    (await sha(
      new TextEncoder().encode(
        JSON.stringify([target, file.name, file.size, file.type, hashes]),
      ).buffer,
    ));
  return navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock) throw Error("같은 파일이 다른 탭에서 전송 중입니다.");
    return start(key);
  });
}
