import { qualityHeights, type Quality } from "../shared/playbackQuality";

const mib = 1024 * 1024;
const limits = { 360: 256, 720: 768, 1080: 1024 };
const nameFor = (height: Quality) => "crypcloud-pending-video-" + height;

function remove(name: string) {
  return new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.addEventListener("success", () => resolve());
    req.addEventListener("error", () => reject(req.error));
    req.addEventListener("blocked", () => reject(Error("임시 저장소 사용 중")));
  });
}

// A different tab may still own a live key. Only delete under its exclusive lock.
export async function cleanFragmentStores() {
  if (!navigator.locks) return;
  await Promise.all(
    qualityHeights.map((height) => {
      const name = nameFor(height);
      return navigator.locks.request(
        name,
        { ifAvailable: true },
        async (lock) => {
          if (lock) await remove(name);
        },
      );
    }),
  );
}

function open(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.addEventListener("upgradeneeded", () =>
      req.result.createObjectStore("parts"),
    );
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error));
  });
}

function transaction(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest,
) {
  return new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction("parts", mode);
    const req = run(tx.objectStore("parts"));
    tx.addEventListener("complete", () => resolve(req.result));
    tx.addEventListener("abort", () => reject(tx.error));
  });
}

// Each store has a fresh, non-extractable key. A sequence number is never
// retried under that key, even when a write fails after encryption.
function cipher(index: number) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, index);
  return { name: "AES-GCM", iv };
}

function fragments(
  db: IDBDatabase,
  key: CryptoKey,
  limit: number,
  signal: AbortSignal,
) {
  let used = 0,
    next = 0;
  return {
    async put(data: ArrayBuffer, index: number) {
      if (index !== next || used + data.byteLength + 16 > limit) return false;
      next++;
      const sealed = await crypto.subtle.encrypt(cipher(index), key, data);
      signal.throwIfAborted();
      await transaction(db, "readwrite", (s) => s.add(sealed, index));
      used += sealed.byteLength;
      return true;
    },
    async take(index: number) {
      signal.throwIfAborted();
      const sealed = await transaction(db, "readonly", (s) => s.get(index));
      if (!(sealed instanceof ArrayBuffer)) throw Error("임시 조각 누락");
      const data = await crypto.subtle.decrypt(cipher(index), key, sealed);
      await transaction(db, "readwrite", (s) => s.delete(index));
      used -= sealed.byteLength;
      signal.throwIfAborted();
      return data;
    },
  };
}

type Store = ReturnType<typeof fragments> & { close: () => Promise<void> };

export async function openFragmentStore(
  height: Quality,
  signal: AbortSignal,
): Promise<Store | undefined> {
  if (!navigator.locks || !globalThis.indexedDB) return undefined;
  const { quota = 0, usage = 0 } = await navigator.storage.estimate();
  const limit = Math.min(limits[height] * mib, (quota - usage) / 4);
  if (limit < 16 * mib || signal.aborted) return undefined;
  const name = nameFor(height);
  return new Promise((resolve) => {
    const done = navigator.locks.request(
      name,
      { ifAvailable: true },
      async (lock) => {
        if (!lock || signal.aborted) return;
        await remove(name);
        const key = await crypto.subtle.generateKey(
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        );
        const db = await open(name);
        try {
          await new Promise<void>((resolveRelease) => {
            const release = () => resolveRelease();
            if (signal.aborted) {
              release();
              return;
            }
            const close = async () => {
              signal.removeEventListener("abort", release);
              release();
              await done.catch(() => {});
            };
            signal.addEventListener("abort", release, { once: true });
            resolve({ ...fragments(db, key, limit, signal), close });
          });
        } finally {
          db.close();
          await remove(name);
        }
      },
    );
    void done.then(
      () => resolve(undefined),
      () => resolve(undefined),
    );
  });
}
