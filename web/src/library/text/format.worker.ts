import { formatDocument, type FormatRequest } from "./prettier";

self.addEventListener("message", ({ data }: MessageEvent<FormatRequest>) => {
  void formatDocument(data).then(
    (result) => self.postMessage(result, {}),
    () => self.postMessage(null, {}),
  );
});
