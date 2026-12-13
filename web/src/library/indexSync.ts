import { z } from "zod";
import { activeAccount } from "../api/http";
import { searchIndex } from "../api/generated/client";
import { snapshotSchema, type Item, type Library } from "../api/schemas";
import { appendFiles, StoreChanged } from "./pages";
import { MetadataConflict } from "../shared/highWater";

const delta = snapshotSchema
  .pick({ vaultId: true, files: true, folders: true })
  .extend({
    next: z.uuid().nullable(),
    boundary: z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(z.int().nonnegative()),
    removedFiles: z.array(z.uuid()),
    removedFolders: z.array(z.uuid()),
  });
export type IndexState = Pick<Library, "files" | "folders" | "vaultId"> & {
  boundary: number;
  account: string;
  directories: boolean;
};

type Scope = {
  account: string;
  vaultId: string | undefined;
  directories: boolean;
  signal: AbortSignal;
};
function sameScope(scope: Scope, previous: IndexState) {
  return (
    previous.account === scope.account &&
    scope.directories === previous.directories &&
    (!scope.vaultId || scope.vaultId === previous.vaultId)
  );
}
async function read(scope: Scope, since?: number, after?: string) {
  const { signal, account, directories } = scope;
  signal.throwIfAborted();
  const page = delta.parse(
    await searchIndex(
      { directories: directories || undefined, since, after },
      { signal },
    ),
  );
  signal.throwIfAborted();
  scope.vaultId ??= page.vaultId;
  if (scope.vaultId !== page.vaultId || account !== activeAccount())
    throw new StoreChanged("저장소가 변경되었습니다.");
  return page;
}

function buffers(base?: IndexState) {
  const files = new Map(base?.files.map((f) => [f.id, f]));
  const folders = new Map(base?.folders.map((f) => [f.id, f]));
  const received = new Map<string, Item>();
  return {
    merge(page: z.infer<typeof delta>) {
      if (!appendFiles(received, page.files)) throw new MetadataConflict();
      for (const id of page.removedFiles) files.delete(id);
      for (const id of page.removedFolders) folders.delete(id);
      for (const folder of page.folders) folders.set(folder.id, folder);
    },
    finish() {
      for (const [id, file] of received) files.set(id, file);
      return { files: [...files.values()], folders: [...folders.values()] };
    },
  };
}

function empty(page: z.infer<typeof delta>) {
  return (
    !page.next &&
    !page.files.length &&
    !page.folders.length &&
    !page.removedFiles.length &&
    !page.removedFolders.length
  );
}

async function scan(scope: Scope, base?: IndexState) {
  const seen = new Set<string>();
  const first = await read(scope, base?.boundary);
  if (base && empty(first))
    return { data: { ...base, boundary: first.boundary }, paged: false };
  const pending = buffers(base);
  let page = first;
  for (;;) {
    pending.merge(page);
    if (!page.next) break;
    if (seen.has(page.next)) throw Error("목록을 동기화할 수 없습니다.");
    seen.add(page.next);
    page = await read(scope, base?.boundary, page.next);
  }
  const data = {
    account: scope.account,
    vaultId: first.vaultId,
    directories: scope.directories,
    boundary: first.boundary,
    ...pending.finish(),
  };
  return { data, paged: seen.size > 0 };
}
// Advance only after all pages are verified. Never mutate the last good index.
export async function loadIndex(
  vaultId: string | undefined,
  signal: AbortSignal,
  previous?: IndexState,
): Promise<IndexState> {
  const scope: Scope = {
    vaultId,
    account: activeAccount(),
    directories: vaultId === undefined,
    signal,
  };
  const base = previous && sameScope(scope, previous) ? previous : undefined;
  const expected = vaultId ?? base?.vaultId;
  if (expected) scope.vaultId = expected;
  const first = await scan(scope, base);
  if (!first.paged) return first.data;
  // Replay changes committed behind the ID cursor during a long scan.
  const catchup = await scan(scope, first.data);
  if (catchup.paged) throw Error("목록이 변경되었습니다. 다시 동기화하세요.");
  return catchup.data;
}
