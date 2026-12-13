import { moveFiles } from "../../../api/generated/client";
import { ApiError } from "../../../api/http";
import type { Item } from "../../../api/schemas";

export async function moveSelection(
  batch: Pick<Item, "id" | "revision">[],
  folderId: string,
  signal: AbortSignal,
) {
  const failures = new Map<string, string>();
  for (let i = 0; i < batch.length; i += 500) {
    const group = batch
      .slice(i, i + 500)
      .map(({ id, revision }) => ({ id, revision }));
    try {
      signal.throwIfAborted();
      const stale = await moveFiles(
        group,
        { folderId: folderId || undefined },
        { signal },
      );
      for (const id of stale) failures.set(id, "파일 변경 또는 삭제");
    } catch (error) {
      // A lost response may follow a commit. Never retry with a newer revision automatically.
      const missing = error instanceof ApiError && error.status === 404;
      for (const file of batch.slice(i))
        failures.set(
          file.id,
          missing ? "대상 폴더 없음" : "이동 중단 · 확인 필요",
        );
      break;
    }
  }
  return failures;
}
