// No keys, file identifiers or cached responses live in the service worker.
// Each fetch has its own channel to the requesting tab, even after a worker restart.
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin === self.location.origin &&
    url.pathname.startsWith("/__original/")
  )
    event.respondWith(serve(event, self.clients).catch(() => Response.error()));
});
/** @param {string|null} header
 * @param {number} size
 * @returns {[number,number]|undefined}
 */
function range(header, size) {
  if (!header) return [0, size];
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return undefined;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size, Number(match[2]) + 1) : size;
  if (start < end) return [start, end];
  return undefined;
}
/** @param {{request:Request,clientId:string}} event
 * @param {{get:(id:string)=>Promise<{postMessage: (data:unknown,ports:MessagePort[])=>void}|undefined>}} clients */
async function serve({ request, clientId }, clients) {
  if (!clientId || request.destination !== "video" || request.method !== "GET")
    return Response.error();
  const client = await clients.get(clientId);
  if (!client) return Response.error();
  const { port1, port2 } = new MessageChannel();
  let rejectPending;
  function close() {
    rejectPending?.(Error("closed"));
    port1.postMessage(null);
    port1.close();
    request.signal.removeEventListener("abort", close);
  }
  /** @template T
   * @returns {Promise<T>}
   */
  function receive() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        close();
      }, 60000);
      rejectPending = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      port1.addEventListener(
        "message",
        ({ data }) => {
          clearTimeout(timer);
          rejectPending = undefined;
          if (data) resolve(data);
          else {
            close();
            reject(Error("unavailable"));
          }
        },
        { once: true },
      );
      port1.start();
    });
  }
  request.signal.addEventListener("abort", close, { once: true });
  client.postMessage({ original: request.url }, [port2]);
  /** @type {{size:number,mime:string}} */
  const { size, mime } = await receive();
  const header = request.headers.get("Range");
  const bounds = range(header, size);
  if (!bounds) {
    close();
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + size },
    });
  }
  const [start, end] = bounds;
  let position = start;
  const headers = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (header) headers["Content-Range"] = `bytes ${start}-${end - 1}/${size}`;
  const body = new ReadableStream({
    async pull(controller) {
      port1.postMessage([position, end]);
      /** @type {ArrayBuffer} */
      const bytes = await receive();
      controller.enqueue(new Uint8Array(bytes));
      position += bytes.byteLength;
      if (position === end) {
        controller.close();
        close();
      }
    },
    cancel: close,
  });
  return new Response(body, { status: header ? 206 : 200, headers });
}
