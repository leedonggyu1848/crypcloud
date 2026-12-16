import { SESSION_EXPIRED_EVENT } from "../shared/sessionEvents";
let account = "";
let csrf = "";
export function activeAccount() {
  return account;
}
export function setCsrf(value: string, id = "") {
  account = id;
  csrf = value;
}
export class ApiError extends Error {
  status: number;
  readonly retry: number;
  readonly requestId?: string;
  constructor(status: number, retry = 0, id?: string) {
    super(
      (
        {
          401: "다시 로그인하세요.",
          403: "세션을 갱신하고 다시 시도하세요.",
          404: "항목을 찾을 수 없습니다.",
          409: "변경 사항이 충돌하거나 용량이 부족합니다.",
          400: "입력값을 확인하세요.",
        } as Record<number, string>
      )[status] || "요청을 완료할 수 없습니다.",
    );
    if (id && /^[0-9a-f]{32}$/.test(id)) {
      this.requestId = id;
      if (status >= 500) this.message += " 요청 번호 " + id;
    }
    this.status = status;
    this.retry = retry;
  }
}
function sessionHeaders(url: string, options: RequestInit) {
  const headers = new Headers(options.headers);
  if (account && url !== "/api/telemetry") headers.set("X-Account", account);
  if (options.method && options.method !== "GET")
    headers.set("X-CSRF-TOKEN", csrf);
  return headers;
}
export async function send(url: string, options: RequestInit = {}) {
  const headers = sessionHeaders(url, options);
  const res = await fetch(url, {
    ...options,
    headers,
    mode: "same-origin",
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 401 && url !== "/api/login" && url !== "/api/telemetry")
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    throw new ApiError(
      res.status,
      Number(res.headers.get("Retry-After")),
      res.headers.get("X-Request-Id") ?? undefined,
    );
  }
  return res;
}
export async function request<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await send(url, options);
  const text = await res.text();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Orval supplies T for this generic transport.
  return (text ? JSON.parse(text) : undefined) as T;
}
