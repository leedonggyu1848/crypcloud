import { createElement } from "react";
import { createRoot } from "react-dom/client";
import Player from "../src/media/Player";

const root = createRoot(document.getElementById("root"));
function observeTones(video, onTone) {
  const audio = new AudioContext();
  const meter = audio.createAnalyser();
  meter.fftSize = 512;
  audio
    .createMediaElementSource(video)
    .connect(meter)
    .connect(audio.destination);
  const waveform = new Float32Array(meter.fftSize);
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(waveform);
    if (waveform.some((v) => Math.abs(v) > 0.04)) onTone(video.currentTime);
  }, 10);
  return () => clearInterval(timer);
}
/** @param {import("../src/api/schemas").Item} file
 * @param {import("../src/media/playback").Copy[]} copies */
window.mount = (file, copies, dash = false) => {
  const began = performance.now();
  const heights = [],
    flashes = new Map(),
    tones = new Map();
  let first,
    previousFrame,
    maxJump = 0,
    waiting,
    stalls = 0,
    stallMs = 0;
  const now = () => performance.now() - began;
  const record = (map, time) => {
    const marker = Math.round((time - 1) / 2);
    if (!map.has(marker)) map.set(marker, now());
  };
  function resume() {
    if (waiting !== undefined) {
      stalls++;
      stallMs += now() - waiting;
      waiting = undefined;
    }
  }
  function wait() {
    if (first !== undefined) waiting ??= now();
  }
  const observer = new MutationObserver(() => {
    const video = document.querySelector("video");
    if (!video) return;
    observer.disconnect();
    video.addEventListener("waiting", wait);
    video.addEventListener("emptied", wait);
    video.addEventListener("playing", resume);
    const stopTones = observeTones(video, (time) => record(tones, time));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    /** @param {VideoFrameCallbackMetadata} metadata */
    function frame(_, metadata) {
      if (previousFrame !== undefined)
        maxJump = Math.max(
          maxJump,
          Math.abs(metadata.mediaTime - previousFrame),
        );
      previousFrame = metadata.mediaTime;
      first ??= now();
      resume();
      if (video.videoHeight && heights.at(-1) !== video.videoHeight)
        heights.push(video.videoHeight);
      ctx.drawImage(video, 0, 0, 32, 32, 0, 0, 1, 1);
      if (ctx.getImageData(0, 0, 1, 1).data[0] > 170)
        record(flashes, metadata.mediaTime);
      video.requestVideoFrameCallback(frame);
    }
    video.requestVideoFrameCallback(frame);
    video.addEventListener("ended", () => {
      stopTones();
      const offsets = [];
      for (const [marker, time] of flashes) {
        if (tones.has(marker))
          offsets.push(Math.round(tones.get(marker) - time));
      }
      window.result = {
        maxJump,
        end: video.currentTime,
        startupMs: Math.round(first),
        stalls,
        stallMs: Math.round(stallMs),
        heights,
        offsets,
        flashes: flashes.size,
        tones: tones.size,
      };
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  root.render(createElement(Player, { file, copies, dash }));
};
