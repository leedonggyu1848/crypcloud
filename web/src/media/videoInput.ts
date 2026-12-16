import { during } from "../api/failureStep";
export type StoredInput = {
  size: number;
  read: (start: number, end: number) => Promise<ArrayBuffer>;
};
export type VideoInput = File | StoredInput;

export function readBytes(file: VideoInput, start: number, end: number) {
  return file instanceof File
    ? during("FILE_READ", () => file.slice(start, end).arrayBuffer())
    : file.read(start, Math.min(end, file.size));
}

export function streamingAvailable() {
  return (
    globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined"
  );
}

// Without isolated workers MEMFS holds the decrypted stored input and the complete MP4 output.
// Local files are mounted read-only and do not occupy MEMFS.
export const memoryBudget = 512 * 1024 * 1024;
export const SOURCE_READ_BYTES = 4 * 1024 * 1024;
export function fallbackProblem(file: VideoInput, bytes: number) {
  if (typeof WebAssembly === "undefined")
    return "이 브라우저에서는 WebAssembly 대체 변환을 사용할 수 없습니다.";
  if (
    !streamingAvailable() &&
    bytes + (file instanceof File ? 0 : file.size) > memoryBudget
  )
    return "FFmpeg 대체 변환에 필요한 예상 메모리가 512 MiB를 초과합니다.";
  return undefined;
}
