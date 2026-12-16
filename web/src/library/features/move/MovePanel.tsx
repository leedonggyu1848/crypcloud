import { operationDiscarded } from "../../operationScope";
import { useState } from "react";
import type { Fields } from "../../featureProps";
import type { View } from "../../library";
import { fileKey, visibleSelection } from "../../selection";
import { moveSelection } from "./move";
import type { moveFields } from "./panel";

function MoveFailures({
  batch,
  failures,
  busy,
  close,
}: {
  batch: readonly View[];
  failures: ReadonlyMap<string, string>;
  busy: boolean;
  close: () => void;
}) {
  return (
    <section role="alert">
      <p>이동 실패 또는 확인 필요 · {failures.size}개</p>
      <ul>
        {batch
          .filter((file) => failures.has(file.id))
          .map((file) => (
            <li key={file.id}>
              {file.display} ({file.id.slice(0, 8)}) · {failures.get(file.id)}
            </li>
          ))}
      </ul>
      <button disabled={busy} onClick={close}>
        목록으로 돌아가기
      </button>
    </section>
  );
}

export function MovePanel({
  items,
  selected,
  folders,
  path,
  run,
  mark,
  toggle,
  busy,
  close,
}: Fields<(typeof moveFields)[number]>) {
  const [batch] = useState(() => visibleSelection({ items, selected }).files);
  const [failures, report] = useState(new Map<string, string>());
  if (failures.size)
    return (
      <MoveFailures
        batch={batch}
        failures={failures}
        busy={busy}
        close={close}
      />
    );
  return (
    <form
      className="edit"
      onSubmit={(event) => {
        event.preventDefault();
        const destination = new FormData(event.currentTarget).get(
          "destination",
        );
        if (typeof destination !== "string" || !destination) return;
        void run(
          async (signal) => {
            const failed = await moveSelection(
              batch,
              destination === "root" ? "" : destination,
              signal,
            );
            if (operationDiscarded(signal)) return;
            mark(
              new Set(batch.filter((file) => failed.has(file.id)).map(fileKey)),
            );
            if (failed.size) report(failed);
            else {
              toggle(false);
              close();
            }
          },
          true,
          batch,
        );
      }}
    >
      <label>
        대상 폴더
        <select
          data-initial-focus="true"
          name="destination"
          required
          disabled={busy}
          defaultValue=""
        >
          <option value="" disabled>
            폴더 선택
          </option>
          <option value="root">내 저장소</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {path(folder.id)}
            </option>
          ))}
        </select>
      </label>
      <button className="primary" disabled={busy}>
        {batch.length}개 이동
      </button>
    </form>
  );
}
