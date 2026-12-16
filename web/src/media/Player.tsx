import { failed as reportFailure } from "../api/diagnostics";
import { VideoPreferences, preferredQuality } from "./preferences";
import { openOriginal } from "./nativeStream";
import { useContext, useCallback, useEffect, useState, useMemo } from "react";
import * as hls from "hls.js";
import { dashMessage } from "./dashMessage";
import { withDash } from "./dashStream";

import type { Item } from "../api/schemas";
import { PlaybackError, type Copy } from "./playback";
import { hlsStream } from "./hls";
import { qualitySession, type View } from "./quality";
import Video from "./Video";
import type { Source, StreamFactory } from "./stream";

const label = (copy: Copy) => (copy.height ? copy.height + "p" : "기본");

function failure(
  dash: boolean,
  download: React.ReactNode,
  error?: PlaybackError,
) {
  const blocked =
    error && ["auth", "integrity", "stale", "limit"].includes(error.kind);
  const message =
    error && (dash || blocked)
      ? (dash ? "" : "스트리밍 중단 · ") + dashMessage(error)
      : "추가 화질을 재생할 수 없습니다. 원본을 다운로드하세요.";
  return (
    <>
      <p role="alert">{message}</p>
      {!blocked && download}
    </>
  );
}

const supportedHls: StreamFactory = (playback, events) => {
  if (!hls.default.isSupported()) throw new PlaybackError("unsupported");
  return hlsStream(playback, events);
};

export default function Player({
  file,
  copies: initial,
  dash = false,
  download,
  createStream = hlsStream,
}: {
  file: Item;
  copies: Copy[];
  dash?: boolean;
  download: React.ReactNode;
  createStream?: StreamFactory;
}) {
  const state = usePlayback(file, initial, dash, createStream);
  const { view, problem, failed } = state;
  useEffect(() => {
    if (failed) reportFailure(view?.error, "PLAYBACK");
  }, [failed, view?.error]);
  const controls = <Controls {...state} dash={dash} />;
  if (failed)
    return (
      <>
        {controls}
        {failure(dash, download, view?.error)}
      </>
    );
  if (problem)
    return (
      <>
        {controls}
        <p role="alert">{problem}</p>
        {download}
      </>
    );
  return (
    <Video
      source={state.source}
      onFailure={state.onFailure}
      quality={controls}
    />
  );
}

function useSelection(initial: Copy[], dash: boolean) {
  const prefs = useContext(VideoPreferences);
  const [selection, select] = useState(() => {
    const preferred = preferredQuality(prefs);
    if (dash) return "auto";
    if (preferred === "auto" && initial.length) return "auto";
    return (
      initial.find((c) => String(c.height) === preferred)?.id ?? "original"
    );
  });
  return [selection, select] as const;
}
function usePlayback(
  file: Item,
  initial: Copy[],
  dash: boolean,
  createStream: StreamFactory,
) {
  const [selection, select] = useSelection(initial, dash);
  const [view, setView] = useState<View>();
  const [originalSource, setOriginalSource] = useState<Source>();
  const [problem, setProblem] = useState("");
  const [transport, setTransport] = useState<"DASH" | "HLS">();
  const factory = useMemo(
    () => (dash ? withDash(supportedHls, setTransport) : createStream),
    [dash, createStream],
  );
  const original = selection === "original";
  const fail = useCallback((error?: PlaybackError) => {
    reportFailure(error, "PLAYBACK");
    setProblem(
      "원본을 재생할 수 없습니다. 파일 정보에서 화질을 추가하거나 원본을 다운로드하세요.",
    );
  }, []);
  useEffect(() => {
    if (problem) return undefined;
    if (!original)
      return qualitySession(file, initial, factory, setView, selection);
    const controller = new AbortController();
    const { signal } = controller;
    void openOriginal(file, signal)
      .then((value) => {
        if (!signal.aborted) setOriginalSource(() => value);
        return undefined;
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          reportFailure(error, "PLAYBACK");
          setProblem(
            error instanceof Error ? error.message : "원본을 열 수 없습니다.",
          );
        }
      });
    return () => controller.abort();
  }, [file, initial, factory, original, selection, problem]);
  const active = view?.active;
  const copies = view?.copies ?? initial;
  function choose(id: string) {
    if (!original && id !== "original" && active) {
      view?.choose(id);
      return;
    }
    setView(undefined);
    setOriginalSource(undefined);
    setProblem("");
    select(id);
  }
  const failed = unavailable(view);
  return {
    view,
    selection,
    choose,
    copies,
    transport,
    originalSource,
    problem,
    original,
    source: original ? (originalSource ?? null) : (active?.stream ?? null),
    onFailure: original ? fail : active?.onFailure,
    failed,
  };
}
type State = ReturnType<typeof usePlayback>;
function Controls({
  view,
  selection,
  choose,
  copies,
  transport,
  originalSource,
  original,
  dash,
  failed,
}: State & { dash: boolean }) {
  const selectable = copies.length > 0 && !view?.error?.fatal;
  return (
    <div
      className="flex playback-info"
      data-transport={dash ? transport : undefined}
    >
      {selectable && (
        <label>
          화질{" "}
          <select
            value={view?.preference ?? selection}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="original">원본</option>
            <option value="auto">자동 (추가 화질)</option>
            {copies.map((copy) => (
              <option
                key={copy.id}
                value={copy.id}
                disabled={view?.failed.has(copy.id)}
              >
                {label(copy)}
                {view?.failed.has(copy.id) ? " (사용 불가)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {original ? (
        <OriginalStatus ready={!!originalSource} selectable={selectable} />
      ) : (
        <Status view={view} failed={failed} />
      )}
    </div>
  );
}
function OriginalStatus({
  ready,
  selectable,
}: {
  ready: boolean;
  selectable: boolean;
}) {
  if (ready && selectable) return null;
  return <output>{ready ? "원본" : "원본 준비 중…"}</output>;
}

function Status({ view, failed }: Pick<State, "view" | "failed">) {
  if (!view) return <output>추가 화질 확인 중…</output>;
  const { active, copies } = view;
  return (
    <>
      {active ? (
        <output>
          현재 {label(active.copy)}
          {view.pending ? " · " + label(view.pending) + " 확인 중…" : ""}
        </output>
      ) : (
        !failed && <output>추가 화질 확인 중…</output>
      )}
      {view.temporary && <output>{label(view.temporary)} 사용 불가</output>}
      {view.failed.size ? (
        <output>
          {copies
            .filter((c) => view.failed.has(c.id))
            .map(label)
            .join(", ")}{" "}
          사용 불가
        </output>
      ) : null}
    </>
  );
}

function unavailable(view?: View) {
  return !!view && !view.active && !view.pending;
}
