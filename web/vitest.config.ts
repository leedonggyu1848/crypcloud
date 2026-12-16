import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "e2e/**/*.vitest.ts"],
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      include: [
        "src/library/library.ts",
        "src/library/sections.ts",
        "src/library/features/search/search.ts",
        "src/admin/dates.ts",
        "src/shared/size.ts",
        "src/shared/highWater.ts",
        "src/library/features/move/move.ts",
        "src/library/features/search/sort.ts",
        "src/library/nameIndex.ts",
        "src/library/pages.ts",
        "src/library/indexSync.ts",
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
