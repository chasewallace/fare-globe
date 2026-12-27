// The one place that knows whether Vercel's login still covers this phone (Audit 4, 3.5).
const KEY = "antipode.deviceKey"; // optional: Vercel's bypass secret, typed once in the layers menu
const RAW = { redirect: "manual", cache: "no-store" } as const;
const PAST_SW = { "x-antipode-offline": "1" }; // sw.js leaves these requests alone
let out = false;
let savedOn = "";
let bar: HTMLElement | null = null;

/** The wall answered, not the app: sw.js said so, or a redirect, or a 401/403 that isn't our own JSON. */
export const walled = (res: Response) =>
  res.headers.get("x-fare-globe-cache") === "signed-out" ||
  res.type === "opaqueredirect" ||
  ((res.status === 401 || res.status === 403) && !(res.headers.get("content-type") ?? "").includes("json"));

/** Every same-origin answer passes through here (api.ts and the live check). */
export function noteSession(res: Response) {
  if (walled(res)) void lost();
  else if (res.ok && !res.headers.get("x-fare-globe-cache")) set(false);
}
/** What the banner calls the saved prices, e.g. "Dec 13". Empty when nothing is saved. */
export function setSavedOn(day: string) {
  savedOn = day;
  paint();
}
/** Same window on purpose: on iOS window.open() returns null, and a second window would keep its own cookies. */
export const signIn = () => location.assign("/?signin=1");

let renewing: Promise<boolean> | null = null;
async function lost() {
  if (out) return;
  renewing ??= renew().finally(() => (renewing = null));
  if (await renewing) return void window.dispatchEvent(new Event("antipode:signed-in"));
  set(true);
}
/** With a device key: swap it for a new sign-in cookie without leaving the page. */
async function renew(): Promise<boolean> {
  const key = localStorage.getItem(KEY);
  if (!key) return false;
  try {
    await fetch("/", { ...RAW, headers: { ...PAST_SW, "x-vercel-protection-bypass": key, "x-vercel-set-bypass-cookie": "true" } });
    return (await fetch("/manifest.webmanifest", { ...RAW, headers: PAST_SW })).ok;
  } catch {
    return false;
  }
}
function set(next: boolean) {
  if (next === out) return;
  out = next;
  paint();
}
function paint() {
  if (!out && !bar) return;
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "signin-bar";
    bar.setAttribute("role", "status");
    bar.innerHTML = `<span></span><button type="button">Sign in</button>`;
    bar.querySelector("button")!.addEventListener("click", signIn);
    document.body.appendChild(bar);
  }
  bar.hidden = !out;
  bar.querySelector("span")!.textContent = savedOn ? `Prices from ${savedOn}. Sign in to refresh` : "Sign in to load prices";
}
if (new URLSearchParams(location.search).has("signin")) history.replaceState(null, "", "/" + location.hash);
