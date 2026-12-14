import { readBytes, type VideoInput, type StoredInput } from "./videoInput";
import { openRemux } from "./mp4";
import { inspect, transcode, standard, type Profile } from "./transcode";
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
const worker = {
  connect(size: number, read: StoredInput["read"]) {
    stored = { size, read };
  },
  async inspect(input: File | null, profile?: Profile, server = false) {
    const file = input ?? stored;
    if (server) return inspect(file, profile, true);
    const result = await inspect(file, profile);
    if (!result.profile && !result.problem) {
      try {
        await open(file);
      } catch {
        return inspect(file, standard);
      }
    }
    return result;
  },
  async transcode(
    file: File | null,
    profile: Profile,
    save: ((data: ArrayBuffer, index: number) => Promise<void>) & {
      [releaseProxy]?: () => void;
    },
  ) {
    try {
      return await transcode(file ?? stored, profile, (data, i) =>
        save(transfer(data, [data]), i),
      );
    } finally {
      save[releaseProxy]?.();
    }
  },
  async start(file: File | null) {
    plan = await open(file ?? stored);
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
