// Trip builder screens and their events. main.ts owns the sheet and the globe; this module owns what the
// sheet shows while the trip builder is open and hands the host route drawings. Everything here is
// reachable only when FLAGS.tripBuilder is on (views.ts), which is on by default.
import { keepFieldVisible } from "./keyboard";
import type { RouteDraw } from "../globe";
import type { TripFile, TripResult, TripSpec } from "../../../src/tripbuilder/types";
import { applyEdit, builderHtml, tipsHtml, carryTokens, checkOrder, chipHtml, editSheetHtml, toggleCode, toggleHome, type EditField } from "./chips";
import { activePlaces, countryOf, loadTripFile, nameOf, NoPricerError, priceTrip, tripVerifier } from "./engine";
import { parseTripAttr } from "../verify-live";
import { FLAGS } from "../../../src/flags";
import { blocking, monthWindow, parseSentence, statusText, toSpec, tripLabel, writeSentence, type Parsed } from "./parse";
import { alertLine, detailHtml, forgetTrip, mergeRefs, rememberTrip, repoRefs, saveUrl, savedRefs, stepAlert, tripJson, tripsListHtml, withAlert, type ListItem, type SavedRef } from "./saved";
import { addWish, comboPlans, loadWishes, planWish, removeWish, watchSpec, wishesHtml, type WishesModel } from "./wishlist";
import { chosen, gridHtml, resultsHtml, routeCities, allItineraries, type ResultsModel } from "./view";

export interface TripHost {
  body: HTMLElement;
  /** sheet height in px for the half detent, then snap */
  sheet(halfPx: number, detent: "half" | "full"): void;
  route(r: RouteDraw | null, fit?: [number, number][]): void;
  coords(code: string): [number, number] | null;
  origin: [number, number];
  /** leave the trip builder (back to home) */
  close(): void;
  toast(text: string): void;
  /** false once the planner has been closed: a late answer must not draw over the list */
  open?(): boolean;
  today(): string;
  openUrl(url: string): void;
  online(): boolean;
}

type Screen =
  | { kind: "builder" }
  | { kind: "results"; m: ResultsModel; grid: { preview: { out: string; nights: number } | null } | null }
  | { kind: "trips"; items: ListItem[]; loading: boolean }
  | { kind: "detail"; ref: SavedRef; file: TripFile | null; draftAlert: number | null; copied: boolean }
  | { kind: "wishes"; m: WishesModel };

export class TripBuilder {
  private screen: Screen = { kind: "builder" };
  private sentence = "";
  private parsed: Parsed;
  private homeOff: string[] = [];
  private editing = -1;
  private searching = false;
  private timer = 0;
  private seq = 0;

  constructor(private host: TripHost) {
    this.parsed = parseSentence("", activePlaces(), host.today());
    keepFieldVisible(host.body);
  }

  // ---- entry points --------------------------------------------------------------------------------

  openBuilder(sentence = this.sentence) {
    this.screen = { kind: "builder" };
    this.setSentence(sentence);
    this.host.sheet(560, "full");
    this.render();
    this.drawPreview();
    requestAnimationFrame(() => this.host.body.querySelector<HTMLTextAreaElement>("[data-tb=field]")?.focus());
  }

  /** Real places finished loading: read the sentence again, so "Lisbon" stops being an unknown place. */
  placesChanged() {
    this.setSentence(this.sentence);
    if (this.screen.kind === "builder") this.refreshChips();
  }

  /** Wishlist: places and dates; each wish priced, then trips that hit two wishes or a wish plus a stop. */
  async openWishes(draft = "") {
    const seq = ++this.seq;
    const today = this.host.today();
    const plans = loadWishes().map((w) => planWish(w, activePlaces(), today));
    const m: WishesModel = {
      plans,
      priced: Object.fromEntries(plans.filter((p) => p.spec).map((p) => [p.wish.id, { state: "loading" as const }])),
      combos: comboPlans(plans, activePlaces(), today).map((plan) => ({ plan, priced: { state: "loading" as const } })),
      draft,
      name: nameOf,
    };
    this.screen = { kind: "wishes", m };
    this.host.route(null);
    this.host.sheet(560, "full");
    this.render();
    const live = () => this.seq === seq && this.screen.kind === "wishes" && this.screen.m === m;
    const one = async (spec: TripSpec, plain: boolean) => {
      try {
        return { state: "done" as const, result: await priceTrip(spec, today, { plain }) };
      } catch {
        return { state: "error" as const };
      }
    };
    await Promise.all(
      plans.map(async (p) => {
        if (!p.spec) return;
        m.priced[p.wish.id] = await one(p.spec, false);
        if (live()) this.render();
      }),
    );
    for (const c of m.combos) {
      c.priced = await one(c.plan.spec, true);
      if (!live()) return;
    }
    if (live()) this.render();
  }

  /** Open a wish or a combination as a normal trip, so Edit trip, Save trip and the rest work on it. */
  private openSentence(sentence: string) {
    this.setSentence(sentence);
    void this.search();
  }

  async openTrips() {
    let refs = savedRefs();
    this.screen = { kind: "trips", items: refs.map((ref) => ({ ref, file: null })), loading: true };
    this.host.route(null);
    this.host.sheet(520, "half");
    this.render();
    refs = mergeRefs(refs, await repoRefs());
    if (this.screen.kind !== "trips") return;
    const files = await Promise.all(refs.map((r) => loadTripFile(r.id)));
    if (this.screen.kind !== "trips") return;
    this.screen = { kind: "trips", items: refs.map((ref, i) => ({ ref, file: files[i] })), loading: false };
    this.render();
  }

  html(): string {
    const s = this.screen;
    switch (s.kind) {
      case "builder":
        return (
          builderHtml({ sentence: this.sentence, parsed: this.parsed, homeOff: this.homeOff, editing: this.editing, searching: this.searching, offline: !this.host.online() }) +
          (this.editing >= 0 ? editSheetHtml(this.parsed, this.editing) : "")
        );
      case "results": {
        const back = `<button type="button" class="link small tb-back" data-tb="edit-trip">‹ Edit trip</button>`;
        if (s.grid && s.m.result?.grid) {
          const it = chosen(s.m);
          return (
            back +
            gridHtml({
              grid: s.m.result.grid,
              pickKey: it?.key ?? null,
              usable: new Set(allItineraries(s.m.result).map((x) => x.key)),
              preview: s.grid.preview,
              pickTotal: it?.totalUsd ?? null,
              travelers: s.m.spec.travelers,
            })
          );
        }
        return back + resultsHtml({ ...s.m, live: FLAGS.verifyLive ? tripVerifier() : null });
      }
      case "trips":
        return tripsListHtml(s.items) + (s.loading && s.items.length ? `<div class="footnote muted">Loading saved trips…</div>` : "");
      case "detail":
        return `<button type="button" class="link small tb-back" data-tb="trips">‹ Trips</button>` + detailHtml(s);
      case "wishes":
        return wishesHtml(s.m);
    }
  }

  private render() {
    if (this.host.open?.() === false) return;
    this.host.body.innerHTML = `<div class="tb">${this.html()}</div>`;
  }

  // ---- builder -------------------------------------------------------------------------------------

  private setSentence(text: string) {
    this.sentence = text;
    const next = parseSentence(text, activePlaces(), this.host.today());
    carryTokens(this.parsed.chips, next.chips);
    this.parsed = next;
  }

  /** Re-render only the chips and the status row, so the textarea keeps focus and caret while typing. */
  private refreshChips() {
    const root = this.host.body.querySelector(".tb-builder");
    if (!root) return this.render();
    const list = root.querySelector(".tb-chips, .tb-tips");
    const chips = this.parsed.chips;
    const fresh = chips.length
      ? `<ol class="tb-chips"><li class="tb-origin" aria-hidden="true"><span class="tb-node origin"></span></li>${chips.map((c, i) => chipHtml(c, i, this.homeOff, this.editing)).join("")}</ol>`
      : tipsHtml();
    if (list) list.outerHTML = fresh;
    const status = root.querySelector(".tb-crow .tb-status");
    if (status) status.textContent = this.host.online() ? statusText(this.parsed) : "Offline · searches when you're back";
    const btn = root.querySelector<HTMLButtonElement>("[data-tb=search]");
    if (btn) {
      if (!chips.length || blocking(this.parsed) || this.searching) btn.setAttribute("aria-disabled", "true");
      else btn.removeAttribute("aria-disabled");
    }
    this.drawPreview();
  }

  /** Dotted preview arcs DC → each stop while typing (Design §19.1.5). */
  private drawPreview() {
    const pts: [number, number][] = [];
    for (const c of this.parsed.chips) {
      const code = c.place?.codes[0] ?? c.place?.choices?.[0]?.code;
      const p = code ? this.host.coords(code) : null;
      if (p) pts.push(p);
    }
    if (!pts.length) return this.host.route(null);
    const chain = [this.host.origin, ...pts, this.host.origin];
    this.host.route(
      { arcs: chain.slice(1).map((to, i) => ({ from: chain[i], to, style: "dotted" as const })), ground: [], nodes: [] },
      [this.host.origin, ...pts],
    );
  }

  private afterEdit() {
    checkOrder(this.parsed);
    this.sentence = writeSentence(this.parsed, this.host.today());
    this.render();
    this.drawPreview();
  }

  private async search() {
    const spec = toSpec(this.parsed, this.sentence, this.homeOff, this.host.today());
    if (!spec) {
      const bad = blocking(this.parsed);
      if (bad) this.host.toast(bad.problem ?? "Fix the highlighted stop first");
      return;
    }
    if (!this.host.online()) return this.host.toast("Offline · searches when you're back");
    spec.label = tripLabel(this.parsed);
    await this.price(spec, "no");
  }

  private async price(spec: TripSpec, saved: ResultsModel["saved"], prior: TripResult | null = null) {
    const seq = ++this.seq;
    this.searching = true;
    const m: ResultsModel = { spec, state: "loading", result: prior, chosenKey: null, saved, whyOpen: false, name: nameOf, country: countryOf };
    this.screen = { kind: "results", m, grid: null };
    this.host.sheet(560, "half");
    this.render();
    try {
      const result = await priceTrip(spec, this.host.today());
      if (seq !== this.seq) return;
      m.result = result;
      m.state = "ready";
    } catch (err) {
      if (seq !== this.seq) return;
      m.state = "error";
      m.error = err instanceof NoPricerError ? err.message : "Couldn't price this trip";
    } finally {
      if (seq === this.seq) this.searching = false;
    }
    if (this.screen.kind !== "results" || this.screen.m !== m) return;
    this.render();
    this.drawResult();
  }

  /** Solid arcs along the chosen itinerary, home → stops → home (Design §19.3.7). */
  private drawResult() {
    const s = this.screen;
    if (s.kind !== "results") return;
    const it = chosen(s.m);
    if (!it) return this.drawPreview();
    const pts = routeCities(it).map((c) => (["WAS", "DCA", "IAD", "BWI"].includes(c) ? this.host.origin : this.host.coords(c)));
    const ok = pts.filter((p): p is [number, number] => !!p);
    if (ok.length < 2) return this.host.route(null);
    this.host.route(
      {
        arcs: ok.slice(1).map((to, i) => ({ from: ok[i], to, style: "solid" as const })),
        ground: [],
        nodes: ok.slice(1, -1).map(([lat, lng], i) => ({ lat, lng, n: i + 1 })),
      },
      ok,
    );
  }

  // ---- saving --------------------------------------------------------------------------------------

  private save(m: ResultsModel) {
    if (m.saved !== "no") return;
    const url = saveUrl(m.spec);
    rememberTrip({ id: m.spec.id, savedOn: this.host.today(), label: m.spec.label });
    m.saved = "pending";
    this.host.openUrl(url);
    this.host.toast("Commit the file on GitHub to start watching");
    this.render();
  }

  private async copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  // ---- events --------------------------------------------------------------------------------------

  /** Click inside the sheet; true when handled. */
  onClick(e: Event): boolean {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-tb]");
    if (!t || !this.host.body.contains(t)) return false;
    const a = t.dataset.tb!;
    const i = Number(t.dataset.i ?? -1);
    const s = this.screen;
    switch (a) {
      case "close":
        if (s.kind === "results" && s.grid) {
          s.grid = null;
          this.render();
        } else this.leave();
        return true;
      case "grid-close":
        if (s.kind === "results") {
          s.grid = null;
          this.render();
        }
        return true;
      case "new":
        this.openBuilder("");
        return true;
      case "trips":
        void this.openTrips();
        return true;
      case "edit-trip":
        this.openBuilder(this.sentence || (s.kind === "results" ? s.m.spec.sentence : ""));
        return true;
      case "search":
        if (t.getAttribute("aria-disabled") === "true") {
          const bad = blocking(this.parsed);
          if (bad) this.host.toast(bad.problem ?? "Fix the highlighted stop first");
          return true;
        }
        e.preventDefault();
        void this.search();
        return true;
      case "edit":
        this.editing = i;
        this.render();
        return true;
      case "done":
        this.editing = -1;
        this.afterEdit();
        return true;
      case "reset": {
        const raw = this.parsed.chips[i]?.raw;
        if (raw != null) {
          const fresh = parseSentence(raw, activePlaces(), this.host.today()).chips[0];
          if (fresh) this.parsed.chips[i] = fresh;
        }
        this.render();
        return true;
      }
      case "step":
        applyEdit(this.parsed, i, t.dataset.field as EditField, Number(t.dataset.d));
        this.render();
        return true;
      case "tok": {
        const c = this.parsed.chips[i];
        if (c && !toggleCode(c, t.dataset.code!)) {
          t.classList.remove("shake");
          void t.offsetWidth;
          t.classList.add("shake");
          return true;
        }
        if (this.editing >= 0) this.render();
        else this.refreshChips();
        return true;
      }
      case "home-tok": {
        const next = toggleHome(this.homeOff, t.dataset.code!);
        if (!next) {
          t.classList.add("shake");
          return true;
        }
        this.homeOff = next;
        this.refreshChips();
        return true;
      }
      case "choose": {
        const c = this.parsed.chips[i];
        const pick = c?.choices?.[Number(t.dataset.j)];
        if (pick) {
          applyEdit(this.parsed, i, "place", pick);
          this.afterEdit();
        }
        return true;
      }
      case "why":
        if (s.kind === "results") {
          s.m.whyOpen = !s.m.whyOpen;
          this.render();
        }
        return true;
      case "savings":
        return true;
      case "grid":
        if (s.kind === "results") {
          s.grid = { preview: null };
          this.render();
        }
        return true;
      case "cell":
        if (s.kind === "results" && s.grid) {
          s.grid.preview = { out: t.dataset.out!, nights: Number(t.dataset.n) };
          this.render();
        }
        return true;
      case "use":
        if (s.kind === "results" && t.dataset.key) {
          s.m.chosenKey = t.dataset.key;
          s.grid = null;
          s.m.whyOpen = false;
          this.render();
          this.drawResult();
        }
        return true;
      case "save":
        if (s.kind === "results") this.save(s.m);
        return true;
      case "verify": {
        // Verify live (FLAGS.verifyLive): one live search for the whole trip on show.
        const v = tripVerifier();
        const trip = parseTripAttr(t.dataset.trip);
        if (!FLAGS.verifyLive || !v || !trip) return true;
        void v.verify(trip, () => {
          if (this.screen.kind === "results") this.render();
        });
        return true;
      }
      case "retry":
        if (s.kind === "results") void this.price(s.m.spec, s.m.saved, s.m.result);
        return true;
      case "wishes":
        void this.openWishes();
        return true;
      case "example":
        if (t.dataset.s) {
          this.openBuilder(t.dataset.s);
          void this.search();
        }
        return true;
      case "wish-del":
        if (s.kind === "wishes" && t.dataset.id) {
          removeWish(t.dataset.id);
          void this.openWishes(s.m.draft);
        }
        return true;
      case "wish-open": {
        if (s.kind !== "wishes") return true;
        const p = s.m.plans.find((x) => x.wish.id === t.dataset.id);
        if (p?.spec) this.openSentence(p.wish.sentence);
        return true;
      }
      case "combo-open": {
        if (s.kind !== "wishes") return true;
        const c = s.m.combos[i];
        if (c) this.openSentence(c.plan.sentence);
        return true;
      }
      case "wish-watch": {
        if (s.kind !== "wishes") return true;
        const p = s.m.plans.find((x) => x.wish.id === t.dataset.id);
        const spec = p ? watchSpec(p, activePlaces(), this.host.today()) : null;
        if (!spec) return true;
        rememberTrip({ id: spec.id, savedOn: this.host.today(), label: spec.label });
        this.host.openUrl(saveUrl(spec));
        this.host.toast("Commit the file on GitHub to start watching");
        return true;
      }
      case "month": {
        // A month in the cheapest-by-month row: search the same trip in that month.
        const mo = t.dataset.month ?? "";
        const first = this.parsed.chips.find((c) => c.kind === "anchor");
        const w = /^\d{4}-\d{2}$/.test(mo) ? monthWindow(+mo.slice(5, 7), +mo.slice(0, 4), null, this.host.today()) : null;
        if (s.kind === "results" && first && w) {
          first.window = w;
          first.date = undefined;
          first.flex = 0;
          checkOrder(this.parsed);
          this.sentence = writeSentence(this.parsed, this.host.today());
          void this.search();
        }
        return true;
      }
      case "open-trip": {
        if (s.kind !== "trips") return true;
        const item = s.items.find((x) => x.ref.id === t.dataset.id);
        if (item) {
          this.screen = { kind: "detail", ref: item.ref, file: item.file, draftAlert: null, copied: false };
          this.render();
        }
        return true;
      }
      case "forget":
        forgetTrip(t.dataset.id!);
        void this.openTrips();
        return true;
      case "alert":
        if (s.kind === "detail" && s.file) {
          const cur = s.draftAlert ?? alertLine(s.file);
          if (cur != null) s.draftAlert = stepAlert(cur, Number(t.dataset.d) > 0 ? 1 : -1, s.file.watch.baselineUsd);
          s.copied = false;
          this.render();
        }
        return true;
      case "copy-json":
        if (s.kind === "detail" && s.file && s.draftAlert != null) {
          void this.copy(tripJson(withAlert(s.file.spec, s.draftAlert))).then((ok) => {
            s.copied = ok;
            if (!ok) this.host.toast("Couldn't copy");
            this.render();
          });
        }
        return true;
      case "show-result":
        if (s.kind === "detail" && s.file) {
          const m: ResultsModel = { spec: s.file.spec, state: "ready", result: s.file.result, chosenKey: null, saved: "watching", whyOpen: false, name: nameOf, country: countryOf };
          this.screen = { kind: "results", m, grid: null };
          this.render();
          this.drawResult();
        }
        return true;
    }
    return false;
  }

  onInput(e: Event): boolean {
    const t = e.target as HTMLElement;
    if (t.dataset?.tb === "field") {
      const v = (t as HTMLTextAreaElement).value;
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => {
        this.setSentence(v);
        this.refreshChips();
      }, 250);
      return true;
    }
    return false;
  }

  onChange(e: Event): boolean {
    const t = e.target as HTMLInputElement;
    const i = Number(t.dataset?.i ?? -1);
    if (t.dataset?.tb === "date") {
      applyEdit(this.parsed, i, "date", t.value);
      this.render();
      return true;
    }
    if (t.dataset?.tb === "place") {
      const hits = activePlaces().match(t.value);
      const c = this.parsed.chips[i];
      if (c && hits.length === 1) applyEdit(this.parsed, i, "place", hits[0]);
      else if (c && hits.length > 1) {
        c.choices = hits;
        c.state = "ambiguous";
        c.problem = "Which one? Tap to choose";
      } else if (c) this.host.toast(`Couldn't find “${t.value}”`);
      this.render();
      return true;
    }
    return false;
  }

  onSubmit(e: Event): boolean {
    const t = e.target as HTMLElement;
    if (t.dataset?.tb === "wish-form") {
      e.preventDefault();
      const v = t.querySelector<HTMLInputElement>("[data-tb=wish-field]")?.value.trim() ?? "";
      if (!v) return true;
      const plan = planWish({ id: "draft", sentence: v, addedOn: "" }, activePlaces(), this.host.today());
      if (!plan.spec) {
        this.host.toast(plan.problem ?? "Couldn't read that");
        if (this.screen.kind === "wishes") this.screen.m.draft = v;
        return true;
      }
      addWish(v, this.host.today());
      void this.openWishes();
      return true;
    }
    if (t.dataset?.tb !== "form") return false;
    e.preventDefault();
    window.clearTimeout(this.timer);
    const field = t.querySelector<HTMLTextAreaElement>("[data-tb=field]");
    if (field && field.value !== this.sentence) this.setSentence(field.value);
    void this.search();
    return true;
  }

  /** Enter in the composer searches (enterkeyhint=search); Shift+Enter adds a line. */
  onKeydown(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement;
    if (t.dataset?.tb !== "field" || e.key !== "Enter" || e.shiftKey || e.isComposing) return false;
    e.preventDefault();
    this.setSentence((t as HTMLTextAreaElement).value);
    this.refreshChips();
    void this.search();
    return true;
  }

  private leave() {
    this.seq++;
    this.searching = false;
    this.editing = -1;
    window.clearTimeout(this.timer);
    this.host.route(null);
    this.host.close();
  }
}
