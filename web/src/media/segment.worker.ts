import { openRemux } from "./mp4";
import { inspect, transcode, standard, type Profile } from "./transcode";
import { expose, transfer, releaseProxy } from "comlink";
const lifetime = new AbortController().signal;
function open(file: File) {
  return openRemux(
    {
      size: file.size,
      read: (first, last) => file.slice(first, last).arrayBuffer(),
    },
    lifetime,
  );
}
let plan: Awaited<ReturnType<typeof open>>;
const worker = {
  async inspect(file: File, profile?: Profile) {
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
    file: File,
    profile: Profile,
    save: ((data: ArrayBuffer, index: number) => Promise<void>) & {
      [releaseProxy]?: () => void;
    },
  ) {
    try {
      return await transcode(file, profile, (data, i) =>
        save(transfer(data, [data]), i),
      );
    } finally {
      save[releaseProxy]?.();
    }
  },
  async start(file: File) {
    plan = await open(file);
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
