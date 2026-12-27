// The same suite on Chromium with no graphics chip, for a sandbox that can't get WebKit. Never the release gate on its own.
import base from "./playwright.config";

const args = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const launchOptions = { executablePath: process.env.CHROME_PATH, args };
export default {
  ...base,
  workers: 1,
  timeout: 240_000,
  projects: base.projects!.map((p) => ({ ...p, use: { ...p.use, browserName: "chromium" as const, defaultBrowserType: "chromium" as const, launchOptions } })),
};
