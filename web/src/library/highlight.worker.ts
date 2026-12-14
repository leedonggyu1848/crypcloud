import { expose } from "comlink";
import { highlightText } from "./highlight";

const worker = {
  highlight(text: string, format: string) {
    return highlightText(text, format);
  },
};

export type HighlightWorker = typeof worker;
expose(worker);
