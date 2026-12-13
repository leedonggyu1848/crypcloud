export const folders = Array.from({ length: 100 }, (_, i) => ({
  id: crypto.randomUUID(),
  parentId: null,
  revision: 0,
  trashed: false,
  name: "group-" + i,
}));
export const files = Array.from({ length: 20000 }, (_, i) => ({
  id: crypto.randomUUID(),
  version: crypto.randomUUID(),
  folderId: i === 1 ? null : folders[i % 100].id,
  name: "row-" + ((i * 7919) % 20000),
  revision: 0,
  mode: i % 10 ? "PLAIN" : "ENCRYPTED",
  size: 1,
  mime: "text/plain",
  thumbnail: false,
  modified: new Date(1800000000000 - i).toISOString(),
  trashed: null,
  playback: null,
  favorite: false,
}));
