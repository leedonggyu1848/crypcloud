import { useEffect, useRef, useState } from "react";
import { CodePreview } from "./CodePreview";
import { JsonTree } from "./json/JsonTree";
import type { Row } from "./json/rows";
import "./json/preview.css";

type Props = { text: string; format: string; truncated: boolean };

function Raw({ location, ...props }: Props & { location?: { line: number } }) {
  const raw = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!location) return undefined;
    const root = raw.current!;
    function locate() {
      const target = root.querySelector(`[data-line="${location!.line}"]`);
      if (!target) return;
      target.classList.add("json-error-line");
      target.scrollIntoView({ block: "center" });
    }
    const observer = new MutationObserver(locate);
    observer.observe(root, { childList: true, subtree: true });
    locate();
    return () => observer.disconnect();
  }, [location]);
  return (
    <div ref={raw}>
      <CodePreview {...props} />
    </div>
  );
}

function JsonDocument({ rows, ...props }: Props & { rows: Row[] }) {
  const [raw, setRaw] = useState(false);
  const [location, setLocation] = useState<{ line: number }>();
  const error =
    rows.length === 1 && rows[0]!.kind === "Error" ? rows[0] : undefined;
  function showError(sourceLine: number) {
    setLocation({ line: sourceLine });
    setRaw(true);
  }
  return (
    <div className="json-preview">
      {error ? (
        <button className="json-warning" onClick={() => showError(error.line!)}>
          {error.error}
        </button>
      ) : (
        <div className="flex json-tools">
          <button aria-pressed={!raw} onClick={() => setRaw(false)}>
            정렬 보기
          </button>
          <button aria-pressed={raw} onClick={() => setRaw(true)}>
            원문 보기
          </button>
          {rows.some((row) => row.duplicate) && (
            <small className="json-warning">중복 키가 있습니다.</small>
          )}
        </div>
      )}
      {raw || error ? (
        <Raw {...props} location={location} />
      ) : (
        <JsonTree rows={rows} text={props.text} showError={showError} />
      )}
    </div>
  );
}

export default function JsonPreview(props: Props) {
  const { text, format, truncated } = props;
  const [result, complete] = useState<{
    text: string;
    format: string;
    rows?: Row[];
  }>();
  useEffect(() => {
    if (truncated) return undefined;
    const fallback = () => complete({ text, format });
    try {
      const worker = new Worker(
        new URL("./json/parse.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.addEventListener("message", ({ data }: MessageEvent<Row[]>) => {
        complete({ text, format, rows: data });
        worker.terminate();
      });
      worker.addEventListener("error", fallback);
      worker.postMessage({ text, format }, []);
      return () => worker.terminate();
    } catch {
      fallback();
      return undefined;
    }
  }, [text, format, truncated]);
  if (truncated) return <CodePreview {...props} />;
  if (result?.text !== text || result.format !== format)
    return <p>JSON을 분석하는 중…</p>;
  if (!result.rows?.length) return <CodePreview {...props} />;
  return <JsonDocument {...props} rows={result.rows} />;
}
