import type createCore from "@ffmpeg/core";

import { fragmentParser } from "./fragmentParser";
import type { VideoInput } from "./videoInput";

type FS = Awaited<ReturnType<typeof createCore>>["FS"];
export type Request =
  | { kind: "read"; start: number; length: number }
  | { kind: "save"; data: ArrayBuffer; index: number };

// Only the synchronous FFmpeg worker waits. The page services range reads
// and waits for bounded encrypted writes before acknowledging another part.
export function bridge(shared: SharedArrayBuffer, port: MessagePort) {
  const state = new Int32Array(shared, 0, 1);
  const bytes = new Uint8Array(shared, 4);
  function send(request: Request) {
    Atomics.store(state, 0, 0);
    port.postMessage(request, request.kind === "save" ? [request.data] : []);
    while (Atomics.load(state, 0) === 0) Atomics.wait(state, 0, 0);
    if (Atomics.load(state, 0) !== 1) throw Error("영상 전송 중단");
  }
  let first = -1,
    end = -1;
  function read(
    _: unknown,
    buffer: Uint8Array,
    offset: number,
    length: number,
    pos: number,
  ) {
    if (pos < 0 || pos >= size) return 0;
    if (pos < first || pos >= end) {
      first = Math.floor(pos / bytes.length) * bytes.length;
      end = Math.min(first + bytes.length, size);
      send({ kind: "read", start: first, length: end - first });
    }
    const n = Math.min(length, end - pos);
    buffer.set(bytes.subarray(pos - first, pos - first + n), offset);
    return n;
  }
  let size = 0;
  return {
    mount(fs: FS, file: VideoInput) {
      size = file.size;
      const stream = fs.open("/source", "w");
      stream.node.usedBytes = size;
      stream.node.stream_ops = { ...stream.node.stream_ops, read };
      fs.close(stream);
      return "/source";
    },
    output(fs: FS, count: number) {
      const parser = fragmentParser(count, (data, index) =>
        send({ kind: "save", data, index }),
      );
      const device = fs.makedev(80, 0);
      fs.registerDevice(device, {
        open(stream) {
          stream.seekable = false;
        },
        write(_, buffer, offset, length) {
          parser.write(buffer.subarray(offset, offset + length));
          return length;
        },
      });
      fs.mkdev("/dev/videoout", device);
      return parser;
    },
  };
}
