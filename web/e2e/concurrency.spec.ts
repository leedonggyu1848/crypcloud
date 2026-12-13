import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { snapshotSchema } from "../src/api/schemas.ts";

const origin = process.env.E2E_ORIGIN!;
async function headers(client: APIRequestContext) {
  const session = z
    .object({ csrf: z.string() })
    .parse(await (await client.get(origin + "/api/session")).json());
  return { "X-CSRF-TOKEN": session.csrf };
}

test("PostgreSQL serializes duplicate signup and quota changes against reservations", async ({
  request,
  playwright,
}) => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use disposable localhost");
  const loginId = "race-" + randomBytes(6).toString("hex");
  const password = randomBytes(24).toString("hex");
  const admin = await playwright.request.newContext();
  try {
    const clients = [request, admin];
    const signups = await Promise.all(
      clients.map(async (client, index) =>
        client.post(origin + "/api/signup", {
          headers: await headers(client),
          data: { loginId: index ? loginId.toUpperCase() : loginId, password },
        }),
      ),
    );
    expect(signups.map((r) => r.status()).toSorted((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    const logins = await Promise.all(
      clients.map(async (client, index) =>
        client.post(origin + "/api/login", {
          headers: await headers(client),
          form: index
            ? { username: "admin", password: process.env.ADMIN_PASSWORD! }
            : { username: loginId, password },
        }),
      ),
    );
    expect(logins.map((r) => r.status())).toEqual([204, 204]);
    const session = z
      .object({ accountId: z.uuid() })
      .parse(await (await request.get(origin + "/api/session")).json());
    const target = origin + "/api/admin/accounts/" + session.accountId;
    const [memberHeaders, adminHeaders] = await Promise.all(
      clients.map(headers),
    );
    const results = await Promise.all([
      request.post(origin + "/api/uploads", {
        headers: memberHeaders,
        data: { mode: "PLAIN", mime: "text/plain", size: 5, name: "race" },
      }),
      admin.patch(target, {
        headers: adminHeaders,
        data: { confirm: true, reason: "quota race", revision: 0, quota: 4 },
      }),
    ]);
    expect(results.map((r) => r.status()).toSorted((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const row = z
      .object({ capacity: z.number(), used: z.number() })
      .parse(await (await admin.get(target)).json());
    expect(row.used).toBeLessThanOrEqual(row.capacity);
    expect(row.used).toBe(results[0].ok() ? 5 : 0);
    if (results[1].ok()) expect(row.capacity).toBe(4);
  } finally {
    await admin.dispose();
  }
});

test("PostgreSQL accepts one plain rename and expires the stale replacement", async ({
  request,
}) => {
  if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
    throw Error("Use disposable localhost");
  const loginId = "display-" + randomBytes(6).toString("hex");
  const password = randomBytes(24).toString("hex");
  expect(
    (
      await request.post(origin + "/api/signup", {
        headers: await headers(request),
        data: { loginId, password },
      })
    ).status(),
  ).toBe(201);
  expect(
    (
      await request.post(origin + "/api/login", {
        headers: await headers(request),
        form: { username: loginId, password },
      })
    ).status(),
  ).toBe(204);
  const auth = await headers(request);
  const begin = async (replace?: string, revision?: number) => {
    const response = await request.post(origin + "/api/uploads", {
      headers: auth,
      data: {
        mode: "PLAIN",
        name: "upload",
        size: 0,
        mime: "text/plain",
        replace,
        revision,
      },
    });
    return z.object({ id: z.uuid() }).parse(await response.json()).id;
  };
  const commit = (id: string) =>
    request.post(origin + "/api/uploads/" + id + "/commit", {
      headers: auth,
      data: { manifest: "plain" },
    });
  const item = async () =>
    snapshotSchema.parse(
      await (await request.get(origin + "/api/library")).json(),
    ).files[0]!;
  const version = await begin();
  expect((await commit(version)).status()).toBe(200);
  const initial = await item();
  const replacement = await begin(initial.id, initial.revision);
  const results = await Promise.all(
    ["one", "two"].map((name) =>
      request.put(origin + "/api/files/" + initial.id, {
        headers: auth,
        data: {
          name,
          revision: initial.revision,
          metadataId: initial.metadataId,
          metadataRevision: initial.metadataRevision,
        },
      }),
    ),
  );
  expect(results.map((r) => r.status()).toSorted((a, b) => a - b)).toEqual([
    200, 409,
  ]);
  const winner = await item();
  expect(winner.name).toBe(results[0]!.ok() ? "one" : "two");
  expect(winner.metadataRevision).toBe(2);
  expect(winner.version).toBe(version);
  expect((await commit(replacement)).status()).toBe(409);
  expect(
    (await request.get(origin + "/api/uploads/" + replacement)).status(),
  ).toBe(409);
  expect(await item()).toEqual(winner);
});
