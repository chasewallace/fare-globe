# By train from Union Station

Audit 4, section 2; C149 to C152; decisions 5 (A) and 6 (no). Links only: nothing here holds, fetches or guesses
a train price, and no train search spends a SerpApi search.

## What `src/rail.ts` gives the screens

| Export | What |
|---|---|
| `STATIONS` | 16 Amtrak stations, Amtrak's own codes, with city and state |
| `RAIL_STATES` | NY, PA, MA, NJ, CT, RI, DE, MD, VA, NC: the cards that get `By train` rows |
| `stationsFor(state)` | The stations for a state code (`MD`: Baltimore, BWI Airport) |
| `trainLinks(station, out, back)` / `trainRows(state, out, back)` | `out`: Union Station to the station on the day out. `home`: the station to Union Station on the day home. A round trip is two links. No date: `null`, and the row says `Pick a date` |
| `amtrakUrl(from, to, date)` | `https://www.amtrak.com/tickets/departure.html?service_date=["2027-02-07"]&from_ticketing_stop_time_id=["WAS"]&to_ticketing_stop_time_id=["NYP"]` (encoded). One traveller: Amtrak ignores a passenger count and a second date |
| `AMTRAK_RECENT_FARES_URL` | `Amtrak's recent fares from Washington ↗`: https://www.amtrak.com/trains-from-washington-dc, as a link only (its terms ban copying it) |
| `railKey(code)` | `rail:NYP`. A station is written this way anywhere it could meet a flight code |

## Rules

- `WAS` is Union Station to Amtrak and all of DC's airports to a flight search. 13 of the 16 station codes are
  places in `data/geo.json` too, 7 of them somewhere else (`BAL` is Batman, in Turkey). So stations are
  `rail:WAS`, `rail:NYP` in keys, addresses and saved trips, and they never reach `airportsFor()`, `fares`,
  `geo.json` or a flight search. `api/live.ts` refuses them.
- A train never ranks among flights, sets a pin's price or counts as `Lowest`. A total never includes a leg
  without a price (C152).
- Train prices through SerpApi stay off (decision 6). The ledger has a `rail` row capped at 3 a day and 20 a
  month, and nothing uses it.
- No scraper, anywhere: Amtrak's terms ban it and its search blocks data centres (Audit 4, 2.2).
