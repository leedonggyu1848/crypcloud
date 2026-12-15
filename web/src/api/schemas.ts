import { z } from "zod";
import { MAX_PLAYBACK_SEGMENTS } from "./playbackLimits.ts";
const count = z.int().nonnegative();
const id = z.uuid();
const folder = z.object({
  id,
  parentId: id.nullable(),
  name: z.string(),
  sealedName: z.string().optional(),
  revision: count,
  trashed: z.boolean(),
});
const item = z
  .object({
    id,
    folderId: id.nullable(),
    name: z.string(),
    version: id,
    revision: count,
    metadataId: id.nullable().optional(),
    metadataRevision: count.optional(),
    mode: z.enum(["PLAIN", "ENCRYPTED"]),
    size: count,
    mime: z.string(),
    sealedInfo: z.string().nullable().optional(),
    thumbnail: z.boolean(),
    modified: z.string(),
    trashed: z.string().nullable(),
    playback: id.nullable(),
    hasRenditions: z.boolean().optional(),
    favorite: z.boolean(),
  })
  .refine(
    ({ metadataId, metadataRevision }) =>
      (metadataId === undefined && metadataRevision === undefined) ||
      (metadataId === null && metadataRevision === 0) ||
      (typeof metadataId === "string" &&
        metadataRevision !== undefined &&
        metadataRevision > 0),
  );
export const directorySchema = z.array(folder);
export const snapshotSchema = z.object({
  vaultId: id,
  keyCheck: z.string().nullable(),
  used: count,
  limit: count,
  folders: directorySchema,
  files: z.array(item),
});
export type Library = z.infer<typeof snapshotSchema>;
export type Item = z.infer<typeof item> & { storedSize?: number };
export type Folder = z.infer<typeof folder> & {
  nameState?: "opened" | "pending" | "failed";
};
const salt = z.string().base64().length(44);
const range = z.object({ first: count, salt });
export const checkpointSchema = z.object({
  version: id,
  time: count,
  attempted: count.optional(),
  fingerprint: z.string().optional(),
  keys: z.array(range).min(1),
});
export const manifestSchema = z.object({
  version: id,
  mode: item.shape.mode,
  size: count,
  mime: z.string(),
  salt,
  ranges: z.array(range).optional(),
});
export const playbackDurationsSchema = z
  .array(z.number().positive())
  .min(1)
  .max(MAX_PLAYBACK_SEGMENTS);
export const playbackSchema = z.object({
  source: id,
  id,
  salt,
  durations: playbackDurationsSchema,
});
export const keySchema = z.discriminatedUnion("format", [
  z.object({ format: z.literal(1), vault: id, secret: salt }),
  z.object({
    format: z.literal(2),
    vault: id,
    salt,
    iv: z.string().base64().length(16),
    wrapped: z.string().base64(),
  }),
]);
