import { Upload } from "lucide-react";
import type { WorkspaceState } from "../../useWorkspace";
export function Toolbar({
  state: { busy, data, start, trash },
}: {
  state: WorkspaceState;
}) {
  if (trash) return null;
  return (
    <button
      className="primary upload"
      disabled={busy || !data}
      onClick={() => start([])}
    >
      <Upload />
      업로드
    </button>
  );
}
