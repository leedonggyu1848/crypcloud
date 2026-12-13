import { useEffect, useState, useMemo } from "react";
import * as hls from "hls.js";
import { withDash } from "./dashStream";

import type { Item } from "../api/schemas";
import { PlaybackError,type Copy } from "./playback";
import { hlsStream } from "./hls";
import { qualitySession, type View } from "./quality";
import Video, { type StreamFactory } from "./Video";

const label = (copy: Copy) => (copy.height ? copy.height + "p" : "기본");

function failure(error?:PlaybackError) {
  if (error) {
    switch (error.kind) {
      case "auth":
        return "세션이 만료되었습니다. 다시 로그인하세요.";
      case "stale":
        return "원본 또는 재생 사본이 변경되어 재생을 중지했습니다.";
      case "integrity":
        return "재생 사본 검증에 실패해 재생을 중지했습니다.";
      case "limit":
        return "재생 구간이 너무 큽니다.";
      case "network":
        return "네트워크 연결을 확인하고 다시 시도하세요.";
      case "missing-copy":return "재생 사본이 삭제되었습니다. 원본을 다운로드하세요.";
      case "unsupported":return "이 브라우저는 DASH와 HLS 재생을 지원하지 않습니다. 원본을 다운로드하세요.";
      case "media":
        return "이 영상의 재생을 중지했습니다.";
    }
  }
  return "이 영상의 스트리밍을 시작할 수 없습니다. 원본을 다운로드하세요.";
}

const supportedHls: StreamFactory = (playback, events) => {
  if (!hls.default.isSupported())
    throw new PlaybackError("unsupported");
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
  dash=false,
  createStream = hlsStream,
}: {
  file: Item;
  copies: Copy[];
  dash?:boolean;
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
  const { active, preference, pending, failed, temporary, choose, copies } =
    view;
  if(!active) return <p role="alert">{failure(view.error)}</p>;
  const unavailable = copies.filter((c) => failed.has(c.id));
  const quality = copies.length > 1 && (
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
        현재 {label(active.copy)}
        {pending ? " · " + label(pending) + " 확인 중…" : ""}
      </output>
      {temporary && <output>{label(temporary)} 사용 불가</output>}
      {unavailable.length > 0 && (
        <output>{unavailable.map(label).join(", ")} 사용 불가</output>
      )}
    </div>
  );
  return (
    <Video
      source={active.stream}
      onFailure={active.onFailure}
      quality={<>{dash&&<output>{transportLabel(transport)}</output>}{quality}</>}
    />
  );
}
