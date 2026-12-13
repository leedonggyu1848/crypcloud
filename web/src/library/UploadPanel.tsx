import {
  FilePlus,
  FolderOpen,
  KeyRound,
  Upload,
  Info,
  Lock,
  LockOpen,
} from "lucide-react";
import { hasDuplicate } from "./duplicates";
import { uploadBatch } from "./uploads";
import { useEffect, useState, useMemo } from "react";
import type { WorkspaceState } from "./useWorkspace";
import { size } from "./library";
import { upload } from "../transfer/upload";
import { thumbnail } from "../media/thumbnail";
import { folderResolver, importProblem } from "./folders";
function FilePicker({
  blocked,
  busy,
  item,
  start,
  uploads,
  folder,
  folders,
  opened,
}: Pick<
  WorkspaceState,
  "busy" | "item" | "start" | "uploads" | "folder" | "folders" | "opened"
> & { blocked: boolean }) {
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
  return (
    <>
      <div
        className="drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const batch = [...e.dataTransfer.files];
          if (!busy && batch.length && (!item || batch.length === 1))
            start(batch, item);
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
                if (batch.length) start(batch, item);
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
function Protection({
  uploads,
  setUploads,
  busy,
  stream,
  enableStream,
}: Pick<
  WorkspaceState,
  "uploads" | "setUploads" | "busy" | "stream" | "enableStream"
>) {
  return (
    <>
      {uploads.map(({ file: f, secure, status, resumable }, i) => (
        <label key={i} className="upload-row">
          <span>
            {f.webkitRelativePath || f.name}
            <small>
              {size(f.size)} · {status}
            </small>
          </span>
          {secure ? <Lock /> : <LockOpen />}
          <select
            disabled={busy || status === "저장 완료"}
            value={secure ? "secure" : "plain"}
            onChange={(e) =>
              setUploads(
                uploads.map((row, j) =>
                  j === i
                    ? {
                        ...row,
                        secure: e.target.value === "secure",
                        resumable: false,
                      }
                    : row,
                ),
              )
            }
          >
            <option value="secure">암호화</option>
            <option value="plain">비암호화</option>
          </select>
          {resumable && (
            <small>
              이 파일은 24시간 내 이 브라우저에서 같은 폴더·파일·보호 방식을
              선택하면 이어서 올릴 수 있습니다.
            </small>
          )}
        </label>
      ))}
      {uploads.some(({ file: f }) => f.type === "video/mp4") && (
        <>
          <div className="flex">
            <label className="stream">
              MP4 재생용 사본
              <input
                type="checkbox"
                role="switch"
                aria-describedby="copy-warning"
                aria-checked={stream}
                checked={stream}
                disabled={busy}
                onChange={(e) => enableStream(e.target.checked)}
              />
            </label>
          </div>
          <small id="copy-warning">
            사본은 저장 공간을 추가로 사용합니다. 소리가 있는 MP4(H.264/AAC)는
            사본 재생에 실패한 사례가 있습니다. 재생이 안 되면 파일 정보에서
            원본을 다운로드하세요.
          </small>
        </>
      )}
      {uploads.some((row) => !row.secure) && (
        <p className="warning">
          서버에서 비암호화 파일의 이름과 내용을 볼 수 있습니다.
        </p>
      )}
    </>
  );
}
function useImportCheck(state: WorkspaceState) {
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
export function UploadPanel(state: WorkspaceState) {
  const { uploads, busy, show } = state;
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
      <Protection {...state} />{" "}
      {problem && <p role="alert">{problem.message}</p>}
      {!!pending.length &&
        (!problem || problem.unlock) &&
        (needsKey ? (
          <button disabled={busy} onClick={() => show("키 관리")}>
            <KeyRound />
            {problem?.unlock ? "키 잠금 해제" : "키 설정"}
          </button>
        ) : (
          <UploadButton state={state} count={pending.length} />
        ))}
    </>
  );
}

function UploadButton({
  state,
  count,
}: {
  state: WorkspaceState;
  count: number;
}) {
  const {
    setUploads,
    uploads,
    busy,
    run,
    folder,
    folders,
    progress,
    data,
    item,
    stream,
    nav,
    notify,
  } = state;
  return (
    <button
      disabled={busy || !data}
      className="primary"
      onClick={() =>
        (!item ||
          window.confirm(
            "원본을 교체할까요? 보호 방식이 같으면 현재 이름을 유지하고, 바뀌면 새 원본의 이름을 사용합니다. 이전 원본은 24시간 보관되며 이미 받은 사본은 그대로 남습니다.",
          )) &&
        run(async (signal) => {
          let failed = false;
          const resolve = folderResolver(folder, folders, state.protectFolders);
          await uploadBatch(
            uploads,
            signal,
            progress,
            setUploads,
            async ({ file: f, secure }, report, saved, resumable) => {
              signal.throwIfAborted();
              const v = await upload(
                f,
                await resolve(f, signal),
                secure,
                signal,
                (n) => report(stream && f.type === "video/mp4" ? n / 2 : n),
                data!.vaultId,
                item,
                resumable,
                item ? () => state.guard([item], signal) : undefined,
              );
              saved();
              if (stream && f.type === "video/mp4") {
                try {
                  const { packageVideo } =
                    await import("../media/packageVideo");
                  await packageVideo(f, v, secure, signal, (n) =>
                    report(0.5 + n / 2),
                  );
                } catch {
                  failed = true;
                }
              }
              if (!secure)
                await thumbnail(f, v, signal).catch(() => {
                  if (!signal.aborted) failed = true;
                });
            },
          );
          nav(folder);
          if (failed)
            notify(
              "원본을 저장했습니다. 일부 썸네일 또는 재생용 사본을 만들지 못했습니다.",
            );
        })
      }
    >
      <Upload />
      {item ? "교체" : count + "개 업로드"}
    </button>
  );
}
