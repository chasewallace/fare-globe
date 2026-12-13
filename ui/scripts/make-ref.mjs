// Builds ui/data/countries-ref.json from the sourced snapshot in ui/data/sources/.
//   node ui/scripts/make-ref.mjs
// Every entry carries its source, a source URL and the date the source was checked. A country that
// is not in a source is simply absent, and the UI shows "Unknown" for it.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ui = join(dirname(fileURLToPath(import.meta.url)), "..");
const countries = JSON.parse(readFileSync(join(ui, "data", "countries.json"), "utf8")).countries;

const VISA_SOURCE = {
  source: "Wikipedia, Visa requirements for United States citizens",
  url: "https://en.wikipedia.org/wiki/Visa_requirements_for_United_States_citizens",
  checkedOn: "2026-12-07",
};

// Names in the source that differ from ours.
const ALIAS = {
  "The Bahamas": "BS",
  "Czech Republic": "CZ",
  "Federated States of Micronesia": "FM",
  "São Tomé and Príncipe": "ST",
};
const byName = new Map(countries.map((c) => [c.name.toLowerCase(), c.cc]));
const toCc = (name) => ALIAS[name] ?? byName.get(name.toLowerCase());

/** Requirement text -> { kind, note }. The most permissive way in decides the kind. */
export function classify(req) {
  const r = req.toLowerCase();
  if (/admission refused|travel restricted|suspended/.test(r)) return { kind: "required", note: req };
  if (/visa not required|freedom of movement/.test(r))
    return { kind: "visa-free", note: /evisa/.test(r) ? "eVisa for longer stays" : /ease/.test(r) ? "Pre-register online (EASE)" : undefined };
  if (/on arrival/.test(r))
    return { kind: "on-arrival", note: /evisa|online|e-voa|eta/.test(r) ? "Or apply online before you go" : undefined };
  if (/electronic travel|\beta\b|electronic border/.test(r)) return { kind: "eta", note: undefined };
  if (/evisa|online visa/.test(r)) return { kind: "evisa", note: undefined };
  if (/visa required/.test(r)) return { kind: "required", note: undefined };
  return { kind: "unknown", note: req };
}

const out = {};
const missing = [];
for (const line of readFileSync(join(ui, "data", "sources", "visa-us-passport.txt"), "utf8").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [name, req, stay] = line.split("|").map((s) => s.trim());
  const cc = toCc(name);
  if (!cc) {
    missing.push(name);
    continue;
  }
  const { kind, note } = classify(req);
  const visa = { kind, ...(stay && stay !== "Unlimited" ? { stay } : {}), ...(note ? { note } : {}), ...VISA_SOURCE };
  out[cc] = { visa };
}
if (missing.length) throw new Error("unmatched country names: " + missing.join(", "));

writeFileSync(
  join(ui, "data", "countries-ref.json"),
  JSON.stringify(
    {
      about:
        "US-passport entry rules per country (ISO alpha-2). Each entry names its source, a URL and the date checked. Countries not listed are unknown. Best months: none sourced yet, so every country shows unknown.",
      countries: out,
    },
    null,
    1,
  ) + "\n",
);
console.log(`countries-ref.json: ${Object.keys(out).length} countries`);
