// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { commitReturn, nextTabDates, returnProblem, settleReturn, primeReturn, renderKeepingDateSheet, unprimeReturn } from "./date-sheet";
import type { DateFilter, Flex } from "./dates";
import { dateSheet } from "./views";

// What the home body holds on the Dates tab: controls above, the date sheet, the list under it.
const page = (f: DateFilter | null, flex: Flex = 3, list = "") =>
  `<div class="seg seg-view">tabs</div><div class="meta">From DCA · IAD · BWI</div>${dateSheet(f, flex)}${list}`;

const field = (body: HTMLElement, k: "d" | "r") => body.querySelector<HTMLInputElement>(`input[type="date"][data-date="${k}"]`);

function mount(f: DateFilter | null, flex: Flex = 3) {
  const body = document.createElement("div");
  document.body.replaceChildren(body);
  renderKeepingDateSheet(body, page(f, flex));
  return body;
}

describe("Dates tab on iPhone: the native date fields stay mounted", () => {
  it("keeps the same Depart and Return <input type=date> nodes when Depart changes and the list re-renders", () => {
    const body = mount(null);
    const d0 = field(body, "d")!;
    const r0 = field(body, "r")!;
    expect(d0).toBeTruthy();
    expect(r0).toBeTruthy();

    // Depart picked: the app re-renders (a loading list, then the loaded list).
    renderKeepingDateSheet(body, page({ d: "2027-03-26", r: null, flex: 3 }, 3, `<div class="footnote">Loading fares…</div>`));
    renderKeepingDateSheet(body, page({ d: "2027-03-26", r: null, flex: 3 }, 3, `<ol class="rank-list"><li>Lima $412</li></ol>`));

    expect(field(body, "d")).toBe(d0);
    expect(field(body, "r")).toBe(r0);
    expect(d0.isConnected && r0.isConnected).toBe(true);
    expect(d0.value).toBe("2027-03-26");
    expect(r0.getAttribute("min")).toBe("2027-03-26"); // Return can't go before Depart
    expect(r0.value).toBe("");
    // the rest of the body did re-render
    expect(body.querySelector(".rank-list")?.textContent).toContain("Lima");
    expect(body.querySelector(".footnote")).toBeNull();
    expect(body.querySelectorAll(".date-sheet").length).toBe(1);
  });

  it("keeps a focused Return field focused through a re-render (the iOS picker stays attached)", () => {
    const body = mount({ d: "2027-03-26", r: null, flex: 3 });
    const r0 = field(body, "r")!;
    r0.focus();
    expect(document.activeElement).toBe(r0);
    renderKeepingDateSheet(body, page({ d: "2027-03-26", r: null, flex: 3 }, 3, `<ol class="rank-list"></ol>`));
    expect(field(body, "r")).toBe(r0);
    expect(document.activeElement).toBe(r0);
  });

  it("updates Return's value in place when Depart moves past it (nights kept, A3 3.4)", () => {
    const body = mount({ d: "2027-03-20", r: "2027-03-24", flex: 3 });
    const r0 = field(body, "r")!;
    expect(r0.value).toBe("2027-03-24");
    const next = nextTabDates({ d: "2027-03-20", r: "2027-03-24", flex: 3 }, "d", "2027-03-26", 3)!;
    renderKeepingDateSheet(body, page(next, 3));
    expect(field(body, "r")).toBe(r0);
    expect(r0.value).toBe("2027-03-30");
    expect(r0.getAttribute("min")).toBe("2027-03-26");
  });

  it("hides Return for a whole month and brings it back after, Depart untouched", () => {
    const body = mount({ d: "2027-03-26", r: null, flex: 3 });
    const d0 = field(body, "d")!;
    renderKeepingDateSheet(body, page({ d: "2027-03-26", r: null, flex: "month" }, "month"));
    expect(field(body, "d")).toBe(d0);
    expect(field(body, "r")).toBeNull();
    expect(body.querySelector('button[data-flex="month"]')?.getAttribute("aria-checked")).toBe("true");
    renderKeepingDateSheet(body, page({ d: "2027-03-26", r: null, flex: "window" }, "window"));
    expect(field(body, "d")).toBe(d0);
    expect(field(body, "r")?.getAttribute("min")).toBe("2027-03-26");
    // labels follow the mode (Window = From / To), and Return sits after Depart
    const labels = [...body.querySelectorAll(".df-label")].map((n) => n.textContent);
    expect(labels).toEqual(["From", "To"]);
  });

  it("falls back to a plain render when there's no date sheet yet or any more", () => {
    const body = document.createElement("div");
    renderKeepingDateSheet(body, `<div class="meta">x</div>`);
    expect(body.innerHTML).toBe(`<div class="meta">x</div>`);
    renderKeepingDateSheet(body, page(null));
    expect(field(body, "d")).toBeTruthy();
    renderKeepingDateSheet(body, `<ol class="rank-list"></ol>`);
    expect(field(body, "d")).toBeNull();
  });
});

describe("Return opens on the Depart month", () => {
  it("holds the Depart day while the picker is open, then clears it if nothing was picked", () => {
    const body = mount({ d: "2027-03-26", r: null, flex: 3 });
    const r = field(body, "r")!;
    primeReturn(r, "2027-03-26");
    expect(r.value).toBe("2027-03-26");
    // a re-render while the picker is open leaves the held day alone
    renderKeepingDateSheet(body, page({ d: "2027-03-26", r: null, flex: 3 }, 3, `<ol class="rank-list"></ol>`));
    expect(field(body, "r")).toBe(r);
    expect(r.value).toBe("2027-03-26");
    unprimeReturn(r);
    expect(r.value).toBe("");
  });

  it("keeps a real pick", () => {
    const body = mount({ d: "2027-03-26", r: null, flex: 3 });
    const r = field(body, "r")!;
    primeReturn(r, "2027-03-26");
    r.value = "2027-03-31";
    commitReturn(r);
    unprimeReturn(r);
    expect(r.value).toBe("2027-03-31");
  });

  it("never overwrites a Return that already has a value, and needs a Depart day", () => {
    const body = mount({ d: "2027-03-26", r: "2027-04-02", flex: 3 });
    const r = field(body, "r")!;
    primeReturn(r, "2027-03-26");
    expect(r.value).toBe("2027-04-02");
    expect(r.dataset.primed).toBeUndefined();
    const empty = mount(null);
    const r2 = field(empty, "r")!;
    primeReturn(r2, null);
    expect(r2.value).toBe("");
  });
});

describe("nextTabDates", () => {
  it("Depart keeps a later Return, and moving Depart past Return keeps the nights (A3 3.4)", () => {
    expect(nextTabDates({ d: "2027-03-01", r: "2027-03-30", flex: 3 }, "d", "2027-03-26", 3)).toEqual({ d: "2027-03-26", r: "2027-03-30", flex: 3 });
    expect(nextTabDates({ d: "2027-03-01", r: "2027-03-05", flex: 0 }, "d", "2027-03-26", 0)).toEqual({ d: "2027-03-26", r: "2027-03-30", flex: 0 });
    expect(nextTabDates(null, "d", "2027-03-26", 3)).toEqual({ d: "2027-03-26", r: null, flex: 3 });
    expect(nextTabDates({ d: "2027-03-01", r: null, flex: 3 }, "d", "", 3)).toBeNull(); // cleared
  });
  it("Return before Depart is refused; same-day is kept; a cleared Return is null; no Depart changes nothing", () => {
    expect(nextTabDates({ d: "2027-03-26", r: null, flex: 3 }, "r", "2027-03-20", 3)).toBeUndefined();
    expect(returnProblem({ d: "2027-03-26", r: null, flex: 3 }, "2027-03-20")).toBe("Return can't be before Depart");
    expect(nextTabDates({ d: "2027-03-26", r: null, flex: 3 }, "r", "2027-03-26", 3)).toEqual({ d: "2027-03-26", r: "2027-03-26", flex: 3 });
    expect(nextTabDates({ d: "2027-03-26", r: null, flex: 3 }, "r", "2027-03-30", 3)).toEqual({ d: "2027-03-26", r: "2027-03-30", flex: 3 });
    expect(nextTabDates({ d: "2027-03-26", r: "2027-03-30", flex: 3 }, "r", "", 3)).toEqual({ d: "2027-03-26", r: null, flex: 3 });
    expect(nextTabDates(null, "r", "2027-03-30", 3)).toBeUndefined();
  });
});

describe("settleReturn (Audit 1, 5.4)", () => {
  it("what the field shows when it closes is the answer", () => {
    const f = document.createElement("input");
    f.dataset.date = "r";
    primeReturn(f, "2027-03-26");
    expect(settleReturn(f)).toBe("2027-03-26"); // picked the Depart day: iOS sent no change, keep it
    expect(settleReturn(f)).toBeNull(); // not primed any more
    primeReturn(f, "2027-03-26");
    f.value = "";
    expect(settleReturn(f)).toBeNull(); // Reset
  });
});
