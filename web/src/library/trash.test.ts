import { data } from "./libraryFixture";
import { expect, test, vi } from "vitest";
import { changeTrash } from "./trash";
import { trashBatch } from "../api/generated/client";
const browse = vi.hoisted(() => vi.fn());
vi.mock("../api/generated/client", () => ({ browse, trashBatch: vi.fn() }));
const batch = Array.from({ length: 501 }, () => ({
  id: crypto.randomUUID(),
  revision: 1,
}));
test.each([true, false])(
  "retry only the last file after a second batch conflict, restore=%s",
  async (restore) => {
    const signal = new AbortController().signal;
    vi.mocked(trashBatch)
      .mockClear()
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(Error("conflict"));
    const last = {
      ...data.files[0]!,
      ...batch[500],
      revision: 2,
      trashed: restore ? "today" : null,
    };
    browse.mockResolvedValueOnce({ ...data, files: [last] });
    const result = await changeTrash(batch, restore, signal);
    const remaining = [{ id: last.id, revision: 2 }];
    expect(result).toEqual({ remaining, unknown: 0 });
    expect(trashBatch).toHaveBeenNthCalledWith(
      1,
      batch.slice(0, 500),
      { restore },
      { signal },
    );
    await changeTrash(result!.remaining, restore, signal);
    expect(trashBatch).toHaveBeenLastCalledWith(
      remaining,
      { restore },
      { signal },
    );
  },
);

test.each([true, false])(
  "cancel between groups after 500 commits, restore=%s",
  async (restore) => {
    const control = new AbortController();
    vi.mocked(trashBatch)
      .mockClear()
      .mockImplementationOnce(async () => control.abort());
    expect(await changeTrash(batch, restore, control.signal)).toEqual({
      remaining: batch.slice(500),
      unknown: 0,
    });
    expect(trashBatch).toHaveBeenCalledTimes(1);
  },
);

test.each([true, false])(
  "lost reply after commit is reconciled, restore=%s",
  async (restore) => {
    vi.mocked(trashBatch).mockRejectedValueOnce(TypeError("offline"));
    const last = {
      ...data.files[0]!,
      ...batch[500],
      trashed: restore ? null : "today",
    };
    browse.mockResolvedValueOnce({ ...data, files: [last] });
    expect(
      await changeTrash(
        batch.slice(500),
        restore,
        new AbortController().signal,
      ),
    ).toEqual({ remaining: [], unknown: 0 });
  },
);
