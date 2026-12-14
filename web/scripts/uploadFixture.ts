import * as api from "../src/api/generated/client";
import { request, setCsrf } from "../src/api/http";
import { snapshotSchema } from "../src/api/schemas";
import { keys } from "../src/vault/keys";
import { upload } from "../src/transfer/upload";
import { originalBytes } from "../src/transfer/originalReader";
import {
  inspectOptions,
  packageVideo,
  type VideoOptions,
} from "../src/media/packageVideo";
import { listRenditions, loadRendition } from "../src/media/playback";
import { sha } from "../src/shared/binary";

const signal = AbortSignal.timeout(900000);
let vaultId: string, file: File, options: VideoOptions, last: string;
async function session() {
  const s = await request<{ csrf: string; accountId: string }>("/api/session");
  setCsrf(s.csrf, s.accountId);
}
export async function setup(password: string) {
  await session();
  await api.login({ username: "admin", password });
  await session();
  const library = await api.browse();
  if (!library.vaultId || library.keyCheck || library.used !== 0)
    throw Error("Expected an empty test vault");
  vaultId = library.vaultId;
  const worker = keys();
  const check = await worker.unlock(
    new File([await worker.generate(vaultId, "")], "key"),
    vaultId,
    undefined,
    "",
  );
  await api.register({ value: check });
  file = document.querySelector("input")!.files![0]!;
  options = await inspectOptions(file, signal);
}

export async function run({ mode, delay }: { mode: string; delay: number }) {
  const source =
    mode === "plain" || mode === "encrypted"
      ? new File(Array(8).fill(file), crypto.randomUUID())
      : new File([file], crypto.randomUUID() + ".mp4", { type: file.type });
  const puts: number[] = [];
  const send = window.fetch;
  window.fetch = async (...args) => {
    if (args[1]?.method !== "PUT") return send(...args);
    const t = performance.now();
    const response = await send(...args);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    puts.push(performance.now() - t);
    return response;
  };
  try {
    const start = performance.now();
    last = await upload(
      source,
      undefined,
      mode !== "plain",
      signal,
      () => {},
      vaultId,
    );
    const original = performance.now() - start;
    const selections: Record<string, number[]> = {
      base: [0],
      single: [720],
      multi: [360, 720],
    };
    for (const height of selections[mode] ?? []) {
      const selected = options.qualities.find((q) => q.height === height);
      if (height && !selected) throw Error("Missing quality");
      await packageVideo(
        source,
        last,
        signal,
        () => {},
        selected?.plan ?? options.base,
        selected?.height,
      );
    }
    return {
      mode,
      delay,
      original,
      total: performance.now() - start,
      bytes: source.size,
      puts,
    };
  } finally {
    window.fetch = send;
  }
}

export async function verify() {
  const item = snapshotSchema
    .parse(await api.browse())
    .files.find((row) => row.version === last)!;
  const reader = await originalBytes(item, signal);
  if (
    (await sha(await reader.read(0, reader.size))) !==
    (await sha(await file.arrayBuffer()))
  )
    throw Error("Original mismatch");
  const copies = await listRenditions(item, signal);
  if (copies.length !== 2) throw Error("Missing copies");
  for (const copy of copies) {
    const playback = await loadRendition(item, copy, signal);
    const parts: ArrayBuffer[] = [];
    for (let i = 0; i <= playback.timeline.length; i++)
      parts.push(await playback.segment(i, signal));
    const video = document.createElement("video");
    video.muted = true;
    video.src = URL.createObjectURL(new Blob(parts, { type: "video/mp4" }));
    try {
      await video.play();
      if (video.videoHeight !== copy.height)
        throw Error("Unexpected resolution");
      for (const time of [13, 2]) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("Seek failed")), 5000);
          video.addEventListener(
            "seeked",
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
          video.currentTime = time;
        });
      }
    } finally {
      video.pause();
      URL.revokeObjectURL(video.src);
      playback.clear();
    }
  }
}

// Real Web Crypto and checkpoints with instant network acknowledgements.
// Run after verification so the mocked PUTs cannot affect playback checks.
export async function measureStages() {
  const { transcode, standard } = await import("../src/media/transcode");

  const source = new File(Array(8).fill(file), crypto.randomUUID());
  const send = window.fetch;
  window.fetch = async () =>
    Response.json({ id: crypto.randomUUID(), entryId: crypto.randomUUID() });
  const start = performance.now();
  try {
    await upload(source, undefined, true, signal, () => {}, vaultId);
  } finally {
    window.fetch = send;
  }
  const preparationMs = performance.now() - start;
  const videoStart = performance.now();
  let bytes = 0;
  await transcode(file, standard, async (data) => {
    bytes += data.byteLength;
  });
  const videoMs = performance.now() - videoStart;
  return { preparationMs, videoMs, bytes };
}
