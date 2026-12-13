import { transfer } from "comlink";
import { createFile, MP4BoxBuffer, DataStream, type Sample } from "mp4box";
import * as api from "../api/generated/client";
import { keys } from "../vault/keys";
import { put } from "../transfer/parts";

async function readIndex(file: File, signal: AbortSignal) {
  const movie = createFile(false);
  let ready = false;
  movie.onReady = () => {
    ready = true;
  };
  let offset = 0;
  while (offset < file.size) {
    signal.throwIfAborted();
    const bytes = await file.slice(offset, offset + 1024 * 1024).arrayBuffer();
    const next = movie.appendBuffer(
      MP4BoxBuffer.fromArrayBuffer(bytes, offset),
    );
    if (ready) return movie;
    if (next <= offset) throw Error("MP4 인덱스를 읽지 못했습니다.");
    offset = next;
  }
  throw Error("영상 정보 없음");
}

type Movie = Awaited<ReturnType<typeof readIndex>>;
function validDurations(values: number[]) {
  return values.length > 0 && values.every((d) => Number.isFinite(d) && d > 0);
}
function trackPlan(movie: Movie) {
  const info = movie.getInfo();
  const [video] = info.videoTracks,
    [audio] = info.audioTracks;
  if (
    !video?.codec.startsWith("avc1") ||
    (audio && !audio.codec.startsWith("mp4a")) ||
    info.isFragmented
  )
    throw Error("지원하지 않는 코덱");
  const tracks = (audio ? [video, audio] : [video]).map(({ id, timescale }) => {
    movie.setSegmentOptions(id, null, {});
    return { id, timescale, samples: movie.getTrackSamplesInfo(id), start: 0 };
  });
  const cuts: number[] = [];
  let prev = 0;
  for (const sample of movie.getTrackSamplesInfo(video.id)) {
    const time = sample.dts / video.timescale;
    if (sample.is_sync && time - prev >= 3.95) {
      cuts.push(time);
      prev = time;
    }
  }
  const duration = video.duration / video.timescale;
  if (duration > prev) cuts.push(duration);
  let last = 0;
  const durations = cuts.map((cut) => {
    const seconds = +(cut - last).toFixed(6);
    last = cut;
    return seconds;
  });
  if (!validDurations(durations)) throw Error("재생 시간 오류");
  return {
    tracks,
    cuts,
    durations,
    init: movie.initializeSegmentation().buffer,
  };
}

async function loadSamples(file: File, group: Sample[]) {
  let first = Infinity,
    last = 0;
  for (const sample of group) {
    first = Math.min(first, sample.offset);
    last = Math.max(last, sample.offset + sample.size);
  }
  if (last > file.size || last - first > 32 * 1024 * 1024)
    throw Error("영상 구간 크기 초과");
  const buffer = await file.slice(first, last).arrayBuffer();
  for (const sample of group) {
    sample.data = new Uint8Array(
      buffer.slice(sample.offset - first, sample.offset - first + sample.size),
    );
    sample.alreadyRead = sample.size;
  }
}

async function segment(
  file: File,
  movie: Movie,
  tracks: ReturnType<typeof trackPlan>["tracks"],
  cut: number,
) {
  const stream = new DataStream();
  for (const track of tracks) {
    const { samples, start, timescale, id } = track;
    let end = start;
    while ((samples[end]?.dts ?? Infinity) < timescale * cut - 0.01) end++;
    if (end === start) continue;
    const group = samples.slice(start, end);
    await loadSamples(file, group);
    movie.createFragment(id, start, end - 1, stream);
    for (const sample of group) {
      sample.data = undefined;
      sample.alreadyRead = 0;
    }
    track.start = end;
  }
  return stream.buffer;
}

export async function packageVideo(
  file: File,
  source: string,
  encrypted: boolean,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const movie = await readIndex(file, signal);
  const { tracks, cuts, durations, init } = trackPlan(movie);
  const count = cuts.length + 1;
  const { id } = await api.beginPlayback(source, { count }, { signal });
  if (!id) throw Error("재생 사본 ID 없음");
  const salt = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
  const save = async (data: ArrayBuffer, index: number) => {
    const payload = encrypted
      ? await keys().part("encrypt", id, salt, index, transfer(data, [data]))
      : data;
    await put(
      api.getUploadUrl(id, index),
      payload,
      "application/octet-stream",
      signal,
    );
    progress((index + 1) / count);
  };
  try {
    await save(init, 0);
    for (const [i, cut] of cuts.entries()) {
      signal.throwIfAborted();
      const boundary = i === cuts.length - 1 ? Infinity : cut;
      await save(await segment(file, movie, tracks, boundary), i + 1);
    }
    const meta = JSON.stringify({ id, source, salt, durations });
    const manifest = encrypted
      ? await keys().seal("playback/" + id, meta)
      : meta;
    await api.commit(id, { manifest }, { signal });
  } catch (e) {
    await api.cancel(id).catch(() => {});
    throw e;
  }
}
