import { isolateHistory } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { FormatResult, FormatRequest, Parser } from "./prettier";

function format(request: FormatRequest, signal: AbortSignal) {
  const worker = new Worker(new URL("./format.worker.ts", import.meta.url), {
    type: "module",
  });
  const stop = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  return new Promise<FormatResult>((resolve, reject) => {
    const abort = () => {
      const reason: unknown = stop.reason;
      reject(
        reason instanceof DOMException && reason.name === "TimeoutError"
          ? Error("서식 정리 시간이 초과되었습니다.", { cause: reason })
          : reason,
      );
    };
    if (stop.aborted) return abort();
    stop.addEventListener("abort", abort, { once: true });
    worker.addEventListener("error", () =>
      reject(Error("Prettier를 불러오지 못했습니다.")),
    );
    worker.addEventListener(
      "message",
      ({ data }: MessageEvent<FormatResult | null>) => {
        if (data) resolve(data);
        else reject(Error("서식을 적용할 수 없습니다. 문법을 확인하세요."));
      },
    );
    worker.postMessage(request, []);
  }).finally(() => worker.terminate());
}

export async function formatEditor(
  editor: EditorView,
  parser: Parser,
  signal: AbortSignal,
) {
  const { doc, selection } = editor.state;
  const text = doc.toString();
  const result = await format(
    { parser, text, cursorOffset: selection.main.head },
    signal,
  );
  signal.throwIfAborted();
  if (editor.state.doc !== doc) return;
  if (text !== result.formatted) {
    editor.dispatch({
      changes: { from: 0, to: doc.length, insert: result.formatted },
      selection: { anchor: result.cursorOffset },
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
  }
  editor.focus();
}
