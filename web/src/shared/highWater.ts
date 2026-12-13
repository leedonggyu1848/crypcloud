import { z } from "zod";

const id = z.uuid().toLowerCase();
const revision = z.int().nonnegative();
const stamp = z.strictObject({
  revision,
  version: id,
  // null means plain. Missing only on records from the initial foundation.
  envelope: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable()
    .optional(),
  // Explicit null is reserved for a verified legacy row.
  display: z.strictObject({ id, revision }).nullable(),
});
const batch = z.strictObject({
  account: id,
  vaultId: id,
  items: z.array(stamp.extend({ id })).min(1),
});
type Stamp = z.infer<typeof stamp>;
type Batch = z.infer<typeof batch>;

export class MetadataConflict extends Error {
  constructor() {
    super(
      "이 기기에서 확인한 기록과 다릅니다. 변경을 중지했습니다. 목록을 새로 고치세요.",
    );
  }
}

function sameContent(previous: Stamp, next: Stamp) {
  return (
    previous.version === next.version &&
    previous.display?.id === next.display?.id &&
    previous.display?.revision === next.display?.revision
  );
}

function validate(previous: Stamp, next: Stamp) {
  const before = previous.display;
  const after = next.display;
  if (next.revision < previous.revision) throw new MetadataConflict();
  if (next.revision === previous.revision && !sameContent(previous, next))
    throw new MetadataConflict();
  validateEnvelope(previous, next);
  if (
    before &&
    (!after ||
      after.revision < before.revision ||
      (before.revision === after.revision) !== (before.id === after.id))
  )
    throw new MetadataConflict();
}

function validateEnvelope(previous: Stamp, next: Stamp) {
  const before = previous.display;
  const after = next.display;
  // Legacy names can change on any new file revision. A versioned
  // display stays immutable across same-mode content changes.
  if (
    (next.revision === previous.revision ||
      (before && before.revision === after?.revision)) &&
    previous.envelope !== undefined &&
    previous.envelope !== next.envelope
  )
    throw new MetadataConflict();
}

const table = "items";
function connect() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("crypcloud-high-water", 1);
    let blocked = false;
    request.addEventListener("blocked", () => {
      blocked = true;
      reject(Error("다른 탭에서 파일 기록을 사용 중입니다."));
    });
    request.addEventListener("upgradeneeded", () =>
      request.result.createObjectStore(table),
    );
    request.addEventListener("error", () => reject(request.error));
    request.addEventListener("success", () => {
      const db = request.result;
      // An open request can finish after the blocked caller has given up.
      if (blocked) return db.close();
      db.addEventListener("versionchange", () => db.close());
      resolve(db);
    });
  });
}

type Action = "check" | "observe" | "requireCurrent";

// Queue each comparison and its write in the same transaction. Overlapping
// readwrite transactions serialize even on separate tabs/connections.
function compare(
  db: IDBDatabase,
  data: Batch,
  action: Action,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const tx = db.transaction(
      table,
      action === "observe" ? "readwrite" : "readonly",
    );
    const store = tx.objectStore(table);
    let failure: unknown;
    const cancel = () => {
      // A transaction already committing can no longer be cancelled.
      try {
        tx.abort();
      } catch {
        /* settlement handlers still run */
      }
    };
    signal?.addEventListener("abort", cancel);
    tx.addEventListener("complete", () => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    });
    tx.addEventListener("abort", () => {
      signal?.removeEventListener("abort", cancel);
      reject(failure ?? tx.error);
    });

    for (const { id: itemId, ...next } of data.items) {
      const key = [data.account, data.vaultId, itemId];
      // A one-row array distinguishes missing keys from corrupt undefined
      // values without keeping a live cursor for every file in an index.
      const read = store.getAll(key, 1);
      read.addEventListener("success", () => {
        try {
          const previous = read.result.length
            ? stamp.parse(read.result[0])
            : undefined;
          if (previous) validate(previous, next);
          if (
            action === "requireCurrent" &&
            previous?.revision !== next.revision
          )
            throw new MetadataConflict();
          if (
            action === "observe" &&
            (previous?.revision !== next.revision ||
              previous.envelope !== next.envelope)
          )
            store.put(next, key);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      });
    }
  });
}

// "check" never advances trust. Only call "observe" after successful
// verification of the entire supplied batch. "requireCurrent" gates writes
// from a cached selection and rejects even an unobserved higher revision.
export async function highWater(
  action: Action,
  input: Batch,
  signal?: AbortSignal,
) {
  try {
    signal?.throwIfAborted();
    const data = batch.parse(input);
    if (new Set(data.items.map((item) => item.id)).size !== data.items.length)
      throw new MetadataConflict();
    const db = await connect();
    try {
      await compare(db, data, action, signal);
    } finally {
      db.close();
    }
    signal?.throwIfAborted();
  } catch (cause) {
    signal?.throwIfAborted();
    if (cause instanceof MetadataConflict) throw cause;
    throw Error(
      "이 기기에서 파일 기록을 확인할 수 없습니다. 변경을 중지했습니다.",
      { cause },
    );
  }
}
