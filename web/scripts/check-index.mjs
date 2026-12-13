import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { createServer as viteServer } from "vite";

const vite = await viteServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: {
    include: [
      "react",
      "react-dom/client",
      "@tanstack/react-query",
      "lucide-react",
      "zod",
      "comlink",
      "zustand",
    ],
  },
});
const server = createServer((req, res) => {
  if (req.url === "/") res.end('<div id="root"></div>');
  else vite.middlewares(req, res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--js-flags=--expose-gc", "--enable-precise-memory-info"],
  });
  try {
    const page = await browser.newPage();
    page.on("pageerror", (error) => process.stderr.write(String(error)));
    await page.goto("http://127.0.0.1:" + server.address().port);
    const result = await page.evaluate(async () =>
      JSON.stringify(await (await import("/scripts/index-fixture.js")).check()),
    );
    process.stdout.write(browser.version() + " " + result + "\n");
  } finally {
    await browser.close();
  }
} finally {
  server.close();
  await vite.close();
}
