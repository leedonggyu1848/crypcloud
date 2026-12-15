import { chromium, firefox } from "@playwright/test";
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
const force = process.argv[5]?.startsWith("fallback");
const useFirefox = process.argv[5]?.endsWith("-firefox");
const browser = useFirefox
  ? await firefox.launch()
  : await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.route("**/probe", (r) =>
    r.fulfill({
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp",
      },
      contentType: "text/html",
      body: "<input type=file>",
    }),
  );
  await page.goto(vite.resolvedUrls.local[0] + "probe");
  await page.unrouteAll();
  await page.locator("input").setInputFiles(path);
  await page.evaluate(
    async ([password, fallback]) =>
      (await import("../scripts/uploadFixture.ts")).setup(password, fallback),
    [process.env.ADMIN_PASSWORD, force],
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
  const cdp =
    process.env.BENCH_MBPS && !useFirefox
      ? await page.context().newCDPSession(page)
      : null;
  if (cdp) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditionsByRule", {
      offline: false,
      matchedNetworkConditions: [
        {
          urlPattern: "",
          latency: 20,
          downloadThroughput: -1,
          uploadThroughput: Number(process.env.BENCH_MBPS) * 125000,
        },
      ],
    });
  }
  const once = useFirefox || process.argv[5] === "encode-long";
  const encode = force || once || process.argv[5] === "encode";
  for (const delay of force && useFirefox
    ? [100]
    : force
      ? [0, 0, 0]
      : once
        ? [0]
        : [0, 0, 0, 50, 50, 50])
    for (const mode of encode
      ? ["multi"]
      : ["plain", "encrypted", "base", "single", "multi"])
      await measure(mode, delay);
  if (cdp)
    await cdp.send("Network.emulateNetworkConditionsByRule", {
      offline: false,
      matchedNetworkConditions: [],
    });
  const tracks = await page.evaluate(async () =>
    (await import("../scripts/uploadFixture.ts")).verify(),
  );
  if (encode)
    process.stdout.write(JSON.stringify({ mode: "verify", tracks }) + "\n");
  for (let i = 0; i < (encode ? 0 : 5); i++) {
    const stage = await page.evaluate(async () =>
      (await import("../scripts/uploadFixture.ts")).measureStages(),
    );
    process.stdout.write(JSON.stringify({ mode: "stages", ...stage }) + "\n");
  }
} finally {
  await browser.close();
  await vite.close();
}
