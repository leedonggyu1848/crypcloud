import { KeyRound, FileKey } from "lucide-react";
import { useState } from "react";
import { useKeyLocation } from "./useKeyLocation";
import { pickLocation, readKeyFile, updateLocation } from "./keyLocation";
import { unlock, keyFile, lock } from "./keys";
import type { Library } from "../api/schemas";

type Execute = (
  job: (signal: AbortSignal) => Promise<unknown>,
  keep: boolean,
) => Promise<void>;
type Props = {
  account: string;
  notify: (message: string) => void;
  busy: boolean;
  data: Library;
  read: Execute;
  run: Execute;
  resume: boolean;
  onUnlock: () => void;
};

export default function KeyPanel(props: Props) {
  const { data, busy, read } = props;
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
      {created && (
        <output>
          내려받은 키 파일을 안전한 곳에 보관한 뒤 같은 파일을 선택해
          등록하세요. 생성할 때 비밀번호를 설정했다면 다시 입력하세요.
        </output>
      )}
      <label>
        {created || data.keyCheck
          ? "키 파일 비밀번호"
          : "키 파일 비밀번호 · 선택"}
        <input
          type="password"
          autoComplete="off"
          value={password}
          disabled={busy}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {!data.keyCheck && !created ? (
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
      ) : (
        <KeyPicker
          {...props}
          created={created}
          password={password}
          clear={() => setPassword("")}
        />
      )}
    </>
  );
}

function mismatched(error: unknown) {
  return error instanceof Error && error.name === "KeyMismatchError";
}

function KeyPicker({
  account,
  data,
  busy,
  read,
  run,
  resume,
  created,
  password,
  clear,
  onUnlock,
  notify,
}: Props & { created: string; password: string; clear: () => void }) {
  const { saved, supported, forget } = useKeyLocation(account, data.vaultId);
  function open(source: File | FileSystemFileHandle | "pick") {
    void (data.keyCheck ? read : run)(async (signal) => {
      const selected = source === "pick" ? await pickLocation() : source;
      const file =
        selected instanceof File ? selected : await readKeyFile(selected);
      signal.throwIfAborted();
      let discard;
      try {
        discard = await unlock(data, file, created, password, signal);
      } catch (error) {
        if (source === saved && mismatched(error)) await forget(saved);
        throw error;
      }
      if (source === "pick" && selected instanceof FileSystemFileHandle)
        await remember(selected, signal);
      if (signal.aborted) discard();
      signal.throwIfAborted();
      onUnlock();
    }, resume);
  }
  async function remember(save: FileSystemFileHandle, signal: AbortSignal) {
    try {
      await updateLocation(account, data.vaultId, { save, signal });
    } catch {
      if (!signal.aborted)
        notify("잠금을 해제했지만 키 파일 위치는 기억하지 못했습니다.");
    }
  }
  function remove() {
    void read(async () => {
      await forget();
      lock();
      clear();
    }, true);
  }
  return (
    <>
      {supported && (
        <LocationButtons
          saved={data.keyCheck ? saved : undefined}
          busy={busy}
          open={open}
          remove={remove}
        />
      )}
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
            if (file) open(file);
          }}
        />
      </label>
    </>
  );
}

function LocationButtons({
  saved,
  busy,
  open,
  remove,
}: {
  saved?: FileSystemFileHandle;
  busy: boolean;
  open: (source: FileSystemFileHandle | "pick") => void;
  remove: () => void;
}) {
  return (
    <>
      <small>
        키 파일 위치만 기억합니다. 읽기 권한이 남아 있으면 이 브라우저에서
        로그인한 사람이 비밀번호 없는 키 파일을 열 수 있습니다.
      </small>
      {saved && (
        <>
          <button disabled={busy} onClick={() => open(saved)}>
            기억한 키 파일 열기
          </button>
          <button disabled={busy} onClick={remove}>
            이 브라우저에서 키 파일 위치 기억 해제
          </button>
        </>
      )}
      <button disabled={busy} onClick={() => open("pick")}>
        {saved ? "다른 키 파일 선택 및 위치 변경" : "키 파일 선택 및 위치 기억"}
      </button>
    </>
  );
}
