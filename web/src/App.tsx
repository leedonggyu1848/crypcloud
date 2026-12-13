import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers } from "lucide-react";
import { request, setCsrf, send } from "./api/http";
import { lock } from "./vault/keys";
const Workspace = lazy(() => import("./library/Workspace"));

const sessions =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("crypcloud-sessions")
    : null;

export default function App() {
  const client = useQueryClient();
  const [message, set] = useState("");
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      const s = await request<{ username: string | null; csrf: string }>(
        "/api/session",
      );
      setCsrf(s.csrf);
      return s;
    },
  });
  useEffect(() => {
    const clear = () => {
      lock();
      client.clear();
      window.location.reload();
    };
    window.addEventListener("expired", clear);
    sessions?.addEventListener("message", clear);
    return () => {
      window.removeEventListener("expired", clear);
      sessions?.removeEventListener("message", clear);
    };
  }, [client]);
  useEffect(() => {
    if (!session.data?.username) return undefined;
    let timeout: number;
    function reset() {
      clearTimeout(timeout);
      timeout = window.setTimeout(() => location.reload(), 30 * 60 * 1000);
    }
    reset();
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
      lock();
    };
  }, [session.data?.username]);
  if (session.data?.username)
    return (
      <Suspense fallback="불러오는 중…">
        <Workspace
          logout={async () => {
            await send("/api/logout", { method: "POST" });
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel only accepts a message.
            sessions?.postMessage("logout");
            lock();
            client.clear();
            location.reload();
          }}
        />
      </Suspense>
    );
  return (
    <main className="login">
      <form
        className="box"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          try {
            await send("/api/login", {
              method: "POST",
              body: new URLSearchParams({
                username: field(fields.get("username")),
                password: field(fields.get("password")),
              }),
            });
            set("");
            await session.refetch();
          } catch {
            set("아이디와 비밀번호를 확인하세요.");
            await session.refetch();
          }
        }}
      >
        <h1>
          <Layers />
          CrypCloud
        </h1>
        <label>
          아이디
          <input
            name="username"
            autoComplete="username"
            required
            defaultValue="admin"
          />
        </label>
        <label>
          비밀번호
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
          />
        </label>
        <button className="primary" disabled={!session.data}>
          로그인
        </button>
        <p role="alert">
          {session.error ? "서버 연결을 확인하세요." : message}
        </p>
      </form>
    </main>
  );
}
function field(value: FormDataEntryValue | null) {
  return typeof value === "string" ? value : "";
}
