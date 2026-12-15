import type { UsageParams } from "../api/generated/client";
import { date, period } from "./dates";
export function RangeControls({
  range,
  change,
  invalid,
}: {
  invalid: boolean;
  range: UsageParams;
  change: (next: UsageParams) => void;
}) {
  return (
    <div className="tools range">
      {[7, 30].map((n) => (
        <button
          key={n}
          aria-pressed={range.from === period(n).from && range.to === date()}
          onClick={() => change(period(n))}
        >
          최근 {n}일
        </button>
      ))}
      <label>
        시작일
        <input
          type="date"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "range-error" : undefined}
          max={range.to}
          value={range.from}
          onChange={(e) => change({ ...range, from: e.target.value })}
        />
      </label>
      <label>
        종료일
        <input
          type="date"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "range-error" : undefined}
          min={range.from}
          max={date()}
          value={range.to}
          onChange={(e) => change({ ...range, to: e.target.value })}
        />
      </label>
      <small>UTC · 최대 366일</small>
    </div>
  );
}
