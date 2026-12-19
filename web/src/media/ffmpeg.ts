import { encoded } from "./workerProgress";
import { bridge } from "./ffmpegIO";
import { during, mark } from "../api/failureStep";
import createCore from "@ffmpeg/core";
import wasmURL from "@ffmpeg/core/wasm?url";
import { MATROSKA, WEBM } from "mediabunny";
import { targetSize } from "./copyProfile";
import { openRemux } from "./mp4";
import { aacBitrate, frameRate, framesPerSegment } from "./renditions";
import { open, timeline, type Profile } from "./transcode";
import { memoryBudget, SOURCE_READ_BYTES, type VideoInput } from "./videoInput";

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
    const end = Math.min(start + SOURCE_READ_BYTES, file.size);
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
    const copyAudio =
      audio &&
      (await audio.getCodec()) === "aac" &&
      (await audio.getFirstTimestamp()) <= 0;
    return {
      duration,
      bitrate: profile.bitrate,
      demuxer: format === MATROSKA || format === WEBM ? "matroska" : "mov",
      video: "0:v:" + (video.number - 1),
      filter: `scale=${width}:${height},setsar=1,fps=${frameRate}:start_time=0:round=up`,
      audio: audio
        ? [
            "-map",
            "0:a:" + (audio.number - 1),
            "-c:a",
            ...(copyAudio
              ? ["copy"]
              : [
                  "aac",
                  "-af",
                  "aresample=48000:first_pts=0",
                  "-b:a",
                  String(aacBitrate),
                  "-ac",
                  "2",
                  "-ar",
                  "48000",
                ]),
          ]
        : ["-an"],
    };
  } finally {
    input.dispose();
  }
}

type Options = Awaited<ReturnType<typeof settings>>;
function args(options: Options, path: string, threads: number) {
  return [
    "-v",
    "error",
    "-xerror",
    "-protocol_whitelist",
    "file",
    "-f",
    options.demuxer,
    "-threads",
    String(threads),
    "-i",
    path,
    "-map",
    options.video,
    ...options.audio,
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-filter_threads",
    String(threads),
    "-vf",
    options.filter,
    "-c:v",
    "libx264",
    "-threads",
    String(threads),
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    String(options.bitrate),
    "-g",
    String(framesPerSegment),
    "-sc_threshold",
    "0",
    "-bf",
    "0",
    "-t",
    String(Math.ceil(options.duration * frameRate) / frameRate),
  ];
}

async function singleCore() {
  return createCore({
    mainScriptUrlOrBlob: "#" + btoa(JSON.stringify({ wasmURL })),
  });
}

export async function streamFFmpeg(
  file: VideoInput,
  profile: Profile,
  shared: SharedArrayBuffer,
  exchange: MessagePort,
  threads: number,
) {
  const options = await during("ANALYZE", () => settings(file, profile));
  const durations = timeline(options.duration);
  const core = await during("FFMPEG_LOAD", async () =>
    threads > 1 ? (await import("./ffmpegMulti")).multiCore() : singleCore(),
  );
  const io = bridge(shared, exchange);
  const path =
    file instanceof File ? await stage(core.FS, file) : io.mount(core.FS, file);
  const output = io.output(core.FS, durations.length + 1);
  let previous = -1;
  if (threads > 1) exchange.postMessage(null, []);
  core.setProgress(({ time }) => {
    if (threads > 1 && time > previous) {
      previous = time;
      exchange.postMessage(null, []);
    }
    encoded(time / 1e6);
  });
  // AAC priming must not shift the start of every video fragment.
  const code = core.exec(
    ...args(options, path, threads),
    ...(options.audio[0] === "-map"
      ? ["-bsf:a", "noise=drop='lt(pts,0)'"]
      : []),
    "-avoid_negative_ts",
    "disabled",
    "-movflags",
    "+frag_keyframe+empty_moov+default_base_moof+skip_trailer",
    "-flush_packets",
    "1",
    "-f",
    "mp4",
    "/dev/videoout",
  );
  if (code !== 0) throw Error("FFmpeg 영상 변환 실패");
  output.finish();
  return durations;
}

// One core per segment worker. Terminating the worker also interrupts synchronous
// encoding and releases the in-memory filesystem on success, cancellation or failure.
export async function convertWithFFmpeg(
  file: VideoInput,
  profile: Profile,
  signal: AbortSignal,
) {
  const options = await during("ANALYZE", () => settings(file, profile));
  const core = await during("FFMPEG_LOAD", singleCore);
  const fs = core.FS;
  const path = await during("FILE_READ", () => stage(fs, file));
  const limit = memoryBudget - (file instanceof File ? 0 : file.size);
  const output = "/copy.mp4";
  core.setProgress(({ time }) => encoded(time / 1e6));
  const code = core.exec(
    ...args(options, path, 1),
    "-fs",
    String(limit),
    output,
  );
  if (!(file instanceof File)) fs.unlink(path);
  if (code !== 0) throw Error("FFmpeg 영상 변환 실패");
  return during("FFMPEG_OUTPUT", () =>
    verifyOutput(fs, output, limit, options.duration, signal),
  );
}
async function verifyOutput(
  fs: FileSystem,
  output: string,
  limit: number,
  duration: number,
  signal: AbortSignal,
) {
  const size = fs.stat(output).size;
  if (size >= limit)
    throw mark(Error("FFmpeg 변환 용량 초과"), "FFMPEG_MEMORY");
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
  const durations = timeline(duration);
  if (
    plan.durations.length !== durations.length ||
    plan.durations.some(
      (value, i) => Math.abs(value - durations[i]!) > 1 / frameRate + 0.000001,
    )
  )
    throw mark(Error("FFmpeg 재생 구간 불일치"), "FFMPEG_OUTPUT");
  return { ...plan, durations };
}
