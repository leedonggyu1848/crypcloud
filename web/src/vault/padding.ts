const MiB = 1024 ** 2;

export function paddedSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size > 2 ** 40)
    throw Error("잘못된 원본 크기");
  const unit = size <= MiB ? 65536 : MiB;
  return Math.max(1, Math.ceil(size / unit)) * unit;
}

export function packName(name: string) {
  const bytes = new TextEncoder().encode(name);
  if (!bytes.length || bytes.length > 1022)
    throw Error("암호화 파일명은 UTF-8 기준 1~1,022바이트여야 합니다.");
  const frame = new Uint8Array(1024);
  new DataView(frame.buffer).setUint16(0, bytes.length);
  frame.set(bytes, 2);
  return frame.buffer;
}

export function unpackName(frame: ArrayBuffer) {
  const length = new DataView(frame).getUint16(0);
  if (
    frame.byteLength !== 1024 ||
    !length ||
    length > 1022 ||
    new Uint8Array(frame, length + 2).some(Boolean)
  )
    throw Error("잘못된 표시 정보");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    new Uint8Array(frame, 2, length),
  );
}
