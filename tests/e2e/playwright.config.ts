// iPhone QA suite: Playwright WebKit at iPhone screen sizes, against the production build served by
// `vite preview` (the committed snapshot in public/api is copied into dist/api by the build).
// Run with `npm run test:e2e`. First time on a machine: `npx playwright install --with-deps webkit`.
import { defineConfig, devices } from "@playwright/test";
import type { Options } from "./fixtures";

const PORT = Number(process.env.E2E_PORT ?? 4173);
const iPhone15 = devices["iPhone 15"]; // 393 x 659 Safari viewport, 393 x 852 screen, DPR 3
const iPhoneSE = devices["iPhone SE (3rd gen)"]; // 375 x 667, DPR 2

export default defineConfig<Options>({
  testDir: ".",
  outputDir: "../../test-results/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "../../playwright-report" }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort --host 127.0.0.1`,
    cwd: "../..",
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [
    { name: "iphone-15-safari", use: { ...iPhone15 } },
    // Home-screen app: no Safari toolbars, so the page gets the whole screen; Dynamic Island + home indicator insets.
    { name: "iphone-15-home-screen", use: { ...iPhone15, viewport: { width: 393, height: 852 }, standalone: { top: 59, bottom: 34 } } },
    // Safari tab on an SE: 667 minus the toolbars leaves about 548 px. The tightest layout we support.
    { name: "iphone-se-safari", use: { ...iPhoneSE, viewport: { width: 375, height: 548 } } },
    { name: "iphone-se-home-screen", use: { ...iPhoneSE, standalone: { top: 20, bottom: 0 } } },
    { name: "iphone-17-pro-max-home-screen", use: { ...devices["iPhone 17 Pro Max"], viewport: { width: 440, height: 956 }, standalone: { top: 62, bottom: 34 } } },
  ],
});
