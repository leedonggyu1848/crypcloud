import { createHash } from "node:crypto";
import { z } from "zod";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import type { Item } from "../src/api/schemas.ts";
const origin = process.env.E2E_ORIGIN!;
export async function verifyDigests(
  p: Page,
  item: Item,
  uploads: Map<string, Buffer>,
) {
  for (const [id, count] of [
    [item.version, 1],
    [item.playback, 4],
  ] as const) {
    const base = origin + "/api/versions/" + id;
    const description = await p.request.get(base);
    expect(description.ok()).toBe(true);
    const { digests } = z
      .object({
        manifest:
          id === item.version
            ? z.string().startsWith("m2." + item.sealedInfo + ".")
            : z.string().regex(/^[A-Za-z0-9+/]{43}=\.[A-Za-z0-9+/]+=*$/),
        digests: z.array(z.string()).length(count),
      })
      .parse(await description.json());
    for (const index of digests.keys()) {
      const part = uploads.get("/api/uploads/" + id + "/parts/" + index);
      expect(part?.length).toBeGreaterThan(16);
      expect(createHash("sha256").update(part!).digest("hex")).toBe(
        digests[index],
      );
      expect(
        (await (await p.request.get(base + "/parts/" + index)).body()).equals(
          part!,
        ),
      ).toBe(true);
    }
  }
}
