import { expect, test, vi } from "vitest";
import { request, send, setCsrf } from "./http";
test("restrict authenticated requests to this origin and send CSRF for mutations", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  setCsrf("token");
  expect(await request("/read", { method: "GET" })).toEqual({ ok: true });
  expect(await request("/write", { method: "POST" })).toBeUndefined();
  expect(fetcher).toHaveBeenCalledWith(
    "/read",
    expect.objectContaining({
      cache: "no-store",
      mode: "same-origin",
      headers: new Headers(),
    }),
  );
  expect(fetcher).toHaveBeenCalledWith(
    "/write",
    expect.objectContaining({
      headers: new Headers({ "X-CSRF-TOKEN": "token" }),
    }),
  );
});
test("notify session expiry only outside login", async () => {
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window", { dispatchEvent });
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  await expect(send("/api/login")).rejects.toMatchObject({ status: 401 });
  expect(dispatchEvent).not.toHaveBeenCalled();
  await expect(send("/api/library")).rejects.toMatchObject({ status: 401 });
  expect(dispatchEvent).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ type: "expired" }),
  );
});
test("bind to account and surface retry delay", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response(null, { status: 429, headers: { "Retry-After": "42" } }),
    );
  vi.stubGlobal("fetch", fetcher);
  setCsrf("token", "member");
  await expect(send("/api/login")).rejects.toMatchObject({ retry: 42 });
  expect(fetcher).toHaveBeenCalledWith(
    "/api/login",
    expect.objectContaining({
      headers: new Headers({ "X-Account": "member" }),
    }),
  );
  setCsrf("");
});

test("show only a server request number on unexpected failures", async () => {
  const id = "a".repeat(32);
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(null, { status: 503, headers: { "X-Request-Id": id } }),
  );
  await expect(send("/api/library")).rejects.toMatchObject({
    requestId: id,
  });
  await expect(send("/api/library")).rejects.toThrow(id);
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(null, {
        status: 500,
        headers: { "X-Request-Id": "secret" },
      }),
  );
  await expect(send("/api/library")).rejects.not.toThrow("secret");
});
