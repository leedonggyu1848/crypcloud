import { parseRows } from "./parse";

self.addEventListener(
  "message",
  ({ data }: MessageEvent<{ text: string; format: string }>) => {
    self.postMessage(parseRows(data.text, data.format), {});
  },
);
