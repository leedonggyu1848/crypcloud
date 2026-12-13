import { KeyRound, FileKey } from "lucide-react";
import { useState } from "react";
import { unlock, keyFile } from "./keys";
import type { Library } from "../api/schemas";
export default function KeyPanel({
  busy,
  data,
  run,
  read,
  resume,
  onUnlock,
}: {
  busy: boolean;
  data: Library;
  read: (job: () => Promise<unknown>, keep: boolean) => Promise<void>;
  run: (job: () => Promise<unknown>, keep: boolean) => Promise<void>;
  resume: boolean;
  onUnlock: () => void;
}) {
  const [password, setPassword] = useState(""),
    [created, backup] = useState("");
  return (
    <>
      {!data.keyCheck && (
        <div className="steps">
          <span aria-current={!created ? "step" : undefined}>1 키 생성</span> →{" "}
          <span aria-current={created ? "step" : undefined}>2 키 등록</span>
        </div>
      )}
      <p className="warning">
        키 분실 시 암호화 파일과 보호된 폴더명을 복구할 수 없습니다.
      </p>
      <label>
        키 파일 비밀번호 · 선택
        <input
          type="password"
          autoComplete="off"

          value={password}
          disabled={busy}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {!data.keyCheck && !created && (
        <button
          disabled={busy}
          onClick={() =>
            read(async () => {
              backup(await keyFile(data.vaultId, password));
              setPassword("");
            }, true)
          }
        >
          <KeyRound />키 생성
        </button>
      )}
      {(created || data.keyCheck) && (
        <label>
          <span className="picker">
            <FileKey />
            {created ? "저장한 키 등록" : "키 파일 선택"}
          </span>
          <input
            className="sr-only"
            type="file"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file)
                void (data.keyCheck ? read : run)(async () => {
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
