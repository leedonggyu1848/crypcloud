import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { monitor } from "./media-memory.mjs";
const [, , port, pid, path] = process.argv;
if (!/^\d+$/.test(port) || !process.env.ADMIN_PASSWORD)
  throw Error("Missing isolated test server");
process.env.API_ORIGIN = "http://127.0.0.1:" + port;
const vite = await createServer({
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
await vite.listen();
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();

  await page.route("**/probe", (r) =>
    r.fulfill({ contentType: "text/html", body: "<input type=file>" }),
  );
  await page.goto(vite.resolvedUrls.local[0] + "probe");
  await page.unrouteAll();
  await page.locator("input").setInputFiles(path);
  await page.evaluate(
    async (password) =>
      (await import("../scripts/uploadFixture.ts")).setup(password),
    process.env.ADMIN_PASSWORD,
  );
  /** @param {string} mode @param {number} delay */
  async function measure(mode, delay) {
    let memory = 0;
    const stop = monitor(pid, ({ browserTreeKiB }) => {
      memory = Number(browserTreeKiB);
    });
    let data;
    try {
      data = await page.evaluate(
        async (args) => (await import("../scripts/uploadFixture.ts")).run(args),
        { mode, delay },
      );
    } finally {
      stop();
    }
    process.stdout.write(JSON.stringify({ ...data, memory }) + "\n");
  }
  for (const delay of [0, 0, 0, 50, 50, 50])
    for (const mode of ["plain", "encrypted", "base", "single", "multi"])
      await measure(mode, delay);
  await page.evaluate(async () =>
    (await import("../scripts/uploadFixture.ts")).verify(),
  );
  for (let i = 0; i < 5; i++) {
    const stage = await page.evaluate(async () =>
      (await import("../scripts/uploadFixture.ts")).measureStages(),
    );
    process.stdout.write(JSON.stringify({ mode: "stages", ...stage }) + "\n");
  }
} finally {
  await browser.close();
  await vite.close();
}
