import wasmURL from "@ffmpeg/core-mt/wasm?url";
import source from "@ffmpeg/core-mt/worker?raw";
import script from "@ffmpeg/core-mt?url";

export async function multiCore() {
  const { default: createCore } = await import("@ffmpeg/core-mt");
  const workerURL = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" }),
  );
  const url = new URL(script, self.location.href);
  url.hash = btoa(JSON.stringify({ wasmURL, workerURL }));
  // A blocked pthread script may never complete the startup handshake.
  // Keep its object URL valid until this dedicated worker exits, including
  // for any extra pthreads allocated during encoding.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Error("FFmpeg 스레드 시작 시간 초과")),
      30000,
    );
  });
  return Promise.race([
    createCore({ mainScriptUrlOrBlob: url.href }),
    timeout,
  ]).finally(() => clearTimeout(timer));
}
