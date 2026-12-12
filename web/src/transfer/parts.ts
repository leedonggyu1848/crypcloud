import { send } from "../api/http";
import { sha } from "../shared/binary";
export const CHUNK = 4194304;
export async function put(
  url: string,
  data: ArrayBuffer,
  type: string,
  signal: AbortSignal,
) {
  await send(url, {
    method: "PUT",
    headers: { "Content-Type": type, "X-SHA256": await sha(data) },
    body: data,
    signal,
  });
}
