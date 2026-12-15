import { expect, test, vi } from "vitest";
import { runStream, StreamFailure } from "./streamCopy";

vi.mock("./checkFragment", () => ({ checkFragments: () => vi.fn() }));
vi.mock("comlink", () => ({ transfer: (port: MessagePort) => port }));

test("watchdog excludes slow encrypted reads and stops a stuck codec", async () => {
  vi.useFakeTimers();
  const port = new EventTarget();
  vi.stubGlobal(
    "MessageChannel",
    class {
      port1 = Object.assign(port, { close: vi.fn(), start: vi.fn() });
      port2 = port;
    },
  );
  const failure = new AbortController();
  const read = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60000));
    return new ArrayBuffer(1);
  });
  const stream = vi.fn(async () => {
    port.dispatchEvent(new MessageEvent("message", { data: null }));
    port.dispatchEvent(
      new MessageEvent("message", {
        data: { kind: "read", start: 0, length: 1 },
      }),
    );
    await new Promise((resolve) =>
      failure.signal.addEventListener("abort", resolve, { once: true }),
    );
    return [];
  });
  try {
    const result = runStream(
      { stream },
      null,
      { size: 1, read },
      {
        sourceHeight: 360,
        codecs: "avc",
        bytes: 1,
        duration: 4,
        audio: false,
        profile: { maxHeight: 360, bitrate: 1 },
      },
      2,
      vi.fn(),
      failure,
    );
    const rejected = expect(result).rejects.toBeInstanceOf(StreamFailure);
    await vi.dynamicImportSettled();
    expect(read).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60000);
    expect(failure.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(45000);
    await rejected;
  } finally {
    vi.useRealTimers();
  }
});
