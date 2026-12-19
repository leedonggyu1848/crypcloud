import { confirmAction } from "../../shared/decisionStore";
import { ApiError } from "../../api/http";
import { MetadataConflict } from "../../shared/highWater";
import { TEXT_LIMIT } from "../../transfer/restore";
import { loadIndex } from "../indexSync";
import type { View } from "../library";
import { nameKey } from "../names";
import { observeLibrary } from "../observations";
import type { WorkspaceState } from "../useWorkspace";
import { encodeText, type TextSource } from "./encoding";

export type SaveState = Pick<
  WorkspaceState,
  "guard" | "enqueue" | "opened" | "account" | "data"
>;
export type Conflict = { latest?: View };

export async function editedFile(
  name: string,
  mime: string,
  source: TextSource,
  draft: string,
) {
  if (!name.trim() || /[\\/]/.test(name))
    throw Error("파일 이름을 확인하세요.");
  if (draft.length > TEXT_LIMIT)
    throw Error("편집 가능한 최대 크기를 초과했습니다.");
  let bytes = encodeText(source, draft);
  if (!bytes) {
    if (
      !(await confirmAction(
        "CP949로 표현할 수 없는 글자가 있습니다. UTF-8로 바꿔 저장할까요?",
      ))
    )
      return undefined;
    bytes = encodeText(source, draft, true)!;
  }
  if (bytes.length > TEXT_LIMIT)
    throw Error("편집 가능한 최대 크기를 초과했습니다.");
  return new File([bytes], name, { type: mime });
}

async function latestVersion(
  state: SaveState,
  vaultId: string,
  id: string,
  signal: AbortSignal,
) {
  const index = await loadIndex(vaultId, signal);
  const candidate = index.files.find((file) => file.id === id && !file.trashed);
  if (!candidate || (candidate.mode === "ENCRYPTED" && !state.opened))
    return undefined;
  const { names, files } = await observeLibrary(
    { account: state.account, vaultId, opened: state.opened },
    { vaultId, files: [candidate] },
    signal,
  );
  const file = files[0]!;
  return { ...file, display: names.get(nameKey(file)) ?? file.name };
}

export async function save(
  state: SaveState,
  base: View,
  file: File,
  signal: AbortSignal,
  asNew: boolean,
): Promise<Conflict | undefined> {
  if (!state.data) throw Error("목록 갱신 후 다시 시도하세요.");
  const { vaultId } = state.data;
  try {
    await new Promise<void>((resolve, reject) =>
      state.enqueue({
        uploads: [
          { file, secure: base.mode === "ENCRYPTED", status: "pending" },
        ],
        folder: base.folderId ?? "",
        protectFolders: false,
        vaultId,
        item: asNew ? undefined : base,
        guard: state.guard,
        editor: {
          signal,
          finish: (error) => (error ? reject(error) : resolve()),
        },
      }),
    );
    return undefined;
  } catch (error) {
    if (asNew || !isConflict(error)) throw error;
    const latest = await latestVersion(state, vaultId, base.id, signal);
    if (latest?.revision === base.revision && latest.version === base.version)
      throw error;
    return { latest };
  }
}
function isConflict(error: unknown) {
  return (
    error instanceof MetadataConflict ||
    (error instanceof ApiError && [409, 404].includes(error.status))
  );
}
