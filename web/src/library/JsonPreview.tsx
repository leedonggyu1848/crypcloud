import { useEffect, useMemo, useState } from "react";
import CodePreview from "./CodePreview";
import { FoldButtons, JsonTree } from "./json/JsonTree";
import type { Row } from "./json/rows";
import "./json/preview.css";

type Props = { text: string; format: string; truncated: boolean };

function JsonDocument({ rows, ...props }: Props & { rows: Row[] }) {
  const [raw, setRaw] = useState(false);
  const [folded, fold] = useState(new Set<number>());
  const [location, setLocation] = useState<{ line: number }>();
  const hasDuplicates = useMemo(
    () => rows.some((row) => row.duplicate),
    [rows],
  );
  const warning = hasDuplicates && (
    <small className="json-warning">중복 키가 있습니다.</small>
  );
  const error =
    rows.length === 1 && rows[0]!.kind === "Error" ? rows[0] : undefined;
  function showError(sourceLine: number) {
    setLocation({ line: sourceLine });
    setRaw(true);
  }
  if (raw && !error)
    return (
      <div className="json-preview">
        <CodePreview
          {...props}
          jump={location}
          tools={
            <>
              <button onClick={() => setRaw(false)}>정렬 보기</button>
              {warning}
            </>
          }
        />
      </div>
    );
  return (
    <div className="json-preview">
      {error ? (
        <button className="json-warning" onClick={() => showError(error.line!)}>
          {error.error}
        </button>
      ) : (
        <div className="flex json-tools">
          <button onClick={() => setRaw(true)}>원문 보기</button>
          <FoldButtons rows={rows} fold={fold} />
          {warning}
        </div>
      )}
      {error ? (
        <CodePreview {...props} jump={location} />
      ) : (
        <JsonTree
          rows={rows}
          text={props.text}
          showError={showError}
          folded={folded}
          fold={fold}
        />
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
