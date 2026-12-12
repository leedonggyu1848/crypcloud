import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      include: [
        "src/library.ts",
        "src/folders.ts",
        "src/resume.ts",
        "src/schemas.ts",
        "src/http.ts",
      ],
      reporter: ["text", "html", "lcov"],
      thresholds: {
        perFile: true,
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 80,
      },
    },
  },
});
