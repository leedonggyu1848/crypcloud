import { defineConfig } from "orval";
export default defineConfig({
  api: {
    input: "openapi.json",
    output: {
      target: "src/generated/client.ts",
      client: "fetch",
      baseUrl: "",
      override: {
        fetch: { includeHttpResponseReturnType: false },
        mutator: { path: "./src/http.ts", name: "request" },
      },
    },
  },
});
