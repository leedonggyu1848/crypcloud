import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      include: [
        "src/library/library.ts",
        "src/shared/highWater.ts",
        "src/library/move.ts",
        "src/library/sort.ts",
        "src/library/nameIndex.ts",
        "src/library/pages.ts",
        "src/library/observations.ts",
        "src/library/folders.ts",
        "src/transfer/resume.ts",
        "src/transfer/parts.ts",
        "src/api/schemas.ts",
        "src/api/http.ts",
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
