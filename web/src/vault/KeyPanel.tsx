import { useState } from "react";
import { unlock, keyFile } from "./keys";
import type { Library } from "../api/schemas";
export default function KeyPanel({
  busy,
  data,
  run,
  resume,
  onUnlock,
}: {
  busy: boolean;
  data: Library;
  run: (job: () => Promise<unknown>, keep: boolean) => Promise<void>;
  resume: boolean;
  onUnlock: () => void;
}) {
  const [password, setPassword] = useState(""),
    [created, backup] = useState("");
  return (
    <>
      <p>
        비암호화 파일은 로그인만으로 열 수 있습니다. 암호화 파일에는 이 저장소의
        키 파일이 필요합니다. 키를 잃으면 서버에서 복구할 수 없습니다.
      </p>
      <label>
        키 파일 비밀번호 · 선택
        <input
          type="password"
          autoComplete="off"
          placeholder="보호하지 않은 키는 비워 두세요"
          value={password}
          disabled={busy}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {!data.keyCheck && (
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              backup(await keyFile(data.vaultId, password));
              setPassword("");
            }, true)
          }
        >
          키 파일 생성 및 저장
        </button>
      )}
      {(created || data.keyCheck) && (
        <label>
          {created ? "저장한 키를 다시 선택해 등록하세요." : "키 파일 선택"}
          <input
            type="file"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file)
                void run(async () => {
                  await unlock(data, file, created, password);
                  onUnlock();
                }, resume);
            }}
          />
        </label>
      )}
    </>
  );
}
