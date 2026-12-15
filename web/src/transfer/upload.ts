import { failed } from "../api/diagnostics";
import { during } from "../api/failureStep";
import { paddedSize, packName } from "../vault/padding";
import { binaryMime, sealManifest, uploadInfo } from "../vault/original";
import { sendPart } from "./sendPart";
import { pipeline } from "./pipeline";
import { transfer } from "comlink";
import * as api from "../api/generated/client";
import { recover, withCheckpoint } from "./resume";
import { ApiError } from "../api/http";
import { keys } from "../vault/keys";
import type { Item } from "../api/schemas";
import { sha } from "../shared/binary";
import { CHUNK } from "./parts";
export async function upload(
  file: File,
  folderId: string | undefined,
  secure: boolean,
  signal: AbortSignal,
  progress: (n: number) => void,
  vaultId: string,
  replace?: Item,
  onResumable?: () => void,
  beforeCommit?: () => Promise<void>,
) {
  if (secure) packName(file.name);
  return withCheckpoint(
    file,
    [vaultId, folderId, secure ? "m2" : false, replace?.id, replace?.revision],
    signal,
    CHUNK,
    sha,
    async (key) => {
      try {
        return await sendFile(
          file,
          folderId,
          secure,
          signal,
          progress,
          vaultId,
          replace,
          key,
          beforeCommit,
        );
      } catch (error) {
        if (key && !signal.aborted && localStorage.getItem(key))
          onResumable?.();
        throw error;
      }
    },
  ).catch((error: unknown) => {
    failed(error, undefined, signal);
    throw error;
  });
}
async function cancelFailed(
  version: string,
  checkpoint: string | undefined,
  signal: AbortSignal,
  e: unknown,
  stage: "upload" | "commit",
) {
  if (
    !checkpoint ||
    signal.aborted ||
    e instanceof DOMException ||
    (stage === "commit" && e instanceof ApiError && e.status === 409)
  ) {
    if (checkpoint) localStorage.removeItem(checkpoint);
    await api.cancel(version).catch(() => {});
  }
}
function plan(
  signal: AbortSignal,
  previous: Awaited<ReturnType<typeof recover>>,
  version: string,
  checkpoint?: string,
) {
  const first = previous?.completed ?? 0;
  const salt = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
  // Never re-encrypt a possibly attempted index with its former key.
  const ranges = previous?.keys.filter((r) => r.first < first) ?? [];
  ranges.push({ first, salt });
  let attempted = previous?.attempted ?? 0;
  let fingerprint =
    previous?.fingerprint ?? checkpoint?.slice(0, checkpoint.lastIndexOf(":"));
  const persist = async (index?: number, digest?: string) => {
    if (checkpoint && index !== undefined && index >= attempted) {
      fingerprint = await sha(
        new TextEncoder().encode(JSON.stringify([fingerprint, digest])).buffer,
      );
      attempted = index + 1;
    }
    signal.throwIfAborted();
    if (checkpoint)
      localStorage.setItem(
        checkpoint,
        JSON.stringify({
          version,
          keys: ranges,
          time: Date.now(),
          attempted,
          fingerprint,
        }),
      );
  };
  return { salt, first, ranges, persist };
}
async function sendFile(
  file: File,
  folderId: string | undefined,
  secure: boolean,
  signal: AbortSignal,
  progress: (n: number) => void,
  vaultId: string,
  replace?: Item,
  checkpoint?: string,
  beforeCommit?: () => Promise<void>,
) {
  const mode = secure ? "ENCRYPTED" : "PLAIN";
  const { mime, size } = uploadInfo(file, secure);
  const previous = checkpoint
    ? await recover(checkpoint, signal, vaultId)
    : undefined;
  if (previous?.published) {
    localStorage.removeItem(checkpoint!);
    return previous.version;
  }
  const ticket =
    previous ??
    (await beginUpload(file, { folderId, mode, mime, size }, signal, replace));
  const { version, entryId } = ticket;
  const count = Math.ceil(size / CHUNK);
  const { salt, first, ranges, persist } = plan(
    signal,
    previous,
    version,
    checkpoint,
  );
  let stage: "upload" | "commit" = "upload";
  try {
    await persist();
    await sendParts({
      fingerprint: !!checkpoint,
      first,
      count,
      file,
      secure,
      salt,
      version,
      signal,
      progress,
      persist,
    });
    const body = secure
      ? await during("ENCRYPT", () =>
          sealUpload(entryId, version, file, JSON.stringify({ salt, ranges })),
        )
      : {
          manifest: JSON.stringify({ version, mode, mime, size, salt, ranges }),
        };
    await beforeCommit?.();
    signal.throwIfAborted();
    stage = "commit";
    await during("PUBLISH", () => api.commit(version, body, { signal }));
  } catch (e) {
    await cancelFailed(version, checkpoint, signal, e, stage);
    throw e;
  }
  if (checkpoint) localStorage.removeItem(checkpoint);
  return version;
}

async function sealUpload(
  entryId: string | undefined,
  version: string,
  file: File,
  text: string,
) {
  if (!entryId) throw Error("파일 ID 없음");
  return {
    manifest: await sealManifest(
      version,
      file.size,
      file.type || binaryMime,
      text,
    ),
    encryptedName: await keys().sealDisplay(entryId, version, file.name),
  };
}

async function beginUpload(
  file: File,
  options: Omit<api.Begin, "name">,
  signal: AbortSignal,
  replace?: Item,
) {
  const name = options.mode === "PLAIN" ? file.name : undefined;
  const { id, entryId } = await api.begin(
    { ...options, name, replace: replace?.id, revision: replace?.revision },
    { signal },
  );
  if (!id) throw Error("업로드 ID 없음");
  return { version: id, entryId };
}
async function sendParts({
  fingerprint,
  first,
  count,
  file,
  secure,
  salt,
  version,
  signal,
  progress,
  persist,
}: {
  fingerprint: boolean;
  first: number;
  count: number;
  file: File;
  secure: boolean;
  salt: string;
  version: string;
  signal: AbortSignal;
  progress: (n: number) => void;
  persist: (index: number, digest: string) => Promise<void>;
}) {
  await pipeline(
    first,
    count,
    signal,
    async (i) => {
      signal.throwIfAborted();
      const slice = file.slice(i * CHUNK, (i + 1) * CHUNK);
      const raw = await during("FILE_READ", () => slice.arrayBuffer());
      if (!secure) {
        const digest = await sha(raw);
        return { bytes: raw, digest, checksum: digest };
      }
      // Web Crypto snapshots the plaintext before Comlink transfers ownership.
      const [digest, bytes] = await Promise.all([
        fingerprint ? sha(raw) : undefined,
        during("ENCRYPT", () => encryptPart(version, salt, i, raw, file.size)),
      ]);
      return { bytes, digest, checksum: await sha(bytes) };
    },
    async (i, { bytes, digest, checksum }) => {
      if (digest) await persist(i, digest);
      await during("UPLOAD", () =>
        sendPart(api.getUploadUrl(version, i), bytes, signal, checksum),
      );
      progress((i + 1) / count);
    },
  );
}

function encryptPart(
  version: string,
  salt: string,
  i: number,
  raw: ArrayBuffer,
  size: number,
) {
  const length = Math.min(CHUNK, paddedSize(size) - i * CHUNK);
  const data = raw.byteLength === length ? raw : new ArrayBuffer(length);
  if (data !== raw) new Uint8Array(data).set(new Uint8Array(raw));
  return keys().part("encrypt", version, salt, i, transfer(data, [data]));
}
