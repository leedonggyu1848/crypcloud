/// <reference types="@types/wicg-file-system-access" />
const table = "locations";

function connect() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("crypcloud-key-locations", 1);
    open.addEventListener("upgradeneeded", () =>
      open.result.createObjectStore(table),
    );
    open.addEventListener("error", () => reject(open.error));
    open.addEventListener("success", () => resolve(open.result));
  });
}

async function transaction(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest,
) {
  const db = await connect();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(table, mode);
      const request = action(tx.objectStore(table));
      tx.addEventListener("complete", () => resolve(request.result));
      tx.addEventListener("abort", () => reject(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function loadLocation(account: string, vault: string) {
  const value = await transaction("readonly", (store) =>
    store.get([account, vault]),
  );
  return value instanceof FileSystemFileHandle ? value : undefined;
}

const channel =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("crypcloud-key-locations");

export function watchLocation(
  account: string,
  vault: string,
  changed: (forgotten: boolean) => void,
) {
  function receive({ data }: MessageEvent) {
    if (data?.account === account && data.vault === vault)
      changed(data.forgotten === true);
  }
  channel?.addEventListener("message", receive);
  return () => channel?.removeEventListener("message", receive);
}

type Change =
  | { save: FileSystemFileHandle; signal: AbortSignal }
  | { remove?: FileSystemFileHandle };

export function updateLocation(account: string, vault: string, change: Change) {
  const write = () => commitLocation(account, vault, change);
  return navigator.locks
    ? navigator.locks.request(
        "crypcloud:key-location:" + JSON.stringify([account, vault]),
        write,
      )
    : write();
}

async function commitLocation(account: string, vault: string, change: Change) {
  // A different tab can replace a stale file while the worker verifies it.
  if ("remove" in change && change.remove) {
    const current = await loadLocation(account, vault);
    if (!current || !(await change.remove.isSameEntry(current))) return false;
  }
  await transaction("readwrite", (store) => {
    if ("save" in change) {
      change.signal.throwIfAborted();
      return store.put(change.save, [account, vault]);
    }
    return store.delete([account, vault]);
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel only accepts a message.
  channel?.postMessage({ account, vault, forgotten: !("save" in change) });
  return true;
}

// Prompt for read permission only from a click, never on page load.
export async function readKeyFile(
  handle: Pick<
    FileSystemFileHandle,
    "getFile" | "queryPermission" | "requestPermission"
  >,
) {
  try {
    const access = await handle.queryPermission({ mode: "read" });
    if (
      access === "granted" ||
      (access === "prompt" &&
        (await handle.requestPermission({ mode: "read" })) === "granted")
    )
      return await handle.getFile();
  } catch {
    throw Error("키 파일을 열 수 없습니다. 파일을 다시 선택하세요.");
  }
  throw Error("키 파일을 읽을 권한이 없습니다. 파일을 다시 선택하세요.");
}

export async function pickLocation() {
  try {
    const [handle] = await window.showOpenFilePicker({ multiple: false });
    if (handle) return handle;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
  }
  throw Error("위치를 기억할 수 없습니다. 일반 파일 선택을 이용하세요.");
}
