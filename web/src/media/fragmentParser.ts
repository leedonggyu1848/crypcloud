import { mark } from "../api/failureStep";

import { MAX_SEGMENT_BYTES } from "../api/playbackLimits";

const limit = MAX_SEGMENT_BYTES;
function invalid(): never {
  throw mark(Error("불완전한 영상 조각"), "FFMPEG_OUTPUT");
}

// FFmpeg can split a box header over writes, or include multiple boxes in one.
// This muxer is configured without a trailer, indexes or external data.
export function fragmentParser(
  count: number,
  emit: (data: ArrayBuffer, index: number) => void,
) {
  let pending = new Uint8Array(65536),
    used = 0,
    offset = 0,
    index = 0;
  function parse() {
    while (used - offset >= 8) {
      const size = new DataView(pending.buffer).getUint32(offset);
      const type = String.fromCharCode(
        ...pending.subarray(offset + 4, offset + 8),
      );
      const expected = (index === 0 ? ["ftyp", "moov"] : ["moof", "mdat"])[
        offset ? 1 : 0
      ];
      if (index >= count || type !== expected || size < 8) invalid();
      if (offset + size > limit)
        throw mark(Error("영상 조각 크기 초과"), "SEGMENT_SIZE");
      if (used - offset < size) return;
      if (!offset) {
        offset = size;
        continue;
      }
      const end = offset + size;
      emit(pending.buffer.slice(0, end), index++);
      pending.copyWithin(0, end, used);
      used -= end;
      offset = 0;
    }
  }
  return {
    write(bytes: Uint8Array) {
      for (let pos = 0; pos < bytes.length;) {
        if (used === pending.length) {
          if (used === limit) invalid();
          const larger = new Uint8Array(Math.min(limit, used * 2));
          larger.set(pending);
          pending = larger;
        }
        const n = Math.min(bytes.length - pos, pending.length - used);
        pending.set(bytes.subarray(pos, pos + n), used);
        pos += n;
        used += n;
        parse();
      }
    },
    finish() {
      if (used || index !== count) invalid();
    },
  };
}
