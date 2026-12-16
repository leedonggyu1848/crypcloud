import {
  SESSION_EXPIRED_EVENT,
  SESSION_EXPIRED_KEY,
  SESSION_RESET_EVENT,
} from "./shared/sessionEvents";
import { answer } from "./shared/decisionStore";
import { configureDiagnostics } from "./api/diagnostics";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logout as endSession } from "./api/generated/client";
import { request, setCsrf } from "./api/http";
import { lock } from "./vault/keys";
import { clearCheckpoints } from "./transfer/checkpointKeys";
import Access from "./Access";
const Workspace = lazy(() => import("./library/Workspace"));
const Admin = lazy(() => import("./admin/Admin"));

function usePageNavigation(admin: boolean) {
  useSessionRestore();
  const [adminRoute, setAdmin] = useState(location.hash === "#admin");
  const [visited, setVisited] = useState(!adminRoute);
  useEffect(() => {
    function navigate() {
      const next = location.hash === "#admin";
      if (adminRoute === next) return;
      if (
        next &&
        (!admin ||
          document.querySelector(
            '.workspace[aria-busy="true"], [role="dialog"], [role="alertdialog"]',
          ))
      ) {
        history.back();
        return;
      }
      if (!next) {
        // An unanswered account action belongs to the console being left.
        answer(null);
        setVisited(true);
      }
      setAdmin(next);
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, [adminRoute, admin]);
  return { adminRoute, visited };
}

// A document in the back-forward cache can miss a sign-out broadcast.
function useSessionRestore() {
  useEffect(() => {
    function hide(event: PageTransitionEvent) {
      if (event.persisted) document.documentElement.hidden = true;
    }
    function reload(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", reload);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", reload);
    };
  }, []);
}

const sessions =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("crypcloud-sessions")
    : null;
function broadcast() {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel only accepts a message.
  sessions?.postMessage("session");
}
type Session = {
  username: string | null;
  csrf: string;
  admin: boolean;
  accountId: string;
  signup: boolean;
  diagnostics: boolean;
};
function readSession(signal: AbortSignal) {
  // Two tabs booting after logout share one cookie. Let the first GET install
  // it before another tab asks Spring for its session-bound CSRF token.
  const read = () => request<Session>("/api/session", { signal });
  return navigator.locks
    ? navigator.locks.request("crypcloud:session", { signal }, read)
    : read();
}
function useSession() {
  const client = useQueryClient();
  const identity = useRef("");
  const session = useQuery<Session>({
    queryKey: ["session"],
    refetchInterval: (q) => (q.state.data?.username ? 60000 : false),
    queryFn: async ({ signal }) => {
      const s = await readSession(signal);
      if (identity.current && identity.current !== s.accountId)
        window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
      identity.current = s.accountId;
      setCsrf(s.csrf, s.accountId);
      configureDiagnostics(Boolean(s.accountId && s.diagnostics));
      return s;
    },
  });
  useEffect(() => {
    clearCheckpoints();
    const clear = (event: Event) => {
      configureDiagnostics(false);
      window.dispatchEvent(new Event(SESSION_RESET_EVENT));
      clearCheckpoints(identity.current);

      document.querySelectorAll("video,audio").forEach((el) => {
        if (el instanceof HTMLMediaElement) el.pause();
      });
      lock();
      client.clear();
      try {
        if (event.type === SESSION_EXPIRED_EVENT)
          sessionStorage.setItem(SESSION_EXPIRED_KEY, "1");
      } finally {
        location.reload();
      }
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, clear);
    window.addEventListener("signed-out", clear);
    sessions?.addEventListener("message", clear);
    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, clear);
      window.removeEventListener("signed-out", clear);
      sessions?.removeEventListener("message", clear);
    };
  }, [client]);
  useIdleLogout(session.data?.username);
  return session;
}

export default function App() {
  const session = useSession();
  const { adminRoute, visited } = usePageNavigation(!!session.data?.admin);
  if (session.isPending) return <Loading />;
  if (session.data?.username) {
    const admin = session.data.admin;
    return (
      <>
        {visited && (
          <div hidden={adminRoute}>
            <Suspense fallback={<Loading />}>
              <Workspace active={!adminRoute} admin={admin} logout={logout} />
            </Suspense>
          </div>
        )}
        {adminRoute &&
          (admin ? (
            <Suspense fallback={<Loading />}>
              <Admin
                logout={logout}
                self={session.data.accountId}
                returnToWorkspace={visited}
              />
            </Suspense>
          ) : (
            <main className="login">
              <a href="/">관리 권한이 없습니다. 내 저장소로 이동</a>
            </main>
          ))}
      </>
    );
  }
  return (
    <Access
      enabled={!!session.data?.signup}
      ready={!!session.data}
      error={!!session.error}
      refresh={async (success) => {
        if (success) broadcast();
        await session.refetch();
      }}
    />
  );
}
function Loading() {
  return (
    <main className="login">
      <progress aria-label="불러오는 중" />
    </main>
  );
}
async function logout() {
  await endSession();
  broadcast();
  history.replaceState(null, "", "/");
  window.dispatchEvent(new Event("signed-out"));
}

function useIdleLogout(username?: string | null) {
  useEffect(() => {
    if (!username) return undefined;
    let timeout: number;
    function reset() {
      clearTimeout(timeout);
      timeout = window.setTimeout(
        () => {
          void endSession({ signal: AbortSignal.timeout(5000) })
            .catch(() => undefined)
            .finally(() =>
              window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT)),
            );
        },
        30 * 60 * 1000,
      );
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
  }, [username]);
}
