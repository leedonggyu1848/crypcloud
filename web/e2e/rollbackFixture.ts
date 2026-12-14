import { indexFixture } from "./indexFixture.ts";
import type { BrowserContext, Route } from "@playwright/test";
import { z } from "zod";
import type { Item } from "../src/api/schemas.ts";
const folders = [
  {
    id: crypto.randomUUID(),
    name: "Archive",
    parentId: null,
    revision: 1,
    trashed: false,
  },
];

function originalFile(id: string, version: string): Item {
  return {
    id,
    version,
    mode: "ENCRYPTED",
    revision: 1,
    metadataId: crypto.randomUUID(),
    metadataRevision: 1,
    name: "",
    folderId: null,
    modified: new Date().toISOString(),
    size: 0,
    mime: "text/plain",
    trashed: null,
    playback: null,
    thumbnail: false,
    favorite: false,
  };
}
type Server = { file?: Item; favorites: number };
function fileRoutes(server: Server, original: Item) {
  const { id, version } = original;
  let uploadName: string | null | undefined;

  return (route: Route, path: string) => {
    const request = route.request();
    const ok = () => route.fulfill({ status: 204 });
    if (path === "/api/uploads") {
      uploadName = z
        .object({ name: z.string().nullish() })
        .parse(request.postDataJSON()).name;
      return route.fulfill({ json: { id: version, entryId: id } });
    }
    if (path === "/api/uploads/" + version + "/parts/0") return ok();
    if (path.endsWith("/commit")) {
      const { encryptedName } = z
        .object({ encryptedName: z.string().optional() })
        .parse(request.postDataJSON());
      original.name = encryptedName ?? uploadName!;
      server.file = original;
      return ok();
    }
    if (path === "/api/files/" + id) {
      const { name } = z
        .object({ name: z.string() })
        .parse(request.postDataJSON());
      server.file = {
        ...original,
        name,
        revision: 2,
        metadataId: crypto.randomUUID(),
        metadataRevision: 2,
      };
      return ok();
    }
    if (path.endsWith("/favorite")) {
      server.favorites++;
      return ok();
    }
    if (path.endsWith("/versions"))
      return route.fulfill({
        json: [
          {
            id: version,
            mode: "ENCRYPTED",
            size: 0,
            replaced: original.modified,
            expires: original.modified,
          },
        ],
      });
    if (path.endsWith("/restore")) {
      server.file = {
        ...server.file!,
        version,
        revision: server.file!.revision + 1,
      };
      return ok();
    }
    return route.fulfill({ status: 404 });
  };
}
export async function fixture(context: BrowserContext) {
  const vaultId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const version = crypto.randomUUID();
  let keyCheck: string | null = null;
  const server: Server = { favorites: 0 };
  const rows = (url: string) =>
    server.file && !new URL(url).searchParams.has("folder")
      ? [server.file]
      : [];
  const original = originalFile(id, version);
  const files = fileRoutes(server, original);
  // Every API call stays in the fixture. The app's worker produces the key,
  // encrypted upload name and rename with the normal UI.
  await context.route(/^http:\/\/[^/]+\/api\//, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const ok = () => route.fulfill({ status: 204 });
    if (path === "/api/session")
      return route.fulfill({
        json: { username: "viewer", accountId, csrf: "mock" },
      });
    if (path === "/api/search-index")
      return route.fulfill({
        json: indexFixture(
          vaultId,
          folders,
          new URL(request.url()).searchParams.has("directories")
            ? []
            : rows(request.url()),
        ),
      });
    if (path === "/api/library")
      return route.fulfill({
        json: {
          vaultId,
          keyCheck,
          folders,
          files: rows(request.url()),
          used: 0,
          limit: 100,
        },
      });
    if (path === "/api/key-check") {
      keyCheck = z
        .object({ value: z.string() })
        .parse(request.postDataJSON()).value;
      return ok();
    }
    return files(route, path);
  });
  return { server, original, version };
}
