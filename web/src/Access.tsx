import { SESSION_EXPIRED_KEY } from "./shared/sessionEvents";
import { useState } from "react";
import { Eye, EyeOff, Layers, RefreshCw } from "lucide-react";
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
  if (login === "admin")
    return { field: "username", text: "admin은 예약된 아이디입니다." };
  if (!/^[a-z0-9_-]{3,32}$/.test(login))
    return {
      field: "username",
      text: "아이디에 사용할 수 있는 문자와 길이를 확인하세요.",
    };
  if (password.length < 12 || !password.trim())
    return {
      field: "password",
      text: "공백 이외의 문자를 포함해 12자 이상 입력하세요.",
    };
  if (new TextEncoder().encode(password).length > 72)
    return {
      field: "password",
      text: "비밀번호가 72바이트를 넘었습니다. 한글 한 글자는 보통 3바이트입니다.",
    };
  if (password !== confirm)
    return { field: "confirm", text: "비밀번호가 일치하지 않습니다." };
  return undefined;
}

type Feedback = { text: string; field?: string; success?: boolean };
type Props = {
  enabled: boolean;
  ready: boolean;
  error: boolean;
  refresh: (success: boolean) => Promise<void>;
};
function useAccess(refresh: Props["refresh"]) {
  const [message, set] = useState<Feedback | undefined>(() =>
    sessionStorage.getItem(SESSION_EXPIRED_KEY)
      ? { text: "세션이 만료되었습니다. 다시 로그인하세요." }
      : undefined,
  );
  const [busy, pending] = useState(false);
  const [create, toggle] = useState(false);
  const [name, remember] = useState("admin");
  async function submit(form: HTMLFormElement) {
    const fields = new FormData(form);
    const username = field(fields.get("username")).trim().toLowerCase();
    const password = field(fields.get("password"));
    const problem = create
      ? validate(username, password, fields.get("confirm"))
      : undefined;
    if (problem) {
      set(problem);
      const input = form.elements.namedItem(problem.field);
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    sessionStorage.removeItem(SESSION_EXPIRED_KEY);
    pending(true);
    set(undefined);
    try {
      // Without cross-tab locking, another tab may have replaced the anonymous cookie.
      if (!navigator.locks) await refresh(false);
      if (create) {
        await signup({ loginId: username, password });
        remember(username);
        toggle(false);
        set({ text: "가입했습니다. 로그인하세요.", success: true });
      } else {
        await signIn({ username, password });
        await refresh(true);
      }
    } catch (e) {
      set({ text: failure(e, create) });
      await refresh(false);
    } finally {
      pending(false);
    }
  }
  return { message, set, busy, pending, create, toggle, name, submit };
}

export default function Access({ enabled, ready, error, refresh }: Props) {
  const { message, set, busy, pending, create, toggle, name, submit } =
    useAccess(refresh);
  return (
    <main className="login">
      <form
        key={String(create)}
        className="box"
        aria-busy={busy}
        onInput={() => set(undefined)}
        onSubmit={async (e) => {
          e.preventDefault();
          await submit(e.currentTarget);
        }}
      >
        <Credentials create={create} name={name} invalid={message?.field} />
        <FeedbackMessage error={error} message={message} />
        {error ? (
          <button
            className="primary"
            type="button"
            disabled={busy}
            onClick={async () => {
              pending(true);
              try {
                await refresh(false);
              } finally {
                pending(false);
              }
            }}
          >
            <RefreshCw />
            다시 연결
          </button>
        ) : (
          <button className="primary" disabled={!ready || busy}>
            {busy ? "처리 중…" : create ? "가입하기" : "로그인"}
          </button>
        )}
        {enabled && (
          <button
            type="button"
            className="auth-switch"
            disabled={busy}
            onClick={() => {
              toggle(!create);
              set(undefined);
            }}
          >
            {create ? "로그인으로 돌아가기" : "회원가입"}
          </button>
        )}
      </form>
    </main>
  );
}

function FeedbackMessage({
  error,
  message,
}: {
  error: boolean;
  message?: Feedback;
}) {
  if (error)
    return (
      <p role="alert">서버에 연결할 수 없습니다. 연결 상태를 확인하세요.</p>
    );
  if (!message) return null;
  return message.success ? (
    <output>{message.text}</output>
  ) : (
    <p id="access-error" role="alert">
      {message.text}
    </p>
  );
}

function Credentials({
  create,
  name,
  invalid,
}: {
  create: boolean;
  name: string;
  invalid?: string;
}) {
  return (
    <>
      <h1>
        <Layers />
        CrypCloud {create && "회원가입"}
      </h1>
      <label>
        아이디
        <input
          name="username"
          autoComplete="username"
          onFocus={(event) => {
            if (!create && event.currentTarget.value === "admin")
              event.currentTarget.select();
          }}
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-invalid={invalid === "username"}
          aria-describedby={
            invalid === "username"
              ? "access-error"
              : create
                ? "username-rule"
                : undefined
          }
          defaultValue={create ? "" : name}
        />
        {create && (
          <small id="username-rule">
            영문 소문자, 숫자, _, - 조합으로 3~32자
          </small>
        )}
      </label>
      <Password
        name="password"
        create={create}
        invalid={invalid === "password"}
      />
      {create && (
        <Password name="confirm" create invalid={invalid === "confirm"} />
      )}
    </>
  );
}

function Password({
  name,
  create,
  invalid,
}: {
  name: "password" | "confirm";
  create: boolean;
  invalid: boolean;
}) {
  const [visible, toggle] = useState(false);
  const label = name === "password" ? "비밀번호" : "비밀번호 확인";
  const hint = create && name === "password";
  return (
    <div className="password">
      <label htmlFor={name}>{label}</label>
      <div>
        <input
          id={name}
          name={name}
          required
          type={visible ? "text" : "password"}
          aria-invalid={invalid}
          aria-describedby={
            invalid ? "access-error" : hint ? "password-rule" : undefined
          }
          autoComplete={create ? "new-password" : "current-password"}
        />
        <button
          type="button"
          title={label + (visible ? " 숨기기" : " 표시")}
          onClick={() => toggle(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {hint && <small id="password-rule">12자 이상, 최대 72바이트</small>}
    </div>
  );
}
