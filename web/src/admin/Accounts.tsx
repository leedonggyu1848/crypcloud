import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  account,
  accounts,
  updateAccount,
  revokeSessions,
  type Row,
  type UsageParams,
  type AccountsSort,
  type AccountsStatus,
  type Change,
} from "../api/generated/client";
type Props = {
  range: UsageParams;
  id: string;
  self: string;
  open: (id: string) => void;
  overview: boolean;
};
export default function Accounts({ range, id, self, open, overview }: Props) {
  const [search, find] = useState("");
  const [status, filter] = useState<AccountsStatus>();
  const [sort, order] = useState<AccountsSort>(overview ? "USED" : "LOGIN");
  const [page, set] = useState(0);
  const params = { ...range, page, status, search, sort };
  const { data, isError } = useQuery({
    queryKey: ["admin", "accounts", params],
    queryFn: ({ signal }) => accounts(params, { signal }),
    enabled: !id,
  });
  if (id) return <Detail id={id} self={self} close={() => open("")} />;
  const sorts = [
    ["USED", "사용량 상위"],
    ["RATIO", "한도 임박"],
    ["RECENT", "최근 로그인"],
    ["UPLOADS", "업로드 건수"],
    ["LOGIN", "아이디"],
  ] as const;
  return (
    <section>
      <h2>계정별 사용량</h2>
      <div className="tools">
        <input
          aria-label="아이디 검색"
          placeholder="아이디 검색"
          value={search}
          onChange={(e) => {
            find(e.target.value);
            set(0);
          }}
        />
        <select
          aria-label="계정 상태"
          value={status ?? ""}
          onChange={(e) => {
            const value = e.target.value;
            filter(
              value === "ACTIVE" || value === "SUSPENDED" ? value : undefined,
            );
            set(0);
          }}
        >
          <option value="">전체 상태</option>
          <option value="ACTIVE">정상</option>
          <option value="SUSPENDED">정지</option>
        </select>
        {sorts.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={sort === key}
            onClick={() => {
              order(key);
              set(0);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {isError ? (
        <p role="alert">계정 조회 실패 · 새로고침하세요.</p>
      ) : (
        <Rows rows={data} open={open} />
      )}
      <div className="tools">
        <button disabled={!page} onClick={() => set(page - 1)}>
          이전
        </button>
        {page + 1}
        <button disabled={data?.length !== 25} onClick={() => set(page + 1)}>
          다음
        </button>
      </div>
    </section>
  );
}
function Rows({
  rows,
  open,
}: {
  rows: Row[] | undefined;
  open: Props["open"];
}) {
  if (!rows) return <p>계정 불러오는 중…</p>;
  if (!rows.length) return <p>계정이 없습니다.</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {[
              "아이디",
              "상태",
              "사용량 / 한도 B",
              "사용률",
              "최근 로그인",
              "원본 완료",
            ].map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <button onClick={() => open(r.id!)}>{r.loginId}</button>
              </td>
              <td>{r.status}</td>
              <td>
                {r.used} / {r.capacity}
              </td>
              <td>
                {r.capacity
                  ? ((100 * r.used!) / r.capacity).toFixed(1) + "%"
                  : "—"}
              </td>
              <td>{r.lastLoginAt ?? "—"}</td>
              <td>{r.uploads}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Detail({
  id,
  self,
  close,
}: {
  id: string;
  self: string;
  close: () => void;
}) {
  const { r, isError, busy, message, save, reason, set } =
    useAccountActions(id);
  if (isError) return <p role="alert">계정 조회 실패 · 새로고침하세요.</p>;
  if (!r) return <p>상세 불러오는 중…</p>;
  const suspended = r.status === "SUSPENDED";
  const action = suspended ? "재활성화" : "정지";
  return (
    <section>
      <button onClick={close}>계정 목록</button>
      <h2>
        {r.loginId} · {r.status}
      </h2>
      <p>
        가입 {r.createdAt} · 최근 로그인 {r.lastLoginAt ?? "—"} · {r.used} /{" "}
        {r.capacity} B
      </p>
      <label>
        조치 사유
        <input
          maxLength={240}
          placeholder="비밀번호, 키, 파일명 제외"
          value={reason}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <fieldset disabled={busy || !reason.trim()} className="tools">
        <form
          key={r.revision}
          className="tools"
          onSubmit={async (e) => {
            e.preventDefault();
            const quota = Number(new FormData(e.currentTarget).get("quota"));
            await save(quota + " B 한도 변경", { quota });
          }}
        >
          <label>
            한도 B
            <input
              type="number"
              name="quota"
              required
              min={r.used}
              max={Number.MAX_SAFE_INTEGER}
              defaultValue={r.capacity}
            />
          </label>
          <button>한도 변경</button>
        </form>
        <button onClick={() => save("기본 한도", { resetQuota: true })}>
          기본 한도
        </button>
        {id !== self && (
          <>
            <button
              onClick={() =>
                save(action, { status: suspended ? "ACTIVE" : "SUSPENDED" })
              }
            >
              {action}
            </button>
            <button onClick={() => save("모든 세션 종료", {}, true)}>
              모든 세션 종료
            </button>
          </>
        )}
      </fieldset>
      <output>{busy ? "처리 중…" : message}</output>
    </section>
  );
}

function useAccountActions(id: string) {
  const client = useQueryClient();
  const { data: r, isError } = useQuery({
    queryKey: ["admin", "account", id],
    queryFn: ({ signal }) => account(id, { signal }),
  });
  const [reason, set] = useState("");
  const [message, notify] = useState("");
  const [busy, pending] = useState(false);
  async function save(action: string, change: Change, revoke = false) {
    if (
      !reason.trim() ||
      !r ||
      !window.confirm(r.loginId + " · " + action + " 확인")
    )
      return;
    pending(true);
    const body = { ...change, reason, revision: r.revision, confirm: true };
    try {
      if (revoke) await revokeSessions(id, body);
      else await updateAccount(id, body);
      notify("처리했습니다.");
      set("");
    } catch {
      notify("변경하지 못했습니다. 최신 상태와 사용량을 확인하세요.");
    } finally {
      await client.invalidateQueries({ queryKey: ["admin"] });
      pending(false);
    }
  }
  return { r, isError, busy, message, save, reason, set };
}
