// Wrong places (Audit 1, 4.3; Audit 4 C67).
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { fixPlaces, PLACE_OVERRIDES, wrongPlaces, type Places } from "../scripts/lib/place-check";

const geo = JSON.parse(readFileSync(new URL("../data/geo.json", import.meta.url), "utf8")) as { places: Places };

it("carries A1's three overrides: BVA and ZWS were swapped, AMR had lost its minus sign too", () => {
  for (const [code, [lat, lon]] of Object.entries(PLACE_OVERRIDES)) expect(geo.places[code].slice(2, 4)).toEqual([lat, lon]);
});

it("no place a committed fare uses sits over 500 km outside its country", () => {
  const db = new DatabaseSync(new URL("../data/antipode.sqlite", import.meta.url).pathname, { readOnly: true });
  const rows = db.prepare("SELECT origin_airport a, dest_airport b, origin_city c, dest_city d FROM fares").all() as Record<string, string | null>[];
  db.close();
  const codes = rows.flatMap((r) => Object.values(r)).filter((c): c is string => !!c);
  expect(wrongPlaces(geo.places, codes)).toEqual([]);
});

it("a swapped airport falls back to its city; one with no right city is only named", () => {
  const places: Places = {
    PAR: ["PAR", "FR", 48.8566, 2.3522, "Paris"],
    XYZ: ["PAR", "FR", 2.3597, 48.7283, "swapped airport"],
    QQQ: ["QQQ", "FR", 2.1, 49.4, "swapped city"],
  };
  expect(fixPlaces(places)).toEqual({ overridden: [], fellBack: ["XYZ"], stillWrong: ["QQQ"] });
  expect(places.XYZ.slice(2, 4)).toEqual([48.8566, 2.3522]);
});
