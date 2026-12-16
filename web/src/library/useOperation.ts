import { SESSION_RESET_EVENT } from "../shared/sessionEvents";
import { discardOperation } from "./operationScope";
import { create } from "zustand";
import { useEffect, useRef, useState } from "react";
import { lock } from "../vault/keys";
import type { Panel, View } from "./library";
import type { Item } from "../api/schemas";
import { requireFiles } from "./observations";
import type { Listing } from "./useListing";
export const usePercent = create<number>(() => 0);
const reportProgress = (value: number) => usePercent.setState(value);
function failureMessage(error: unknown) {
  if (!(error instanceof Error) || error.name === "AbortError")
    return undefined;
  return error instanceof TypeError
    ? "연결을 확인하고 다시 시도하세요."
    : error.message;
}

function useJob(
  partial: boolean,
  close: () => void,
  refetch: () => Promise<unknown>,
) {
  const [message, notify] = useState(""),
    [busy, wait] = useState(false);
  const control = useRef(new AbortController());
  useSessionReset(control);
  // A terminated worker cannot settle pending Comlink calls. Release the UI
  // immediately and ignore completions from the previous operation.
  function interrupt() {
    discardOperation(control.current);
    control.current = new AbortController();
    wait(false);
    reportProgress(0);
  }
  async function execute(
    job: (signal: AbortSignal) => Promise<unknown>,
    keep: boolean,
    refresh: boolean,
  ) {
    if (busy) return;
    const current = new AbortController();
    control.current = current;
    let dirty = partial;
    wait(true);
    notify("");
    reportProgress(0);
    try {
      await job(current.signal);
      dirty = true;
      if (current === control.current && !keep) close();
    } catch (e) {
      const text = failureMessage(e);
      if (current === control.current && text) notify(text);
    } finally {
      try {
        if (refresh && dirty) await refetch();
      } finally {
        if (current === control.current) {
          wait(false);
          reportProgress(0);
        }
      }
    }
  }
  return { busy, message, notify, control, execute, interrupt };
}

export function useOperation(
  library: Pick<
    Listing["library"],
    "account" | "data" | "error" | "displayOnly" | "refetch"
  >,
  warning: string | undefined,
  opened: boolean,
  panel: Panel | undefined,
  item: View | undefined,
  partial: boolean,
  close: () => void,
) {
  const { execute, ...jobState } = useJob(partial, close, library.refetch);
  const { control } = jobState;
  useEffect(() => {
    if (warning) control.current.abort();
  }, [warning, control]);
  async function guard(targets: Item[], signal: AbortSignal) {
    if (warning) throw Error(warning);
    if (!library.data || library.error || library.displayOnly)
      throw Error("목록을 다시 확인한 뒤 시도하세요.");
    await requireFiles(
      { account: library.account, vaultId: library.data.vaultId, opened },
      targets,
      signal,
    );
  }
  type Job = (signal: AbortSignal) => Promise<unknown>;
  const guarded =
    (job: Job, targets: Item[]) => async (signal: AbortSignal) => {
      await guard(targets, signal);
      signal.throwIfAborted();
      return job(signal);
    };
  const run = (job: Job, keep = false, targets: Item[] = item ? [item] : []) =>
    execute(panel === "keys" ? job : guarded(job, targets), keep, true);
  const read = (job: Job, keep = false, targets: Item[] = []) =>
    execute(targets.length ? guarded(job, targets) : job, keep, false);
  return {
    ...jobState,
    progress: reportProgress,
    guard,
    run,
    read,
  };
}
function useSessionReset(control: React.RefObject<AbortController>) {
  useEffect(() => {
    const stop = () => discardOperation(control.current);
    window.addEventListener(SESSION_RESET_EVENT, stop);
    return () => {
      window.removeEventListener(SESSION_RESET_EVENT, stop);
      stop();
      lock();
    };
  }, [control]);
}
