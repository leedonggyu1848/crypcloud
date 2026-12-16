import { KeyRound, FileKey, ChevronDown } from "lucide-react";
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
        <p className="warning">
          키를 잃으면 암호화 파일과 폴더명을 복구할 수 없습니다.
        </p>
      )}
      {created && (
        <output>내려받은 키를 안전하게 보관하고 다시 선택하세요.</output>
      )}
      <label>
        {created || data.keyCheck
          ? "키 파일 비밀번호"
          : "키 파일 비밀번호 · 선택"}
        <input
          type="password"
          data-initial-focus="true"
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
          className="primary"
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

type PickerProps = Props & {
  created: string;
  password: string;
  clear: () => void;
};

function useKeyPicker({
  account,
  data,
  read,
  run,
  resume,
  created,
  password,
  clear,
  onUnlock,
  notify,
}: PickerProps) {
  const location = useKeyLocation(account, data.vaultId);
  const saved = data.keyCheck && location.saved;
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
        if (source === saved && mismatched(error)) await location.forget(saved);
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
      await location.forget();
      lock();
      clear();
    }, true);
  }
  return { saved, location, open, remove };
}

function KeyPicker(props: PickerProps) {
  const { data, busy, created } = props;
  const { saved, location, open, remove } = useKeyPicker(props);
  const [rememberFile, setRememberFile] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (data.keyCheck && location.pending)
    return (
      <div className="key-pending">
        <progress aria-label="키 위치 확인 중" />
      </div>
    );
  const picker = (
    <KeySelection
      busy={busy}
      created={!!created}
      saved={!!saved}
      supported={location.supported}
      rememberFile={location.supported && rememberFile}
      onRemember={(checked) => {
        setRememberFile(checked);
        if (checked) setExpanded(true);
      }}
      open={open}
    />
  );
  if (!saved) return picker;
  return (
    <>
      <button className="primary" disabled={busy} onClick={() => open(saved)}>
        <FileKey />
        기억한 키 파일 열기
      </button>
      <details
        className="more"
        open={expanded}
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary>
          다른 키 및 위치 관리 <ChevronDown />
        </summary>
        {picker}
        <button disabled={busy} onClick={remove}>
          위치 기억 해제
        </button>
      </details>
    </>
  );
}

function KeySelection({
  busy,
  created,
  saved,
  supported,
  rememberFile,
  onRemember,
  open,
}: {
  busy: boolean;
  created: boolean;
  saved: boolean;
  supported: boolean;
  rememberFile: boolean;
  onRemember: (checked: boolean) => void;
  open: (file: File | "pick") => void;
}) {
  return (
    <>
      {supported && (
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={rememberFile}
            onChange={(event) => onRemember(event.target.checked)}
          />
          이 브라우저에 키 위치 기억
        </label>
      )}
      {rememberFile ? (
        <>
          <small>
            읽기 권한이 남으면 다른 로그인 사용자도 비밀번호 없는 키를 열 수
            있습니다.
          </small>
          <button
            className="primary"
            disabled={busy}
            onClick={() => open("pick")}
          >
            <FileKey />
            {saved ? "키 위치 변경" : "키 선택 및 위치 기억"}
          </button>
        </>
      ) : (
        <label className="picker">
          <FileKey />
          {created ? "저장한 키 등록" : "키 파일 선택"}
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
      )}
    </>
  );
}
