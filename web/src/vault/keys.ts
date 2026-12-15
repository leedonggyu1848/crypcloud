import { failed } from "../api/diagnostics";
import { wrap } from "comlink";
import type { KeyWorker } from "./crypto.worker";
import * as api from "../api/generated/client";
import type { Library } from "../api/schemas";
import { download, sha } from "../shared/binary";
let instance: Worker | undefined;
let remote: ReturnType<typeof wrap<KeyWorker>> | undefined;
export function keys() {
  if (!remote) {
    try {
      instance = new Worker(new URL("./crypto.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch (error) {
      failed(error, "CRYPTO_WORKER");
      throw error;
    }
    instance.addEventListener("error", (event) => {
      event.preventDefault();
      if (event.currentTarget === instance)
        failed(event.error, "CRYPTO_WORKER");
    });
    remote = wrap<KeyWorker>(instance);
  }
  return remote;
}
export function lock() {
  instance?.terminate();
  instance = undefined;
  remote = undefined;
}
export async function keyFile(id: string, password: string) {
  const text = await keys().generate(id, password);
  download(new Blob([text]), "crypcloud-" + id + ".key");
  return sha(new TextEncoder().encode(text).buffer);
}
export async function unlock(
  data: Library,
  file: File,
  created: string,
  password: string,
  signal: AbortSignal,
) {
  if (file.size > 2048) throw Error("올바른 키 파일을 선택하세요.");
  const text = await sha(await file.arrayBuffer());
  if (!data.keyCheck && (!created || text !== created))
    throw Error("방금 저장한 키 파일을 다시 선택하세요.");
  signal.throwIfAborted();
  const worker = keys();
  const value = await worker.unlock(
    file,
    data.vaultId,
    data.keyCheck ?? undefined,
    password,
  );
  function discard() {
    if (remote === worker) lock();
  }
  if (!data.keyCheck)
    try {
      await api.register({ value }, { signal });
    } catch (e) {
      discard();
      throw e;
    }
  return discard;
}
