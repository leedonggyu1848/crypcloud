import { generateKeyPairSync, sign } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const web = resolve(import.meta.dirname, "../../web");
const dist = join(web, "dist");
const files = [
  "index.html",
  ...readdirSync(join(dist, "assets")).map((name) => "assets/" + name),
];
const payload = Buffer.from(
  JSON.stringify(
    Object.fromEntries(
      files.map((name) => [
        "/" + name,
        readFileSync(join(dist, name), "base64"),
      ]),
    ),
  ),
);

// Simulate independent bootstrap and release delivery. Never export the test private key.
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const home = mkdtempSync(join(tmpdir(), "crypcloud-"));
cpSync(
  join(web, "node_modules/playwright-core"),
  join(home, "playwright-core"),
  { recursive: true },
);
cpSync(join(import.meta.dirname, "client.mjs"), join(home, "client.mjs"));
writeFileSync(
  join(home, "anchor.pem"),
  publicKey.export({ type: "spki", format: "pem" }),
);
writeFileSync(
  join(home, "app.signed"),
  Buffer.concat([sign(null, payload, privateKey), payload]),
);
console.log(home);
