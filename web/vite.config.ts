import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig(({ mode }) => {
  const { API_ORIGIN, PORT } = loadEnv(mode, "..", ["API_ORIGIN", "PORT"]);
  const headers = {
    // Match the packaged app. WebKit can reject cached worker modules under COEP.
    "Cache-Control": "no-store",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  };
  return {
    optimizeDeps: {
      include: [
        "mediabunny",
        "@mediabunny/aac-encoder",
        "@ffmpeg/core",
        "@ffmpeg/core-mt",
      ],
    },
    preview: { headers },
    plugins: [react(), tailwindcss()],
    worker: { format: "es" },
    server: {
      headers,
      proxy: { "/api": API_ORIGIN || `http://127.0.0.1:${PORT || 8080}` },
    },
  };
});
