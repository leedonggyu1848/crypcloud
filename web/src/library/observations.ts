import { activeAccount } from "../api/http";
import type { Item, Library } from "../api/schemas";
import { sha } from "../shared/binary";
import { highWater, MetadataConflict } from "../shared/highWater";
import { openInfo } from "../vault/original";
import { openNames } from "./names";

export type Scope = { account: string; vaultId: string; opened: boolean };

async function stamp(file: Item) {
  const { id, revision, version, metadataId, metadataRevision } = file;
  return {
    id,
    revision,
    version,
    display: metadataId
      ? { id: metadataId, revision: metadataRevision! }
      : null,
    envelope:
      file.mode === "ENCRYPTED"
        ? await sha(new TextEncoder().encode(file.name).buffer)
        : null,
  };
}

async function compare(
  scope: Scope,
  files: Item[],
  action: "observe" | "requireCurrent",
  signal: AbortSignal,
) {
  const { account, vaultId, opened } = scope;
  const locked = (file: Item) => !opened && file.mode === "ENCRYPTED";
  async function apply(rows: Item[], mode: Parameters<typeof highWater>[0]) {
    if (!rows.length) return;
    signal.throwIfAborted();
    const items = await Promise.all(rows.map(stamp));
    if (account !== activeAccount()) throw new MetadataConflict();
    await highWater(mode, { account, vaultId, items }, signal);
  }
  // Locked files retain existing keyless actions, but cannot advance trust.
  if (!opened) await apply(files.filter(locked), "check");
  await apply(opened ? files : files.filter((file) => !locked(file)), action);
  signal.throwIfAborted();
  if (account !== activeAccount()) throw new MetadataConflict();
}

export async function observeLibrary(
  scope: Scope,
  data: Pick<Library, "vaultId" | "files">,
  signal: AbortSignal,
  previous?: {
    data: Pick<Library, "vaultId" | "files">;
    names: Map<string, string>;
    files: Item[];
  },
) {
  if (scope.vaultId !== data.vaultId) throw new MetadataConflict();
  const result = scope.opened
    ? await openNames(data.files, () => !signal.aborted, previous?.names)
    : { names: new Map<string, string>(), failed: new Set<string>() };
  signal.throwIfAborted();
  if (!result || result.failed.size)
    throw Error(
      "파일명 인증 실패로 변경을 중지했습니다. 목록을 새로 고치세요.",
    );
  // Appending a page retains earlier row objects. A network refetch always
  // supplies new objects, even for equal JSON (structuralSharing is off).
  const received = data.files.filter(
    (file, i) => file !== previous?.data.files[i],
  );
  const files: Item[] = data.files.slice();
  if (scope.opened) {
    // useResolved limits previous to this account, vault and unlocked session.
    const byVersion = new Map(
      previous?.files.map((file) => [file.version, file]),
    );
    for (let i = 0; i < files.length; i += 32) {
      signal.throwIfAborted();
      await Promise.all(
        files.slice(i, i + 32).map(async (file, j) => {
          if (file.mode !== "ENCRYPTED" || file.sealedInfo == null) return;
          if (file === previous?.data.files[i + j]) {
            files[i + j] = previous.files[i + j]!;
            return;
          }
          const cached = byVersion.get(file.version);
          const info =
            cached?.sealedInfo === file.sealedInfo &&
            cached.storedSize === file.size
              ? { size: cached.size, mime: cached.mime }
              : await openInfo(file.version, file.size, file.sealedInfo);
          files[i + j] = { ...file, storedSize: file.size, ...info };
        }),
      );
    }
  }
  await compare(scope, received, "observe", signal);
  return { ...result, files };
}

export function requireFiles(scope: Scope, files: Item[], signal: AbortSignal) {
  return compare(scope, files, "requireCurrent", signal);
}
