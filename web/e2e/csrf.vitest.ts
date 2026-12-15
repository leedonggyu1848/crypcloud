import type { APIRequestContext } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { csrfHeaders } from "./csrf.ts";

function isRequestContext(value: unknown): value is APIRequestContext {
  return typeof value === "object" && value !== null && "get" in value;
}

function requestContext(
  responses: Array<{ ok?: boolean; status?: number; body: unknown }>,
) {
  let index = 0;
  const get = vi.fn(async (_url: string) => {
    const next = responses[index++];
    if (!next) throw Error("Unexpected session request");
    return {
      ok: () => next.ok ?? true,
      status: () => next.status ?? (next.ok === false ? 500 : 200),
      json: async () => next.body,
    };
  });
  const candidate: unknown = { get };
  if (!isRequestContext(candidate)) throw Error("Expected stub request");
  return { client: candidate, get };
}

describe("csrfHeaders", () => {
  it("reads an isolated CSRF header per request context without sharing a cache", async () => {
    const origin = "http://localhost:8080";
    const member = requestContext([{ body: { csrf: "member-token" } }]);
    const admin = requestContext([{ body: { csrf: "admin-token" } }]);

    const [memberHeaders, adminHeaders] = await Promise.all([
      csrfHeaders(member.client, origin),
      csrfHeaders(admin.client, origin),
    ]);

    expect(memberHeaders).toEqual({ "X-CSRF-TOKEN": "member-token" });
    expect(adminHeaders).toEqual({ "X-CSRF-TOKEN": "admin-token" });
    expect(member.get).toHaveBeenCalledExactlyOnceWith(origin + "/api/session");
    expect(admin.get).toHaveBeenCalledExactlyOnceWith(origin + "/api/session");
  });

  it("refetches the latest CSRF token before and after login on the same context", async () => {
    const origin = "http://127.0.0.1:4173";
    const session = requestContext([
      { body: { csrf: "anonymous-token" } },
      { body: { csrf: "authenticated-token" } },
    ]);

    await expect(csrfHeaders(session.client, origin)).resolves.toEqual({
      "X-CSRF-TOKEN": "anonymous-token",
    });
    await expect(csrfHeaders(session.client, origin)).resolves.toEqual({
      "X-CSRF-TOKEN": "authenticated-token",
    });
    expect(session.get).toHaveBeenCalledTimes(2);
    expect(session.get).toHaveBeenNthCalledWith(1, origin + "/api/session");
    expect(session.get).toHaveBeenNthCalledWith(2, origin + "/api/session");
  });

  it("rejects failed session responses", async () => {
    const session = requestContext([
      { ok: false, status: 503, body: { csrf: "ignored" } },
    ]);

    await expect(
      csrfHeaders(session.client, "http://localhost:8080"),
    ).rejects.toThrow("Session request failed with 503");
  });

  it.each([
    ["missing csrf", {}],
    ["empty csrf", { csrf: "" }],
    ["non-string csrf", { csrf: 123 }],
  ])("rejects invalid session payload: %s", async (_label, body) => {
    const session = requestContext([{ body }]);

    await expect(
      csrfHeaders(session.client, "http://localhost:8080"),
    ).rejects.toThrow();
  });
});
