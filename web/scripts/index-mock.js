import { folders, files } from "./index-rows.js";
export const vaultId = crypto.randomUUID();
const LIMIT = 1000;

/** @typedef {(typeof folders)[number] | (typeof files)[number]} Row */
/** @typedef {{id: string, directory: boolean, row: Row | null, json: string, stamp: number}} Key */

/** @param {string} url */
function query(url) {
  const { pathname, searchParams } = new URL(url, location.origin);
  return { pathname, params: searchParams };
}
/** @param {URLSearchParams} params @param {string[]} allowed */
function expect(params, allowed) {
  if (![...params.keys()].every((k) => allowed.includes(k)))
    throw Error("Unexpected request");
}

// Mirrors GET /api/library: one folder, newest first, 200 rows per page.
/** @param {URLSearchParams} params */
function browse(params) {
  expect(params, ["folder", "before", "after", "trash"]);
  const trash = params.get("trash") === "true";
  const folder = params.get("folder");
  const scoped = files.filter((f) =>
    trash ? !!f.trashed : !f.trashed && f.folderId === folder,
  );
  const after = params.get("after");
  const start = after ? scoped.findIndex((f) => f.id === after) + 1 : 0;
  return {
    vaultId,
    keyCheck: null,
    used: 0,
    limit: 30000,
    folders,
    files: scoped.slice(start, start + 200),
  };
}

/** @param {Key[]} page @param {boolean} directory */
const rowsOf = (page, directory) =>
  page.flatMap((k) => (k.row && k.directory === directory ? [k.row] : []));
/** @param {Key[]} page @param {boolean} directory */
const removed = (page, directory) =>
  page.filter((k) => !k.row && k.directory === directory).map((k) => k.id);

// Mirrors GET /api/search-index. The fixture mutates rows in place, so stamp
// each observed change (or removal) with a logical clock to serve deltas.
function changeLog() {
  let clock = 0;
  /** @type {Map<string, Key>} */
  const keys = new Map();
  /** @param {string} key @param {Omit<Key, "stamp">} entry */
  function stamp(key, entry, changed = false) {
    if (!changed) clock++;
    keys.set(key, { ...entry, stamp: clock });
    return true;
  }
  function observe() {
    const present = new Set();
    /** @type {{row: Row, directory: boolean}[]} */
    const rows = [
      ...folders.map((row) => ({ row, directory: true })),
      ...files.map((row) => ({ row, directory: false })),
    ];
    let changed = false;
    for (const { row, directory } of rows) {
      const key = (directory ? "d:" : "f:") + row.id;
      present.add(key);
      const json = JSON.stringify(row);
      if (keys.get(key)?.json === json) continue;
      const copy = structuredClone(row);
      changed = stamp(key, { id: row.id, directory, row: copy, json }, changed);
    }
    for (const [key, entry] of keys) {
      if (present.has(key) || !entry.row) continue;
      changed = stamp(key, { ...entry, row: null, json: "" }, changed);
    }
  }
  /** @param {URLSearchParams} params */
  return function index(params) {
    expect(params, ["since", "after", "directories"]);
    observe();
    const since = params.has("since") ? Number(params.get("since")) : null;
    const after = params.get("after");
    const directories = params.get("directories") === "true";
    const selected = Array.from(keys.values()).filter(
      (k) =>
        (!directories || k.directory) &&
        (since === null ? !!k.row : k.stamp > since) &&
        (!after || k.id > after),
    );
    // Sort the fresh copy in place: toSorted is missing from the default lib
    // used to type-check untyped scripts.
    selected.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const page = selected.slice(0, LIMIT);
    return {
      vaultId,
      boundary: String(clock),
      next: selected.length > LIMIT ? page[LIMIT - 1].id : null,
      folders: rowsOf(page, true),
      files: rowsOf(page, false),
      removedFolders: since === null ? [] : removed(page, true),
      removedFiles: since === null ? [] : removed(page, false),
    };
  };
}

export function installMock() {
  const original = window.fetch;
  const index = changeLog();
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
    const { pathname, params } = query(url);
    if (pathname === "/api/library") return Response.json(browse(params));
    if (pathname !== "/api/search-index") throw Error("Unexpected request");
    // The request count, gate and store mismatch target the vault-wide name
    // index only; the folder tree refreshes its own small delta on focus.
    if (params.get("directories") !== "true") {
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
          ...index(params),
          vaultId: crypto.randomUUID(),
        });
    }
    return Response.json(index(params));
  };
  return mock;
}
