import { checkpointSchema } from "../api/schemas";
import { uploadProgress } from "../api/generated/client";
import { ApiError } from "../api/http";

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
  const identity = [target, file.name, file.size, file.type];
  const hash = (data: unknown) =>
    sha(new TextEncoder().encode(JSON.stringify(data)).buffer);
  const base = prefix + "v2:" + (await hash(identity));
  return navigator.locks.request(base, { ifAvailable: true }, async (lock) => {
    if (!lock) throw Error("같은 파일이 다른 탭에서 전송 중입니다.");
    const candidates = Object.keys(localStorage).filter((k) =>
      k.startsWith(base + ":"),
    );
    for (const key of candidates) {
      const record = checkpointSchema.parse(
        JSON.parse(localStorage.getItem(key)!),
      );
      let chain = base;
      const n = record.attempted ?? 0;
      if (n > Math.ceil(file.size / chunk)) continue;
      for (let i = 0; i < n; i++) {
        signal.throwIfAborted();
        chain = await hash([
          chain,
          await sha(await file.slice(i * chunk, (i + 1) * chunk).arrayBuffer()),
        ]);
      }
      if (chain === record.fingerprint) return start(key);
    }
    // Old checkpoints used a whole-file digest as their storage key.
    if (
      Object.keys(localStorage).some(
        (k) => k.startsWith(prefix) && !k.startsWith(prefix + "v2:"),
      )
    ) {
      const hashes = [];
      for (let i = 0; i < file.size; i += chunk) {
        signal.throwIfAborted();
        hashes.push(await sha(await file.slice(i, i + chunk).arrayBuffer()));
      }
      const legacy = prefix + (await hash([...identity, hashes]));
      if (localStorage.getItem(legacy)) return start(legacy);
    }
    return start(base + ":" + crypto.randomUUID());
  });
}
