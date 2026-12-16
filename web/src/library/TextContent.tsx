import { Component, lazy, Suspense, type ReactNode } from "react";
import { textFormatOptions } from "./textFormatRegistry";

const renderers = {
  code: lazy(() => import("./CodePreview")),
  json: lazy(() => import("./JsonPreview")),
  markdown: lazy(() => import("./MarkdownPreview")),
};

export type TextContentProps = {
  text: string;
  format: string | null;
  truncated: boolean;
};

type BoundaryProps = {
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

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function TextContent({ text, format, truncated }: TextContentProps) {
  const plain = (
    <div className="text-preview plain-preview">
      <pre>{text}</pre>
    </div>
  );
  const resetKey = `${format ?? ""}\0${text.length}\0${text.slice(0, 64)}`;

  const preview = textFormatOptions(format)?.preview;
  if (!format || !preview || preview === "plain") return plain;
  const Source = renderers[preview];
  return (
    <PreviewBoundary key={resetKey} fallback={plain}>
      <Suspense fallback={<PreviewPending />}>
        <Source text={text} format={format} truncated={truncated} />
      </Suspense>
    </PreviewBoundary>
  );
}

export function PreviewPending() {
  return (
    <div className="preview-pending">
      <progress aria-label="미리보기 준비 중" />
    </div>
  );
}
