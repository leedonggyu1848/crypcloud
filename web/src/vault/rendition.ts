import { z } from "zod";

// Zero is a listing sentinel only. Never submit it as a requested height.
export const renditionSchema = z.object({
  id: z.uuid(),
  height: z.literal([0, 360, 720, 1080]),
  size: z.int().positive(),
});
export type RenditionContext = Pick<
  z.infer<typeof renditionSchema>,
  "id" | "height"
> & { source: string };

export function renditionScopes({ source, id, height }: RenditionContext) {
  if (height === 0)
    return { manifest: "playback/" + id, parts: "original/" + id };
  const scope = `rendition/${source}/${height}/${id}`;
  return { manifest: scope + "/manifest", parts: scope + "/parts" };
}
