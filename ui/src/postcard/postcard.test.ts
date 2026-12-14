// Trip postcard: the SVG picture of a fare, the card button that carries the fare, and file names.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { feature } from "topojson-client";
import { describe, expect, it } from "vitest";
import { FLAGS } from "../../../src/flags";
import { dateLine, kmBetween, nightsBetween, postcardButtonHtml, postcardFilename, postcardSvg, seenLine, type PostcardInput } from "./index";
import { fitSize, H, W } from "./svg";

const IAD: [number, number] = [38.9445, -77.4558];
const WDH: [number, number] = [-22.4799, 17.4709];

const input = (over: Partial<PostcardInput> = {}): PostcardInput => ({
  price: 1214,
  depart: "2027-03-03",
  return: "2027-03-17",
  originAirport: "IAD",
  destAirport: "WDH",
  destName: "Windhoek",
  countryName: "Namibia",
  twoTickets: false,
  seenDaysAgo: 2,
  from: IAD,
  to: WDH,
  land: [],
  ...over,
});

describe("postcard text", () => {
  it("dates, nights, distance and when it was seen", () => {
    expect(dateLine("2027-03-03", "2027-03-17")).toBe("Mar 3 – Mar 17, 2027");
    expect(dateLine("2026-12-28", "2027-01-04")).toBe("Dec 28, 2026 – Jan 4, 2027");
    expect(nightsBetween("2027-03-03", "2027-03-17")).toBe(14);
    expect(nightsBetween("2027-03-13", "2027-03-15")).toBe(2); // across the DST change
    expect(Math.round(kmBetween(IAD, WDH) / 100) * 100).toBe(12000);
    expect(seenLine(0)).toBe("Real fare seen today. Prices move, so check live before you book.");
    expect(seenLine(1)).toContain("seen yesterday");
    expect(seenLine(9)).toContain("seen 9 days ago");
    expect(seenLine(null)).toBe("Real fare from the latest snapshot");
  });

  it("long names shrink to fit", () => {
    expect(fitSize("Lima", 104)).toBe(104);
    expect(fitSize("Santa Cruz de la Sierra", 104)).toBeLessThan(104);
    expect(fitSize("Santa Cruz de la Sierra", 104) * 23 * 0.56).toBeLessThanOrEqual(W - 160);
  });
});

describe("postcard svg", () => {
  it("shows the city, country, real price, trip kind, dates and seen line", () => {
    const svg = postcardSvg(input());
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(`width="${W}" height="${H}"`);
    for (const t of ["Windhoek", "Namibia", "$1,214", "round trip", "whole trip from DC", "Mar 3 – Mar 17, 2027 · 14 nights · ", "IAD", "WDH", "seen 2 days ago"]) expect(svg).toContain(t);
    expect(svg).not.toMatch(/estimate|approx|from \$|~\$/i);
    expect(svg).toMatch(/<path d="M[^"]+" fill="none" stroke="#ffb347"/); // the route is drawn
  });

  it("labels 2 tickets and escapes names", () => {
    const svg = postcardSvg(input({ twoTickets: true, destName: "<São & Tomé>", countryName: "São Tomé & Príncipe" }));
    expect(svg).toContain("2 tickets");
    expect(svg).toContain("&lt;São &amp; Tomé&gt;");
    expect(svg).not.toContain("<São");
  });

  it("is on by default", () => {
    expect(FLAGS.postcard).toBe(true);
  });
});

describe("card button", () => {
  const fare = { price: 1214, depart: "2027-03-03", return: "2027-03-17", originAirport: "IAD", destAirport: "WDH", destCity: "WDH", destCityName: 'Wind"hoek', countryCode: "NA", seenDaysAgo: 2, trip: { kind: "two-one-ways" } };
  it("carries the fare it shows", () => {
    const html = postcardButtonHtml(fare);
    expect(html).toContain('data-action="postcard"');
    expect(html).toContain('data-price="1214" data-d="2027-03-03" data-r="2027-03-17" data-o="IAD" data-dest="WDH"');
    expect(html).toContain('data-name="Wind&quot;hoek"');
    expect(html).toContain('data-kind="2"');
    expect(html).toContain("Share as postcard");
    expect(postcardButtonHtml({ ...fare, return: null })).toBe("");
  });
  it("file names", () => {
    expect(postcardFilename("São Paulo", "2027-03-03")).toBe("antipode-sao-paulo-2027-03-03.png");
    expect(postcardFilename("", "2027-03-03")).toBe("antipode-trip-2027-03-03.png");
  });
});

const worldFile = join(__dirname, "../../public/generated/countries-50m.json");
describe.skipIf(!existsSync(worldFile))("[snapshot] postcard with the real world map", () => {
  it("draws land and stays a reasonable size", () => {
    const topo = JSON.parse(readFileSync(worldFile, "utf8"));
    const land = (feature(topo, topo.objects.countries) as unknown as { features: never[] }).features;
    const svg = postcardSvg(input({ land }));
    expect(svg.length).toBeLessThan(1_000_000);
    expect((svg.match(/<path d="M/g) ?? []).length).toBeGreaterThanOrEqual(4);
    if (process.env.POSTCARD_OUT) writeFileSync(process.env.POSTCARD_OUT, svg);
    if (process.env.POSTCARD_OUT2) writeFileSync(process.env.POSTCARD_OUT2, postcardSvg(input({ land, destName: "Santa Cruz de la Sierra", destAirport: "VVI", countryName: "Bolivia", to: [-17.64, -63.13], price: 698, twoTickets: true, depart: "2026-12-28", return: "2027-01-04", seenDaysAgo: 0 })));
  });
});
