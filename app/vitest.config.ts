import { defineConfig } from "vitest/config";

// Unit tests run in Node without the Qwik plugins.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 120_000,
  },
});
