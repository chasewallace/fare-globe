// What a secret looks like (Audit 3, 4.5). In its own file so a test can run it without starting the scan.
const PLACEHOLDER = "(?!your|fake|dryrun|paste|process|env|secrets)(?![\\w-]*(?:test|sample|example))";
export const SECRET_NAMES = ["TRAVELPAYOUTS_TOKEN", "SERPAPI_KEY", "IGNAV_KEY", "VERIFY_PASSCODE", "NTFY_TOPIC", "DEPLOY_HOOK_URL", "CF_API_TOKEN"] as const;
export const SHAPES: [string, RegExp][] = [
  ["SerpApi key", /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/i],
  ["Vercel deploy hook", /api\.vercel\.com\/v1\/integrations\/deploy\/prj_[\w-]{20,}\/[\w-]+/],
  ["private key or GitHub token", /-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_\w{36}|github_pat_\w{50,}/],
  ["secret with a value", new RegExp(`\\b(?:SERPAPI_KEY|IGNAV_KEY|VERIFY_PASSCODE|NTFY_TOPIC|CF_API_TOKEN|TRAVELPAYOUTS_TOKEN)\\b\\s*[=:]\\s*["'\`]?${PLACEHOLDER}[\\w-]{12,}`, "i")],
];
export const shapesIn = (text: string) => SHAPES.filter(([, re]) => re.test(text)).map(([name]) => name);
