declare module "@ffmpeg/core" {
  export default function createCore(options: {
    mainScriptUrlOrBlob: string;
  }): Promise<{
    exec(...args: string[]): number;
    FS: {
      filesystems: { WORKERFS: unknown };
      mkdir(path: string): void;
      mount(
        type: unknown,
        options: { blobs: { name: string; data: Blob }[] },
        path: string,
      ): void;
      open(path: string, flags: string): object;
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
