import {
  FilePlus,
  FolderOpen,
  KeyRound,
  Upload,
  Info,
  Lock,
  LockOpen,
} from "lucide-react";
import { useMemo } from "react";
import type { WorkspaceState } from "./useWorkspace";
import { size } from "./library";
import { upload } from "../transfer/upload";
import { thumbnail } from "../media/thumbnail";
import { folderResolver } from "./folders";
function FilePicker({
  busy,
  item,
  start,
  files,
  items,
}: Pick<WorkspaceState, "busy" | "item" | "start" | "files" | "items">) {
  const names = useMemo(() => new Set(items.map((f) => f.display)), [items]);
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
      {files.some((f) => f.webkitRelativePath) && (
        <details>
          <summary>
            <Info />
            폴더 가져오기 안내
          </summary>
          하위 구조를 유지하고 같은 이름의 폴더에 병합합니다. 서버에서 폴더명을
          볼 수 있습니다.
        </details>
      )}
      {files.some((f) => names.has(f.name)) && !item && (
        <p>동일 이름 · 새 파일로 추가</p>
      )}
    </>
  );
}
function Protection({
  files,
  modes,
  protect,
  busy,
  stream,
  enableStream,
}: Pick<
  WorkspaceState,
  "files" | "modes" | "protect" | "busy" | "stream" | "enableStream"
>) {
  return (
    <>
      {" "}
      {files.map((f, i) => (
        <label key={i} className="upload-row">
          <span>
            {f.webkitRelativePath || f.name}
            <small>{size(f.size)}</small>
          </span>
          {modes[i] ? <Lock /> : <LockOpen />}
          <select
            disabled={busy}
            value={modes[i] ? "secure" : "plain"}
            onChange={(e) =>
              protect(
                modes.map((m, j) =>
                  j === i ? e.target.value === "secure" : m,
                ),
              )
            }
          >
            <option value="secure">암호화</option>
            <option value="plain">비암호화</option>
          </select>
        </label>
      ))}
      {files.some((f) => f.type === "video/mp4") && (
        <div className="flex">
          <label className="stream">
            MP4 재생용 사본
            <input
              type="checkbox"
              role="switch"
              aria-checked={stream}
              checked={stream}
              disabled={busy}
              onChange={(e) => enableStream(e.target.checked)}
            />
          </label>
          <details>
            <summary aria-label="사본 저장 안내">
              <Info />
            </summary>
            저장 공간을 추가로 사용합니다.
          </details>
        </div>
      )}
      {modes.includes(false) && (
        <p className="warning">
          서버에서 비암호화 파일의 이름과 내용을 볼 수 있습니다.
        </p>
      )}
    </>
  );
}
export function UploadPanel(state: WorkspaceState) {
  const {
    message,
    opened,
    modes,
    busy,
    show,
    files,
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
    <>
      <FilePicker {...state} />
      <Protection {...state} />{" "}
      {message && files.some((f) => f.size > 4194304) && (
        <p>
          전송 중단 시 24시간 내 이 브라우저에서 같은 폴더·파일·보호 방식을
          선택하면 이어서 올릴 수 있습니다.
        </p>
      )}
      {!!files.length &&
        (!opened && modes.includes(true) ? (
          <button disabled={busy} onClick={() => show("키 관리")}>
            <KeyRound />키 설정
          </button>
        ) : (
          <button
            disabled={busy || !files.length}
            className="primary"
            onClick={() =>
              (!item ||
                window.confirm(
                  "원본을 교체할까요? 이전 원본은 24시간 보관되며 이미 받은 사본은 그대로 남습니다.",
                )) &&
              run(async (signal) => {
                let failed = false;
                const resolve = folderResolver(folder, folders);
                await uploadBatch(files, progress, async (f, i, report) => {
                  signal.throwIfAborted();
                  const v = await upload(
                    f,
                    await resolve(f, signal),
                    modes[i] ?? true,
                    signal,
                    (n) => report(stream && f.type === "video/mp4" ? n / 2 : n),
                    data!.vaultId,
                    item,
                  );
                  if (stream && f.type === "video/mp4") {
                    try {
                      const { packageVideo } =
                        await import("../media/packageVideo");
                      await packageVideo(f, v, modes[i] ?? true, signal, (n) =>
                        report(0.5 + n / 2),
                      );
                    } catch {
                      failed = true;
                    }
                  }
                  if (modes[i] === false)
                    await thumbnail(f, v, signal).catch(() => {
                      if (!signal.aborted) failed = true;
                    });
                });
                nav(folder);
                if (failed)
                  notify(
                    "원본을 저장했습니다. 일부 썸네일 또는 재생용 사본을 만들지 못했습니다.",
                  );
              })
            }
          >
            <Upload />
            {item ? "교체" : files.length + "개 업로드"}
          </button>
        ))}
    </>
  );
}

async function uploadBatch(
  files: File[],
  progress: (n: number) => void,
  send: (
    file: File,
    index: number,
    report: (n: number) => void,
  ) => Promise<void>,
) {
  let next = 0,
    total = 0;
  const failures: unknown[] = [];
  const worker = async () => {
    while (next < files.length) {
      if (failures.length) return;
      const i = next++;
      let current = 0;
      const report = (n: number) => {
        total += n - current;
        current = n;
        progress(total / files.length);
      };
      try {
        await send(files[i]!, i, report);
        report(1);
      } catch (error) {
        failures.push(error);
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
  if (failures.length) throw failures[0];
}
