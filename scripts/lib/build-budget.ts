// The build's own searches (Audit 4, 3.3 and C38): the daily sweep and at most two tracked trips a day, each
// with one search to confirm a drop. 5 in any 24 hours, 75 in any 31 days, under the same 240 as every tap.
// The slot is taken on D1 itself through rest.query with who = 'build', never in the build's local copy, with
// the same statement api/live.ts uses (one copy, imported from there). Nothing in Release 2 calls a search yet:
// the sweep and tracking are P1.6 and P1.7. They take a slot here first.
import { left, reserve, settle, slots, type D1 } from "../../api/live";
import type { D1Rest } from "./d1-rest";

/** D1 for the budget functions, over the build's REST client (values go as Cloudflare documents them). */
export const restD1 = (rest: Pick<D1Rest, "query">): D1 => (sql, params = []) => rest.query(sql, params);

/** A slot for `n` searches of `key`, or null: no search. Throws if D1 fails: no search then either. */
export const reserveForBuild = (rest: Pick<D1Rest, "query">, key: string, n: number, now: number) => reserve(restD1(rest), "build", key, n, now);
/** What really ran: 0 gives the slot back. */
export const settleForBuild = (rest: Pick<D1Rest, "query">, id: string, spent: number) => settle(restD1(rest), id, spent);
/** How many the build may still spend right now. */
export const buildLeft = async (rest: Pick<D1Rest, "query">, now: number) => left(await slots(restD1(rest), now), "build", now);
