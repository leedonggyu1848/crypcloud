import { serverEncoding } from "../media/serverEncoding";
import { startCopyJob, useCopyJobs } from "./copyJobs";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { removePlayback } from "../api/generated/client";
import type { Item } from "../api/schemas";
import { listRenditions, type Copy } from "../media/playback";
import { copyHeight, type Quality } from "../shared/playbackQuality";
import { originalBytes } from "../transfer/originalReader";
import {
  inspectOptions,
  packageVideo,
  type VideoOptions,
} from "../media/packageVideo";
import { size, type View } from "./library";
import type { WorkspaceState } from "./useWorkspace";

type Props = Pick<WorkspaceState, "busy" | "run" | "read"> & {
  item: View;
  locked: boolean;
};
export function CopyActions({ locked, item, busy, run, read }: Props) {
  const [copies, setCopies] = useState<Copy[]>();
  const [failed, fail] = useState(false);
  const jobs = useCopyJobs((state) => state.jobs);
  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = (event?: Event) => {
      if (event instanceof CustomEvent && event.detail !== item.version) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      void listRenditions(item, signal)
        .then((result) => {
          if (!signal.aborted) {
            fail(false);
            setCopies(result);
          }
          return result;
        })
        .catch(() => {
          if (!signal.aborted) fail(true);
        });
    };
    refresh();
    window.addEventListener("copy-job-finished", refresh);
    return () => {
      window.removeEventListener("copy-job-finished", refresh);
      controller?.abort();
    };
  }, [item]);
  if (failed) return <p>재생 사본 목록을 확인할 수 없습니다.</p>;
  if (!copies) return <small>재생 사본 확인 중…</small>;
  const total = copies.reduce((n, c) => n + c.size, 0);
  return (
    <fieldset className="copy-options">
      <legend>
        재생용 사본 · {size(total)} (원본 포함 {size(item.size + total)})
      </legend>
      {copies.map(({ id, height, size: bytes }) => {
        const label = height ? height + "p 재생 사본" : "재생용 사본";
        return (
          <button
            key={id}
            disabled={busy}
            aria-label={label + "만 삭제"}
            onClick={() =>
              window.confirm("원본을 유지하고 " + label + "만 삭제할까요?") &&
              run((signal) => removePlayback(id, { signal }))
            }
          >
            <Trash2 />
            {label}만 삭제 <small>{size(bytes)}</small>
          </button>
        );
      })}
      {copies.length > 1 && (
        <button
          disabled={busy}
          onClick={() =>
            window.confirm("원본을 유지하고 모든 재생용 사본을 삭제할까요?") &&
            run(async (signal) => {
              for (const copy of copies)
                await removePlayback(copy.id, { signal });
            })
          }
        >
          모든 사본 삭제
        </button>
      )}
      {locked && <small>키 잠금을 해제하면 사본을 추가할 수 있습니다.</small>}
      {!locked && <Generate {...{ item, busy, read, copies, jobs }} />}
    </fieldset>
  );
}
async function withOriginal<T>(
  item: Item,
  signal: AbortSignal,
  job: (source: Awaited<ReturnType<typeof originalBytes>>) => Promise<T>,
) {
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const source = await originalBytes(item, lifetime.signal);
    return await job(source);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}

function Generate({
  item,
  busy,
  read,
  copies,
  jobs,
}: Pick<Props, "item" | "busy" | "read"> & {
  copies: Copy[];
  jobs: ReturnType<typeof useCopyJobs.getState>["jobs"];
}) {
  const [plans, setPlans] = useState<VideoOptions>();
  const [selected, setSelected] = useState<number[]>([]);
  const running = jobs.some(
    (job) => job.source === item.version && job.state === "running",
  );
  const choices = availableChoices(plans, copies, jobs, item.version);
  return (
    <>
      {!plans ? (
        <button
          disabled={busy}
          onClick={() =>
            read(
              async (signal) => {
                const options = await withOriginal(item, signal, (source) =>
                  inspectOptions(source, signal, item.mode === "PLAIN"),
                );
                signal.throwIfAborted();
                setPlans(options);
              },
              true,
              [item],
            )
          }
        >
          사본 추가 생성
        </button>
      ) : (
        <>
          <small>
            {item.mode === "PLAIN"
              ? "서버에서 변환합니다. 브라우저를 닫아도 접수된 작업은 계속됩니다."
              : "이 기기에서 변환하고 암호화해 저장합니다."}
          </small>
          {plans.base.copyAac && (
            <small>AAC 오디오는 원본 그대로 복사합니다.</small>
          )}
          {!choices.length && <small>추가할 수 있는 화질이 없습니다.</small>}
          <ChoiceList {...{ choices, selected, setSelected, busy, running }} />
          <button
            disabled={busy || running || !selected.length}
            onClick={() => {
              void read(
                async () => {
                  submitSelected(item, choices, selected);
                  setSelected([]);
                },
                true,
                [item],
              );
            }}
          >
            선택한 {selected.length}개 화질 생성
          </button>
          {[...new Set(choices.map(({ plan }) => plan.problem))].map(
            (problem) =>
              problem && (
                <small key={problem} className="warning">
                  {problem}
                </small>
              ),
          )}
        </>
      )}
    </>
  );
}

type Choice = {
  height: Quality | undefined;
  plan: VideoOptions["base"];
};

function availableChoices(
  plans: VideoOptions | undefined,
  copies: Copy[],
  jobs: ReturnType<typeof useCopyJobs.getState>["jobs"],
  source: string,
): Choice[] {
  if (!plans) return [];
  return [{ height: undefined, plan: plans.base }, ...plans.qualities].filter(
    ({ height }) =>
      !copies.some((copy) => copy.height === copyHeight(height)) &&
      !jobs.some(
        (job) =>
          job.source === source &&
          job.state === "running" &&
          job.heights.includes(copyHeight(height)),
      ),
  );
}

function ChoiceList({
  choices,
  selected,
  setSelected,
  busy,
  running,
}: {
  choices: Choice[];
  selected: number[];
  setSelected: React.Dispatch<React.SetStateAction<number[]>>;
  busy: boolean;
  running: boolean;
}) {
  return choices.map(({ plan, height }) => {
    const value = copyHeight(height);
    return (
      <label className="create-copy" key={value}>
        <input
          type="checkbox"
          checked={selected.includes(value)}
          disabled={busy || running || !!plan.problem}
          onChange={(event) =>
            setSelected((current) =>
              event.target.checked
                ? [...current, value]
                : current.filter((v) => v !== value),
            )
          }
        />
        <span>
          {height ? height + "p" : plan.profile ? "호환 MP4" : "기본 MP4"} ·{" "}
          {plan.problem ? "변환 불가" : "예상 " + size(plan.bytes)}
        </span>
      </label>
    );
  });
}

function submitSelected(item: View, choices: Choice[], selected: number[]) {
  const chosen = choices.filter(
    ({ height, plan }) =>
      selected.includes(copyHeight(height)) && !plan.problem,
  );
  if (!chosen.length) return;
  const heights = chosen.map(({ height }) => copyHeight(height));
  startCopyJob(item, heights, async (signal, report) => {
    if (item.mode === "PLAIN")
      return serverEncoding(item.version, heights, signal, report);
    return withOriginal(item, signal, async (source) => {
      const completed: number[] = [];
      for (const [index, { plan, height }] of chosen.entries()) {
        signal.throwIfAborted();
        try {
          await packageVideo(
            source,
            item.version,
            signal,
            (fraction) => report((index + fraction) / chosen.length),
            plan,
            height,
          );
          completed.push(copyHeight(height));
        } catch (error) {
          if (signal.aborted) throw error;
        }
        report((index + 1) / chosen.length, completed);
      }
      return completed;
    });
  });
}
