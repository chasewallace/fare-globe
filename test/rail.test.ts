import { expect, it } from "vitest";
import { AMTRAK_RECENT_FARES_URL, amtrakUrl, hasTrains, isRailKey, RAIL_STATES, railKey, stationOfKey, stationsFor, STATIONS, trainLinks, trainRows } from "../src/rail";
it("builds the link Amtrak's own fare buttons use", () =>
  expect(amtrakUrl("WAS", "NYP", "2027-02-07")).toBe("https://www.amtrak.com/tickets/departure.html?service_date=%5B%222027-02-07%22%5D&from_ticketing_stop_time_id=%5B%22WAS%22%5D&to_ticketing_stop_time_id=%5B%22NYP%22%5D"));
it("goes both ways, from every station", () => {
  for (const s of STATIONS) expect([amtrakUrl("WAS", s.code, "2027-02-07"), amtrakUrl(s.code, "WAS", "2027-02-15")].every(Boolean)).toBe(true);
});
it("gives no link for a flight code, a bad date or the same place", () => {
  for (const [from, to, day] of [["DCA", "NYP", "2027-02-07"], ["WAS", "WAS", "2027-02-07"], ["WAS", "NYP", "Feb 7"], ["WAS", "X&y=1", "2027-02-07"]]) expect(amtrakUrl(from, to, day)).toBeNull();
});

it("knows a station for every rail state and none elsewhere", () => {
  expect(RAIL_STATES.every(hasTrains)).toBe(true);
  expect(new Set(STATIONS.map((s) => s.state))).toEqual(new Set(RAIL_STATES));
  expect([stationsFor("md").map((s) => s.code), stationsFor("CA"), stationsFor("PA").map((s) => s.code)]).toEqual([["BAL", "BWI"], [], ["PHL", "HAR"]]);
});
it("writes a station as rail:CODE, so WAS never meets the flight code", () => {
  expect([railKey("WAS"), railKey("NYP")]).toEqual(["rail:WAS", "rail:NYP"]);
  expect(["rail:NYP", "rail:WAS", "NYP", "rail:DCA", "rail:nyp", "rail:NYP&x"].map(stationOfKey)).toEqual(["NYP", "WAS", null, null, null, null]);
  expect(isRailKey("WAS")).toBe(false);
});
it("a round trip is two links, and the way home starts at the station", () => {
  const nyp = STATIONS[0];
  const r = trainLinks(nyp, "2027-02-07", "2027-02-15");
  expect(r.key).toBe("rail:NYP");
  expect(r.out).toBe(amtrakUrl("WAS", "NYP", "2027-02-07"));
  expect(r.home).toBe(amtrakUrl("NYP", "WAS", "2027-02-15"));
  expect(new URL(r.home!).searchParams.get("from_ticketing_stop_time_id")).toBe('["NYP"]');
  expect(new URL(r.home!).searchParams.get("service_date")).toBe('["2027-02-15"]');
});
it("no date picked: no link, so the row says Pick a date; a one-way has no way home", () => {
  expect(trainLinks(STATIONS[0], null, null)).toMatchObject({ out: null, home: null });
  expect(trainLinks(STATIONS[0], "2027-02-07", null).home).toBeNull();
  expect(trainRows("NJ", "2027-02-07", "2027-02-10").map((r) => r.key)).toEqual(["rail:NWK", "rail:MET"]);
});
it("never carries a price, and the fares page is Amtrak's own", () => {
  for (const r of trainRows("NY", "2027-02-07", "2027-02-10")) expect(Object.keys(r).some((k) => /price|fare|usd/i.test(k))).toBe(false);
  expect(AMTRAK_RECENT_FARES_URL).toBe("https://www.amtrak.com/trains-from-washington-dc");
});
