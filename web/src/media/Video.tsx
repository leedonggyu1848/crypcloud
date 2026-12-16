import { useEffect, useRef, useState } from "react";
import {
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Timeline } from "./Timeline";
import { clock } from "./clock";
import { mark } from "../api/failureStep";
import { PlaybackError } from "./playback";
import type { Source } from "./stream";

function useStream(
  ref: React.RefObject<HTMLVideoElement | null>,
  source: Source | null,
  onFailure?: (error?: PlaybackError) => void,
) {
  const resume = useRef<
    { time: number; playing: boolean; rate: number } | undefined
  >(undefined);
  useEffect(() => {
    if (!source) return undefined;
    const video = ref.current!;
    const previous = resume.current;
    video.autoplay = previous?.playing ?? true;
    const ready = () => {
      if (previous) {
        video.playbackRate = previous.rate;
        if (typeof source === "string") video.currentTime = previous.time;
      }
    };
    video.addEventListener("loadedmetadata", ready);
    let detach: () => void;
    if (typeof source === "string") {
      video.src = source;
      detach = () => {
        video.removeAttribute("src");
        video.load();
      };
    } else {
      try {
        detach = source(video, previous?.time, onFailure);
      } catch (error) {
        video.removeEventListener("loadedmetadata", ready);
        onFailure?.(new PlaybackError("media", error));
        return undefined;
      }
    }
    return () => {
      // A failed first decode can pause the element before the saved seek completes.
      if (
        video.readyState > 0 &&
        !(previous && video.error && video.readyState < 2)
      )
        resume.current = {
          time: video.currentTime,
          playing: !video.paused,
          rate: video.playbackRate,
        };
      video.removeEventListener("loadedmetadata", ready);
      detach();
    };
  }, [ref, source, onFailure]);
}

function nativeFailure(onFailure?: (error?: PlaybackError) => void) {
  return ({ currentTarget }: React.SyntheticEvent<HTMLVideoElement>) =>
    onFailure?.(
      mark(
        new PlaybackError("media"),
        currentTarget.seeking ? "SEEK" : "PLAYBACK",
      ),
    );
}
export default function Video({
  source,
  onFailure,
  quality,
  status,
}: {
  status?: React.ReactNode;
  quality?: React.ReactNode;
  source: Source | null;
  onFailure?: (error?: PlaybackError) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);

  useStream(ref, source, onFailure);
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
        playsInline
        onError={
          typeof source === "string" ? nativeFailure(onFailure) : undefined
        }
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
      {status}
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
      <div className="flex playback-controls">
        <button aria-label={playing ? "일시정지" : "재생"} onClick={toggle}>
          {playing ? <Pause /> : <Play />}
        </button>
        <PlaybackTime current={current} duration={duration} />
        <OutputControls
          quality={quality}
          video={ref}
          volume={volume}
          onMute={() => {
            const v = ref.current!;
            v.muted = !!volume;
            if (!v.volume) v.volume = 1;
          }}
          onVolume={(value) => {
            const v = ref.current!;
            v.muted = false;
            v.volume = value;
          }}
        />
      </div>
    </div>
  );
}

function OutputControls({
  quality,
  video,
  volume,
  onMute,
  onVolume,
}: {
  quality?: React.ReactNode;
  video: React.RefObject<HTMLVideoElement | null>;
  volume: number;
  onMute: () => void;
  onVolume: (value: number) => void;
}) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const change = () =>
      setFull(document.fullscreenElement === video.current?.parentElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, [video]);
  return (
    <>
      <button
        className="ml-auto"
        aria-label={volume ? "음소거" : "음소거 해제"}
        onClick={onMute}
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
        onChange={(e) => onVolume(e.target.valueAsNumber)}
      />
      {quality}
      {document.fullscreenEnabled && (
        <button
          aria-label={full ? "전체 화면 종료" : "전체 화면"}
          onClick={() => {
            if (full) void document.exitFullscreen();
            else void video.current!.parentElement!.requestFullscreen();
          }}
        >
          {full ? <Minimize /> : <Maximize />}
        </button>
      )}
    </>
  );
}

function PlaybackTime({
  current,
  duration,
}: {
  current: number;
  duration: number;
}) {
  return (
    <span className="tabular-nums">
      {clock(current)}
      <span> / </span>
      <span>{clock(duration)}</span>
    </span>
  );
}
