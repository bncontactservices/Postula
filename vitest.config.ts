import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/rls/**/*.test.ts", "tests/deploy/**/*.test.ts", "packages/**/*.test.ts", "apps/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
