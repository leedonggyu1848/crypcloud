import { writeFile } from "node:fs/promises";
const base = process.env.API_ORIGIN || "http://127.0.0.1:8080";
const session = await fetch(base + "/api/session");
const csrf = (await session.json()).csrf;
const cookie = (res) => res.headers.get("set-cookie").split(";")[0];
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
const contract = await docs.json();
delete contract.servers;
await writeFile("openapi.json", JSON.stringify(contract, null, 2) + "\n");
