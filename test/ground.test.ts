// Ground legs: the landmass table and land-path check (still used by the pull planner's city pairs, src/pairs.ts)
// never join cities across water. Since Dec 13 (no estimates) no price includes a ground leg at all: the
// acceptance test below checks the real snapshot in public/api (regenerated offline from data/antipode.sqlite).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createGeo } from "../src/geo";
import { connectedByLand, landmassOf } from "../src/landmass";
import { landPathKm } from "../src/water";

const geo = createGeo();
const API = join(import.meta.dirname, "..", "public", "api");
const city = (c: string) => geo.city(c)!;

describe("landmass table and land path", () => {
  it("Manila and Okinawa are not connected by land (Chase's iPhone bug)", () => {
    expect(connectedByLand(city("MNL"), city("OKA"))).toBe(false);
  });

  it("islands and island nations are their own landmass", () => {
    expect(landmassOf(city("OKA"))).not.toBe(landmassOf(city("TYO"))); // Ryukyu
    expect(landmassOf(city("MNL"))).not.toBe(landmassOf(city("CEB"))); // Luzon / Cebu
    expect(landmassOf(city("TPE"))).not.toBe(landmassOf(city("HKG"))); // Taiwan
    expect(landmassOf(city("CMB"))).not.toBe(landmassOf(city("DEL"))); // Sri Lanka
    expect(landmassOf(city("DPS"))).not.toBe(landmassOf(city("JKT"))); // Bali / Java
    expect(landmassOf(city("LON"))).not.toBe(landmassOf(city("PAR"))); // GB, joined only by the tunnel
    expect(landmassOf(city("DUB"))).not.toBe(landmassOf(city("LON"))); // Ireland
    expect(landmassOf(city("PMO"))).not.toBe(landmassOf(city("ROM"))); // Sicily
    expect(landmassOf(city("TCI"))).not.toBe(landmassOf(city("MAD"))); // Canaries
  });

  it("the Channel Tunnel is allowed for UK-FR/BE only", () => {
    expect(connectedByLand(city("LON"), city("PAR"))).toBe(true);
    expect(connectedByLand(city("LON"), city("BRU"))).toBe(true);
    expect(connectedByLand(city("LON"), city("AMS"))).toBe(false);
    expect(connectedByLand(city("EDI"), city("LON"))).toBe(true);
  });

  it("a straight line over the sea inside one landmass is rejected; a coast road is not", () => {
    expect(landPathKm(city("HEL"), city("TLL"))).toBeNull(); // Gulf of Finland
    expect(landPathKm(city("STO"), city("RIX"))).toBeNull(); // Baltic Sea
    expect(landPathKm(city("ROM"), city("SPU"))).toBeNull(); // Adriatic
    const bcnVlc = landPathKm(city("BCN"), city("VLC"))!; // the straight line is over the sea, the coast is land
    expect(bcnVlc).toBeGreaterThan(300);
    expect(bcnVlc).toBeLessThan(400);
    expect(landPathKm(city("BUE"), city("SCL"))).toBeLessThan(1300);
    expect(landPathKm(city("BKK"), city("SGN"))).toBeLessThan(900);
  });
});

describe("[snapshot] no ground legs in any price (Chase, Dec 13: no estimates)", () => {
  it("the snapshot has no combos folder and no ground structures anywhere", () => {
    expect(existsSync(join(API, "combos"))).toBe(false);
    for (const dir of ["", "country", "dates"]) {
      const d = join(API, dir);
      if (!existsSync(d)) continue;
      for (const f of readdirSync(d).filter((x) => x.endsWith(".json"))) {
        const text = readFileSync(join(d, f), "utf8");
        expect(text, `${dir}/${f}`).not.toMatch(/ground-back|ground-start|groundKm|groundCost|open-jaw-estimate/);
      }
    }
  });
});
