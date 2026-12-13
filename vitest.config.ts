import { defineConfig } from "vitest/config";

// Separate from vite.config.ts (whose root is ui/) so backend tests in test/ keep running.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "ui/src/**/*.test.ts"],
  },
});
