import { expect, test, vi } from "vitest";
import { download } from "./binary";

test("downloads allow a delayed save and release the previous blob on the next save", async () => {
  vi.useFakeTimers();
  const link = { href: "", click: vi.fn() };
  vi.stubGlobal("document", { createElement: () => link });
  try {
    download(new Blob(["first"]), "first.txt");
    const first = link.href;
    vi.advanceTimersByTime(3000);
    expect(await (await fetch(first)).text()).toBe("first");

    download(new Blob(["second"]), "second.txt");
    await expect(fetch(first)).rejects.toThrow();
    vi.advanceTimersByTime(27000);
    expect(await (await fetch(link.href)).text()).toBe("second");
    vi.advanceTimersByTime(3000);
    await expect(fetch(link.href)).rejects.toThrow();
  } finally {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
