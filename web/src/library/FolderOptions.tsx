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
      onClick={() => {
        if (
          window.confirm(
            `휴지통을 제외한 저장소 전체의 일반 폴더명 ${count}개를 암호화할까요? 이후 이름 확인에는 키가 필요합니다. 파일은 그대로 유지됩니다. 중단 시 완료한 항목은 유지됩니다.`,
          )
        )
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
        폴더명 암호화 · 파일 보호와 별개
      </label>
      {!opened && (
        <small>
          일반 폴더명은 서버에 공개됩니다. 암호화 및 보호된 이름 비교는 키
          관리에서 잠금을 해제하세요.
        </small>
      )}
    </>
  );
}
