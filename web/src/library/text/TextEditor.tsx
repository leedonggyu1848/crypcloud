import { WandSparkles } from "lucide-react";
import { textFormatOptions } from "../textFormatRegistry";
import { formatEditor } from "./formatEditor";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { askName } from "../../shared/decisionStore";
import { basicSetup } from "codemirror";
import { EditorView } from "@codemirror/view";
import { EditorState, StateEffect, Compartment } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { TextContent } from "../TextContent";
import type { WorkspaceState } from "../useWorkspace";
import type { View } from "../library";
import { normalized, type TextSource } from "./encoding";
import { editedFile, save, type Conflict, type SaveState } from "./save";
import { diagnostic } from "./diagnostics";
import { language } from "./languages";
import { useDirtyGuard } from "./leave";
import "./editor.css";

type Props = {
  item: View;
  state: SaveState & Pick<WorkspaceState, "read" | "busy" | "close" | "open">;
  source: TextSource;
  mime: string;
  format: string | null;
};

function CodeInput({
  viewRef,
  initial,
  format,
  change,
  busy,
}: {
  viewRef: React.RefObject<EditorView | null>;
  initial: string;
  format: string | null;
  change: (text: string) => void;
  busy: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [editable] = useState(() => new Compartment());
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        basicSetup,
        oneDark,
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({
          tabindex: "0",
          "aria-label": "파일 내용",
          spellcheck: "false",
        }),
        editable.of(EditorState.readOnly.of(false)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) change(update.state.doc.toString());
        }),
      ],
    });
    viewRef.current = editor;
    editor.focus();
    void language(format)
      ?.then((grammar) => {
        if (viewRef.current === editor)
          editor.dispatch({ effects: StateEffect.appendConfig.of(grammar) });
        return undefined;
      })
      .catch(() => undefined);
    return () => {
      editor.destroy();
      viewRef.current = null;
    };
  }, [initial, format, change, editable, viewRef]);
  useLayoutEffect(() => {
    viewRef.current?.dispatch({
      effects: editable.reconfigure(EditorState.readOnly.of(busy)),
    });
  }, [busy, editable, viewRef]);
  return <div ref={host} />;
}

function useDiagnostic(format: string | null, draft: string) {
  const [problem, set] = useState("");
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void diagnostic(format, draft).then((result) => {
        if (active) set(result);
        return undefined;
      });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [draft, format]);
  return problem;
}

function useSave({ state, item, source, mime }: Props, draft: string) {
  const [conflict, set] = useState<Conflict>();
  const dirty = draft !== normalized(source.text);
  const release = useDirtyGuard(dirty);
  async function submit(target = item, asNew = false) {
    if (!dirty || state.busy) return;
    const name = asNew
      ? await askName("새 파일 이름", item.display)
      : target.display;
    if (name === null) return;
    void state.read(async (signal) => {
      const file = await editedFile(name, mime, source, draft);
      if (!file) return;
      const result = await save(state, target, file, signal, asNew);
      if (result) set(result);
      else {
        release();
        state.close();
      }
    }, true);
  }
  return { dirty, conflict, submit };
}
function FormatButton({
  state,
  format,
  viewRef,
}: Pick<Props, "state" | "format"> & {
  viewRef: React.RefObject<EditorView | null>;
}) {
  const parser = textFormatOptions(format)?.formatter;
  if (!parser) return null;
  return (
    <button
      disabled={state.busy}
      title="Prettier로 서식 정리"
      onClick={() => {
        const editor = viewRef.current;
        if (editor)
          void state.read(
            (signal) => formatEditor(editor, parser, signal),
            true,
          );
      }}
    >
      <WandSparkles />
      Prettier
    </button>
  );
}
export default function TextEditor(props: Props) {
  const { state, item, source, format } = props;
  const viewRef = useRef<EditorView | null>(null);
  const [draft, change] = useState(() => normalized(source.text));
  const { dirty, submit, conflict } = useSave(props, draft);
  const problem = useDiagnostic(format, draft);
  const [preview, toggle] = useState(false);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!conflict && !document.querySelector('[role="alertdialog"]'))
          void submit();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [submit, conflict]);
  return (
    <section className="text-editor">
      <div className="flex flex-wrap">
        <strong>
          {item.display}
          {dirty && " *"}
        </strong>
        <Encoding source={source} />
        {!preview && (
          <FormatButton state={state} format={format} viewRef={viewRef} />
        )}
        {format === "md" && (
          <button onClick={() => toggle(!preview)}>
            {preview ? "편집" : "서식 미리보기"}
          </button>
        )}
        <button
          className="primary"
          disabled={!dirty || state.busy || !!conflict}
          onClick={() => submit()}
        >
          저장
        </button>
      </div>
      <div hidden={preview}>
        <CodeInput
          viewRef={viewRef}
          initial={normalized(source.text)}
          format={format}
          change={change}
          busy={state.busy}
        />
      </div>
      {preview && (
        <TextContent text={draft} format={format} truncated={false} />
      )}
      {problem && <p role="alert">{problem}</p>}
      {conflict && (
        <ConflictOptions
          state={state}
          item={item}
          latest={conflict.latest}
          submit={submit}
        />
      )}
    </section>
  );
}
function ConflictOptions({
  state,
  item,
  latest,
  submit,
}: {
  state: Props["state"];
  item: View;
  latest?: View;
  submit: ReturnType<typeof useSave>["submit"];
}) {
  return (
    <>
      <p role="alert">
        편집 중 파일이 변경되었거나 삭제되었습니다. 현재 편집 내용은 저장되지
        않았습니다.
      </p>
      <div className="flex flex-wrap">
        <button disabled={state.busy} onClick={() => submit(item, true)}>
          다른 이름으로 저장
        </button>
        <button
          disabled={state.busy || !latest}
          onClick={() => latest && state.open(latest, false, true)}
        >
          최신 내용 다시 열기
        </button>
        <button
          disabled={state.busy || latest?.mode !== item.mode}
          onClick={() => submit(latest)}
        >
          그래도 덮어쓰기
        </button>
      </div>
    </>
  );
}

function Encoding({ source }: { source: TextSource }) {
  return (
    <small>
      {source.encoding}
      {source.bom ? " BOM" : ""} ·{" "}
      {source.text.includes("\r\n") ? "CRLF" : "LF"}
    </small>
  );
}
