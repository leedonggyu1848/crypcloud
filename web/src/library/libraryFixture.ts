import { snapshotSchema } from "../api/schemas";
const id = crypto.randomUUID(),
  child = crypto.randomUUID(),
  dead = crypto.randomUUID();
const folder = {
  id,
  name: "Work",
  parentId: null,
  trashed: false,
  revision: 1,
};
const file = {
  id,
  version: id,
  folderId: null,
  mode: "ENCRYPTED",
  mime: "text/plain",
  name: "ciphertext",
  revision: 0,
  size: 64,
  modified: "today",
  trashed: null,
  thumbnail: false,
  playback: null,
  favorite: true,
};
const data = snapshotSchema.parse({
  vaultId: id,
  keyCheck: null,
  used: 192,
  limit: 500,
  folders: [
    folder,
    { ...folder, id: child, parentId: id, name: "Sub" },
    { ...folder, id: dead, trashed: true },
  ],
  files: [
    file,
    {
      ...file,
      id: child,
      name: "Sun.png",
      folderId: child,
      mode: "PLAIN",
      mime: "image/png",
    },
    { ...file, id: dead, trashed: "today" },
  ],
});
export { id, child, dead, folder, data };
