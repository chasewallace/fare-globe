// Antipode progress block on the antipode card (behind FLAGS.antipodeProgress): a km-to-go meter from DC to the
// antipode, today's cheapest complete round trip that gets closest, and the best-so-far record.
// Data: public/api/antipode.json (nightly export). When that file is missing (a snapshot from before this
// feature), today's closest trip is picked from the fares the card already loaded, with the same rule, and
// the record line says it starts with the next nightly update.
import "./progress.css";
import { HOME_CITIES } from "../../../src/config";
import { formatKmToGo, kmToGo } from "../antipode";
import { esc } from "../dom";
import { checkLinks, formatDateRange, formatDay, formatPrice } from "../format";
import type { Fare } from "../types";
import { ageLine } from "../views";
import { PROGRESS, pickClosest, type AntipodeRecord, type ProgressDoc } from "./rule";


export interface ProgressView {
  closest: (Fare & { km: number }) | null;
  record: (AntipodeRecord & { destCityName?: string }) | null;
  halfEarthKm: number;
  asOf: string | null;
  /** "snapshot" = antipode.json; "loaded" = picked from the card's fares because the file is missing */
  source: "snapshot" | "loaded";
}

/** Share of the way from DC to the antipode, 0..100. */
export function meterPct(kmToGoValue: number, halfEarthKm: number = PROGRESS.halfEarthKm): number {
  if (!Number.isFinite(kmToGoValue) || halfEarthKm <= 0) return 0;
  return Math.max(0, Math.min(100, (1 - kmToGoValue / halfEarthKm) * 100));
}

/**
 * Complete trips among UI fares: a whole trip from a DC airport (DCA/IAD/BWI or the WAS metro code) back to DC,
 * priced from real observed fares: one round-trip ticket, or "2 tickets" (`trip.kind` two-one-ways, both pieces
 * real). No estimates anywhere (Chase, Dec 13): a bare one-way or an unpriced trip never counts.
 */
export const isCompleteRoundTrip = (f: Fare) =>
  !f.oneWay && !!f.return && HOME_CITIES.has(f.originAirport) && Number.isFinite(f.price) && f.price > 0 &&
  (!f.trip || f.trip.pieces.every((p) => Number.isFinite(p.price) && p.price > 0));

/** Today's closest complete round trip among loaded fares, by the shared rule (fallback when antipode.json is missing). */
export function closestLoaded(fares: Fare[], place: (code: string) => [number, number] | null): (Fare & { km: number }) | null {
  const seen = new Set<string>();
  const cands = [];
  for (const f of fares) {
    if (!isCompleteRoundTrip(f)) continue;
    const key = `${f.originAirport}|${f.destAirport}|${f.depart}|${f.return}|${f.price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const km = kmToGo(f, place);
    if (km != null) cands.push({ item: f, km, price: f.price, depart: f.depart });
  }
  const best = pickClosest(cands);
  return best ? { ...best.item, km: best.km } : null;
}

export function progressView(doc: ProgressDoc | null, loaded: Fare[], place: (code: string) => [number, number] | null): ProgressView {
  if (doc) return { closest: doc.closest && isCompleteRoundTrip(doc.closest) ? doc.closest : null, record: doc.record, halfEarthKm: doc.halfEarthKm || PROGRESS.halfEarthKm, asOf: doc.asOf, source: "snapshot" };
  return { closest: closestLoaded(loaded, place), record: null, halfEarthKm: PROGRESS.halfEarthKm, asOf: null, source: "loaded" };
}

/** True when today's closest trip is the record trip (same destination, within the tie distance). */
export function isRecordTrip(v: Pick<ProgressView, "closest" | "record">): boolean {
  const c = v.closest;
  const r = v.record;
  if (!c || !r) return false;
  const sameDest = r.destAirport ? r.destAirport === c.destAirport : r.destCity === c.destCity;
  return sameDest && Math.abs(r.km - c.km) <= PROGRESS.tieKm;
}

function recordLine(v: ProgressView): string {
  const r = v.record;
  if (!r) {
    return v.source === "loaded"
      ? `<div class="pg-record muted">The best-so-far record starts with the next nightly update.</div>`
      : "";
  }
  const name = r.destCityName ?? r.destCity;
  const here = isRecordTrip(v) ? ` <span class="tag tag-record">Today's trip</span>` : "";
  return `<div class="pg-record"><span class="pg-record-label">Best so far</span> ${esc(name)} · ${esc(formatKmToGo(r.km))} to go · ${esc(
    formatPrice(r.price),
  )} · first seen ${esc(formatDay(r.reachedOn))}${here}</div>`;
}

export function progressHtml(v: ProgressView): string {
  const c = v.closest;
  const pct = c ? meterPct(c.km, v.halfEarthKm) : 0;
  const recPct = v.record ? meterPct(v.record.km, v.halfEarthKm) : null;
  const done = c ? Math.round(v.halfEarthKm - c.km) : 0;
  const meter = `<div class="pg-meter" role="meter" aria-label="Distance from DC to the antipode" aria-valuemin="0" aria-valuemax="${Math.round(
    v.halfEarthKm,
  )}" aria-valuenow="${done}" aria-valuetext="${esc(c ? `${formatKmToGo(c.km)} to go` : "No trip yet")}">
    <div class="pg-track"><span class="pg-fill" style="width:${pct.toFixed(2)}%"></span>${
      recPct != null ? `<span class="pg-best" style="left:${recPct.toFixed(2)}%" title="Best so far"></span>` : ""
    }</div>
    <div class="pg-ends"><span>DC</span><span class="pg-km">${c ? `<b>${esc(formatKmToGo(c.km))}</b> to go` : "No trip yet"}</span><span>Antipode</span></div>
  </div>`;
  let trip = `<div class="pg-none muted">No round trip from DC priced yet.</div>`;
  if (c) {
    const links = checkLinks(c);
    trip = `<button type="button" class="row pg-trip" data-action="open" data-cc="${esc(c.countryCode)}"><span class="main"><span class="sub">Cheapest round trip that gets closest</span><span class="name">${esc(
      c.destCityName,
    )} · ${esc(c.originAirport)} ⇄ ${esc(c.destAirport)}</span><span class="sub">${esc(formatDateRange(c.depart, c.return))}</span></span><span class="right"><span class="price">${esc(
      formatPrice(c.price),
    )}</span></span></button>${ageLine(v.asOf, c.seenDaysAgo, { url: links.check, compare: links.compare })}`;
  }
  return `<section class="block progress" aria-label="Antipode progress"><div class="caption">Antipode progress</div>${meter}${trip}${recordLine(v)}</section>`;
}
