import { createFile, MP4BoxBuffer, DataStream } from "mp4box";
import * as api from "./generated/client";
import { keys, put } from "./vault";

// Read the movie index first, skipping mdat. Only materialize a single keyframe group at a time.
export async function packageVideo(
  file: File,
  source: string,
  encrypted: boolean,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const movie = createFile(false);
  let ready = false;
  movie.onReady = () => {
    ready = true;
  };
  for (let offset = 0; !ready && offset < file.size;) {
    signal.throwIfAborted();
    const bytes = await file.slice(offset, offset + 1024 * 1024).arrayBuffer();
    const next = movie.appendBuffer(
      MP4BoxBuffer.fromArrayBuffer(bytes, offset),
    );
    if (!ready && next <= offset) throw Error("MP4 인덱스를 읽지 못했습니다.");
    offset = next;
  }
  if (!ready) throw Error("영상 정보 없음");
  const info = movie.getInfo();
  const video = info.videoTracks[0],
    audio = info.audioTracks[0];
  if (
    !video?.codec.startsWith("avc1") ||
    (audio && !audio.codec.startsWith("mp4a")) ||
    info.isFragmented
  )
    throw Error("지원하지 않는 코덱");
  const tracks = audio ? [video, audio] : [video];
  const samples = tracks.map((t) => movie.getTrackSamplesInfo(t.id));
  const cuts = [0];
  for (const sample of samples[0]) {
    const time = sample.dts / video.timescale;
    if (sample.is_sync && time - cuts[cuts.length - 1] >= 3.95) cuts.push(time);
  }
  cuts.push(video.duration / video.timescale);
  const durations = cuts
    .slice(1)
    .map((time, i) => +(time - cuts[i]).toFixed(6));
  if (durations.some((d) => d <= 0 || !Number.isFinite(d)))
    throw Error("재생 시간 오류");
  tracks.forEach((t) => movie.setSegmentOptions(t.id, null, {}));
  const init = movie.initializeSegmentation().buffer;
  const id = (
    await api.beginPlayback(source, { count: cuts.length }, { signal })
  ).id!;
  const salt = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  );
  async function save(data: ArrayBuffer, index: number) {
    const payload = encrypted
      ? await keys().part("encrypt", id, salt, index, data)
      : data;
    await put(
      api.getUploadUrl(id, index),
      payload,
      "application/octet-stream",
      signal,
    );
    progress((index + 1) / cuts.length);
  }
  try {
    await save(init, 0);
    const start = tracks.map(() => 0);
    for (let index = 1; index < cuts.length; index++) {
      signal.throwIfAborted();
      const stream = new DataStream();
      for (let t = 0; t < tracks.length; t++) {
        const list = samples[t];
        let end = start[t];
        while (
          end < list.length &&
          (index === cuts.length - 1 ||
            list[end].dts < tracks[t].timescale * cuts[index] - 0.01)
        )
          end++;
        if (end === start[t]) continue;
        const group = list.slice(start[t], end);
        let first = Infinity,
          last = 0;
        for (const s of group) {
          first = Math.min(first, s.offset);
          last = Math.max(last, s.offset + s.size);
        }
        if (last > file.size || last - first > 32 * 1024 * 1024)
          throw Error("영상 구간 크기 초과");
        const buffer = await file.slice(first, last).arrayBuffer();
        for (const s of group) {
          s.data = new Uint8Array(
            buffer.slice(s.offset - first, s.offset - first + s.size),
          );
          s.alreadyRead = s.size;
        }
        movie.createFragment(tracks[t].id, start[t], end - 1, stream);
        for (const s of group) {
          s.data = undefined;
          s.alreadyRead = 0;
        }
        start[t] = end;
      }
      await save(stream.buffer, index);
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
