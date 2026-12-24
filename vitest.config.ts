import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Real FFmpeg work can be slow on a busy machine.
    testTimeout: 30_000,
    include: ["tests/**/*.test.ts"],
    // Never spend real reviewer tokens in tests; roundtable tests inject fake reviewers.
    env: { CLIPQA_ROUNDTABLE: "off" },
    coverage: {
      reporter: ["text", "json-summary"],
    },
  },
});
