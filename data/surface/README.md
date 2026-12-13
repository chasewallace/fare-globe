# Surface routes (bus, train, ferry)

`data/surface-routes.json` is the static surface-route graph used for ground legs while the `surfaceRoutes`
flag (`src/flags.ts`) is on. It is a build-time input to `scripts/export-snapshot.ts`; the PWA never downloads
it. Each route has `from`/`to` city codes, `mode` (bus, train, ferry), `minutes`, `priceUsd` with
`priceKind`, `operator`, `source`, `sourceUrl` and `checkedOn`.

Prices are never estimated. A ground leg is priced only with a real fare (`priceKind: "fare"`). An operator's
published "from" price ("from $55, subject to availability") is kept for reference but does not price a leg
while `SURFACE_ACCEPTS_FROM_FARES` in `src/surface/combos.ts` is false. A trip that can't be fully priced
from real fares is not shown.

## Build

    npm run surface:build            # operators.json only (no network)
    npm run surface:build -- --osm   # plus OpenStreetMap ferry routes via Overpass

`--osm` sends a few chunked queries (25 cities each, 60 km radius) one at a time with a pause between them,
caches each response in `data/surface/cache/` (gitignored, so a re-run sends nothing), and uses a generic
User-Agent. Overpass needs no key. Run it on your own computer: the cloud session that wrote this could not
reach overpass-api.de.

## Sources and licenses

| Source | What | License / terms | Key? |
| --- | --- | --- | --- |
| `operators.json` | Times and "from" prices read by hand from each operator's own route page (link per route) | Facts only, one source URL per route; re-check before relying on a price. Eurostar's website terms page could not be fetched from the cloud session, so its terms are unchecked. | No |
| OpenStreetMap via Overpass | `route=ferry` ways and relations near candidate cities: endpoints, `duration`, `operator`. No prices. | ODbL 1.0 (see below); Overpass usage policy (well under 10,000 requests and 1 GB a day, no bulk scraping) | No |
| Transitland (GTFS aggregator) | Not used | REST API needs an API key; the free plan is non-commercial only and requires attribution | **Yes**: not signed up (Chase signs up himself) |
| FlixBus EU GTFS on data.gouv.fr | Not used yet; a possible later source for bus routes and times (fares not confirmed in the feed) | ODbL, published by the operator | No |

## OpenStreetMap: attribution and share-alike

OSM data is © OpenStreetMap contributors and available under the Open Database License (ODbL 1.0),
https://www.openstreetmap.org/copyright. Once `--osm` adds OSM routes, `data/surface-routes.json` is a
Derivative Database of OSM:

- **Attribution:** the build adds "Ferry routes © OpenStreetMap contributors, ODbL 1.0" to the file's
  `attribution` list. Any page that shows those routes (for example a ferry leg on a combo) should show
  "© OpenStreetMap contributors" with a link to the copyright page.
- **Share-alike:** if the derived file is published or used publicly (the app showing routes counts as
  public use), the derived database itself must be offered under the ODbL, for example by making
  `data/surface-routes.json` available on request or publicly. It does not change the license of the app's
  code or of the fares.
- **Keep it separate:** the OSM-derived routes stay in their own file and are not merged into the fares
  database, so share-alike applies to that file only.

Without `--osm` the committed file holds operator facts only and carries no ODbL obligations.
