import { during } from "../api/failureStep";
import { checkpointSchema } from "../api/schemas";
import { uploadProgress } from "../api/generated/client";
import { activeAccount, ApiError } from "../api/http";

import { vaultPrefix } from "./checkpointKeys";
const ttl = 24 * 3600 * 1000;
export function prune(vault: string) {
  for (const name of Object.keys(localStorage)) {
    if (!name.startsWith(vaultPrefix(vault))) continue;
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

export async function recover(key: string, signal: AbortSignal, vault: string) {
  if (!activeAccount() || !key.startsWith(vaultPrefix(vault))) return undefined;
  const value = localStorage.getItem(key);
  if (!value) return undefined;
  const record = checkpointSchema.parse(JSON.parse(value));

  try {
    const status = await uploadProgress(record.version, { signal });
    return {
      ...record,
      entryId: status.entryId,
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
  target: readonly [string, ...unknown[]],
  signal: AbortSignal,
  chunk: number,
  sha: (data: ArrayBuffer) => Promise<string>,
  start: (key?: string) => Promise<string>,
) {
  const [vault] = target;
  if (file.size <= chunk || !navigator.locks || !activeAccount() || !vault)
    return start();
  prune(vault);
  const identity = [target, file.name, file.size, file.type];
  const hash = (data: unknown) =>
    sha(new TextEncoder().encode(JSON.stringify(data)).buffer);
  const base = vaultPrefix(vault) + (await hash(identity));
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
          await sha(
            await during("FILE_READ", () =>
              file.slice(i * chunk, (i + 1) * chunk).arrayBuffer(),
            ),
          ),
        ]);
      }
      if (chain === record.fingerprint) return start(key);
    }
    return start(base + ":" + crypto.randomUUID());
  });
}
