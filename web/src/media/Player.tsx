import { useEffect, useState, useMemo } from "react";
import * as hls from "hls.js";
import { dashMessage } from "./dashMessage";
import { withDash } from "./dashStream";

import type { Item } from "../api/schemas";
import { PlaybackError, type Copy } from "./playback";
import { hlsStream } from "./hls";
import { qualitySession, type View } from "./quality";
import Video from "./Video";
import type { StreamFactory } from "./stream";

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
      : "재생용 사본을 스트리밍할 수 없습니다. 원본을 저장해 다른 플레이어로 열어 보세요.";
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

function transportLabel(transport?: "DASH" | "HLS") {
  return transport === "HLS"
    ? "DASH 미지원 · HLS 재생"
    : (transport ?? "DASH 준비 중…");
}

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
  const [view, setView] = useState<View>();
  const [transport, setTransport] = useState<"DASH" | "HLS">();
  const factory = useMemo(
    () => (dash ? withDash(supportedHls, setTransport) : createStream),
    [dash, createStream],
  );
  useEffect(
    () => qualitySession(file, initial, factory, setView),
    [file, initial, factory],
  );
  // Preserve Video's playhead and play intent while an alternate is checked.
  if (!view || (!view.active && view.pending))
    return (
      <Video source={null} quality={<output>재생 사본 확인 중…</output>} />
    );
  const { active } = view;
  if (!active) return failure(dash, download, view.error);
  return (
    <Video
      source={active.stream}
      onFailure={active.onFailure}
      quality={
        <>
          {dash && <output>{transportLabel(transport)}</output>}
          <Quality view={view} current={active.copy} />
        </>
      }
    />
  );
}

function Quality({ view, current }: { view: View; current: Copy }) {
  const { preference, pending, failed, temporary, choose, copies } = view;

  const unavailable = copies.filter((c) => failed.has(c.id));
  return (
    copies.length > 1 && (
      <div className="flex">
        <label>
          화질{" "}
          <select
            value={preference}
            onChange={(event) => choose(event.target.value)}
          >
            <option value="auto">자동</option>
            {copies.map((copy) => (
              <option
                key={copy.id}
                value={copy.id}
                disabled={failed.has(copy.id)}
              >
                {label(copy)}
                {failed.has(copy.id) ? " (사용 불가)" : ""}
              </option>
            ))}
          </select>
        </label>
        <output>
          현재 {label(current)}
          {pending ? " · " + label(pending) + " 확인 중…" : ""}
        </output>
        {temporary && <output>{label(temporary)} 사용 불가</output>}
        {unavailable.length > 0 && (
          <output>{unavailable.map(label).join(", ")} 사용 불가</output>
        )}
      </div>
    )
  );
}
