import { canEncodeAudio } from "mediabunny";
export async function ensureAac(audioRate: number) {
  if (
    typeof WebAssembly !== "undefined" &&
    !(await canEncodeAudio("aac", {
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: audioRate,
    }))
  ) {
    const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
    registerAacEncoder();
  }
}
