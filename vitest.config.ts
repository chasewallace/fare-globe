import { defineConfig } from "vitest/config";

// Separate from vite.config.ts (whose root is ui/) so backend tests in test/ keep running.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "ui/src/**/*.test.ts", "tests/unit/**/*.test.ts"],
    setupFiles: ["test/clock.setup.ts"],
    // The export and acceptance tests build a whole snapshot and take ~2 s alone; under load (a slow
    // runner, parallel branches) they passed 5 s. A timeout is not a test result, so give them room.
    testTimeout: 20_000,
  },
  // Blocks that read the committed snapshot (public/api, data/antipode.sqlite) have "[snapshot]" in their
  // describe title. The nightly runs `npm run test:unit` (everything else) before the export, so a thin
  // night can't block the next export, and `npm run test:snapshot` after it, against the fresh snapshot.
});
