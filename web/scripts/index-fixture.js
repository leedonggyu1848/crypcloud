import { createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { useWorkspace } from "../src/library/useWorkspace";
import { setCsrf } from "../src/api/http";
import { keys } from "../src/vault/keys";

function assert(ok, message) {
  if (!ok) throw Error(message);
}
async function until(ready) {
  const start = performance.now();
  while (!ready()) {
    if (performance.now() - start > 30000) throw Error("Timeout: " + ready);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
function heap() {
  window.gc();
  return Number(performance.memory.usedJSHeapSize);
}
const vaultId = crypto.randomUUID();
const folders = Array.from({ length: 100 }, (_, i) => ({
  id: crypto.randomUUID(),
  parentId: null,
  revision: 0,
  trashed: false,
  name: "group-" + i,
}));
const files = Array.from({ length: 20000 }, (_, i) => ({
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  folderId: i === 1 ? null : folders[i % 100].id,
  name: "row-" + ((i * 7919) % 20000),
  revision: 0,
  mode: i % 10 ? "PLAIN" : "ENCRYPTED",
  size: 1,
  mime: "text/plain",
  thumbnail: false,
  modified: new Date(1800000000000 - i).toISOString(),
  trashed: null,
  playback: null,
  favorite: false,
}));
const offsets = new Map(files.map((f, i) => [f.id, i + 1]));
function browse(url) {
  if (url === "/api/directories") return Response.json(folders);
  const params = new URL(url, location.origin).searchParams;
  assert(
    [...params.keys()].every((k) => ["before", "after", "trash"].includes(k)),
    "Unexpected request",
  );
  const start = offsets.get(params.get("after")) ?? 0;
  const rows = params.has("trash")
    ? [files[1]]
    : files.slice(start, start + 200);
  return Response.json({
    vaultId,
    keyCheck: null,
    used: 0,
    limit: 30000,
    folders: start ? [] : folders,
    files: rows,
  });
}
async function seed(key) {
  await keys().unlock(new File([key], "test"), vaultId, undefined, "");
  for (const file of files) {
    if (file.mode === "ENCRYPTED")
      file.name = await keys().seal("name", "secret-" + file.name);
  }
}
export async function check() {
  const key = await keys().generate(vaultId, "");
  await seed(key);
  const mock = installMock();
  setCsrf("", "first");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  /** @type {import("../src/library/useWorkspace").WorkspaceState} */
  let state;
  function Workspace() {
    state = useWorkspace(async () => {});
    return null;
  }
  const root = createRoot(document.getElementById("root"));
  root.render(
    createElement(QueryClientProvider, { client }, createElement(Workspace)),
  );
  await until(() => state?.data);
  state.setOpened(true);
  await until(() => state.opened);
  await checkInitialFailure(() => state, mock);
  const base = heap();
  const start = performance.now();
  state.requestIndex(true);
  await until(() => state.index.status === "complete");
  const buildMs = performance.now() - start;
  const bytes = heap() - base;
  assert(state.items.length === 1, "Background index replaced folder rows");
  assert(state.index.files.size === files.length, "Incomplete snapshot");
  assert(state.index.search("secret-").items.length === 2000, "Decryption");
  assert(
    !JSON.stringify(
      client.getQueryData(["name-index", "first", vaultId]),
    ).includes("secret-"),
    "Leaked to query cache",
  );
  const medianSearchSortMs = measureSearch(state.index);
  await checkRefresh(() => state, mock);
  await checkMutations(() => state);
  await checkCleanup(() => state, client, key, mock);
  root.unmount();
  await until(() => !client.getQueryData(["name-index", "second", vaultId]));
  client.clear();
  return { buildMs, bytes, medianSearchSortMs };
}
/** @typedef {()=>import("../src/library/useWorkspace").WorkspaceState} ReadWorkspace */
/** @param {ReadWorkspace} read */
async function checkMutations(read) {
  const file = files.at(-1);
  const mutate = async (change) => {
    const old = read().index;
    await read().run(async () => {
      change();
    });
    await until(
      () =>
        read().index.status === "complete" &&
        !read().index.refreshing &&
        read().index.files !== old.files,
    );
  };
  await mutate(() =>
    Object.assign(folders[1], { name: "changed", parentId: folders[0].id }),
  );
  assert(
    read().index.search("changed").dirs[0].parentId === folders[0].id,
    "Folder rename and move",
  );
  const lookup = () => read().index.files.get(file.id);
  const version = crypto.randomUUID();
  await mutate(() =>
    Object.assign(file, { name: "renamed", folderId: null, version }),
  );
  assert(
    lookup().version === version &&
      lookup().folderId === null &&
      read().index.search("renamed").items.length === 1,
    "Replace/move",
  );
  await mutate(() => {
    file.trashed = file.modified;
  });
  assert(
    !read().index.search("renamed").items.length &&
      read().index.search("renamed", false, true).items.length === 1,
    "Trash",
  );
  await mutate(() => {
    file.trashed = null;
  });
  assert(read().index.search("renamed").items.length === 1, "Restore");
  await mutate(() => files.pop());
  assert(!lookup(), "Deletion");
}
/**
 * @param {ReadWorkspace} read
 * @param {QueryClient} client
 * @param {string} key
 * @param {ReturnType<typeof installMock>} mock
 */
async function checkCleanup(read, client, key, mock) {
  const cacheKey = ["name-index", "first", vaultId];
  read().requestIndex(false);
  await until(
    () => read().index.status === "idle" && !client.getQueryData(cacheKey),
  );
  assert(read().opened, "Leaving index locked local browse");
  read().requestIndex(true);
  await until(() => read().index.status === "complete");
  const gate = mock.pause();
  await read().refetch();
  await until(() => read().index.refreshing);
  read().setOpened(false);
  await until(
    () => !read().opened && read().index.status === "idle" && read().data,
  );
  await until(() => gate.signal?.aborted && !client.getQueryData(cacheKey));
  gate.release();
  read().requestIndex(true);
  await until(() => read().index.status === "complete");
  assert(!read().index.search("secret-").items.length, "Lock");
  await keys().unlock(new File([key], "test"), vaultId, undefined, "");
  read().setOpened(true);
  await until(() => read().opened && read().index.status === "complete");
  assert(read().index.search("secret-").items.length === 2000, "Reopen");
  mock.wrongStore = true;
  await read().refetch();
  await until(
    () =>
      read().index.status === "idle" &&
      !read().opened &&
      !client.getQueryData(cacheKey),
  );
  assert(
    !read().error && read().items.length === 1,
    "Store mismatch broke browse",
  );
  mock.wrongStore = false;
  await keys().unlock(new File([key], "test"), vaultId, undefined, "");
  read().setOpened(true);
  read().requestIndex(true);
  await until(() => read().opened && read().index.status === "complete");
  setCsrf("", "second");
  read().query("force render");
  await until(() => read().index.status === "idle" && read().data);
  read().requestIndex(true);
  await until(() => read().index.status === "complete");
  assert(
    read().index.account === "second" &&
      !read().opened &&
      !read().index.search("secret-").items.length,
    "Account",
  );
  await keys().unlock(new File([key], "test"), vaultId, undefined, "");
  read().setOpened(true);
  await until(() => read().opened && read().index.status === "complete");
  assert(
    read().index.search("secret-").items.length === 2000,
    "Before session reset",
  );
  window.dispatchEvent(new Event("session-reset"));
  await until(() => !read().opened && read().index.status === "idle");
  await until(() => !client.getQueryData(["name-index", "second", vaultId]));
  read().requestIndex(true);
  await until(() => read().index.status === "complete");
  assert(!read().index.search("secret-").items.length, "Session reset");
}
function measureSearch(index) {
  const times = Array.from({ length: 11 }, () => {
    const now = performance.now();
    assert(index.search("row-").items.length === 20000, "Search");
    return performance.now() - now;
  });
  return Number(times.toSorted((a, b) => a - b)[5]);
}

function installMock() {
  const original = window.fetch;
  /** @type {{wait: Promise<unknown>, release: (result?: string)=>void, signal: AbortSignal | null} | undefined} */
  let gate;
  const mock = {
    requests: 0,
    wrongStore: false,
    pause() {
      let release;
      const wait = new Promise((resolve) => {
        release = resolve;
      });
      gate = { wait, release, signal: null };
      return gate;
    },
  };
  window.fetch = async (url, options) => {
    if (typeof url !== "string" || !url.startsWith("/api/"))
      return original(url, options);
    if (url.startsWith("/api/library") && !url.includes("trash=")) {
      mock.requests++;
      if (gate) {
        const pending = gate;
        gate = undefined;
        pending.signal = options.signal;
        if ((await pending.wait) === "fail")
          return new Response(null, { status: 500 });
      }
      if (mock.wrongStore)
        return Response.json({
          ...(await browse(url).json()),
          vaultId: crypto.randomUUID(),
        });
    }
    return browse(url);
  };
  return mock;
}
/** @param {ReadWorkspace} read
 * @param {ReturnType<typeof installMock>} mock */
async function checkInitialFailure(read, mock) {
  const local = read().data;
  const browsing = () =>
    !read().vaultSearch &&
    read().items.length === 1 &&
    read().items[0].id === files[1].id &&
    read().dirs.length === folders.length;
  for (const search of [false, true]) {
    const gate = mock.pause();
    read().requestIndex(true, search ? "search" : undefined);
    const visible = () =>
      search
        ? read().vaultSearch && !read().items.length && !read().dirs.length
        : browsing();
    await until(() => gate.signal && read().index.status === "syncing");
    assert(
      visible() && read().folders.length === 100,
      "Wrong rows during initial sync",
    );
    gate.release("fail");
    await until(() => read().index.status === "error");
    assert(
      visible() && read().opened && !read().error && read().data === local,
      "Initial failure changed browse data or displayed the wrong scope",
    );
    read().requestIndex(false);
    await until(() => read().index.status === "idle");
    assert(browsing(), "Leaving failed search did not restore local browse");
  }
}
/** @param {ReadWorkspace} read
 * @param {ReturnType<typeof installMock>} mock */
async function checkRefresh(read, mock) {
  const requests = mock.requests;
  focusManager.setFocused(false);
  onlineManager.setOnline(false);
  onlineManager.setOnline(true);
  focusManager.setFocused(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert(
    mock.requests === requests,
    "Focus or reconnect triggered global traversal",
  );
  const gate = mock.pause();
  const before = read().index;
  let done = false;
  void read()
    .run(async () => {})
    .then(() => {
      done = true;
      return undefined;
    });
  await until(
    () => done && !read().busy && gate.signal && read().index.refreshing,
  );
  assert(
    read().index.status === "complete" && read().index.files === before.files,
    "Mutation dropped snapshot",
  );
  gate.release("fail");
  await until(() => read().index.refreshError);
  assert(
    !read().error &&
      !read().index.refreshing &&
      read().index.files === before.files &&
      read().index.search("secret-").items.length === 2000,
    "Failed refresh dropped snapshot",
  );
}
