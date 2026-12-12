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
  return (
    <>
      {" "}
      <input
        aria-label="업로드할 파일"
        disabled={busy}
        type="file"
        multiple={!item}
        onChange={(e) => start([...(e.target.files || [])], item)}
      />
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
          폴더에서 가져오기
        </button>
      )}
      {files.some((f) => f.webkitRelativePath) && (
        <p>
          하위 폴더 구조를 유지하고 같은 이름의 폴더에는 파일을 추가합니다.
          폴더명은 서버에서 볼 수 있습니다.
        </p>
      )}
      {item && (
        <p>
          기존 원본을 교체합니다. 이전 원본은 24시간 보관되며 이전에 받은 사본은
          그대로 남습니다.
        </p>
      )}
      {files.some((f) =>
        items.some((existing) => existing.display === f.name),
      ) &&
        !item && (
          <p>
            같은 이름의 파일이 있습니다. 기존 파일을 유지하고 새 파일로
            추가합니다.
          </p>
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
        <label key={i}>
          {f.webkitRelativePath || f.name} · {size(f.size)}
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
            <option value="secure">암호화 · 썸네일 없음</option>
            <option value="plain">비암호화 · 썸네일 허용</option>
          </select>
        </label>
      ))}
      {files.some((f) => f.size > 4194304) && (
        <p>
          전송 중 연결이 끊기면 같은 폴더에서 같은 파일과 보호 방식을
          선택하세요. 이 브라우저에서 24시간 동안 이어서 올릴 수 있습니다.
        </p>
      )}
      {files.some((f) => f.type === "video/mp4") && (
        <label className="stream">
          <input
            type="checkbox"
            checked={stream}
            disabled={busy}
            onChange={(e) => enableStream(e.target.checked)}
          />
          MP4 재생용 사본 추가 · 저장 공간 별도 사용
        </label>
      )}
      {modes.includes(false) && (
        <p>
          비암호화 파일은 서버에서 이름과 원본을 읽을 수 있습니다. 웹에서는
          로그인한 소유자만 볼 수 있습니다.
        </p>
      )}
    </>
  );
}
export function UploadPanel(state: WorkspaceState) {
  const {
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
      {!opened && modes.includes(true) ? (
        <button disabled={busy} onClick={() => show("키 관리")}>
          암호화하려면 먼저 키 설정
        </button>
      ) : (
        <button
          disabled={busy || !files.length}
          className="primary"
          onClick={() =>
            run(async (signal) => {
              let failed = false;
              const resolve = folderResolver(folder, folders);
              for (const [i, f] of files.entries()) {
                const v = await upload(
                  f,
                  await resolve(f, signal),
                  modes[i] ?? true,
                  signal,
                  (n) => progress((i + n) / files.length),
                  data!.vaultId,
                  item,
                );
                if (stream && f.type === "video/mp4") {
                  try {
                    const { packageVideo } =
                      await import("../media/packageVideo");
                    await packageVideo(
                      f,
                      v,
                      modes[i] ?? true,
                      signal,
                      progress,
                    );
                  } catch {
                    failed = true;
                  }
                }
                if (modes[i] === false)
                  await thumbnail(f, v, signal).catch(() => {
                    if (!signal.aborted) failed = true;
                  });
              }
              nav(folder);
              if (failed)
                notify(
                  "원본을 저장했습니다. 일부 썸네일 또는 재생용 사본을 만들지 못했습니다.",
                );
            })
          }
        >
          {files.length}개 업로드
        </button>
      )}
    </>
  );
}
