import { defineConfig } from "vitest/config";

// Unit tests run in Node without the Qwik plugins.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 120_000,
    // the hooks of most test files load the game context (a few seconds on a quiet machine); the
    // default of 10 s fails when other agents load the machine. Hooks that build snapshots set their own.
    hookTimeout: 120_000,
  },
});
