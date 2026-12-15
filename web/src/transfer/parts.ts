import { during, mark } from "../api/failureStep";
import { transfer } from "comlink";
import { getPartUrl } from "../api/generated/client";
import type { Item } from "../api/schemas";
import { keys } from "../vault/keys";
import { send } from "../api/http";
import { sha } from "../shared/binary";
export const CHUNK = 4194304;
export async function put(
  url: string,
  data: ArrayBuffer | Blob,
  type: string,
  signal: AbortSignal,
  digest?: string,
) {
  await send(url, {
    method: "PUT",
    headers: {
      "Content-Type": type,
      "X-SHA256":
        digest ??
        (await sha(data instanceof Blob ? await data.arrayBuffer() : data)),
    },
    body: data,
    signal,
  });
}

interface PartSource {
  version: string;
  mode: Item["mode"];
  salt: string;
  digests: readonly string[];
}

export async function readPart(
  { version, mode, salt, digests }: PartSource,
  index: number,
  signal: AbortSignal,
) {
  const expected = digests[index];
  if (!expected) throw mark(Error("파일 조각 검증 정보 없음"), "VERIFY_PART");
  const data = await during("DOWNLOAD", async () =>
    (await send(getPartUrl(version, index), { signal })).arrayBuffer(),
  );
  if ((await sha(data)) !== expected) {
    throw mark(Error("파일 조각 검증 실패"), "VERIFY_PART");
  }
  signal.throwIfAborted();
  return mode === "PLAIN"
    ? data
    : during("DECRYPT", () =>
        keys().part("decrypt", version, salt, index, transfer(data, [data])),
      );
}
