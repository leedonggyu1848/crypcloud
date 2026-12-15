import { runCopyPlans } from "../src/media/runCopyPlans";
import * as api from "../src/api/generated/client";
import { request, setCsrf } from "../src/api/http";
import { snapshotSchema } from "../src/api/schemas";
import { keys } from "../src/vault/keys";
import { upload } from "../src/transfer/upload";
import { originalBytes } from "../src/transfer/originalReader";
import { inspectOptions, type VideoOptions } from "../src/media/packageVideo";
import { listRenditions, loadRendition } from "../src/media/playback";
import { sha } from "../src/shared/binary";

const signal = AbortSignal.timeout(7200000);
let vaultId: string, file: File, options: VideoOptions, last: string;
async function session() {
  const s = await request<{ csrf: string; accountId: string }>("/api/session");
  setCsrf(s.csrf, s.accountId);
}
export async function setup(password: string, forceFFmpeg = false) {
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
  if (forceFFmpeg) for (const q of options.qualities) q.plan.ffmpeg = true;
}

export async function run({ mode, delay }: { mode: string; delay: number }) {
  const source =
    mode === "plain" || mode === "encrypted"
      ? new File(Array(8).fill(file), crypto.randomUUID())
      : new File([file], crypto.randomUUID() + ".mp4", { type: file.type });
  let firstPut = 0,
    firstMedia = 0,
    started = 0;
  const began = performance.now();
  const puts: number[] = [];
  let bytesSent = 0;
  const send = window.fetch;
  window.fetch = async (...args) => {
    if (args[1]?.method !== "PUT") return send(...args);
    const t = performance.now();
    if (args[1].body instanceof Blob) bytesSent += args[1].body.size;
    const index = started++ - Math.ceil(source.size / 4194304);
    if (index === 0) firstPut = t - began;
    if (index === 1) firstMedia = t - began;
    const response = await send(...args);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    puts.push(performance.now() - t);
    return response;
  };
  try {
    const start = performance.now();
    const version = upload(
      source,
      undefined,
      mode !== "plain",
      signal,
      () => {},
      vaultId,
    );

    const selections: Record<string, number[]> = {
      base: [0],
      single: [720],
      multi: [360, 720],
    };
    const chosen = (selections[mode] ?? []).map((height) => {
      const selected = options.qualities.find((q) => q.height === height);
      if (height && !selected) throw Error("Missing quality");
      return selected ?? { plan: options.base, height: undefined };
    });
    const engines = new Set<string>();
    const copies = runCopyPlans(
      version,
      chosen,
      source,
      signal,
      () => {},
      (rows) => {
        for (const row of rows) if (row.engine) engines.add(row.engine);
      },
    );
    last = await version;
    const original = performance.now() - start;
    if ((await copies).completed.length !== chosen.length)
      throw Error("Missing copy");
    return {
      mode,
      firstPut,
      firstMedia,
      delay,
      original,
      total: performance.now() - start,
      bytes: source.size,
      bytesSent,
      engines: [...engines],
      puts,
    };
  } finally {
    window.fetch = send;
  }
}

async function checkTracks(blob: Blob) {
  const { BlobSource, Input, MP4, EncodedPacketSink } =
    await import("mediabunny");
  const input = new Input({ source: new BlobSource(blob), formats: [MP4] });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (
      !video ||
      !audio ||
      (await audio.getCodec()) !== "aac" ||
      (await video.getCodec()) !== "avc"
    )
      throw Error("Missing H.264/AAC");
    let frames = 0;
    for await (const packet of new EncodedPacketSink(video).packets(
      undefined,
      undefined,
      { metadataOnly: true },
    )) {
      if (packet.byteLength === 0) throw Error("Empty packet");
      frames++;
    }
    if (
      frames !== Math.round(options.base.duration * 30) ||
      Math.abs((await audio.computeDuration()) - options.base.duration) > 0.05
    )
      throw Error("Unexpected playback duration or frame count");
    return frames;
  } finally {
    input.dispose();
  }
}
export async function verify() {
  const item = snapshotSchema
    .parse(await api.browse())
    .files.find((row) => row.version === last)!;
  const reader = await originalBytes(item, signal);
  if (reader.size !== file.size) throw Error("Original length mismatch");
  const block = 4 * 1024 * 1024;
  for (let start = 0; start < reader.size; start += block) {
    const end = Math.min(reader.size, start + block);
    if (
      (await sha(await reader.read(start, end))) !==
      (await sha(await file.slice(start, end).arrayBuffer()))
    )
      throw Error("Original mismatch");
  }
  const copies = await listRenditions(item, signal);
  if (copies.length !== 2) throw Error("Missing copies");
  const metrics = [];
  for (const copy of copies) {
    const playback = await loadRendition(item, copy, signal);
    const parts: Blob[] = [];
    for (let i = 0; i <= playback.timeline.length; i++) {
      parts.push(new Blob([await playback.segment(i, signal)]));
    }
    const video = document.createElement("video");
    video.muted = true;
    const blob = new Blob(parts, { type: "video/mp4" });
    const frames = await checkTracks(blob);
    const { acceleration } = await import("../src/media/copyProfile");
    const { videoBitrateForHeight } = await import("../src/media/renditions");
    const hardware = await acceleration(
      (copy.height * 16) / 9,
      copy.height,
      videoBitrateForHeight(copy.height),
    );
    metrics.push({
      height: copy.height,
      bytes: blob.size,
      frames,
      hardwareSupported: !!hardware,
    });
    video.src = URL.createObjectURL(blob);
    try {
      await video.play();
      if (video.videoHeight !== copy.height)
        throw Error("Unexpected resolution");
      for (const time of [options.base.duration - 1, 13, 2]) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("Seek failed")), 15000);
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
  return metrics;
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
