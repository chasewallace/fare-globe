import { expect, it } from "vitest";
import { calendarOrigins, mergeCalendars, metroHasBwi } from "../src/calendar";
const d = (day: string, price: number) => ({ outbound_date: day, return_date: "x", price });
it("asks as few times as it can", () => expect([calendarOrigins(["BWI", "DCA", "IAD"], null), calendarOrigins(["IAD", "BWI", "DCA"], "no"), calendarOrigins(["IAD"], "no"), calendarOrigins(["IAD", "BWI"], "yes")]).toEqual([["/m/0rh6k"], ["/m/0rh6k", "BWI"], ["IAD"], ["BWI", "IAD"]]));
it("never names an airport it doesn't know", () => {
  const m = mergeCalendars([{ from: "/m/0rh6k", prices: [d("a", 500), d("b", 400), d("c", 300)] }, { from: "BWI", prices: [d("a", 450), d("b", 400), d("e", 700)] }]);
  expect([...m].map(([k, v]) => [k, v.price, v.from])).toEqual([["a", 450, "BWI"], ["b", 400, null], ["c", 300, null], ["e", 700, "BWI"]]);
});
it("proves things only on a day that can", () => expect([metroHasBwi(450, 450, 500), metroHasBwi(500, 450, 500), metroHasBwi(500, 520, 500), metroHasBwi(480, 450, 500)]).toEqual(["yes", "no", null, null]));
