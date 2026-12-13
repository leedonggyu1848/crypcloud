import { useState } from "react";
import { Layers } from "lucide-react";
import { signup, login as signIn } from "./api/generated/client";
import { ApiError } from "./api/http";

function field(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value : "";
}
function failure(error: unknown, create: boolean) {
  if (error instanceof ApiError) {
    if (error.status === 429)
      return (
        new Date(Date.now() + error.retry * 1000).toLocaleTimeString() +
        " 이후 다시 시도하세요."
      );
    if (error.status === 409) return "이미 사용 중인 아이디입니다.";
    if (error.status === 401) return "아이디와 비밀번호를 확인하세요.";
  }
  return create
    ? "가입 정보를 확인하고 다시 시도하세요."
    : "로그인할 수 없습니다. 다시 시도하세요.";
}
function validate(
  login: string,
  password: string,
  confirm: FormDataEntryValue | null,
) {
  if (!/^[a-z0-9_-]{3,32}$/.test(login) || login === "admin")
    return "아이디 형식을 확인하세요. admin은 예약된 아이디입니다.";
  if (
    password.length < 12 ||
    !password.trim() ||
    new TextEncoder().encode(password).length > 72
  )
    return "비밀번호 길이를 확인하세요.";
  if (password !== confirm) return "비밀번호가 일치하지 않습니다.";
  return "";
}
type Props = {
  enabled: boolean;
  ready: boolean;
  error: boolean;
  refresh: (success: boolean) => Promise<void>;
};
export default function Access({ enabled, ready, error, refresh }: Props) {
  const [message, set] = useState(() =>
    sessionStorage.getItem("expired")
      ? "세션이 만료되었습니다. 다시 로그인하세요."
      : "",
  );
  const [busy, pending] = useState(false);
  const [create, toggle] = useState(false);
  const [name, remember] = useState("admin");
  async function submit(fields: FormData) {
    const username = field(fields.get("username")).trim().toLowerCase();
    const password = field(fields.get("password"));
    const problem = create
      ? validate(username, password, fields.get("confirm"))
      : "";
    if (problem) {
      set(problem);
      return;
    }
    sessionStorage.removeItem("expired");
    pending(true);
    set("");
    try {
      // Without cross-tab locking, another tab may have replaced the anonymous cookie.
      if (!navigator.locks) await refresh(false);
      if (create) {
        await signup({ loginId: username, password });
        remember(username);
        toggle(false);
        set("가입했습니다. 로그인 후 키 파일을 생성하고 별도로 백업하세요.");
      } else {
        await signIn({ username, password });
        await refresh(true);
      }
    } catch (e) {
      set(failure(e, create));
      await refresh(false);
    } finally {
      pending(false);
    }
  }
  return (
    <main className="login">
      <form
        key={String(create)}
        className="box"
        onSubmit={async (e) => {
          e.preventDefault();
          await submit(new FormData(e.currentTarget));
        }}
      >
        <Credentials create={create} name={name} />
        <button className="primary" disabled={!ready || busy}>
          {busy ? "처리 중…" : create ? "가입하기" : "로그인"}
        </button>
        {enabled && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              toggle(!create);
              set("");
            }}
          >
            {create ? "로그인으로 돌아가기" : "회원가입"}
          </button>
        )}
        <p role="alert">{error ? "서버 연결을 확인하세요." : message}</p>
      </form>
    </main>
  );
}

function Credentials({ create, name }: { create: boolean; name: string }) {
  return (
    <>
      {" "}
      <h1>
        <Layers />
        CrypCloud {create && "회원가입"}
      </h1>
      {create && (
        <p>
          아이디는 영문 소문자, 숫자, 밑줄, 하이픈 3~32자입니다. 비밀번호는 12자
          이상, UTF-8 72바이트 이하입니다. 암호화 키 파일은 로그인 비밀번호와
          별도로 생성하고 백업하세요.
        </p>
      )}
      <label>
        아이디
        <input
          name="username"
          autoComplete="username"
          required
          defaultValue={create ? "" : name}
        />
      </label>
      <label>
        비밀번호
        <input
          type="password"
          name="password"
          autoComplete={create ? "new-password" : "current-password"}
          required
        />
      </label>
      {create && (
        <label>
          비밀번호 확인
          <input
            type="password"
            name="confirm"
            autoComplete="new-password"
            required
          />
        </label>
      )}
    </>
  );
}
