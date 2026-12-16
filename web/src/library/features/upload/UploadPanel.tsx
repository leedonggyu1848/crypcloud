import { confirmAction } from "../../../shared/decisionStore";
import { FilePlus, FolderOpen, KeyRound, Upload, Plus } from "lucide-react";
import { originalNameNotice, size } from "../../library";
import { hasDuplicate } from "../../duplicates";
import { useEffect, useState, useMemo } from "react";
import {
  useUploadDraft,
  type UploadContext,
  type UploadState,
} from "./useUploadDraft";
import { importProblem } from "../../folders";
import type { VideoOptions } from "../../../media/packageVideo";
import { useVideoPlans } from "./useVideoPlans";
import { Protection } from "./Protection";
import { pickFiles } from "./picker";

type PickerProps = Pick<
  UploadState,
  | "busy"
  | "item"
  | "start"
  | "append"
  | "notify"
  | "uploads"
  | "folder"
  | "folders"
  | "opened"
> & { blocked: boolean };
function useDuplicateNotice({
  blocked,
  item,
  uploads,
  folder,
  folders,
  opened,
}: PickerProps) {
  const [check, setCheck] = useState<{
    uploads: typeof uploads;
    notice: string;
  }>();
  const notice = check?.uploads === uploads ? check.notice : "";
  useEffect(() => {
    if (blocked || item || !uploads.length) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const files = uploads
      .filter((row) => row.status !== "저장 완료")
      .map((row) => row.file);
    async function checkNames() {
      try {
        const match = await hasDuplicate(
          files,
          folder,
          folders,
          opened,
          signal,
        );
        if (!signal.aborted)
          setCheck({
            uploads,
            notice: match ? "동일 이름 · 새 파일로 추가" : "",
          });
      } catch {
        if (!signal.aborted)
          setCheck({ uploads, notice: "동일 이름을 확인하지 못했습니다." });
      }
    }
    void checkNames();
    return () => controller.abort();
  }, [blocked, item, uploads, folder, folders, opened]);

  return notice;
}

function PickerButtons({ busy, item, start, append, uploads }: PickerProps) {
  const selected = uploads.length > 0;
  return (
    <div className="flex">
      <label className="picker">
        <FilePlus />
        {selected ? "다시 선택" : "파일 선택"}
        <input
          className="sr-only"
          aria-label="업로드할 파일"
          disabled={busy}
          type="file"
          multiple={!item}
          onChange={(e) => {
            const batch = [...(e.target.files || [])];
            if (batch.length) start(batch);
            e.target.value = "";
          }}
        />
      </label>
      {!item && selected && (
        <button disabled={busy} onClick={() => pickFiles(false, append)}>
          <Plus />
          파일 추가
        </button>
      )}
      {!item && (
        <button
          disabled={busy}
          onClick={(e) => {
            e.preventDefault();
            pickFiles(true, append);
          }}
        >
          <FolderOpen />
          {selected ? "폴더 추가" : "폴더 선택"}
        </button>
      )}
    </div>
  );
}

function FilePicker(props: PickerProps) {
  const { busy, item, start, append, blocked, notify } = props;
  const selected = props.uploads.length > 0;
  const notice = useDuplicateNotice(props);
  return (
    <>
      <div
        className={selected ? "drop has-files" : "drop"}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const batch = [...e.dataTransfer.files];
          if (busy || !batch.length) return;
          if (item && batch.length !== 1) {
            notify("원본을 교체하려면 파일 한 개만 선택하세요.");
            return;
          }
          if (item) start(batch);
          else append(batch);
        }}
      >
        {!selected && <Upload />}
        <span>
          {item
            ? "파일 한 개 끌어다 놓기"
            : selected
              ? "끌어다 놓아 파일 추가"
              : "파일 끌어다 놓기"}
        </span>
        <PickerButtons {...props} />
      </div>
      {!blocked && notice && <output className="warning">{notice}</output>}
    </>
  );
}
function useImportCheck(state: UploadState) {
  const { opened, uploads, folder, folders } = state;
  const pending = useMemo(
    () => uploads.filter((row) => row.status !== "저장 완료"),
    [uploads],
  );
  const protect = state.protectFolders;
  const problem = useMemo(
    () =>
      importProblem(
        folder,
        folders,
        pending.map((row) => row.file),
        protect,
      ),
    [folder, folders, pending, protect],
  );
  const needsKey =
    !opened &&
    (problem?.unlock || protect || pending.some((row) => row.secure));
  return { pending, problem, needsKey };
}
export function UploadPanel(context: UploadContext) {
  const draft = useUploadDraft(context.initialFiles, context.notify);
  if (context.resumePanel) return null;
  return <UploadForm {...context} {...draft} />;
}
function UploadForm(state: UploadState) {
  const plans = useVideoPlans(state);
  const { uploads, busy } = state;
  const check = useImportCheck(state);
  const { pending, problem } = check;
  return (
    <>
      <p>
        {state.item
          ? "교체할 파일 · " + state.item.display
          : "저장 위치 · " + state.path(state.folder)}
      </p>
      <FilePicker
        key={problem ? "blocked" : "ready"}
        {...state}
        blocked={!!problem}
      />
      {uploads.some((row) => row.file.webkitRelativePath) && (
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={state.protectFolders}
            onChange={(e) => state.setProtectFolders(e.target.checked)}
          />
          새 폴더명 암호화
        </label>
      )}
      {!!pending.length && (
        <output className="upload-total">
          파일 {pending.length}개 · 원본{" "}
          {size(pending.reduce((sum, row) => sum + row.file.size, 0))}
        </output>
      )}
      <Protection plans={plans} {...state} />
      {problem && <p role="alert">{problem.message}</p>}
      <UploadFooter state={state} plans={plans} check={check} />
    </>
  );
}

function UploadFooter({
  state,
  plans,
  check,
}: {
  state: UploadState;
  plans?: Map<File, VideoOptions>;
  check: ReturnType<typeof useImportCheck>;
}) {
  const { busy, requestKeys } = state;
  const { pending, problem, needsKey } = check;
  if (!pending.length || (problem && !problem.unlock)) return null;
  return (
    <div className="upload-footer">
      {pending.some((row) => !row.secure) && (
        <p className="warning">
          서버에서 비암호화 파일의 이름과 내용을 볼 수 있습니다.
        </p>
      )}
      {needsKey ? (
        <button disabled={busy} onClick={requestKeys}>
          <KeyRound />
          {problem?.unlock || state.data?.keyCheck ? "키 잠금 해제" : "키 설정"}
        </button>
      ) : (
        <UploadButton plans={plans} state={state} count={pending.length} />
      )}
    </div>
  );
}

function UploadButton({
  plans,
  state,
  count,
}: {
  plans?: Map<File, VideoOptions>;
  state: UploadState;
  count: number;
}) {
  const { busy, item, data, enqueue, stream } = state;
  return (
    <button
      disabled={busy || !data || (stream && !plans)}
      className="primary"
      onClick={async () => {
        const [first] = state.uploads;
        if (!data || !first) return;
        if (
          item &&
          !(await confirmAction(
            item.display +
              " 원본을 교체할까요?\n이전 원본은 24시간 보관됩니다." +
              originalNameNotice(
                item.mode,
                first.secure ? "ENCRYPTED" : "PLAIN",
              ),
          ))
        )
          return;
        enqueue({
          uploads: state.uploads,
          folder: state.folder,
          protectFolders: state.protectFolders,
          item,
          vaultId: data.vaultId,
          guard: state.guard,
          plans,
        });
        state.close();
      }}
    >
      <Upload />
      {item ? "교체" : count + "개 업로드"}
    </button>
  );
}
