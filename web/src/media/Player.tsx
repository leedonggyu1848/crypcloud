import { useEffect, useState } from "react";
import type { Item } from "../api/schemas";
import type { Copy } from "./playback";
import { hlsStream } from "./hls";
import { qualitySession, type View } from "./quality";
import Video, { type StreamFactory } from "./Video";

const label = (copy: Copy) => (copy.height ? copy.height + "p" : "기본");

export default function Player({
  file,
  copies,
  createStream = hlsStream,
}: {
  file: Item;
  copies: Copy[];
  createStream?: StreamFactory;
}) {
  const [view, setView] = useState<View>();
  useEffect(
    () => qualitySession(file, copies, createStream, setView),
    [file, copies, createStream],
  );
  // Preserve Video's playhead and play intent while an alternate is checked.
  if (!view || (!view.active && view.pending))
    return (
      <Video source={null} quality={<output>재생 사본 확인 중…</output>} />
    );
  const { active, preference, pending, failed, temporary, choose } = view;
  if (!active)
    return (
      <p role="alert">
        이 영상의 스트리밍을 시작할 수 없습니다. 원본을 다운로드하세요.
      </p>
    );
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
      {failed.size > 0 && (
        <output>
          {copies
            .filter((c) => failed.has(c.id))
            .map(label)
            .join(", ")}{" "}
          사용 불가
        </output>
      )}
    </div>
  );
  return (
    <Video
      source={active.stream}
      onFailure={active.onFailure}
      quality={quality}
    />
  );
}
