import { defineConfig } from "vitest/config";
import { viteSwaps } from "./scripts/swaps.mjs";

export default defineConfig({
  plugins: [viteSwaps],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/offline.ts"],
    testTimeout: 30_000,
  },
});
