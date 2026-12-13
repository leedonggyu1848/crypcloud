import { create } from "zustand";
import { useEffect, useRef, useState } from "react";
import { lock } from "../vault/keys";
import type { Panel, View } from "./library";
import type { Item } from "../api/schemas";
import { requireFiles } from "./observations";
import type { Listing } from "./useListing";
export const usePercent = create<number>(() => 0);
const reportProgress = (value: number) => usePercent.setState(value);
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
  const [message, notify] = useState(""),
    [busy, wait] = useState(false);
  const control = useRef(new AbortController());
  useSessionReset(control);
  async function execute(
    job: (signal: AbortSignal) => Promise<unknown>,
    keep: boolean,
    refresh: boolean,
    targets?: Item[],
  ) {
    if (busy) return;
    control.current = new AbortController();
    let dirty = partial;
    wait(true);
    notify("");
    reportProgress(0);
    try {
      if (targets) await guard(targets, control.current.signal);
      await job(control.current.signal);
      dirty = true;
      if (!keep) close();
    } catch (e) {
      if (e instanceof Error && e.name !== "AbortError")
        notify(
          e instanceof TypeError
            ? "연결을 확인하고 다시 시도하세요."
            : e.message,
        );
    } finally {
      try {
        if (refresh && dirty) await library.refetch();
      } finally {
        wait(false);
        reportProgress(0);
      }
    }
  }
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
  const run = (job: Job, keep = false, targets: Item[] = item ? [item] : []) =>
    execute(job, keep, true, panel === "keys" ? undefined : targets);
  const read = (job: Job, keep = false, targets: Item[] = []) =>
    execute(job, keep, false, targets.length ? targets : undefined);
  return {
    busy,
    progress: reportProgress,
    notify,
    message,
    control,
    guard,
    run,
    read,
  };
}
function useSessionReset(control: React.RefObject<AbortController>) {
  useEffect(() => {
    const stop = () => control.current.abort();
    window.addEventListener("session-reset", stop);
    return () => {
      window.removeEventListener("session-reset", stop);
      stop();
      lock();
    };
  }, [control]);
}
