import type { Activity } from "../../../media/copyActivity";
import type { UploadRow } from "./uploads";

export type VideoProgress = {
  name: string;
  original: number;
  processed: number;
  published: boolean;
  heights: number[];
  completed: number[];
  activities?: Activity[];
};

export type ObserveVideo = (video?: VideoProgress) => void;

// The original and local encoders can advance concurrently. Each accounts
// for half the file's progress, regardless of the order of their callbacks.
export function trackVideo(
  row: UploadRow,
  heights: number[],
  report: (fraction: number) => void,
  observe?: ObserveVideo,
) {
  let video: VideoProgress = {
    name: row.file.webkitRelativePath || row.file.name,
    original: 0,
    processed: 0,
    published: false,
    heights,
    completed: [],
    activities: row.secure ? [] : undefined,
  };
  function update(patch: Partial<VideoProgress>) {
    video = { ...video, ...patch };
    observe?.(video);
  }
  const advance = () => report((video.original + video.processed) / 2);
  observe?.(video);
  return {
    upload(this: void, original: number) {
      update({ original });
      advance();
    },
    publish() {
      update({ original: 1, published: true });
      advance();
    },
    process(this: void, processed: number, completed?: number[]) {
      update({ processed, ...(completed && { completed }) });
      advance();
    },
    observe: observe && ((activities: Activity[]) => update({ activities })),
  };
}
