import { Component, lazy, Suspense, type ReactNode } from "react";

const JsonPreview = lazy(() => import("./JsonPreview"));
const JSON_FORMATS = new Set(["json", "jsonl", "json5", "jsonc"]);
const MarkdownPreview = lazy(() => import("./MarkdownPreview"));
const CodePreview = lazy(() =>
  import("./CodePreview").then((mod) => ({ default: mod.CodePreview })),
);

const CODE_FORMATS = new Set([
  "js",
  "jsx",
  "ts",
  "tsx",
  "py",
  "java",
  "kt",
  "go",
  "rs",
  "c",
  "cpp",
  "sh",
  "sql",
  "html",
  "css",
  "json",
  "jsonc",
  "json5",
  "jsonl",
  "yaml",
  "toml",
  "ini",
  "env",
  "xml",
  "csv",
  "tsv",
  "diff",
  "log",
]);

export type TextContentProps = {
  text: string;
  format: string | null;
  truncated: boolean;
};

type BoundaryProps = {
  resetKey: string;
  fallback: ReactNode;
  children: ReactNode;
};

type BoundaryState = {
  failed: boolean;
};

class PreviewBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override componentDidUpdate(prevProps: BoundaryProps) {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function TextContent({ text, format, truncated }: TextContentProps) {
  const plain = <div className="text-preview plain-preview"><pre>{text}</pre></div>;
  const resetKey = `${format ?? ""}\0${text.length}\0${text.slice(0, 64)}`;

  if (!format || (format !== "md" && !CODE_FORMATS.has(format))) return plain;
  const Source = JSON_FORMATS.has(format) ? JsonPreview : CodePreview;
  return (
    <PreviewBoundary resetKey={resetKey} fallback={plain}>
      <Suspense fallback={plain}>
        {format === "md" ? <MarkdownPreview text={text} truncated={truncated} /> :
          <Source text={text} format={format} truncated={truncated} />}
      </Suspense>
    </PreviewBoundary>
  );
}
