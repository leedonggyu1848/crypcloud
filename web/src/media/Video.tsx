import { useEffect, useRef, useState } from "react";
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Playback, PlaybackError, TransferSample } from "./playback";

export interface StreamEvents {
  onBuffered(sample: TransferSample, aheadSeconds: number): void;
  onSeek(): void;
}

export type StreamFactory = (
  playback: Playback,
  events: StreamEvents,
) => Stream;

export type Stream = ((
  video: HTMLVideoElement,
  start?: number,
  onFailure?: (error?: PlaybackError) => void,
) => () => void) & {
  preview: (seconds: number, signal: AbortSignal) => Promise<Blob>;
};
type Source = Stream | string;

const pad = (n: number) => String(n).padStart(2, "0");
function clock(time: number) {
  const seconds = Math.floor(time);
  const hours = Math.floor(seconds / 3600);
  return (
    (hours ? hours + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) +
    ":" +
    pad(seconds % 60)
  );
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
    const draw = () => {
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
    };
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

function useStream(
  ref: React.RefObject<HTMLVideoElement | null>,
  source: Source | null,
  onFailure?: (error?: PlaybackError) => void,
) {
  const resume = useRef<{ time: number; playing: boolean } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (typeof source !== "function") return undefined;
    const video = ref.current!;
    const previous = resume.current;
    video.autoplay = previous?.playing ?? true;
    const detach = source(video, previous?.time, onFailure);
    return () => {
      if (video.readyState > 0)
        resume.current = { time: video.currentTime, playing: !video.paused };
      detach();
    };
  }, [ref, source, onFailure]);
}

export default function Video({
  source,
  onFailure,
  quality,
}: {
  quality?: React.ReactNode;
  source: Source | null;
  onFailure?: (error?: PlaybackError) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [full, setFull] = useState(false);
  useStream(ref, source, onFailure);
  useEffect(() => {
    const change = () =>
      setFull(document.fullscreenElement === ref.current?.parentElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  function toggle() {
    const video = ref.current!;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }
  return (
    <div className="video-player">
      {/* User files have no separate caption track. */}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={ref}
        src={typeof source === "string" ? source : undefined}
        playsInline
        onError={typeof source === "string" ? () => onFailure?.() : undefined}
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onVolumeChange={({ currentTarget: v }) =>
          setVolume(v.muted ? 0 : v.volume)
        }
        onDurationChange={({ currentTarget: v }) =>
          setDuration(Number.isFinite(v.duration) ? v.duration : 0)
        }
        onTimeUpdate={({ currentTarget: v }) => setCurrent(v.currentTime)}
      />
      {quality}
      {source && (
        <Timeline
          source={source}
          current={current}
          duration={duration}
          seek={(seconds) => {
            ref.current!.currentTime = seconds;
            setCurrent(seconds);
          }}
        />
      )}
      <div className="flex">
        <button aria-label={playing ? "일시정지" : "재생"} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </button>
        <span className="tabular-nums">
          {clock(current)} / {clock(duration)}
        </span>
        <button
          className="ml-auto"
          aria-label={volume ? "음소거" : "음소거 해제"}
          onClick={() => {
            const v = ref.current!;
            v.muted = !!volume;
            if (!v.volume) v.volume = 1;
          }}
        >
          {volume ? <Volume2 /> : <VolumeX />}
        </button>
        <input
          type="range"
          aria-label="볼륨"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(e) => {
            const v = ref.current!;
            v.muted = false;
            v.volume = e.target.valueAsNumber;
          }}
        />
        {document.fullscreenEnabled && (
          <button
            aria-label={full ? "전체 화면 종료" : "전체 화면"}
            onClick={() => {
              if (full) void document.exitFullscreen();
              else void ref.current!.parentElement!.requestFullscreen();
            }}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        )}
      </div>
    </div>
  );
}

// A range thumb travels between its radius and the far edge minus its radius.
const thumbSize = 14;
function Timeline({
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
