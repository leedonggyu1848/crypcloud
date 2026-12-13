import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
export function canEncodeAudio(p: Page) {
  return p.evaluate(
    async () =>
      typeof AudioEncoder !== "undefined" &&
      (
        await AudioEncoder.isConfigSupported({
          codec: "mp4a.40.2",
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128000,
        })
      ).supported,
  );
}
export function sample(
  path: string,
  codec: string,
  seconds: number,
  audio = false,
) {
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=160x90:rate=10",
    ...(audio
      ? ["-f", "lavfi", "-i", "sine=frequency=440", "-c:a", "aac"]
      : []),
    "-t",
    String(seconds),
    "-c:v",
    codec,
    "-threads",
    "4",
    "-g",
    "40",
    ...(audio ? ["-preset", "ultrafast", "-ar", "48000"] : []),
    path,
  ]);
}
export function encodeOpusFixture(path: string) {
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=24",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440",
    "-t",
    "12",
    "-c:v",
    "libvpx-vp9",
    "-speed",
    "8",
    "-threads",
    "4",
    "-c:a",
    "libopus",
    path,
  ]);
}
