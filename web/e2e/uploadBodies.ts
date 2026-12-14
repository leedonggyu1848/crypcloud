import type { Page } from "@playwright/test";

// Chromium omits Blob bodies from Playwright's request.postDataBuffer().
// Keep the actual fetch body intact and inspect a snapshot in the page.
export async function observeUploads(
  page: Page,
  observe: (url: string, body: Buffer) => void,
) {
  await page.exposeFunction("observeUpload", (url: string, encoded: string) =>
    observe(url, Buffer.from(encoded, "base64")),
  );
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (url, init) => {
      if (init?.method === "PUT") {
        const blob = await new Response(init.body).blob();
        const encoded = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener("load", () => {
            if (typeof reader.result !== "string")
              reject(Error("Missing upload body"));
            else resolve(reader.result.split(",")[1]!);
          });
          reader.addEventListener("error", () => reject(reader.error));
          reader.readAsDataURL(blob);
        });
        await Reflect.get(window, "observeUpload")(
          new URL(url instanceof Request ? url.url : url, location.href).href,
          encoded,
        );
      }
      return send(url, init);
    };
  });
}
