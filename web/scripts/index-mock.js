import { folders, files } from "./index-rows.js";
export const vaultId = crypto.randomUUID();
const offsets = new Map(files.map((f, i) => [f.id, i + 1]));
function browse(url) {
  if (url === "/api/directories") return Response.json(folders);
  const params = new URL(url, location.origin).searchParams;
  if (
    ![...params.keys()].every((k) => ["before", "after", "trash"].includes(k))
  )
    throw Error("Unexpected request");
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
export function installMock() {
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
