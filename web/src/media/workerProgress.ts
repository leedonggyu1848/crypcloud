// Use one-way messages. A synchronous Wasm call cannot service RPC replies.
let last = -1000;
export function encoded(seconds: number) {
  const now = performance.now();
  if (now - last < 300) return;
  last = now;
  if (typeof document === "undefined" && typeof self !== "undefined")
    self.postMessage({ type: "copy-time", seconds }, { transfer: [] });
}
