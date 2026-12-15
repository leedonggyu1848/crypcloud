import type { APIRequestContext } from "@playwright/test";
import { z } from "zod";

const sessionCsrfSchema = z.object({ csrf: z.string().min(1) });

export async function csrfHeaders(
  client: APIRequestContext,
  origin: string,
): Promise<{ "X-CSRF-TOKEN": string }> {
  const response = await client.get(origin + "/api/session");
  if (!response.ok())
    throw Error(`Session request failed with ${response.status()}`);
  const { csrf } = sessionCsrfSchema.parse(await response.json());
  return { "X-CSRF-TOKEN": csrf };
}
