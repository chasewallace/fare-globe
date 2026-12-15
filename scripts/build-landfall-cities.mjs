// Builds ui/data/landfall-cities.json for Landfall, the daily geography game (ui/src/landfall/).
// City centres come from data/geo.json (Travelpayouts city codes); the curated list below picks the cities and
// how hard each one is (1 = everyone knows it, 3 = a real test). Run: node scripts/build-landfall-cities.mjs
import { readFileSync, writeFileSync } from "node:fs";

const TIERS = {
  1: "PAR LON NYC TYO ROM MAD BER MOW CAI SYD RIO BUE MEX BJS DEL BKK IST DXB SIN HKG LAX CHI YTO SEL ATH AMS VIE PRG LIS DUB REK NBO CPT LIM SCL BOG HAV SFO MIA SEA YVR MEL AKL HNL JNB BCN VCE OSA",
  2: "RAK CMN ACC LOS ADD DAR ZNZ KGL WDH DKR TUN AMM TLV BEY DOH MCT RUH THR BAK TBS EVN TAS ALA KTM CMB DAC KHI BOM HAN SGN MNL JKT DPS KUL TPE SHA ULN PER BNE CHC NAN PPT UIO LPB ASU MVD CUZ CTG PTY SJO GUA KIN SDQ SJU ANC DEN YMQ STO OSL CPH HEL WAW BUD BUH SOF BEG ZAG EDI MIL MUC ZRH BRU KRK SVQ OPO NCE NAP SPU MLA LCA ANK",
  3: "USH GOH TOS LYR OUA BKO NIM NDJ KRT JIB MGQ TNR MPM HRE LUN GBE LLW FIH LBV NSI BJM MRU SEZ MLE VTE PNH RGN DYU ASB KBL FNJ LXA URC POM HIR NOU APW TBU TRW IPC PBM GEO CAY BZE TGU MGA NAS BDA POS BGI FAE PDL FNC LPA RAI HBA DRW ASP YZF YFB PBH",
};
/** Travelpayouts names that read oddly, or name an airport instead of the city. */
const NAMES = {
  ULN: "Ulaanbaatar", YTO: "Toronto", YMQ: "Montreal", BJS: "Beijing", MOW: "Moscow", STO: "Stockholm", BUH: "Bucharest",
  JKT: "Jakarta", SGN: "Ho Chi Minh City", DPS: "Bali (Denpasar)", NAN: "Nadi", IPC: "Easter Island", GOH: "Nuuk",
  LYR: "Longyearbyen", FAE: "Tórshavn", PDL: "Ponta Delgada", LPA: "Las Palmas", RAI: "Praia", NSI: "Yaoundé",
  FIH: "Kinshasa", FNJ: "Pyongyang", PBH: "Paro", TRW: "Tarawa", APW: "Apia", TBU: "Nukuʻalofa", MRU: "Port Louis",
  SEZ: "Mahé", MLE: "Malé", HIR: "Honiara", NOU: "Nouméa", ASU: "Asunción", CTG: "Cartagena", SJU: "San Juan",
  CUZ: "Cusco", YZF: "Yellowknife", YFB: "Iqaluit", DRW: "Darwin", ASP: "Alice Springs", TOS: "Tromsø", MLA: "Valletta",
  LCA: "Larnaca", TLV: "Tel Aviv", DAR: "Dar es Salaam", SJO: "San José", BOG: "Bogotá", SVQ: "Seville", REK: "Reykjavík", ANK: "Ankara", ZNZ: "Zanzibar", KRT: "Khartoum", MGQ: "Mogadishu", POS: "Port of Spain",
};

const geo = JSON.parse(readFileSync(new URL("../data/geo.json", import.meta.url), "utf8"));
const out = [];
const missing = [];
for (const [tier, codes] of Object.entries(TIERS)) {
  for (const code of codes.split(/\s+/)) {
    const p = geo.places[code];
    if (!p) {
      missing.push(code);
      continue;
    }
    const [, cc, lat, lng, name] = p;
    out.push([code, NAMES[code] ?? name, cc, Math.round(lat * 1e4) / 1e4, Math.round(lng * 1e4) / 1e4, +tier]);
  }
}
if (missing.length) {
  console.error("missing city codes:", missing.join(" "));
  process.exit(1);
}
const codes = new Set(out.map((c) => c[0]));
if (codes.size !== out.length) throw new Error("duplicate city code");
writeFileSync(
  new URL("../ui/data/landfall-cities.json", import.meta.url),
  JSON.stringify({ source: "data/geo.json (Travelpayouts city centres); list and tiers: scripts/build-landfall-cities.mjs", fields: ["code", "name", "cc", "lat", "lng", "tier"], cities: out }) + "\n",
);
console.log(`${out.length} cities`);
