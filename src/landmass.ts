// Same-landmass table for ground legs (Part 1, Dec 13). A ground leg (bus / train) between two cities is
// only allowed when both cities sit on the same landmass, or on two landmasses joined by an explicit fixed
// link listed below (Channel Tunnel etc.), and within GROUND.maxKm. Never across water.
//
// Lookup order for a city: CITY_LANDMASS override (island cities inside a mainland country) ->
// ARCHIPELAGO country (any unlisted city is its own island) -> COUNTRY_LANDMASS -> the country code itself
// (every country not in the table, i.e. island nations and territories, is its own landmass).
//
// Deliberately conservative: political closures and roadless gaps split landmasses too (Darién Gap
// splits North and South America; Africa is split from Eurasia at Suez; South Korea is cut off by land).
// scripts/export-snapshot.ts additionally rejects any pair whose straight line runs mostly over water
// (src/water.ts), which catches sea gaps inside one landmass (Helsinki-Tallinn, Stockholm-Riga, ...).
import type { City } from "./geo";

const EURASIA = "eurasia";
const AFRICA = "africa";
const NORTH_AMERICA = "north-america";
const SOUTH_AMERICA = "south-america";

const group = (id: string, ccs: string) => ccs.split(" ").map((cc) => [cc, id] as const);

/** Country -> landmass id. Countries not listed are their own landmass (island nations, territories). */
export const COUNTRY_LANDMASS: Record<string, string> = Object.fromEntries([
  // Mainland Europe + mainland Asia + the Middle East. Not: GB, IE, IS, MT, CY, FO, GG, JE, IM (islands),
  // JP, TW, LK, PH, ID, MV, SG, BH (islands), KR (no open land border).
  ...group(EURASIA, "AD AL AT BA BE BG BY CH CZ DE DK EE ES FI FR GI GR HR HU IT LI LT LU LV MC MD ME MK NL NO PL PT RO RS RU SE SI SK SM UA VA XK"),
  ...group(EURASIA, "AE AF AM AZ BD BT CN GE HK IL IN IQ IR JO KG KH KP KW KZ LA LB MM MN MO MY NP OM PK PS QA SA SY TH TJ TM TR UZ VN YE"),
  ...group(AFRICA, "AO BF BI BJ BW CD CF CG CI CM DJ DZ EG EH ER ET GA GH GM GN GQ GW KE LR LS LY MA ML MR MW MZ NA NE NG RW SD SL SN SO SS SZ TD TG TN TZ UG ZA ZM ZW"),
  // North + Central America down to Panama (the Darién Gap has no road into Colombia).
  ...group(NORTH_AMERICA, "CA MX US GT BZ SV HN NI CR PA"),
  ...group(SOUTH_AMERICA, "AR BO BR CL CO EC GF GY PE PY SR UY VE"),
  // Shared islands.
  ["DO", "hispaniola"], ["HT", "hispaniola"],
  ["SX", "saint-martin"], ["MF", "saint-martin"],
  ["GB", "great-britain"],
  ["IE", "ireland"],
  ["BN", "borneo"],
  ["TL", "timor"],
  ["PG", "new-guinea"],
  ["AU", "australia"],
  ["JP", "japan"], // Honshu, Kyushu, Shikoku (tunnels and bridges); Hokkaido, Ryukyu and small islands below
  ["KR", "korea"],
  ["TW", "taiwan"],
  ["LK", "sri-lanka"],
]);

/** Island cities inside a mainland country. "self" = its own island (no ground pair with anything). */
const SELF = "self";
export const CITY_LANDMASS: Record<string, string> = {
  // Japan: Ryukyu islands (each its own island) and other outlying islands
  OKA: SELF, ISG: SELF, MMY: SELF, ASJ: SELF, UEO: SELF, KTD: SELF, MMD: SELF, SHI: SELF, OGN: SELF, TRA: SELF, RNJ: SELF,
  KJP: SELF, OKE: SELF, TKN: SELF, KUM: SELF, TNE: SELF, SDS: SELF, OIM: SELF, HAC: SELF, TSJ: SELF, IKI: SELF, FUJ: SELF, RIS: SELF, OIR: SELF,
  // Japan: Hokkaido (joined to Honshu only by the Seikan rail tunnel, see FIXED_LINKS)
  SPK: "hokkaido", HKD: "hokkaido", AKJ: "hokkaido", KUH: "hokkaido", OBO: "hokkaido", MMB: "hokkaido", WKJ: "hokkaido", SHB: "hokkaido",
  // China: Hainan
  HAK: "hainan", SYX: "hainan",
  // Korea: Jeju; Taiwan: outlying islands
  CJU: SELF, KNH: SELF, MZG: SELF, LZN: SELF,
  // Malaysia: Borneo (shared with Brunei and Indonesian Kalimantan), Labuan, Langkawi, Tioman
  BKI: "borneo", KCH: "borneo", MYY: "borneo", SBW: "borneo", SDK: "borneo", TWU: "borneo", BTU: "borneo", MZV: "borneo", LDU: "borneo",
  LBU: SELF, LGK: SELF, TOD: SELF,
  // Thailand / Vietnam / India / Yemen islands
  USM: SELF, PQC: SELF, VCS: SELF, IXZ: SELF, AGX: SELF, SCT: SELF,
  // Spain: Balearics, Canaries (each its own island); Melilla and Ceuta are in Africa
  PMI: SELF, IBZ: SELF, MAH: SELF, LPA: SELF, TCI: SELF, TFN: SELF, TFS: SELF, ACE: SELF, FUE: SELF, SPC: SELF, GMZ: SELF, VDE: SELF,
  MLN: AFRICA, JCU: AFRICA,
  // Portugal: Madeira, Porto Santo, Azores
  FNC: SELF, PXO: SELF, PDL: SELF, TER: SELF, HOR: SELF, PIX: SELF, SJZ: SELF, GRW: SELF, FLW: SELF, SMA: SELF, CVU: SELF,
  // Italy: Sicily, Sardinia, small islands
  PMO: "sicily", CTA: "sicily", TPS: "sicily", CIY: "sicily", CAG: "sardinia", OLB: "sardinia", AHO: "sardinia", LMP: SELF, PNL: SELF, EBA: SELF,
  // France: Corsica
  AJA: "corsica", BIA: "corsica", CLY: "corsica", FSC: "corsica",
  // UK: Northern Ireland is on the island of Ireland; outlying islands
  BFS: "ireland", BHD: "ireland", LDY: "ireland", ISC: SELF, KOI: SELF, LSI: SELF, SYY: SELF, ILY: SELF, BRR: SELF,
  // Nordic and Baltic islands
  RNN: SELF, VBY: SELF, URE: SELF, MHQ: SELF, KDL: SELF,
  // Germany / Netherlands islands
  GWT: SELF, HGL: SELF,
  // Croatia islands
  BWK: SELF, LSZ: SELF, RJK: SELF,
  // Russia: Sakhalin, Kurils
  UUS: SELF, ITU: SELF,
  // Canada: Newfoundland, Vancouver Island, Arctic islands, Magdalen Islands
  YYT: "newfoundland", YQX: "newfoundland", YDF: "newfoundland", YJT: "newfoundland",
  YYJ: "vancouver-island", YCD: "vancouver-island", YAZ: "vancouver-island", YBL: "vancouver-island", YQQ: "vancouver-island",
  YFB: SELF, YRB: SELF, YCB: SELF, YGR: SELF, YZP: SELF,
  // Mexico: Cozumel; Belize/Honduras/Nicaragua/Colombia/Venezuela/Brazil islands
  CZM: SELF, CYC: SELF, RTB: SELF, UII: SELF, RNI: SELF, ADZ: SELF, PVA: SELF, PMV: SELF, FEN: SELF,
  // Chile: Easter Island, Chiloé; Ecuador: Galápagos; Argentina/Chile: Tierra del Fuego
  IPC: SELF, MHC: SELF, GPS: SELF, SCY: SELF, USH: "tierra-del-fuego", WPR: "tierra-del-fuego",
  // Africa: Zanzibar, Pemba, Lamu, Bioko (Malabo), Socotra above
  ZNZ: SELF, PMA: SELF, LAU: SELF, SSG: SELF,
  // Australia: Tasmania and small islands; New Guinea's Indonesian half below
  HBA: "tasmania", LST: "tasmania", DPO: "tasmania", BWT: "tasmania", KNS: SELF, KGC: SELF, LDH: SELF, TIS: SELF, HTI: SELF,
};

/**
 * Archipelago countries: a city not listed is treated as its own island. Listed cities share an island.
 * Philippines and Indonesia are island nations made of many islands; Greece and New Zealand have a
 * mainland (or two main islands) plus many islands; the Bahamas are all islands.
 */
const ARCHIPELAGO: Record<string, Record<string, string>> = {
  PH: Object.fromEntries([
    ...group("luzon", "MNL CRK SFS LAO TUG BAG DRP LGP NCP VRC SUG"),
    ...group("mindanao", "DVO CGY GES ZAM CBO BXU PAG DPL OZC"),
  ]),
  ID: Object.fromEntries([
    ...group("java", "JKT CGK HLP SUB JOG YIA SRG SOC BDO MLG CXP KJT CBN BWX"),
    ...group("sumatra", "MES KNO PDG PLM PKU BTJ DJB TKG BKS SBG"),
    ...group("borneo", "BPN BDJ PNK TRK PKY SRI KTG"),
    ...group("sulawesi", "UPG MDC KDI PLW GTO"),
    ...group("new-guinea", "DJJ TIM SOQ MKQ MKW NBX"),
    ["KOE", "timor"],
  ]),
  GR: Object.fromEntries([
    ...group(EURASIA, "ATH SKG KLX IOA VOL KVA PVK AXD GPA KZI KSO"),
    ...group("crete", "HER CHQ JSH"),
  ]),
  NZ: Object.fromEntries([
    ...group("nz-north", "AKL WLG ROT NPE NPL PMR TRG HLZ GIS KKE WRE WAG TUO KAT"),
    ...group("nz-south", "CHC ZQN DUD NSN IVC BHE HKK TIU WKA TEU"),
  ]),
  BS: {},
};

/**
 * Fixed links (tunnels, bridges, causeways) between two landmasses, allowed only for the listed country
 * pairs. Channel Tunnel: Great Britain to France and Belgium only (Eurostar/Le Shuttle).
 */
export const FIXED_LINKS: { landmasses: [string, string]; countries: [string, string][]; name: string }[] = [
  { landmasses: ["great-britain", EURASIA], countries: [["GB", "FR"], ["GB", "BE"]], name: "Channel Tunnel" },
  { landmasses: ["hokkaido", "japan"], countries: [["JP", "JP"]], name: "Seikan Tunnel (rail)" },
  { landmasses: ["country:SG", EURASIA], countries: [["SG", "MY"]], name: "Johor-Singapore Causeway" },
  { landmasses: ["country:BH", EURASIA], countries: [["BH", "SA"]], name: "King Fahd Causeway" },
];

/** Landmass id for a city. Cities that are their own island get a unique id. */
export function landmassOf(c: Pick<City, "code" | "country">): string {
  const o = CITY_LANDMASS[c.code];
  if (o) return o === SELF ? `island:${c.code}` : o;
  const arch = ARCHIPELAGO[c.country];
  if (arch) return arch[c.code] ?? `island:${c.code}`;
  return COUNTRY_LANDMASS[c.country] ?? `country:${c.country}`;
}

/** The fixed link joining a and b, if they are on two landmasses joined by one for their country pair. */
export function fixedLinkBetween(a: Pick<City, "code" | "country">, b: Pick<City, "code" | "country">): string | null {
  const la = landmassOf(a);
  const lb = landmassOf(b);
  for (const f of FIXED_LINKS) {
    const [x, y] = f.landmasses;
    if (!((la === x && lb === y) || (la === y && lb === x))) continue;
    if (f.countries.some(([p, q]) => (a.country === p && b.country === q) || (a.country === q && b.country === p))) return f.name;
  }
  return null;
}

/** True when a ground leg between a and b never needs to cross water (same landmass or an explicit fixed link). */
export function connectedByLand(a: Pick<City, "code" | "country">, b: Pick<City, "code" | "country">): boolean {
  return landmassOf(a) === landmassOf(b) || fixedLinkBetween(a, b) !== null;
}
