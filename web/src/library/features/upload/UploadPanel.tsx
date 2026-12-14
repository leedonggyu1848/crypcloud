import { FilePlus, FolderOpen, KeyRound, Upload, Info } from "lucide-react";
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

type PickerProps = Pick<
  UploadState,
  "busy" | "item" | "start" | "uploads" | "folder" | "folders" | "opened"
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

function FilePicker(props: PickerProps) {
  const { busy, item, start, uploads, blocked } = props;
  const notice = useDuplicateNotice(props);
  return (
    <>
      <div
        className="drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const batch = [...e.dataTransfer.files];
          if (!busy && batch.length && (!item || batch.length === 1))
            start(batch);
        }}
      >
        <Upload />
        <span>{item ? "파일 한 개 끌어다 놓기" : "파일 끌어다 놓기"}</span>
        <div className="flex">
          <label className="picker">
            <FilePlus />
            파일 선택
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
          {!item && (
            <button
              disabled={busy}
              onClick={(e) => {
                const picker = document.createElement("input");
                picker.type = "file";
                picker.webkitdirectory = true;
                picker.addEventListener("change", () => {
                  if (picker.files?.length) start([...picker.files]);
                });
                e.preventDefault();
                picker.click();
              }}
            >
              <FolderOpen />
              폴더 선택
            </button>
          )}
        </div>
      </div>
      {uploads.some(({ file }) => file.webkitRelativePath) && (
        <details>
          <summary>
            <Info />
            폴더 가져오기 안내
          </summary>
          같은 이름의 폴더는 기존 보호 방식을 유지하며 병합합니다. 새 폴더명
          암호화 시 같은 이름의 일반 폴더는 먼저 전환하세요.
        </details>
      )}
      {!blocked && notice && <p>{notice}</p>}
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
  const { uploads, busy, requestKeys } = state;
  const { pending, problem, needsKey } = useImportCheck(state);
  return (
    <>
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
          새 폴더명 암호화 (해제 시 서버에 공개)
        </label>
      )}
      <Protection plans={plans} {...state} />{" "}
      {problem && <p role="alert">{problem.message}</p>}
      {!!pending.length &&
        (!problem || problem.unlock) &&
        (needsKey ? (
          <button disabled={busy} onClick={requestKeys}>
            <KeyRound />
            {problem?.unlock ? "키 잠금 해제" : "키 설정"}
          </button>
        ) : (
          <>
            <small>
              업로드 중에도 파일을 탐색할 수 있습니다. 전송이 끝날 때까지 이
              탭을 열어 두세요.
            </small>
            <UploadButton plans={plans} state={state} count={pending.length} />
          </>
        ))}
    </>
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
      onClick={() => {
        if (!data) return;
        if (
          item &&
          !window.confirm(
            "원본을 교체할까요? 보호 방식이 같으면 현재 이름을 유지하고, 바뀌면 새 원본의 이름을 사용합니다. 이전 원본은 24시간 보관되며 이미 받은 사본은 그대로 남습니다.",
          )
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
