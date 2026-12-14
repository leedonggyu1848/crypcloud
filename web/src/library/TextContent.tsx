import { Component, lazy, Suspense, type ReactNode } from "react";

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

function PlainText({
  text,
  truncated,
}: {
  text: string;
  truncated: boolean;
}) {
  return (
    <div className="text-preview plain-preview">
      {truncated && (
        <p className="text-preview-notice">
          원본이 더 길어 앞부분만 표시합니다.
        </p>
      )}
      <pre>{text}</pre>
    </div>
  );
}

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
  const plain = <PlainText text={text} truncated={truncated} />;
  const resetKey = `${format ?? ""}\0${text.length}\0${text.slice(0, 64)}`;

  if (format === "md") {
    return (
      <PreviewBoundary resetKey={resetKey} fallback={plain}>
        <Suspense fallback={plain}>
          <MarkdownPreview text={text} truncated={truncated} />
        </Suspense>
      </PreviewBoundary>
    );
  }

  if (format && CODE_FORMATS.has(format)) {
    return (
      <PreviewBoundary resetKey={resetKey} fallback={plain}>
        <Suspense fallback={plain}>
          <CodePreview text={text} format={format} truncated={truncated} />
        </Suspense>
      </PreviewBoundary>
    );
  }

  return plain;
}
