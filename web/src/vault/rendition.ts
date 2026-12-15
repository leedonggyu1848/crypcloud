import { z } from "zod";
import { BASE_COPY_HEIGHT, copyHeights } from "../shared/playbackQuality";

export const renditionSchema = z.object({
  id: z.uuid(),
  height: z.literal(copyHeights),
  size: z.int().positive(),
});
export type RenditionContext = Pick<
  z.infer<typeof renditionSchema>,
  "id" | "height"
> & { source: string };

export function renditionScopes({ source, id, height }: RenditionContext) {
  if (height === BASE_COPY_HEIGHT)
    return { manifest: "playback/" + id, parts: "original/" + id };
  const scope = `rendition/${source}/${height}/${id}`;
  return { manifest: scope + "/manifest", parts: scope + "/parts" };
}
