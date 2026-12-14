export type StoredInput = {
  size: number;
  read: (start: number, end: number) => Promise<ArrayBuffer>;
};
export type VideoInput = File | StoredInput;

export function readBytes(file: VideoInput, start: number, end: number) {
  return file instanceof File
    ? file.slice(start, end).arrayBuffer()
    : file.read(start, Math.min(end, file.size));
}
