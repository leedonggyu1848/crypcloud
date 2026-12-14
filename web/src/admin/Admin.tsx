import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  audit,
  usage,
  accountUsage,
  type UsageParams,
  type Day,
  type Summary,
} from "../api/generated/client";
import Accounts from "./Accounts";
import "./admin.css";
const date = (back = 0) =>
  new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const period = (n: number) => ({ from: date(n - 1), to: date() });
type Props = {
  returnToWorkspace: boolean;
  self: string;
  logout: () => Promise<void>;
};
export default function Admin({ self, logout, returnToWorkspace }: Props) {
  const [tab, select] = useState("개요");
  const [id, open] = useState("");
  const [range, change] = useState(period(7));
  const client = useQueryClient();
  function go(next: string) {
    select(next);
    open("");
  }
  return (
    <main className="console">
      <div className="tools">
        <h1>CrypCloud · 관리 콘솔</h1>
        <ReturnLink visited={returnToWorkspace} />
        <button onClick={logout}>로그아웃</button>
      </div>
      <div className="tools">
        {["개요", "계정", "관리 이력"].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => go(t)}>
            {t}
          </button>
        ))}
        <button
          onClick={() => client.invalidateQueries({ queryKey: ["admin"] })}
        >
          새로고침
        </button>
      </div>
      {tab === "관리 이력" ? (
        <History />
      ) : (
        <>
          <div className="tools">
            {[7, 30].map((n) => (
              <button key={n} onClick={() => change(period(n))}>
                최근 {n}일
              </button>
            ))}
            <label>
              시작일
              <input
                type="date"
                max={range.to}
                value={range.from}
                onChange={(e) => change({ ...range, from: e.target.value })}
              />
            </label>
            <label>
              종료일
              <input
                type="date"
                min={range.from}
                max={date()}
                value={range.to}
                onChange={(e) => change({ ...range, to: e.target.value })}
              />
            </label>
            <small>UTC · 최대 366일</small>
          </div>
          {tab === "개요" && <Report range={range} id="" />}
          <Accounts
            key={tab}
            overview={tab === "개요"}
            range={range}
            id={id}
            self={self}
            open={(next) => {
              select("계정");
              open(next);
            }}
          />
          {id && <Report range={range} id={id} />}
        </>
      )}
    </main>
  );
}
function Report({ range, id }: { range: UsageParams; id: string }) {
  const { data, isError, isFetching } = useQuery({
    queryKey: ["admin", "usage", range, id],
    queryFn: ({ signal }) =>
      id ? accountUsage(id, range, { signal }) : usage(range, { signal }),
  });
  if (isError)
    return <p role="alert">통계 조회 실패 · 기간을 확인하고 새로고침하세요.</p>;
  if (!data) return <p>통계 불러오는 중…</p>;
  return (
    <section aria-busy={isFetching}>
      <Metrics summary={data} />
      <Trends days={data.days!} />
    </section>
  );
}
function Metrics({ summary: s }: { summary: Summary }) {
  const c = s.current!;
  const metrics = [
    ["전체 계정", c.accounts + "명"],
    ["기간 활성", s.active + "명"],
    ["현재 정지", c.suspended + "명"],
    [
      "현재 저장량",
      c.used!.toLocaleString() + " / " + c.capacity!.toLocaleString() + " B",
    ],
    ["현재 파일", c.files + "개"],
    ["기간 가입", s.signups + "명"],
    ["원본 완료", s.uploads + "건"],
    ["기간 전송", s.transferred!.toLocaleString() + " B"],
  ];
  return (
    <>
      <p>
        기준 {new Date(s.asOf!).toISOString()} · 수집 시작{" "}
        {new Date(s.started!).toISOString()}
      </p>
      <dl>
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
function Trends({ days }: { days: Day[] }) {
  const series = [
    ["signups", "가입"],
    ["active", "활동"],
    ["transferred", "전송 B"],
  ] as const;
  if (!days.some((d) => d.collected)) return <p>미수집 기간입니다.</p>;
  return (
    <>
      <h2>일별 추이</h2>
      {series.map(([key, label]) => {
        const max = Math.max(1, ...days.map((d) => d[key]!));
        return (
          <div key={key} aria-hidden="true">
            {label}
            <div className="bars">
              {days.map((d) => (
                <span
                  key={d.date}
                  title={d.date + " · " + d[key]}
                  style={{ height: (100 * d[key]!) / max + "%" }}
                />
              ))}
            </div>
          </div>
        );
      })}
      <div className="scroll">
        <table>
          <caption>일별 집계 (UTC)</caption>
          <thead>
            <tr>
              <th>날짜</th>
              <th>가입</th>
              <th>활동</th>
              <th>원본 완료</th>
              <th>전송 B</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date}>
                <th>{d.date}</th>
                {d.collected ? (
                  <>
                    <td>{d.signups}</td>
                    <td>{d.active}</td>
                    <td>{d.uploads}</td>
                    <td>{d.transferred}</td>
                  </>
                ) : (
                  <td colSpan={4}>미수집</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
function History() {
  const [page, set] = useState(0);
  const { data, isError } = useQuery({
    queryKey: ["admin", "audit", page],
    queryFn: ({ signal }) => audit({ page }, { signal }),
  });
  if (isError) return <p role="alert">이력 조회 실패 · 새로고침하세요.</p>;
  if (!data) return <p>이력 불러오는 중…</p>;
  return (
    <section>
      <h2>관리 이력</h2>
      {!data.length && <p>이력이 없습니다.</p>}
      {data.map((a, i) => (
        <article key={a.time + "-" + i}>
          <strong>
            {a.actor} → {a.target} · {a.action} · {a.result}
          </strong>
          <p>
            {a.time} · {a.reason}
          </p>
          {a.before} → {a.after}
        </article>
      ))}
      <div className="tools">
        <button disabled={!page} onClick={() => set(page - 1)}>
          이전
        </button>
        <button disabled={data.length < 25} onClick={() => set(page + 1)}>
          다음
        </button>
      </div>
    </section>
  );
}

function ReturnLink({ visited }: { visited: boolean }) {
  return visited ? (
    <button onClick={() => history.back()}>내 저장소</button>
  ) : (
    <a href="/">내 저장소</a>
  );
}
