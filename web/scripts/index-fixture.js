import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
  folderId: folders[i % 100].id,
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
  const rows = params.has("trash") ? [] : files.slice(start, start + 200);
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
  installMock();
  setCsrf("", "first");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  /** @type {import("../src/library/useWorkspace").WorkspaceState} */
  let state;
  const statuses = new Set();
  function Workspace() {
    state = useWorkspace(async () => {});
    statuses.add(state.index.status);
    return null;
  }
  const root = createRoot(document.getElementById("root"));
  root.render(
    createElement(QueryClientProvider, { client }, createElement(Workspace)),
  );
  await until(() => state?.data);
  state.setOpened(true);
  await until(() => state.opened);
  const base = heap();
  const start = performance.now();
  state.requestIndex(true);
  await until(() => state.index.status === "complete");
  const buildMs = performance.now() - start;
  const bytes = heap() - base;
  assert(
    statuses.has("syncing") && state.index.files.size === files.length,
    "Incomplete snapshot",
  );
  assert(state.index.search("secret-").items.length === 2000, "Decryption");
  assert(
    !JSON.stringify(
      client.getQueryData(["library", "first", "index", vaultId]),
    ).includes("secret-"),
    "Leaked to query cache",
  );
  const medianSearchSortMs = measureSearch(state.index);
  const file = files.at(-1);
  const mutate = async (change) => {
    const old = state.index;
    await state.run(async () => {
      change();
    });
    await until(() => state.index !== old && state.index.status === "complete");
  };
  await mutate(() =>
    Object.assign(folders[1], { name: "changed", parentId: folders[0].id }),
  );
  assert(
    state.index.search("changed").dirs[0].parentId === folders[0].id,
    "Folder rename and move",
  );
  const lookup = () => state.index.files.get(file.id);
  const version = crypto.randomUUID();
  await mutate(() =>
    Object.assign(file, { name: "renamed", folderId: null, version }),
  );
  assert(
    lookup().version === version &&
      lookup().folderId === null &&
      state.index.search("renamed").items.length === 1,
    "Replace/move",
  );
  await mutate(() => {
    file.trashed = file.modified;
  });
  assert(
    !state.index.search("renamed").items.length &&
      state.index.search("renamed", false, true).items.length === 1,
    "Trash",
  );
  await mutate(() => {
    file.trashed = null;
  });
  assert(state.index.search("renamed").items.length === 1, "Restore");
  await mutate(() => files.pop());
  assert(!lookup(), "Deletion");
  state.setOpened(false);
  await until(
    () => !state.opened && state.index.status === "idle" && state.data,
  );
  state.requestIndex(true);
  await until(() => state.index.status === "complete");
  assert(!state.index.search("secret-").items.length, "Lock");
  await keys().unlock(new File([key], "test"), vaultId, undefined, "");
  state.setOpened(true);
  await until(() => state.opened && state.index.status === "complete");
  assert(state.index.search("secret-").items.length === 2000, "Reopen");
  setCsrf("", "second");
  state.query("force render");
  await until(() => state.index.status === "idle" && state.data);
  state.requestIndex(true);
  await until(() => state.index.status === "complete");
  assert(
    state.index.account === "second" &&
      !state.opened &&
      !state.index.search("secret-").items.length,
    "Account",
  );
  window.dispatchEvent(new Event("session-reset"));
  await until(() => state.index.status === "idle");
  root.unmount();
  client.clear();
  return {
    buildMs,
    bytes,
    medianSearchSortMs,
  };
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
  window.fetch = async (url, options) =>
    typeof url === "string" && url.startsWith("/api/")
      ? browse(url)
      : original(url, options);
}
