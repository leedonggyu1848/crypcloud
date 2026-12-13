import { useCallback, useEffect, useState } from "react";
import type { Item } from "../api/schemas";
import { loadRendition, PlaybackError, type Copy } from "./playback";
import { hlsStream } from "./hls";
import Video, { type Stream } from "./Video";

type Active = { copy: Copy; stream: Stream; controller: AbortController };
const label = (copy: Copy) => (copy.height ? copy.height + "p" : "기본");

export default function Player({
  file,
  copies: initial,
}: {
  file: Item;
  copies: Copy[];
}) {
  const [copies, refresh] = useState(initial);
  const [stopped, stop] = useState(false);
  const [active, setActive] = useState<Active>();
  const [target, select] = useState<Copy>();
  const [failed, fail] = useState<Set<string>>(new Set());
  const available = copies.filter((copy) => !failed.has(copy.id));
  const wanted = stopped ? undefined : (target ?? active?.copy ?? available[0]);
  const reject = useCallback((id: string, error?: unknown) => {
    if (error instanceof PlaybackError && error.fatal) {
      stop(true);
      select(undefined);
      setActive(undefined);
      return;
    }
    fail((prev) => new Set(prev).add(id));
    select((prev) => (prev?.id === id ? undefined : prev));
    setActive((prev) => (prev?.copy.id === id ? undefined : prev));
  }, []);
  const handleFailure = useCallback(
    (error?: PlaybackError) => {
      if (active) reject(active.copy.id, error);
    },
    [active, reject],
  );

  useEffect(() => () => active?.controller.abort(), [active]);
  useEffect(() => {
    if (!wanted || wanted === active?.copy) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let attached = false;
    async function prepare(copy: Copy) {
      try {
        const playback = await loadRendition(
          file,
          copy,
          signal,
          undefined,
          refresh,
        );
        await playback.segment(0, signal);
        signal.throwIfAborted();
        const stream = hlsStream(playback);
        attached = true;
        setActive({ copy, stream, controller });
        select(undefined);
      } catch (error) {
        if (!signal.aborted) reject(copy.id, error);
      }
    }
    void prepare(wanted);
    return () => {
      if (!attached) controller.abort();
    };
  }, [file, wanted, active, reject]);

  if (stopped || !available.length)
    return (
      <p role="alert">
        이 영상의 스트리밍을 시작할 수 없습니다. 원본을 다운로드하세요.
      </p>
    );
  // Keep the media element mounted during recovery so detachment records
  // its position and play intent before the browser pauses it.
  if (!active)
    return (
      <Video source={null} quality={<output>재생 사본 확인 중…</output>} />
    );
  const unavailable = copies.filter((copy) => failed.has(copy.id));
  const quality = copies.length > 1 && (
    <div className="flex">
      <label>
        화질{" "}
        <select
          value={active.copy.id}
          disabled={!!target}
          onChange={(event) =>
            select(available.find((copy) => copy.id === event.target.value))
          }
        >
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
        {target
          ? label(target) + " 확인 중…"
          : unavailable.map(label).join(", ") +
            (unavailable.length ? " 사용 불가" : "")}
      </output>
    </div>
  );
  return (
    <Video source={active.stream} onFailure={handleFailure} quality={quality} />
  );
}
