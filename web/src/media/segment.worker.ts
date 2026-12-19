import { standardProfile } from "./renditions";
import { sharedEncode } from "./sharedEncode";
import { during, stepOf } from "../api/failureStep";
import { readBytes, type VideoInput, type StoredInput } from "./videoInput";
import { openRemux } from "./mp4";
import { inspect, transcode, type Profile } from "./transcode";
import { expose, transfer, releaseProxy } from "comlink";
const lifetime = new AbortController().signal;
function open(file: VideoInput) {
  return openRemux(
    {
      size: file.size,
      read: (first, last) => readBytes(file, first, last),
    },
    lifetime,
  );
}
let plan: Awaited<ReturnType<typeof open>>;
let stored: StoredInput;
let readFailed = false;
const worker = {
  connect(size: number, read: StoredInput["read"]) {
    stored = {
      size,
      async read(first, last) {
        try {
          return await read(first, last);
        } catch (error) {
          readFailed = true;
          throw error;
        }
      },
    };
  },
  async inspect(input: File | null, profile?: Profile, server = false) {
    const file = input ?? stored;
    if (server) return inspect(file, profile, true);
    const result = await inspect(file, profile);
    if (!result.profile && !result.problem) {
      try {
        await open(file);
      } catch {
        return inspect(file, standardProfile);
      }
    }
    return result;
  },
  async encode(
    file: File | null,
    profiles: Profile[],
    downscale: boolean,
    save: ((
      target: number,
      data: ArrayBuffer,
      index: number,
    ) => Promise<void>) & { [releaseProxy]?: () => void },
    software = false,
  ) {
    const saves = profiles.map(
      (_, target) => (data: ArrayBuffer, index: number) =>
        save(target, transfer(data, [data]), index),
    );
    try {
      return !downscale
        ? await transcode(file ?? stored, profiles[0]!, saves[0]!, true)
        : await sharedEncode(file ?? stored, profiles, saves, software);
    } catch (error) {
      if (readFailed) throw error;
      return stepOf(error) ?? "CONVERSION_RUN";
    } finally {
      save[releaseProxy]?.();
    }
  },
  async transcode(
    file: File | null,
    profile: Profile,
    save: ((data: ArrayBuffer, index: number) => Promise<void>) & {
      [releaseProxy]?: () => void;
    },
  ) {
    let saveFailed = false;
    try {
      return await transcode(file ?? stored, profile, async (data, i) => {
        try {
          await save(transfer(data, [data]), i);
        } catch (error) {
          saveFailed = true;
          throw error;
        }
      });
    } catch (error) {
      if (saveFailed || readFailed) throw error;
      return stepOf(error) ?? "CONVERSION_RUN";
    } finally {
      save[releaseProxy]?.();
    }
  },
  async stream(
    file: File | null,
    profile: Profile,
    shared: SharedArrayBuffer,
    exchange: MessagePort,
    threads: number,
  ) {
    try {
      const { streamFFmpeg } = await during(
        "FFMPEG_LOAD",
        () => import("./ffmpeg"),
      );
      return await streamFFmpeg(
        file ?? stored,
        profile,
        shared,
        exchange,
        threads,
      );
    } catch (error) {
      if (readFailed) throw error;
      return stepOf(error) ?? "FFMPEG_RUN";
    } finally {
      exchange.close();
    }
  },
  async start(file: File | null, profile?: Profile) {
    try {
      if (profile) {
        const { convertWithFFmpeg } = await during(
          "FFMPEG_LOAD",
          () => import("./ffmpeg"),
        );
        plan = await convertWithFFmpeg(file ?? stored, profile, lifetime);
      } else {
        plan = await open(file ?? stored);
      }
    } catch (error) {
      return {
        failure:
          stepOf(error) ??
          (profile ? ("FFMPEG_RUN" as const) : ("REMUX" as const)),
      };
    }
    return transfer({ durations: plan.durations, init: plan.init }, [
      plan.init,
    ]);
  },
  async next(i: number) {
    const data = await plan.next(i, lifetime);
    return transfer(data, [data]);
  },
};
export type SegmentWorker = typeof worker;
expose(worker);
