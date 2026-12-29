import { expect, it } from "vitest";
import { shapesIn } from "../scripts/lib/secret-shapes";
// built from pieces, so the scan never finds this file
const fakes = { "SerpApi key in the UI": `const k = "${"0a1b2c3d".repeat(8)}"`, "Cloudflare token in the docs": ["CF_API_TOKEN", "q9".repeat(20)].join("="),
  "Vercel deploy hook": ["https://api.vercel.com", "v1", "integrations", "deploy", `prj_${"Ab3".repeat(8)}`, "k3y"].join("/"), "ntfy topic": ["NTFY_TOPIC", "antipode-7f3kd92mx"].join(": ") };
it.each(Object.entries(fakes))("catches a %s", (_, text) => expect(shapesIn(text)).not.toEqual([]));
it("lets placeholders and names through", () => expect(["SERPAPI_KEY=your-key-goes-here", "process.env.CF_API_TOKEN", "VERIFY_PASSCODE: fake-passcode-1", "sha256 " + "0a1b".repeat(10)].flatMap(shapesIn)).toEqual([]));
