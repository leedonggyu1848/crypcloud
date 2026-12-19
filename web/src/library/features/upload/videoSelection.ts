import type { VideoOptions } from "../../../media/packageVideo";
import type { CopyPlan } from "../../../media/runCopyPlans";
import { needsUpload, type UploadRow } from "./uploads";

function selectedPlans(row: UploadRow, options: VideoOptions): CopyPlan[] {
  if (row.skipCopy) return [];
  const chosen = options.qualities.filter(
    ({ height, plan }) => !plan.problem && row.heights?.includes(height),
  );
  if (options.base.problem || (chosen.length && !row.includeBase))
    return chosen;
  return [{ height: undefined, plan: options.base }, ...chosen];
}

// Estimate, schedule and report the same set of qualities for the entire batch.
export function videoSelection(
  rows: UploadRow[],
  options: Map<File, VideoOptions>,
) {
  const selected = new Map<File, CopyPlan[]>();
  let bytes = 0;
  for (const row of rows) {
    const available = options.get(row.file);
    if (!available || !needsUpload(row)) continue;
    const plans = selectedPlans(row, available);
    if (!plans.length) continue;
    selected.set(row.file, plans);
    for (const { plan } of plans) bytes += plan.bytes;
  }
  return { options, selected, bytes };
}

export type VideoSelection = ReturnType<typeof videoSelection>;
