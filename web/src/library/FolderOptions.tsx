import { confirmAction } from "../shared/decisionStore";
import type { WorkspaceState } from "./useWorkspace";
import { convertFolders } from "./folderNames";
export function Conversion({
  folders,
  opened,
  busy,
  run,
  progress,
  notify,
}: Pick<
  WorkspaceState,
  "folders" | "opened" | "busy" | "run" | "progress" | "notify"
>) {
  const count = folders.filter((f) => !f.sealedName).length;
  if (!count) return null;
  return (
    <button
      disabled={busy || !opened}
      onClick={async () => {
        if (await confirmAction(`일반 폴더명 ${count}개를 암호화할까요?`))
          void run(async (signal) => {
            await convertFolders(folders, signal, progress);
            notify(`폴더명 ${count}개 전환 완료`);
          });
      }}
    >
      남은 일반 폴더명 전환 ({count})
    </button>
  );
}
export function FolderOption({
  dir,
  opened,
  busy,
}: Pick<WorkspaceState, "dir" | "opened" | "busy">) {
  return (
    <>
      <label>
        <input
          type="checkbox"
          name="protect"
          defaultChecked={!!dir?.sealedName}
          disabled={!opened || !!dir?.sealedName || busy}
        />
        폴더명 암호화
      </label>
      {!opened && (
        <small>키 잠금을 해제해야 폴더명을 암호화할 수 있습니다.</small>
      )}
    </>
  );
}
