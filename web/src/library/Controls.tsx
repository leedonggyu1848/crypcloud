import { defaults } from "./indexView";
import type { WorkspaceState } from "./useWorkspace";
import { moveFiles, purge } from "../api/generated/client";
import { useState } from "react";
import type { View } from "./library";
import type { Folder } from "../api/schemas";

function ref({ id, revision }: Folder | View) {
  return { id, revision };
}

function targets(
  { items, selected, data, dirs }: WorkspaceState,
  all: boolean,
  dir?: Folder,
) {
  const files = all
    ? (data?.files.filter((f) => f.trashed) ?? [])
    : dir
      ? []
      : items.filter((f) => selected.has(f.id));
  const folders = all
    ? (data?.folders.filter((f) => f.trashed) ?? [])
    : dir
      ? [dir]
      : dirs.filter((f) => selected.has("folder:" + f.id));
  return { files, folders };
}
export function PurgeButton({
  state,
  all = false,
  dir,
}: {
  state: WorkspaceState;
  all?: boolean;
  dir?: Folder;
}) {
  const { run, busy, syncing, mark, toggle } = state;
  const { files, folders } = targets(state, all, dir);
  const scope = all
    ? "검색 및 필터로 숨겨진 항목을 포함한 휴지통 전체"
    : dir
      ? dir.name
      : "선택한 항목";
  return (
    <button
      className="danger"
      title={all ? "휴지통 비우기" : "영구 삭제"}
      disabled={
        busy ||
        (!files.length && !folders.length) ||
        (all && (syncing || !!state.error))
      }
      onClick={() => {
        if (
          !window.confirm(
            scope +
              " (파일 " +
              files.length +
              "개, 폴더 " +
              folders.length +
              "개 및 하위 항목과 이전 버전)를 영구 삭제할까요? 복구할 수 없습니다.",
          )
        )
          return;
        void run(async (signal) => {
          try {
            await purge(
              {
                files: files.map(({ id, revision }) => ({ id, revision })),
                folders: folders.map(ref),
              },
              { signal },
            );
          } catch {
            throw Error(
              "삭제 결과를 확인하세요. 변경된 항목은 다시 선택하고, 남은 객체 정리는 자동 재시도됩니다.",
            );
          }
          mark(new Set());
          toggle(false);
        });
      }}
    >
      {all ? "휴지통 비우기" : "영구 삭제"}
    </button>
  );
}
export function Move({
  state,
  batch,
}: {
  state: WorkspaceState;
  batch: View[];
}) {
  const [folder, set] = useState("");
  const { folders, path, mark, toggle, notify, busy, run } = state;
  return (
    <>
      <select
        aria-label="이동할 위치"
        disabled={busy}
        value={folder}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">내 저장소</option>
        {folders.map((f) => (
          <option key={f.id} value={f.id}>
            {path(f.id)}
          </option>
        ))}
      </select>
      <button
        disabled={
          busy ||
          !batch.length ||
          (!!folder && !folders.some((f) => f.id === folder))
        }
        onClick={() =>
          run(async (signal) => {
            const failed = new Set<string>();
            for (let i = 0; i < batch.length; i += 500) {
              try {
                const errors = await moveFiles(
                  batch.slice(i, i + 500).map(ref),
                  { folderId: folder || undefined },
                  { signal },
                );
                for (const id of errors) failed.add(id);
              } catch {
                for (const f of batch.slice(i)) failed.add(f.id);
                break;
              }
            }
            mark(failed);
            if (!failed.size) {
              toggle(false);
              return;
            }
            notify(
              "이동 실패 또는 확인 필요 · 대상 폴더와 파일 변경 확인 · " +
                batch
                  .filter((f) => failed.has(f.id))
                  .map((f) => f.display + " (" + f.id.slice(0, 8) + ")")
                  .join(", "),
            );
          })
        }
      >
        이동
      </button>
    </>
  );
}

export function Controls({
  options: o,
  configure,
  trash,
  syncing,
  error,
  query,
  nav,
  folder,
  filter,
  opened,
}: WorkspaceState) {
  const patch = (changes: Partial<typeof o>) => configure({ ...o, ...changes });
  return (
    <div className="filters">
      {!trash && (
        <select
          aria-label="검색 범위"
          value={o.global ? "all" : "local"}
          onChange={(e) => patch({ global: e.target.value === "all" })}
        >
          <option value="local">현재 폴더</option>
          <option value="all">전체 저장소</option>
        </select>
      )}
      <select
        aria-label="정렬 기준"
        value={o.sort}
        onChange={(e) => patch({ sort: e.target.value })}
      >
        <option value="modified">수정일</option>
        <option value="name">파일명</option>
        <option value="size">크기</option>
      </select>
      <button onClick={() => patch({ ascending: !o.ascending })}>
        {o.ascending ? "오름차순 ↑" : "내림차순 ↓"}
      </button>
      <details>
        <summary>필터</summary>
        <div className="filters">
          <select
            aria-label="유형"
            value={o.kind}
            onChange={(e) => patch({ kind: e.target.value })}
          >
            <option value="">모든 유형</option>
            <option value="1">동영상</option>
            <option value="2">이미지</option>
            <option value="3">문서 및 기타</option>
          </select>
          <select
            aria-label="보호 방식"
            value={o.mode}
            onChange={(e) => patch({ mode: e.target.value })}
          >
            <option value="">모든 보호 방식</option>
            <option value="ENCRYPTED">암호화</option>
            <option value="PLAIN">일반</option>
          </select>
          {(["min", "max", "since", "until"] as const).map((key, i) => (
            <label key={key}>
              {["최소 B", "최대 B", "수정 시작일", "종료일"][i]}
              <input
                type={i < 2 ? "number" : "date"}
                min={i < 2 ? 0 : undefined}
                value={o[key]}
                onChange={(e) => patch({ [key]: e.target.value })}
              />
            </label>
          ))}
          <button
            onClick={() => {
              nav(folder, filter);
              configure({ ...defaults, global: o.global });
              query("");
            }}
          >
            초기화
          </button>
        </div>
      </details>
      <small>
        {error
          ? "동기화 실패"
          : syncing
            ? "목록 동기화 중"
            : "목록 동기화 완료"}
      </small>
      {o.sort === "name" && !opened && (
        <small>잠긴 이름은 검색에서 제외하고 끝에 ID순으로 표시합니다.</small>
      )}
    </div>
  );
}
