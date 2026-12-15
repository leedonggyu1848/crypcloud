declare module "@ffmpeg/core" {
  export default function createCore(options: {
    mainScriptUrlOrBlob: string;
  }): Promise<{
    setProgress(fn: (event: { progress: number; time: number }) => void): void;
    exec(...args: string[]): number;
    FS: {
      makedev(major: number, minor: number): number;
      mkdev(path: string, device: number): void;
      registerDevice(
        device: number,
        ops: {
          open(stream: { seekable: boolean }): void;
          write(
            stream: unknown,
            buffer: Uint8Array,
            offset: number,
            length: number,
          ): number;
        },
      ): void;
      filesystems: { WORKERFS: unknown };
      mkdir(path: string): void;
      mount(
        type: unknown,
        options: { blobs: { name: string; data: Blob }[] },
        path: string,
      ): void;
      open(
        path: string,
        flags: string,
      ): { node: { usedBytes: number; stream_ops: Record<string, unknown> } };
      close(stream: object): void;
      stat(path: string): { size: number };
      read(
        stream: object,
        data: Uint8Array,
        offset: number,
        length: number,
        position: number,
      ): number;
      write(
        stream: object,
        data: Uint8Array,
        offset: number,
        length: number,
        position: number,
      ): number;
      unlink(path: string): void;
    };
  }>;
}

declare module "@ffmpeg/core-mt" {
  import createCore from "@ffmpeg/core";
  export default createCore;
}
