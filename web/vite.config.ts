import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig(({ mode }) => {
  const { API_ORIGIN, PORT } = loadEnv(mode, "..", ["API_ORIGIN", "PORT"]);
  return {
    plugins: [react(), tailwindcss()],
    worker: { format: "es" },
    server: {
      proxy: { "/api": API_ORIGIN || `http://127.0.0.1:${PORT || 8080}` },
    },
  };
});
