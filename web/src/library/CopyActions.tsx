import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { removePlayback } from "../api/generated/client";
import type { Item } from "../api/schemas";
import { listRenditions, type Copy } from "../media/playback";
import { size } from "./library";
import type { WorkspaceState } from "./useWorkspace";

export function CopyActions({
  item,
  busy,
  run,
}: Pick<WorkspaceState, "busy" | "run"> & { item: Item }) {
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
  return copies.map(({ id, height, size: bytes }) => {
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
  });
}
