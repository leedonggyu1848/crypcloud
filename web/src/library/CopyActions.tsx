import { serverEncoding } from "../media/serverEncoding";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { removePlayback } from "../api/generated/client";
import type { Item } from "../api/schemas";
import { listRenditions, type Copy } from "../media/playback";
import { originalBytes } from "../transfer/originalReader";
import {
  inspectOptions,
  packageVideo,
  type VideoOptions,
} from "../media/packageVideo";
import { size } from "./library";
import type { WorkspaceState } from "./useWorkspace";

type Props = Pick<WorkspaceState, "busy" | "run" | "read" | "progress"> & {
  item: Item;
  locked: boolean;
};
export function CopyActions({
  locked,
  item,
  busy,
  run,
  read,
  progress,
}: Props) {
  const [copies, setCopies] = useState<Copy[]>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void listRenditions(item, signal)
      .then(setCopies)
      .catch(() => {
        if (!signal.aborted) fail(true);
      });
    return () => controller.abort();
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
      {!locked && <Generate {...{ item, busy, run, read, progress, copies }} />}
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
  run,
  read,
  progress,
  copies,
}: Omit<Props, "locked"> & { copies: Copy[] }) {
  const [plans, setPlans] = useState<VideoOptions>();
  const choices = plans
    ? [{ height: undefined, plan: plans.base }, ...plans.qualities].filter(
        ({ height }) => !copies.some((c) => c.height === (height ?? 0)),
      )
    : [];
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
          {choices.map(({ plan, height }) => (
            <button
              className="create-copy"
              key={height ?? 0}
              disabled={busy || !!plan.problem}
              onClick={() => requestCopy({ item, run, progress }, plan, height)}
            >
              <span>
                {height ? height + "p" : plan.profile ? "호환 MP4" : "기본 MP4"}{" "}
                생성
              </span>
              <small>
                {plan.problem ? "변환 불가" : "예상 " + size(plan.bytes)}
              </small>
            </button>
          ))}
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
function requestCopy(
  { item, run, progress }: Pick<Props, "item" | "run" | "progress">,
  plan: VideoOptions["base"],
  height?: VideoOptions["qualities"][number]["height"],
) {
  return run(async (signal) => {
    if (item.mode === "PLAIN") {
      const completed = await serverEncoding(
        item.version,
        [height ?? 0],
        signal,
        progress,
      );
      if (!completed.includes(height ?? 0))
        throw Error(
          "서버 인코딩에 실패했습니다. 영상 형식과 저장 공간을 확인하세요.",
        );
      return;
    }
    await withOriginal(item, signal, (source) =>
      packageVideo(source, item.version, signal, progress, plan, height),
    );
  });
}
