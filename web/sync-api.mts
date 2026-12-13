import { z } from "zod";
import { writeFile } from "node:fs/promises";
const base =
  process.env.API_ORIGIN || `http://127.0.0.1:${process.env.PORT || 8080}`;
if (
  !process.env.ADMIN_PASSWORD ||
  !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)
)
  throw Error("Use a local API with ADMIN_PASSWORD");
const session = await fetch(base + "/api/session");
const csrf = z.object({ csrf: z.string() }).parse(await session.json()).csrf;
const cookie = (res: Response) => {
  const value = res.headers.get("set-cookie")?.split(";")[0];
  if (!value) throw Error("Missing session cookie");
  return value;
};
const auth = await fetch(base + "/api/login", {
  method: "POST",
  headers: { cookie: cookie(session), "X-CSRF-TOKEN": csrf },
  body: new URLSearchParams({
    username: "admin",
    password: process.env.ADMIN_PASSWORD,
  }),
});
if (!auth.ok) throw Error("Login failed");
const docs = await fetch(base + "/v3/api-docs", {
  headers: { cookie: cookie(auth) },
});
if (!docs.ok) throw Error("Enable API_DOCS on the local server");
const contract = z.record(z.string(), z.unknown()).parse(await docs.json());
delete contract.servers;
// Reflection can return schema fields in a different order on each JVM startup.
function orderFields(key: string, value: unknown) {
  if (
    key !== "properties" ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  )
    return value;
  return Object.fromEntries(
    Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}
await writeFile(
  "openapi.json",
  JSON.stringify(contract, orderFields, 2) + "\n",
);
