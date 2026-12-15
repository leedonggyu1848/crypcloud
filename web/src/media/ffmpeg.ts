import createCore from "@ffmpeg/core";
import wasmURL from "@ffmpeg/core/wasm?url";
import { MATROSKA, WEBM } from "mediabunny";
import { targetSize } from "./copyProfile";
import { openRemux } from "./mp4";
import { keyframeIntervalUs } from "./renditions";
import { open, timeline, type Profile } from "./transcode";
import { memoryBudget, type VideoInput } from "./videoInput";

type FileSystem = Awaited<ReturnType<typeof createCore>>["FS"];

async function stage(fs: FileSystem, file: VideoInput) {
  if (file instanceof File) {
    fs.mkdir("/input");
    fs.mount(
      fs.filesystems.WORKERFS,
      { blobs: [{ name: "video", data: file }] },
      "/input",
    );
    return "/input/video";
  }
  const stream = fs.open("/source", "w");
  for (let start = 0; start < file.size;) {
    const end = Math.min(start + 4 * 1024 * 1024, file.size);
    const data = new Uint8Array(await file.read(start, end));
    if (
      data.length !== end - start ||
      fs.write(stream, data, 0, data.length, start) !== data.length
    )
      throw Error("영상 원본 읽기 실패");
    start = end;
  }
  fs.close(stream);
  return "/source";
}

async function settings(file: VideoInput, profile: Profile) {
  const input = open(file);
  try {
    const video = (await input.getPrimaryVideoTrack())!;
    const audio = await input.getPrimaryAudioTrack();
    const format = await input.getFormat();
    const duration = await video.computeDuration();
    const { width, height } = targetSize(
      await video.getDisplayWidth(),
      await video.getDisplayHeight(),
      profile,
    );
    return {
      duration,
      demuxer: format === MATROSKA || format === WEBM ? "matroska" : "mov",
      video: "0:v:" + (video.number - 1),
      filter: `scale=${width}:${height},setsar=1,fps=30:start_time=0:round=up`,
      audio: audio
        ? [
            "-map",
            "0:a:" + (audio.number - 1),
            "-c:a",
            ...((await audio.getCodec()) === "aac"
              ? ["copy"]
              : ["aac", "-b:a", "128k", "-ac", "2", "-ar", "48000"]),
          ]
        : ["-an"],
    };
  } finally {
    input.dispose();
  }
}

// One core per segment worker. Terminating the worker also interrupts synchronous
// encoding and releases the in-memory filesystem on success, cancellation or failure.
export async function convertWithFFmpeg(
  file: VideoInput,
  profile: Profile,
  signal: AbortSignal,
) {
  const options = await settings(file, profile);
  const core = await createCore({
    mainScriptUrlOrBlob: "#" + btoa(JSON.stringify({ wasmURL })),
  });
  const fs = core.FS;
  const path = await stage(fs, file);
  const limit = memoryBudget - (file instanceof File ? 0 : file.size);
  const output = "/copy.mp4";
  const code = core.exec(
    "-v",
    "error",
    "-xerror",
    "-protocol_whitelist",
    "file",
    "-f",
    options.demuxer,
    "-i",
    path,
    "-map",
    options.video,
    ...options.audio,
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-vf",
    options.filter,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    String(profile.bitrate),
    "-g",
    String((30 * keyframeIntervalUs) / 1_000_000),
    "-sc_threshold",
    "0",
    "-bf",
    "0",
    "-t",
    String(Math.ceil(options.duration * 30) / 30),
    "-fs",
    String(limit),
    output,
  );
  if (!(file instanceof File)) fs.unlink(path);
  if (code !== 0) throw Error("FFmpeg 영상 변환 실패");
  const size = fs.stat(output).size;
  if (size >= limit) throw Error("FFmpeg 변환 용량 초과");
  const stream = fs.open(output, "r");
  const plan = await openRemux(
    {
      size,
      async read(first, last) {
        const data = new Uint8Array(last - first);
        if (fs.read(stream, data, 0, data.length, first) !== data.length)
          throw Error("FFmpeg 변환 결과 읽기 실패");
        return data.buffer;
      },
    },
    signal,
  );
  const durations = timeline(options.duration);
  if (
    plan.durations.length !== durations.length ||
    plan.durations.some(
      (value, i) => Math.abs(value - durations[i]!) > 1 / 30 + 0.000001,
    )
  )
    throw Error("FFmpeg 재생 구간 불일치");
  return { ...plan, durations };
}
