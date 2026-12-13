import { useRef, useState, useEffect } from "react";
import type { Source } from "./stream";
import { clock } from "./clock";

function drawPreview(
  video: HTMLVideoElement,
  frame: HTMLCanvasElement,
  target: number,
) {
  if (
    video.seeking ||
    video.readyState < 2 ||
    !video.videoHeight ||
    Math.abs(video.currentTime - target) > 0.25
  )
    return;
  const scale = Math.min(320 / video.videoWidth, 360 / video.videoHeight);
  frame.width = Math.max(1, Math.round(video.videoWidth * scale));
  frame.height = Math.max(1, Math.round(video.videoHeight * scale));
  frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
  frame.hidden = false;
}
function usePreview(source: Source, time: number) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const requestFrame = useRef<(seconds: number) => void>(() => {});
  const [failed, fail] = useState(false);

  useEffect(() => {
    const frame = canvas.current!;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    let url: string | undefined;
    let pending: AbortController | undefined;
    let timer: number | undefined;
    let target = 0;
    const error = () => fail(true);
    const seek = () => {
      video.currentTime = target;
    };
    const draw = () => drawPreview(video, frame, target);
    const events = new AbortController();
    const options = { signal: events.signal };
    video.addEventListener("error", error, options);
    video.addEventListener("loadedmetadata", seek, options);
    video.addEventListener("loadeddata", draw, options);
    video.addEventListener("seeked", draw, options);

    // Coalesce pointer events while keeping the decoder alive across seeks.
    requestFrame.current = (seconds) => {
      if (Math.abs(video.currentTime - seconds) > 0.25) frame.hidden = true;
      target = seconds;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        if (typeof source === "function") {
          pending?.abort();
          pending = new AbortController();
          const { signal } = pending;
          void source
            .preview(target, signal)
            .then((blob) => {
              if (signal.aborted) return undefined;
              if (url) URL.revokeObjectURL(url);
              url = URL.createObjectURL(blob);
              video.src = url;
              return undefined;
            })
            .catch(() => {
              if (!signal.aborted) error();
            });
        } else if (typeof source === "string" && !video.src) {
          video.src = source;
        } else if (video.readyState >= 1) seek();
      }, 90);
    };
    frame.hidden = true;
    return () => {
      clearTimeout(timer);
      events.abort();
      pending?.abort();
      if (url) URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load();
    };
  }, [source]);
  useEffect(() => requestFrame.current(time), [time]);

  return { canvas, failed };
}

function Preview({
  source,
  time,
  fraction,
}: {
  source: Source;
  time: number;
  fraction: number;
}) {
  const { canvas, failed } = usePreview(source, time);
  return (
    <div
      className="seek-preview"
      style={{
        left: `clamp(min(85px, 25%), ${fraction * 100}%, max(100% - 85px, 75%))`,
      }}
      aria-hidden="true"
    >
      <canvas ref={canvas} className={failed ? "hidden" : undefined} />
      {failed && <span>미리보기 불가 </span>}
      {clock(time)}
    </div>
  );
}

// A range thumb travels between its radius and the far edge minus its radius.
const thumbSize = 14;
export function Timeline({
  source,
  current,
  duration,
  seek,
}: {
  source: Source;
  current: number;
  duration: number;
  seek: (seconds: number) => void;
}) {
  const [hover, setHover] = useState<number>();
  const style: React.CSSProperties & Record<"--thumb" | "--progress", string> =
    {
      "--thumb": thumbSize + "px",
      "--progress": (duration ? (current / duration) * 100 : 0) + "%",
    };
  return (
    <div className="relative">
      {hover !== undefined && duration > 0 && (
        <Preview
          source={source}
          time={Math.min(hover * duration, Math.max(0, duration - 0.05))}
          fraction={hover}
        />
      )}
      <input
        type="range"
        className="timeline"
        style={style}
        aria-label="재생 위치"
        aria-valuetext={clock(current)}
        disabled={!duration}
        min={0}
        max={duration}
        step="any"
        value={current}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") return;
          const rect = e.currentTarget.getBoundingClientRect();
          setHover(
            Math.max(
              0,
              Math.min(
                1,
                (e.clientX - rect.left - thumbSize / 2) /
                  (rect.width - thumbSize),
              ),
            ),
          );
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerCancel={() => setHover(undefined)}
        onChange={(e) => {
          seek(e.target.valueAsNumber);
        }}
      />
    </div>
  );
}
