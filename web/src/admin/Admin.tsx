import { HardDrive, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { size } from "../shared/size";
import { Pagination } from "./Pagination";
import { RangeControls } from "./RangeControls";
import { period, timestamp, rangeProblem } from "./dates";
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
  const problem = rangeProblem(range);
  function go(next: string) {
    select(next);
    open("");
  }
  return (
    <main className="console">
      <div className="tools console-heading">
        <h1>
          <ShieldCheck />
          관리 콘솔
        </h1>
        <ReturnLink visited={returnToWorkspace} />
        <button title="로그아웃" onClick={logout}>
          <LogOut />
        </button>
      </div>
      <div className="tools console-tabs">
        {["개요", "계정", "관리 이력"].map((t) => (
          <button
            key={t}
            aria-pressed={(id ? "계정" : tab) === t}
            onClick={() => go(t)}
          >
            {t}
          </button>
        ))}
        <button
          className="ml-auto"
          title="새로고침"
          onClick={() => client.invalidateQueries({ queryKey: ["admin"] })}
        >
          <RefreshCw />
        </button>
      </div>
      {tab === "관리 이력" ? (
        <History />
      ) : (
        <>
          <RangeControls range={range} change={change} invalid={!!problem} />
          {problem && (
            <p role="alert" id="range-error">
              {problem}
            </p>
          )}
          {!problem && !id && tab === "개요" && <Report range={range} id="" />}
          <Accounts
            key={tab}
            overview={tab === "개요"}
            range={range}
            id={id}
            self={self}
            open={open}
          />
          {!problem && id && <Report range={range} id={id} />}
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
      [size(c.used!), size(c.capacity!)]
        .map((value) => value.replace(" ", "\u00a0"))
        .join(" / "),
    ],
    ["현재 파일", c.files + "개"],
    ["기간 가입", s.signups + "명"],
    ["원본 완료", s.uploads + "건"],
    ["기간 전송", size(s.transferred!)],
  ];
  return (
    <>
      <p>
        기준 {timestamp(s.asOf)} · 수집 시작 {timestamp(s.started)} (UTC)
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
    ["transferred", "전송"],
  ] as const;
  if (!days.some((d) => d.collected)) return <p>미수집 기간입니다.</p>;
  return (
    <>
      <h2>일별 추이</h2>
      <div className="trends">
        {series.map(([key, label]) => {
          const max = Math.max(...days.map((d) => d[key]!));
          return (
            <div key={key} aria-hidden="true">
              <div className="flex">
                {label}
                <small className="ml-auto">
                  최대{" "}
                  {key === "transferred" ? size(max) : max.toLocaleString()}
                </small>
              </div>
              <div className="bars">
                {days.map((d) => (
                  <span
                    key={d.date}
                    title={
                      d.date +
                      " · " +
                      (d.collected
                        ? d[key] + (key === "transferred" ? " B" : "")
                        : "미수집")
                    }
                    className={d.collected ? undefined : "uncollected"}
                    style={
                      d.collected
                        ? { height: (100 * d[key]!) / Math.max(1, max) + "%" }
                        : undefined
                    }
                  />
                ))}
              </div>
              <div className="flex">
                <small>{days[0]?.date}</small>
                {days.length > 1 && (
                  <small className="ml-auto">{days.at(-1)?.date}</small>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <DailyTotals days={days} />
    </>
  );
}
function DailyTotals({ days }: { days: Day[] }) {
  return (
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
                  <td>{d.transferred!.toLocaleString()}</td>
                </>
              ) : (
                <td colSpan={4}>미수집</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const auditLabels: Record<string, string> = {
  UPDATE: "계정 변경",
  REVOKE: "세션 종료",
  OK: "성공",
  CONFLICT: "충돌",
  DENIED: "거절",
};
function auditState(value = "") {
  return value
    .replace("ACTIVE", "정상")
    .replace("SUSPENDED", "정지")
    .replace("default", "기본 한도");
}

function History() {
  const [page, set] = useState(0);
  const { data, isError } = useQuery({
    queryKey: ["admin", "audit", page],
    queryFn: ({ signal }) => audit({ page }, { signal }),
  });
  return (
    <section>
      <h2 tabIndex={-1}>관리 이력</h2>
      {isError ? (
        <p role="alert">이력 조회 실패 · 새로고침하세요.</p>
      ) : !data ? (
        <p>이력 불러오는 중…</p>
      ) : (
        !data.length && <p>이력이 없습니다.</p>
      )}
      {data?.map((a, i) => (
        <article key={a.time + "-" + i}>
          <strong title={a.action + " · " + a.result}>
            {a.actor} → {a.target} · {auditLabels[a.action!] ?? a.action} ·{" "}
            {auditLabels[a.result!] ?? a.result}
          </strong>
          <p>
            {timestamp(a.time)} UTC · {a.reason}
          </p>
          <span title={a.before + " → " + a.after}>
            {auditState(a.before)} → {auditState(a.after)}
          </span>
        </article>
      ))}
      <Pagination page={page} count={data?.length} change={set} />
    </section>
  );
}

function ReturnLink({ visited }: { visited: boolean }) {
  return visited ? (
    <button title="내 저장소" onClick={() => history.back()}>
      <HardDrive />
      <span>내 저장소</span>
    </button>
  ) : (
    <a href="/" title="내 저장소">
      <HardDrive />
      <span>내 저장소</span>
    </a>
  );
}
