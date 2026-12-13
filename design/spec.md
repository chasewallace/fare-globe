# Fare Globe: build spec (Apple Maps globe, Flighty-grade cards)

**Base map: Standard (Apple Maps vector look, dark). Satellite is an option** in the layers button (Chase, Dec 12). Renders 1–3 are Standard; the old satellite renders are kept as `*-satellite.png`; render 4 shows the layers popover.

Renders: `fare-globe-apple-1-home.png`, `-2-country.png`, `-3-combo.png` (Standard base) and `fare-globe-apple-4-layers.png` (layers popover open), all 393×852 `3x, in this folder. Satellite reference: `fare-globe-apple-1-home-satellite.png`, `-2-country-satellite.png`, `-3-combo-satellite.png`. Reproducible via `bash make.sh` (build.mjs + Chrome). The renders are the visual source of truth; this doc is the numbers behind them.
Fonts: SF Pro via `-apple-system`. The renders use **Inter as a stand-in** (SF Pro is not installed on the render box); expect SF to look slightly narrower, so nothing in the layouts is width-tight.
All prices and dates in the renders are example placeholders.

---

## 0. Reference: Flighty + Apple Maps

Apple Maps gives us the globe, sheets and controls. Flighty gives us the way data is shown. Chase's words: "Data dense, but simple. I want the information but it doesn't need to scream dashboard."

1. **Near-black UI, SF Pro, tabular figures.** Every fare, total, distance, date and "as of" time uses `font-variant-numeric: tabular-nums`.
2. **Quiet density.** Show all the data, but build hierarchy from type size and weight, not containers. Fewer boxes and dividers. No KPI tiles, no chart walls, no cards inside cards. The only boxed things are native-looking controls (segmented control, buttons).
3. **Secondary detail is one tap away.** Extra facts, leg specifics and fare history live behind "More facts" / "Leg details" or in the sheet's full detent. Default detents show the Flighty-card level: route, dates, airport codes, price, price age.
4. **Color means something.** Fare scale (green cheap → red pricey), grey = no data, blue = selected, purple = deal. Nothing is colored for decoration. Color goes on fills and dots; text stays white or grey (exceptions: blue links, purple "DEAL" micro-label).
5. **Real-app polish.** Native-feeling sheets with springs, 44pt hit targets, thin atmosphere edge is the only glow, no gratuitous shadows.
6. **AA contrast everywhere**, including labels over the base map (dark pills, §5.3). Re-checked on the Standard base: white pill text on the dark pill measures 13:1–17:1 over land and ocean.
7. **Indicative, always.** Every price has "Indicative" and an "as of" age nearby (§8). No booking CTAs anywhere; it's a browsing toy.

---

## 1. Color tokens (dark only)

| Token | Hex | Use |
|---|---|---|
| bg.space | #000000 | behind globe, page bg, splash |
| material.sheet | rgba(28,28,30,.86) + backdrop-blur 30px saturate 1.4 | bottom sheet (the only blurred surface) |
| material.pill | rgba(28,28,30,.88), no blur | globe pills, round map buttons (.82) |
| fill.control | rgba(118,118,128,.24) | segmented track, close button, search field |
| fill.controlSelected | #636366 | segmented thumb |
| label.primary | #FFFFFF | |
| label.secondary | rgba(235,235,245,.62) | ≈6.4:1 on sheet |
| label.tertiary | rgba(235,235,245,.50) | rank numerals, decorative only |
| sep | rgba(255,255,255,.14) 0.5pt | sheet top edge only (no list dividers) |
| accent.selected | #0A84FF | selected-country outline (2px), links, range-picker fill, origin dot |
| accent.selectedFill | #0A66E8 | selected pill fill (white text, 5.1:1) |
| accent.deal | #BF5AF2 | "DEAL" micro-label text, deal marks (4.8:1 on sheet) |
| accent.dealFill | #7A3FC9 | deal pill fill (white text, 6.2:1) |
| fare.0 | #30D158 | ≤ $300 (cheapest band) |
| fare.1 | #A4D63C | $301–500 |
| fare.2 | #FFD60A | $501–800 |
| fare.3 | #FF9F0A | $801–1,100 |
| fare.4 | #FF453A | > $1,100 |
| fare.none | #8E8E93 | no current fare (also: United States, as origin) |

**Choropleth.** Standard base: band color at **alpha .58** (country card state .52); no-data #8E8E93 at alpha .40; borders rgba(255,255,255,.34) 0.5px; coastline drawn separately as a 0.7px rgba(0,0,0,.42) line (Natural Earth 50m land outline) so coasts stay crisp. Satellite base: band color at **alpha .44** (imagery must stay visible); no-data alpha .34; borders rgba(255,255,255,.30) 0.5px; no separate coastline. The Standard base is flat and dark, so the higher alpha still reads as a map and the fare bands separate more clearly than on satellite. Selected country: alpha .82 + 2px #0A84FF outline. When a card or combo is open, other countries drop to alpha .20 (combo) or .44 (country card), highlighted countries .62.
Band thresholds are tokens, not constants; the 5 bands are a starting point. Open question: should bands be fixed dollars or percentile-based per view? (Product.)
Color-blind note: green/red alone is not enough. Every banded color is paired with a text value (price, "Under $500"), and the legend shows endpoints in dollars.

## 2. Type scale (SF Pro; all with tabular-nums)

| Role | Size/line | Weight | Used for |
|---|---|---|---|
| Hero price | 34/40 | 700 | country card price, combo total |
| Hero code | 34/40 | 600 | IAD / LIS airport codes |
| Sheet title | 28/34 | 700, -0.01em | "Portugal" |
| App title | 20/24 | 600 | "Fare Globe" over the globe |
| List price | 20/24 | 600 | ranked-list right column |
| Headline | 17/22 | 600 | list country names, dates, timeline cities |
| Body | 15/20 | 400/500/600 | facts, blurb (blurb 15/21), meta row |
| Footnote | 13/18 | 400/500 | list sub-lines, "Indicative · as of 2h ago", segmented labels |
| Pill | 12/16 name 500, price 600 | | globe pills (deal 13/14, selected 13/14) |
| Caption | 11/14 | 500 | legend caption, "DEAL" (600, +0.04em) |
| Micro | 10/12 | 500 | legend axis |

Timestamps ("as of 2h ago") use footnote + tabular-nums. SF Mono is optional for the absolute time shown on tap ("Fetched 2:14 PM ET").

## 3. Spacing, radii, layout (8pt grid, with 4pt allowed for icon/label gaps)

- Page padding 20 (sheet content) / 16 (segmented control, buttons). Row height 56 (list), 36 (timeline rows), control height 32 (segmented) / 36 (month-style chips if ever reused) / 44 (round buttons).
- Radii: sheet top 12, segmented 9 (thumb 7), pills full, round buttons full.
- Globe zone = viewport minus top safe area (59) minus sheet top. Globe center y = zone center; radius R = min(zone width, zone height)/2 − 20, default 165 at 393×852 (half detent).
- Sheet detents (from bottom, includes 34 home-indicator inset): **collapsed 132, half ~400 (home list) / ~496 (cards), full = viewport − 59 − 8**. Home half detent top is y=452 in the render; country card y=356; combo card y=384.

## 4. Safe areas and standalone PWA

- `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
- `<meta name="apple-mobile-web-app-capable" content="yes">`, `apple-mobile-web-app-status-bar-style = black-translucent`, manifest `display: standalone`, `background_color/theme_color #000000`.
- The globe canvas is full-bleed (position: fixed; inset: 0) and runs behind the status bar and Dynamic Island. Add a top scrim (black .55 → 0, 150px) so title/status text stays legible over bright imagery (visible in render 3).
- Floating round buttons: `top: max(env(safe-area-inset-top), 20px) + 4px`, right 16, 44×44, 8pt gap (layers, then locate-origin/recenter).
- Sheet: `padding-bottom: env(safe-area-inset-bottom)`; last list row may scroll under the home indicator (the sheet material continues behind it). Collapsed detent height = 98 + env(safe-area-inset-bottom).
- Left/right: honor `env(safe-area-inset-left/right)` in landscape (portrait is the supported orientation; lock via manifest `orientation: portrait`).
- `overscroll-behavior: none`, `touch-action: none` on the globe, `-webkit-touch-callout: none`, `user-select: none` on map chrome; sheet scroller uses `overscroll-behavior: contain`.

## 5. Globe

### 5.0 Base maps (Standard default, Satellite option)

> **Superseded for Standard by §18 Base map v2** (10m detail, depth bands, relief, labels, limb/terminator/rim). The table below stays valid for Satellite.

| Token | Standard (default) | Satellite (option) |
|---|---|---|
| Ocean | deep blue-grey **#182434** (relief-modulated ±8%) | Blue Marble ocean, graded toward Apple satellite blue rgb(16,52,114) |
| Land, neutral | soft neutral **#5C605E** | imagery |
| Land, vegetated | subtle green tint **#4E6854**, blended by a vegetation factor from Blue Marble (green > red) | imagery |
| Land, ice (Greenland, Antarctica) | pale blue-grey **#969CA0** | imagery |
| Relief | Natural Earth **Gray Earth 50m shaded relief with ocean bottom** (public domain), centered on the land median, ±22% brightness on land, ±8% on ocean; effectively ~20% opacity | none (in the imagery) |
| Coastline | 0.7px rgba(0,0,0,.42) | none |
| Country borders | 0.5px rgba(255,255,255,.34) | 0.5px rgba(255,255,255,.30) |
| Shading | nearly flat: `k = 0.92 + 0.08·(n·L)`, limb `k *= 0.88 + 0.12·nz^0.6`, rim `pow(1−nz, 3.0)·0.30` | `k = 0.70 + 0.42·(n·L)^0.9`, limb `k *= 0.80 + 0.20·nz^0.45`, rim `pow(1−nz, 2.6)·0.55` |
| Atmosphere edge | same thin halo in both (the only glow) | same |
| Choropleth alpha | .58 | .44 |
| Default pill edge | 0.5px inset rgba(255,255,255,.18) hairline so dark pills separate from dark land | none |

Standard is baked offline into one equirect texture: `standard-4096.jpg` (4096×2048; 2048×1024 fallback), built from the Natural Earth 50m land mask, the relief raster and Blue Marble only as the vegetation/ice classifier. Source files in this folder: `relief-4096.jpg`, `land-mask-4096.png`; generator `mask.mjs`. Calm and flat-ish, not photographic. Both modes share the choropleth, pills, arcs and UI; only the base texture, its shading constants, the choropleth alpha and the pill hairline change.

### 5.1 Imagery and shading (Satellite mode)
- Texture: **NASA Blue Marble Next Generation (2002), public domain** (Wikimedia Commons "Blue_Marble_2002.png", resampled to 4096×2048 JPEG q≈.9; 2048×1024 fallback). Files here: `bluemarble-4096.jpg`, `bluemarble-2048.jpg`.
- Render: WebGL sphere (≈64×32 segments), equirect texture, orthographic-looking perspective (fov ≈ 12°–20°, camera far enough that it reads as orthographic). The renders use an equivalent CPU reprojection; match the look, not the code.
- Shading (all numbers from the render): light vector view-space (-0.42, -0.50, 0.76). `k = 0.70 + 0.42·pow(max(0,n·L), 0.9)`; limb darkening `k *= 0.8 + 0.2·pow(nz, 0.45)`; atmosphere rim inside the disc: `rim = pow(1 − nz, 2.6)·0.55`, mixed toward rgb(90,140,235).
- Ocean grade: the source ocean is flat navy. In the shader, where `blue − max(r,g) > 18` and `r+g < 110`, remap toward rgb(16,52,114) with a gentle brightness response (see build.mjs, "ocean grade"). Tuneable; the goal is Apple Maps' satellite blue.
- Atmosphere: one thin edge halo only: radial gradient from R·0.985 to R·1.045, rgba(120,170,255,.50) → .20 at 35% → 0. Nothing else glows. Space is pure #000, no stars.

### 5.2 Choropleth layer
- Bake countries into a second equirect texture (2048×1024, RGBA) from Natural Earth 50m (world-atlas `countries-50m`): fill by band color at the alphas in §1, borders as 1px lines. Blend over imagery in the same fragment shader. Re-bake (or cross-fade two textures, 250ms) when data or view changes.
- Also bake an **ID texture** (2048×1024, country index in R/G, nearest filter) for hit-testing: tap → ray-sphere → lon/lat → read ID. No polygon tests at runtime.
- Every country in the dataset is drawn: with fare → band color; without → grey. United States is neutral (origin).
- **Legend** (home views only; hidden when a card is open): top-left under the title. Caption "Cheapest fare · Indicative" (11/14), 5 bars 18×6 r3 gap 2 in band colors (alpha .9), axis "$100" … "$1,100+", then a grey swatch "No fare". No box around it.

### 5.3 Price pills (countries, not only cities)
- Show the cheapest N≈7 countries currently on screen (never more than 8). Anchor = a hand-tuned or pole-of-inaccessibility point per country (not the centroid; e.g. Canada ≈ 80°W 51°N, UK ≈ 2°W 53°N), computed once.
- Pill: 24pt tall, radius 12, material.pill, padding 0 9 0 7. Content: 8pt dot in band color, country name (12/16, 500), price (12/16, 600). Short names for crowded ones ("UK"). The anchor is the pill center.
- **Deal pill** (the country whose fare is notably under its own norm; rule is product's): 30pt tall, fill accent.dealFill, white text, 13/14, white dot. **Selected pill**: 28pt, fill accent.selectedFill, white dot.
- Collision: greedy placement ordered by price; if overlapped, nudge (dx,dy) within ±16pt, else drop the dearer pill. Pills hidden when the anchor is within 12° of the limb. Selected and deal pills always win.
- Pills must sit on dark material (contrast ≥ 11:1 worst case over white clouds in Satellite; on Standard the base is darker still). Default pills get the 0.5px hairline in Standard mode (§5.0).
- **Anchors:** pills are centered on a per-country anchor, but a pill may be offset from its anchor when the anchor is near the limb or under UI. **Iceland's pill is offset up and to the right of Iceland's center** (home: dx +24, dy −40; country card: dx +56, dy −40) so it sits over the sea north of Iceland, never over Greenland, and stays clear of the round buttons. Add a short stem if the offset exceeds 24pt (not needed in the current renders). Keep every pill ≥ 8pt inside the screen edges (Mexico's pill is nudged right by 38pt on home for this). No pill on a flat transparent background.
- Pill appear/disappear: 150ms fade. Pills re-evaluate on rotate end, not per frame.

### 5.4 Arcs (secondary: only in selected states)
- **Home / Anywhere: no arcs.** Choropleth + pills carry the data.
- **Country selected:** one flight arc from the origin dot to the country anchor. 1.6px white, 4.2px rgba(0,0,0,.45) under-stroke for contrast on land. Lifted: `k = 1 + 0.16·d·sin(πt)` (d = angular distance in radians) about the globe center, plus a screen-space bulge of 0.2·chord toward screen-up so a through-center arc still reads as an arc. 72 samples.
- Origin dot: 11pt #0A84FF, 2pt white ring, 9pt-radius soft #0A84FF .25 halo ring (Apple "you are here").
- **Combo routes (§7):** flight leg 1 solid 2px white; flight leg 2 **dashed** 2px white (7 on, 6 off); ground leg **dotted along the surface**, no lift: round dots 3.6px, one every 9px (`stroke-dasharray: 0 9; linecap: round`) with a 6px black .5 under-dot. Node dots: 12pt white, 2pt rgba(0,0,0,.55) ring. Arc bulge for leg 1 is −0.07·chord, leg 2 +0.07·chord so they separate.
- Arcs are drawn in an SVG/Canvas 2D overlay above the WebGL canvas, projected each frame with the same camera (≤ 3 paths, trivial cost).

## 6. Sheet and views

### 6.1 Sheet behavior
- Three detents: collapsed / half / full. Grabber 36×5 r3 rgba(235,235,245,.3), top 6.
- Spring: response 0.35s, damping ratio 0.85 (≈ stiffness 321, damping 30.5, mass 1); velocity-aware; rubber-band 0.55 beyond bounds. Dismiss-to-collapsed on flick down from half when a card is open returns to the home list (not closed).
- Content scrolls only when the sheet is at full detent, or at half when content overflows and the gesture is inside the list (standard iOS nested-scroll handoff).
- The globe zone re-centers over the visible area (above the sheet) when the detent changes (see fly-to).

### 6.2 Home sheet (render 1)
Top to bottom, no dividers:
1. **View switcher**: segmented control, 32pt, labels **Anywhere · Country · Dates** (13/18, selected 600).
2. **Meta row** (20pt): left "From DCA · IAD · BWI ⌄" (15/20, 600). Tapping opens a native-style menu to filter to one airport or "All". Right "Indicative · as of 2h ago" (13/18, secondary).
3. **Ranked list**, rows 56pt: rank (15, tertiary) · name (17/22 600) over sub-line (13/18 secondary: "IAD · Jan 9–14", plus purple "DEAL" micro-label before it when deal) · right column fixed 78pt: band dot left, price (20/24 600) right.
   - Sorted ascending by price in Anywhere. Product decides the sort for Dates. Tap row = same as tapping the country (fly-to + card).

### 6.3 The three views (segmented control)
| View | Globe | List | Notes |
|---|---|---|---|
| **Anywhere** | choropleth by each country's cheapest fare overall | cheapest countries, ranked | default |
| **Country** | prompts "Tap a country" caption in sheet; once a country is tapped the sheet switches to the country card (§6.4) | none until selection; then the card | also reachable by tapping any country in any view |
| **Dates** | same choropleth, recolored for the chosen range | ranked for that range | range picker below |

- Switching views: choropleth **cross-fades 250ms**, list cross-fades 200ms, pills cross-fade 150ms; the globe does not move.
- **Date range picker** (Dates view): under the meta row a single row "Mar 6 – Mar 20 ⌄" (17/22 600). Tapping expands the sheet to full detent and shows an inline iOS-style month grid (vertical scroll, 7 columns, 44pt cells). Selected range: start/end circles #0A84FF, in-between days fill rgba(10,132,255,.24); today ring. Footer text "Cheapest in range" does not change; a "Done" text button (blue, 17/22) collapses back to half. Min/max range lengths and the horizon are open questions (below).
- Home render shows Anywhere. Country and Dates states are the same layout with the control switched.

### 6.4 Country card (render 2) — Flighty-card hierarchy
Replaces the list in the same sheet (half detent, ~496 tall). Close (×) returns to the list and restores the previous camera.
1. Title: country (28/34 700), region beneath (13/18 secondary). Close button 30pt on the right.
2. **Route line**: `IAD ———✈——— LIS` codes at 34/40 600, hairline rgba(235,235,245,.3) with a small plane glyph centered; airport names under each in footnote (secondary). The departure airport is the cheapest of DCA/IAD/BWI for that country.
3. **Dates + price row**: left "Mar 6 – 13" (17/22 600), "7 nights" (13), then "Indicative · as of 2h ago" (13, secondary). Right: price 34/40 700 and under it a band dot + band label ("Under $500", 13).
4. **About [Country]**: caption (13/18 600 secondary), blurb 2 lines max (15/21, rgba(235,235,245,.82)).
5. **Facts** as 4 plain rows, 24pt tall, label column 96pt (secondary) / value (white): **Capital, Currency, Languages, Population**. No boxes.
6. **More facts ›** (blue, 15/20): expands the sheet to full detent and reveals extras (e.g. area, time zone, driving side, plug type, best months; product picks), same plain row style. This is where fare history or the full list of airports/dates for that country can live later.
Never a booking button. If a price is missing for the tapped country: title + region + "No current fare" (17/22) + "Seen N days ago" if a past fare is known (never greyed), then the About/Facts blocks unchanged (empty state, §9).

### 6.5 Combo (open-jaw) card (render 3)
Open-jaw = fly into one city, home from another. The two cities can be in the same country (São Paulo in / Rio out) or in different countries (Buenos Aires in / Santiago out; Buenos Aires in / Colonia out). The two flights are priced. **The ground leg between the two cities is unpriced** and shown with a mode icon (bus, train or ferry) plus distance (km).
Layout (half detent, ~472):
1. Title: "Argentina + Chile" (or "São Paulo + Rio" if domestic), subtitle "Open-jaw · 2 flights" (13/18 secondary), close ×.
2. **Vertical timeline**, 36pt rows, left rail 2px rgba(235,235,245,.55):
   - Node rows (hollow 14pt white-ringed dot): city + code (17/22 600) ... date (13/18 secondary, right).
   - Flight rows (solid rail): "Flight 1" (15/20 secondary) ... price (17/22 600 right).
   - Ground row (**dotted rail**): mode icon + "Bus · 1,140 km" (15/20 secondary) ... "Unpriced" (13/18 secondary, right). Mode strings: Bus / Train / Ferry. Never a price here.
3. **Total of 2 flights** (15/20 secondary left, "Indicative · as of 2h ago" below at 12/16) with the total right at 34/40 700. The total sums the two flights only; the ground leg is explicitly excluded.
4. **Leg details ›** (blue): reveals per-leg times, airlines, durations, and (later) ground-leg duration. Hidden by default (quiet rule).
- Combos appear in the ranked list as a normal row with a second line "Open-jaw · EZE → SCL" and the combined total; tapping opens this card. A small "⇄" glyph before the name marks a combo.

**Globe framing for combos (fly-to rules):**
- *Normal case* (ground leg ≥ 72pt on screen at R_max): fly to the ground leg midpoint, choose R so the ground leg is ≥ 72pt and ≤ 60% of the visible width; origin (DC) is allowed to leave the frame. Both flight arcs rise off the top edge. Pin an edge chip "↑ Washington · IAD" (pill, 12/16) at top center; tapping it zooms out until all three points fit.
- *Render 3* uses exactly this: R=500, ground leg ≈ 90pt, DC off the top.
- *Close-pair case* (ground leg shorter than ~950 km, which at R_max=480 is under 72pt; e.g. São Paulo–Rio ≈ 430 km, Buenos Aires–Montevideo ≈ 205 km, Buenos Aires–Colonia ≈ 50 km): zoom to R_max, still draw the real dotted ground line, and enforce readability by moving *labels*, not points: city pills 24pt from their nodes with a 16pt stem, ground chip centered below the line. If the two nodes would be closer than 12pt on screen (≲150 km at R_max), merge them into one capsule node "Buenos Aires ⇄ Colonia" and show the ground chip ("Ferry · 50 km") attached to the capsule with a 10pt stem, with the dotted line drawn at a fixed 28pt schematic length and a small "not to scale" caption (11/14). Flight arcs still terminate at the capsule ends.
- Imagery gets soft beyond R≈330 on a 4096 texture at DPR 2. Accepted for v1 (render 3 shows the softness); see open questions on tile imagery.

## 7. Round map buttons and the layers popover

Recenter (flies back to origin framing and re-enables idle rotation) sits below. Layers is the top button. Both 44×44, material rgba(44,44,46,.82), 0.5px rgba(255,255,255,.12) border, white 22px SF-style glyphs. Pressed: scale .94, 80ms.

**Layers popover** (render 4): Apple Maps-style popover anchored under the layers button, right edge aligned with the button's right edge, top = button bottom + 8.
- Container 232pt wide, radius 14, rgba(44,44,46,.94), 0.5px rgba(255,255,255,.14) border, shadow 0 12px 40px rgba(0,0,0,.45). Padding 12 top, 12 sides, 14 bottom. Title "Map" 13/18 600, label.secondary, then 10pt gap.
- Two tiles side by side, 98×66, radius 10, 10pt gap: **Standard** (default) and **Satellite**. Each tile is a thumbnail of that base with the label below, 13/18 500, centered, 6pt below the tile.
- **Selected tile:** 2pt #0A84FF ring around the thumbnail and a 22pt check badge (dark circle, blue check) at its top-right. Unselected: no ring.
- States: closed (layers button default) · open (layers button tinted #0A84FF at .9) · tile pressed (scale .96, 80ms) · tile selected.
- Open: scale from .92 at the top-right corner + fade, 200ms spring (response .28, damping .9). Close: 150ms fade/scale back; tapping outside, tapping the layers button again, or picking a tile closes it. Picking the already-selected tile just closes.
- **Switching base: 250ms cross-fade** of the base texture (shader mix), with the choropleth alpha and pill hairline interpolated over the same 250ms. Camera, selection, sheet and view are unchanged. Reduced motion: 120ms cross-fade.
- **Persistence:** store `fareGlobe.baseMap = "standard" | "satellite"` in `localStorage`; default `standard`; read before first paint so the saved mode shows without a flash. If storage is unavailable, fall back to Standard for the session.
- The popover is a solid translucent fill, no backdrop blur (only the sheet blurs).

## 8. "Indicative" and price age
- Every price surface shows **Indicative** and an **as-of age** within the same view: list meta row, card under the price, combo total, legend caption. Pills are exempt individually (the legend caption covers the globe).
- Format: "as of 2h ago" (m / h / d granularity: "as of 12m ago", "as of 2h ago", "as of 3d ago"). Tapping the age text shows the absolute time ("Fetched 2:14 PM ET").
- **Old fares are never greyed, dimmed or hidden.** Age only changes the age text. Under 24h: "as of 2h ago" in label.secondary. From 24h on: a slightly muted tag "Seen N days ago" (13/18, rgba(235,235,245,.55), tabular), same size as the age text. No amber/red dots, no "Stale" label. Age never changes the price, the pill, or the choropleth color. (Answered: thresholds style the age text only.)
- **Check live:** every price has a quiet "Check live" text link beside its age line (13/18 500, #0A84FF, no underline, 44pt hit area). It is a plain text link, not a button, and not a booking CTA. It appears on the country card, combo/chain card, and each ticket-structure row; list rows show it only in the card they open.
- Never any "Book" or "Buy" button. The only outbound links are the quiet "Check live" link and the "Multi-city" link in §16.1, both plain text links.

## 9. Components and states

**Segmented control (view switcher):** default / selected (thumb #636366, shadow 0 1px 3px rgba(0,0,0,.3)) / pressed (thumb .8) / disabled (.4). Thumb slides 200ms spring (response .25, damping .9).
**Airport menu (meta row):** default "All DC airports"; filtered "IAD only". Chevron rotates 90° while the menu is open.
**Ranked list row:** default / pressed (row bg rgba(255,255,255,.08), 80ms) / deal (purple "DEAL" micro-label in the sub-line only; no row tint) / combo (⇄ glyph) / loading (skeleton: 3 lines per row, rgba(255,255,255,.08), no shimmer; or static) / no-data (grey dot, "No fare", price replaced with an em dash).
**Pills:** default / selected (blue) / deal (purple) / hidden. See §5.3.
**Country card:** loading (title shows; price and dates are skeleton bars; facts render immediately because they are static), loaded, no-fare (§6.4), error ("Couldn't refresh · showing as of 3h ago" in footnote, amber dot; last good values kept).
**Combo card:** loaded, loading (timeline skeleton), partial (one flight priced: total shows an em dash and "Needs both flights"), error.
**Empty states:** (a) filters/range yield no fares: sheet shows "No fares for these dates" (17/22 600) + "Try another range" (15/20 secondary), the globe turns entirely grey with the legend intact; (b) first load with no cache: globe visible, list skeleton, "Loading fares…" footnote.
**Loading (app start):** show the globe immediately on the 2048 texture, swap to 4096 when decoded (cross-fade 300ms); choropleth fades in after data arrives (250ms).

## 10. Interactions
- **Spin:** one-finger drag rotates; degrees per px = 180/(π·R) so the point under the finger tracks. Inertia: release velocity × friction 0.95/frame (60fps-normalized), stop below 2°/s. Latitude clamped ±75°.
- **Idle auto-rotation:** 2°/s eastward after 4s of no touch; **stops immediately on touch**, restarts 4s after release. Disabled when a card is open, sheet ≥ half with a card, reduce-motion is on, or the page is hidden.
- **Tap country:** hit-test via ID texture; selection ring + pill turn blue; **fly-to** 0.9s, cubic-bezier(.45,0,.2,1), centering the country (or the origin+country span) in the area above the sheet, then raise the sheet to the card at half detent with the sheet spring. Tap empty ocean: deselect.
- **Tap a pill:** same as tapping its country. **Tap a list row:** same, plus the row briefly pressed.
- **Pinch:** zoom R between 0.85× and R_max. Default fit R ≈ 165 at half detent; R_max = 480 CSS px (render 3 uses 500 for an exact crop; clamp at 480 in production). Double-tap = zoom in 1.6× at that point; two-finger tap = zoom out. Pinch also pans the focus point slightly toward the pinch center.
- **Long-press a country (500ms):** peek a small pill with name + price (no sheet). Optional.
- **Haptics:** the web has no reliable haptic API on iOS Safari. Motion should *feel* haptic (springs with a small overshoot at detent snap, crisp 80ms press states). If Code wants real haptics, the iOS 17.4+ hidden `<input type="checkbox" switch>` toggle trick can tick on detent snaps; treat as optional and never required.
- **Gesture arbitration:** the sheet handle and any touch starting inside the sheet belongs to the sheet; touches above it belong to the globe. A drag that starts in the globe and ends over the sheet stays with the globe.

## 11. Motion (all springs/timings)
| Event | Timing |
|---|---|
| Sheet detent change | spring response .35s, damping .85 |
| Fly-to (country or combo) | 900ms, cubic-bezier(.45,0,.2,1); sheet rises after 250ms delay on its own spring |
| Arc draw-in (stroke-dashoffset) | 450ms ease-out per arc, 40ms stagger between arcs (combo: leg 1, ground, leg 2; ground dots appear left to right over 300ms) |
| View switch (choropleth/list/pills) | cross-fade 250 / 200 / 150ms |
| **Deal pill** | **one** soft scale-in 0.92→1 + fade, 300ms ease-out, on first appearance per session. No repeat, no pulse, no glow |
| Pill appear/disappear | 150ms fade |
| Segmented thumb | spring response .25 damping .9 |
| Button press | scale .94, 80ms in / 150ms out |
| Idle rotation | linear 2°/s |
| Splash → app | splash fades to live globe over 300ms |
**prefers-reduced-motion:** no idle rotation, no inertia, fly-to becomes a 200ms cross-fade (camera jumps while content is faded), no arc draw-in (arcs fade in 150ms), sheet detents use 150ms ease-out instead of the spring, deal pill just appears.

## 12. App icon and splash
- **Icon:** 1024×1024, no text. A satellite-Earth crop (same Blue Marble shading, North Atlantic/Americas limb entering from lower-left) filling a black square; **one white arc** (2.5% of width, round caps) lifting off the globe from the DC area toward the upper right. No glow, no border. Export `apple-touch-icon` 180×180 plus 120/152/167 and a maskable 512 for the manifest. Keep the arc inside the central 80% so rounding never clips it.
- **Splash:** pure #000 with the same globe crop centered at ~55% screen width, no text, no spinner. Provide `apple-touch-startup-image` for 1290×2796, 1179×2556, 1170×2532, 1284×2778, 1125×2436, 750×1334 and 828×1792 (media-query pairs). On launch the live globe replaces the splash with a 300ms cross-fade from the same frame.

## 13. Performance limits (iPhone Safari)
- **Base textures, both modes:** Standard uses `standard-4096.jpg`, Satellite uses `bluemarble-4096.jpg`; each ≤ 4096×2048 with a 2048×1024 fallback. Only the **active** base is resident on the GPU (≈32MB at 4096). Load the other base lazily on first open of the layers popover, decode off the main thread, and release it when memory is tight (it can be re-fetched; both files are ≈1MB JPEG). Cross-fade needs both bases resident for 250ms only. No tile pyramid in v1.
- WebGL globe (WebGL 1 compatible). Texture ≤ 4096×2048 (decode off main thread via `createImageBitmap`; ≈ 32MB GPU) with a 2048×1024 fallback chosen when `devicePixelRatio·R` is small or `navigator.deviceMemory`/early frame times are poor. Choropleth and ID textures 2048×1024 (+ mipmaps off for ID).
- DPR cap 2. Canvas backing size ≤ 1.9M px. Target 60fps, drop to 30fps cap automatically if the 1s moving average of frame time > 24ms for 3s.
- ≤ ~60 draw calls (budget: sphere 1, atmosphere 1, overlay passes ≤ 3; pills/arcs/legend are DOM/SVG). Max 8 pills, 3 arcs.
- Render on demand: only when the camera moves, data changes or a transition runs; fully pause (`requestAnimationFrame` stopped) on `visibilitychange` hidden, `pagehide`, and when the sheet is full and the globe is occluded.
- **Backdrop-filter only on the sheet.** Pills, buttons and legend use solid translucent fills. No stacked blurs.
- Don't recompute pill layout per frame; compute at rotate-end (and at 10Hz during inertia).
- No layout thrash: sheet movement is `transform: translate3d`, never top/height.
- Memory: release the 4096 texture on `pagehide` if the page is being discarded; re-create on `pageshow`.
- Fonts: system SF only (no webfont download).

## 14. Data the UI reads (no data decisions made here)
Per country: id, name, cheapest price + band, departure airport, depart/return dates, fetched-at, and static facts (capital, currency, languages, population, blurb, optional extras). Per combo: two cities (+ country), two flight prices/dates, ground leg {mode: bus|train|ferry, km}, total of flights, fetched-at. The render's countries and prices are mock.

## 15. Open questions for product
1. Fare bands: fixed dollars (as drawn) or percentile-per-view? Does the Dates view re-band?
2. ~~What defines a "deal"~~ **Answered (Dec 12):** ≥ 25% below the route median, with ≥ 5 observations over ≥ 14 days (§16.7).
3. Default sort for Dates and for lists containing combos; do combos share the main ranked list?
4. Date picker limits: horizon, min/max trip length, whether one-way is in v1.
5. Ground-leg distance: straight-line or road/ferry distance? (The render labels it as a plain figure.)
6. ~~Price-age thresholds~~ **Answered (Dec 12):** age styles the age text only; old fares are never greyed or hidden (§8).
7. High-zoom softness: in **Satellite**, the Blue Marble texture gets soft beyond R≈330 (visible in `-3-combo-satellite.png`); close-pair combos (<950 km) would benefit from tile imagery. Standard is vector-baked, so it stays crisper, but its relief raster also softens at high zoom. v1 accepts this with schematic labeling. Revisit?
8. Whether the airport filter should also be a persistent chip when filtered. (The layers button contents are now decided: Standard / Satellite.)
9. United States shown neutral (origin). Any other exclusions?

---

## 16. v1 additions (Dec 12)

New elements from product, built on the existing tokens (§1–2) and principles (§0): Flighty + Apple Maps, data dense but simple, hierarchy from type rather than boxes, semantic color only, tabular figures on every number. Renders: `fare-globe-apple-5-country-additions.png`, `fare-globe-apple-6-combo-expanded.png`, `fare-globe-apple-7-visited-chain.png` (Standard base, 393×852 `3x). All prices, dates and ages in them are example placeholders.

### 16.0 New tokens
| Token | Value | Use |
|---|---|---|
| tag.fill | rgba(118,118,128,.24) | inline tags (stopover, visa) |
| tag.text | #FFFFFF, 12/16 500 | tag label |
| tag.radius / height | 6 / 22 | |
| hint.text | rgba(235,235,245,.72), 13/18 400 | positioning hint, secondary lines |
| visited.hatch | white lines at .55 opacity, 1.1px wide, 5px pitch, 45°; country fill alpha × .55 | visited overlay |
| cheapnew.outline | #FFFFFF .9 opacity, 1.4px | cheap country not yet visited |
| estimate.border | 1px rgba(235,235,245,.4), text rgba(235,235,245,.8), 11/14 600 | Estimate tag |
| deal.purple | #BF5AF2 text / #7A3FC9 fill (existing) | deal flag |

Tags are quiet: no outline except Estimate, no color except where the color means something. Never use tag fills as buttons except the Visited toggle.

### 16.1 Ticket-structure comparison (combo card, expanded detent) — render 6
- **Placement:** in the combo card, below the total block, only when the sheet is at the **full/expanded detent**. At half detent the card shows the headline structure only (see below). Section caption "Ways to book this trip" (13/18 600, label.secondary).
- **Headline row** (50pt): structure name 17/22 600 ("Round trip to BUE + bus back"), sub-line 13/18 secondary ("Cheapest · 2 tickets"), total right 22/26 700. No box, no divider.
- **Structures:** always show **all four** structures: **open-jaw estimate**, **two one-ways**, **round trip to A + ground**, **round trip to B + ground**. The cheapest becomes the headline row; the other three are the alternative rows. (Answered Q10.)
- **Alternatives:** three quiet rows, 46pt each: name 15/20 500, sub-line 13/18 secondary (route or ticket count), total right 17/22 600, and beneath the total **always** the dollar delta vs the headline ("+$84", 13/18 secondary, tabular). If an alternative is cheaper than the headline after a swap, show "−$N". Sorted by total ascending. Rows are not boxed; spacing alone separates them.
- **No data for a structure:** the row stays in place with the structure name, and on the right "No recent fare" (15/20, label.secondary) with a plain text link "Multi-city ›" (13/18 500, #0A84FF) beneath it. No delta. Never removed, so the four structures are always listed.
- **Half detent:** under the total, one line "Round trip to BUE + bus back · Cheapest" (13/18 secondary) plus "Compare ways ›" is *not* added; pulling the sheet up reveals the comparison. Keep the half detent as it is today plus the structure name in the subtitle if it differs from "Open-jaw".
- **States:** default; loading = headline shown, alternatives as three 12pt skeleton bars (static, no shimmer); a structure with no data = "No recent fare" + "Multi-city ›" (above); a structure that needs an unpriced ground leg shows the leg in its sub-line ("+ bus back") and its total excludes it, matching §6.5.
- **Tap:** tapping an alternative row swaps the timeline and globe route to that structure (cross-fade 200ms, arcs redraw 450ms); the tapped row becomes the headline and the previous headline drops into the list. No booking action.
- **Motion:** rows fade in with the detent change; no stagger beyond 30ms.

### 16.2 Layover/stopover badge — render 5
- **Placement:** on the country card, directly under the dates/price block (render 5: below "Indicative · as of 2h ago"); on a combo card, on the leg row it belongs to, after the leg label. Also allowed in a ranked-list row's sub-line.
- **Anatomy:** inline tag, height 22, radius 6, padding 0 8, tag.fill, text 12/16 500 white. Two kinds, by layover length in a third country: **8–23h = "Day stop"**, shown as "Day stop in Lisbon · 14h"; **24h or more = "Stopover"**, shown as "Stopover in Lisbon · 2 days". Layover under 8h: no badge. (Answered Q11.) No icon required; if used, a 12pt plane glyph in label.secondary.
- **States:** default; hidden when there is no qualifying layover (no placeholder); pressed tag.fill at .36.
- **Tap:** the badge is **tappable** and opens that third country's card (fly-to + card, same as tapping the country). Pressed: tag.fill at .36.
- **Motion:** none beyond the card's own fade-in (150ms).

### 16.3 Visa and best-months on the country card — render 5
Placed as two plain rows in the facts area, above "About [Country]", same 96pt label column as Capital/Currency.
- **Visa row** (24pt): label "Visa" (15/20, secondary); value is a compact tag, one of four states: **"Visa-free · 90 days"**, **"eVisa"**, **"Visa on arrival"**, **"Visa required"**. **US passport only**, from a bundled static dataset (passport-index style). Show the stay length whenever it is known, for any state (e.g. "Visa on arrival · 30 days"). (Answered Q12.) All states use the same neutral tag style (tag.fill, white text); status is carried by the words, not color, so no red/green coding. Unknown visa data: row shows "Visa" + "—" in secondary, never a guess.
- **Best-months row** (24pt): label "Best months"; a **mini 12-month strip**: 12 cells 15×6pt, radius 3, gap 3, best months rgba(255,255,255,.85), others rgba(255,255,255,.22); a letter under each (J F M A M J J A S O N D), best-month letters rgba(235,235,245,.85), others rgba(235,235,245,.62) (both ≥ 4.5:1); 10/12 500. Chosen over text because it reads at a glance without a sentence; At large Dynamic Type sizes (accessibility sizes), switch to text like **"Best: Nov–Mar"** (15/20). Source: a bundled static climate table. (Answered Q13.) The strip is neutral white, not a fare color.
- **States:** default; loading = static skeleton; missing data = row hidden (no placeholder). Visa and best months are informational; no tap action beyond an optional "More facts" expansion.
- **Accessibility:** strip has an aria-label "Best months: March to May, September to October".

### 16.4 Visited-countries overlay — renders 5 and 7
- **Marking visited:** on the country card, a **Visited toggle** in the header row, left of the close button (render 5): 30pt tall pill, fill.control, 16pt circle outline (1.5px rgba(235,235,245,.6)) + "Visited" 13/18 500. **On:** circle filled white with a dark check, label "Visited". Toggle is optimistic and stored locally (see persistence). 150ms cross-fade between states; no bounce.
- **Globe treatment:** visited countries keep their fare band color but at **55% of the normal fill alpha**, overlaid with a **fine white diagonal hatch** (token above). The band hue stays readable, the hatch reads as "been there" at a glance, and the texture is distinguishable without relying on color. No-data visited countries get the hatch over grey. Selected country keeps its 2px #0A84FF outline on top.
- **Cheap, not visited:** countries in the **cheapest 25% of today's per-country fares** (recomputed per view and date range) that are not visited get a **1.4px white outline at .9 opacity**, drawn above borders. Only when the overlay is on. (Answered Q14.)
- **Toggle:** the layers popover (§7) gains a third row under the Standard/Satellite tiles: "Visited overlay" with an iOS-style switch (51×31). Default **on** once at least one country is marked; hidden until then? No: always shown, disabled-looking only if nothing is marked. Persist `fareGlobe.visitedOverlay`.
- **Legend:** when the overlay is on, the legend adds two entries under "No fare": a hatched swatch "Visited" and an outlined swatch "Cheap, not visited" (render 7). Hidden when the overlay is off.
- **Contrast:** hatch lines are thin and semi-transparent, so pill text contrast is unaffected (pills sit on dark material). Country outlines must stay ≥ 3:1 against the fill; white at .9 over the lightest band passes on the Standard base.
- **Empty state:** overlay on, nothing visited: globe unchanged, legend shows the two entries, and the layers row shows the switch on.
- **Storage:** visited countries are **local only**, in `localStorage` (`fareGlobe.visited` = JSON array of country ids). No sync.
- **Export / import control:** a small "Visited countries" group at the bottom of the layers popover, under the "Visited overlay" switch, separated by 12pt of space. Two plain text rows, 44pt tall, 15/20 500 #0A84FF: **"Export visited…"** and **"Import visited…"**, each with a 17pt SF-style icon (square-and-arrow-up / down) in the same blue. Export shares a JSON file (`fare-globe-visited.json`, `{ "version": 1, "visited": ["PRT", ...] }`) via the Web Share API when available, else a download. Import opens the file picker (`.json`), validates, and shows a small confirmation sheet: "Import 23 countries? Merge / Replace / Cancel". Invalid file: inline footnote "Couldn't read that file" in label.secondary, nothing changed. Result confirmation: a 2s footnote "Imported 23 countries" under the rows. Rows are text links, no boxes.

### 16.5 3-city chain routes — render 7
- **Globe:** builds on the combo styles (§5.4). Flight 1 (origin → stop 1) **solid** 2px white; intermediate flights (stop 1 → 2, stop 2 → 3) **dotted** 2px white (2 on, 5 off, round caps) to distinguish them from the return; the final flight home **dashed** 2px (7 on, 6 off). Ground legs between stops use the existing **dotted surface line** (3.6px dots every 9px) and are never lifted. Dark under-stroke on all arcs.
- **Stops:** numbered discs, 18pt, fill #1C1C1E, 1.6px white ring, number 11/11 700 white, centered on the stop. Origin keeps the blue "you are here" dot. Stop labels are the existing dark pills ("Lisbon", "Rome", "Athens"), placed below the disc; where stops are close, apply the close-pair rules in §6.5 (move labels, not points).
- **Card timeline:** same rail as the combo card, with the origin as a hollow ring and stops as numbered discs matching the globe (render 7). Each stop row: city + code 17/22 600, date right 13/18 secondary. Segment rows: "Flight N" with price, or ground leg with mode icon + distance and "Unpriced". Total row: "Total of N flights" + "Indicative · as of …", total 30/36 700 (three or more stops; two-stop combos keep 34/40).
- **Order of drawing:** arcs draw in sequence, 450ms each, 40ms stagger; numbered discs pop in as their arc arrives (150ms fade). Reduced motion: all fade in 150ms.
- **Framing:** fly-to fits all stops plus origin when they fit at ≥ R 165; otherwise fit the stops and show the "↑ Washington · IAD" edge chip (§6.5).
- **Ticket comparison** (§16.1) applies to chains too; the headline names the structure.
- **Allowed in chains:** ground legs and open-jaw gaps between cities are allowed. **Maximum 3 cities in v1.** Ground legs keep the dotted surface style and "Unpriced"; an open-jaw gap with no surface segment is a thin dotted connector with no label. (Answered Q15.)

### 16.6 Positioning hint — render 5
- **Placement:** on the country card (and combo card) directly under the stopover badge or the price block; one line only.
- **Anatomy:** 14pt ground-mode icon (train/bus) in label.secondary, then 13/18 400 rgba(235,235,245,.72): "From PHL + Amtrak, save **$64**" with the savings in 600 white, tabular. No box, no color fill.
- **States:** default; **shown only if it saves at least $100 and at least 20%**, counted after the cost of the positioning leg; otherwise hidden (no placeholder); loading: hidden until computed. (Answered Q16.)
- **Tap:** expands to show the positioning breakdown (origin airport, ground leg mode + distance, fare from that airport) in the full detent. Never a booking link.
- **Card only, never in lists.** (Answered Q16.)

### 16.7 "X% below usual" deal flag
- **Rule:** hidden entirely until price history exists for that country/route. **No placeholder, no "—", no greyed version.**
- **When shown:** in the ranked-list row sub-line and on the country card under the price: "DEAL · 38% below usual" — "DEAL" in the purple micro-label style (11/14 600, #BF5AF2, +0.04em) and "38% below usual" in 13/18 secondary, tabular. The deal pill on the globe (§5.3) keeps its purple fill.
- **Motion:** appears with a single 200ms fade when data qualifies; no pulse.
- **Thresholds (answered Q17):** show only when the fare is **at least 25% below the route median**, with **at least 5 observations over at least 14 days**. Otherwise no flag, no placeholder. The flag counts as a tag for the row cap in §16.10.

### 16.8 "Estimate" tag and "Seen N days ago" — render 6
Reconciled with the existing **Indicative** and **as-of** rules (§8):
- **"Indicative"** stays on every price surface, always. It says the price is for browsing, not a quote.
- **"Estimate"** is an additional qualifier for a **derived** price. A price is derived if it is **an open-jaw ½RT sum**, **a sum of legs from different searches**, or **includes a ground-leg cost**. (Answered Q18.) Anatomy: 18pt tall outlined tag, radius 5, 1px rgba(235,235,245,.4), text 11/14 600 rgba(235,235,245,.8), placed right after the age text on the price line (render 6: "Indicative · seen 3 days ago  Estimate"). It never replaces "Indicative".
- **Age line:** "as of 2h ago" is the default wording. When the price was last observed more than a day ago, or is an estimate, use **"seen N days ago"** ("seen 3 days ago"), same footnote style, tabular. Old prices are **never greyed, dimmed or hidden**: an old price only gets the slightly muted "Seen N days ago" tag (§8). The age never changes the price or map color. (Answered Q18.)
- Estimated prices are shown in the same type size and weight as observed ones; the tag alone marks them. Do not italicize or dim the number.
- **States:** observed + fresh → "Indicative · as of 2h ago"; observed + old → "Indicative · seen 3 days ago"; derived → add the Estimate tag. Loading: age line is a skeleton bar.

### 16.9 Additions to the open questions (§15) — answered Dec 12
10. ~~Alternatives~~ **Answered:** all four structures (open-jaw estimate, two one-ways, RT to A + ground, RT to B + ground), each with its $ delta vs the headline every time; no data → "No recent fare" + multi-city link (§16.1).
11. ~~Stopover~~ **Answered:** 8–23h layover in a third country = "Day stop", 24h+ = "Stopover"; badge tappable, opens that country's card (§16.2).
12. ~~Visa~~ **Answered:** US passport, static dataset; visa-free (with days), eVisa, visa on arrival, visa required; stay length when known (§16.3).
13. ~~Best months~~ **Answered:** static climate table; large Dynamic Type → text "Best: Nov–Mar" (§16.3).
14. ~~Visited~~ **Answered:** cheapest 25% of today's per-country fares; visited local only, JSON export/import (§16.4).
15. ~~Chains~~ **Answered:** ground legs and open-jaw gaps allowed; max 3 cities (§16.5).
16. ~~Positioning~~ **Answered:** only if it saves ≥ $100 and ≥ 20% after the positioning leg; card only (§16.6).
17. ~~Deal flag~~ **Answered:** ≥ 25% below route median, ≥ 5 observations over ≥ 14 days (§16.7).
18. ~~Estimate~~ **Answered:** derived = open-jaw ½RT sum, sum of legs from different searches, or includes a ground cost; age thresholds style only and never hide a fare (§16.8).

Still open (new):
19. "Rare find" and "Unverified": what qualifies a fare for each (product/data).
20. "Check live" and "Multi-city": where each link goes, and whether they leave the app.
21. Import conflict: is Merge the default choice, and should export include anything besides country ids?

### 16.10 Tag family, "Rare find", "Unverified", and tag priority
All tags share one calm family: height 18–22pt, radius 5–6, 11–12pt text, no shadows, no fills louder than the existing tag.fill. No new loud colors.

| Tag | Look | Meaning |
|---|---|---|
| **Deal** ("38% below usual") | purple text #BF5AF2 "DEAL" micro-label + secondary text, no fill (§16.7) | price well below its route median |
| **Rare find** | 1px outline #BF5AF2 at .7, text #BF5AF2, no fill, 11/14 600 | a fare or route that rarely appears (definition: open Q19) |
| **Estimate** | 1px outline rgba(235,235,245,.4), text rgba(235,235,245,.8), 11/14 600 (§16.8) | derived price |
| **Day stop / Stopover** | tag.fill, white text 12/16 500 (§16.2) | qualifying layover |
| **Unverified** | tag.fill at .6, text rgba(235,235,245,.62), 11/14 500, neutral | fare not confirmed by a second observation (definition: open Q19) |
| **Seen N days ago** | text only, rgba(235,235,245,.55), 13/18 (§8) | old price; never greys the price |

- Purple is used only for Deal and Rare find, and only as text or a thin outline. Unverified is always neutral.
- **Priority (highest first):** Deal → Rare find → Estimate → Day stop / Stopover → Unverified. "Seen N days ago" is part of the age line, not a tag, and doesn't count toward the cap.
- **Cap:** a list row shows **at most 2 tags**, taken in priority order. Any remaining tags appear on the card, next to the price/age line, in the same priority order. Cards may show up to 3 tags; beyond that, the rest wrap to a second line.
- Tags never replace the price or change its color. Tags fade in with the row (150ms).


---

## 18. Base map v2 (Standard base; supersedes §5.0 Standard column and §5.1 imagery notes for Standard. Satellite keeps §5.1)

**Decision: Option C ("real Apple Maps globe").** Chosen by design on Dec 12 (owner delegated the pick). It is B (bathymetry + terrain relief + detail + labels) plus a soft limb, a static-light terminator, brighter ice and a crisp inner atmosphere rim with no outer glow. Renders: `map-options/final/antipode-map-v2-home.png`, `antipode-map-v2-europe-zoom.png`. Options A and B stay in `map-options/` for reference (`fare-globe-map-A-*.png`, `fare-globe-map-B-*.png`). The header in every render reads **Antipode**.

Principle: the map is the quietest layer. Fare fills are the loudest thing on it; relief, depth and labels sit under or around the fills and never fight them.

### 18.1 Assets (all in `apple/map-options/final/`; copy these)
| File | Size | Use |
|---|---|---|
| `antipode-base-4096.jpg` / `-2048.jpg` | 584 KB / 193 KB, equirect RGB | Ocean depth bands, land color, lakes, ice. No lighting baked in. |
| `antipode-relief-4096.jpg` / `-2048.jpg` | 343 KB / 82 KB, equirect **8-bit gray** | Terrain shade. 128 = flat. Decode: `k = (v/255 − 0.5) × 1.2`; ocean is 128. Upload as LUMINANCE (8 MB GPU at 4096). |
| `antipode-lines-4096.png` / `-2048.png` | 1.5 MB / 575 KB, equirect RGBA | Rivers, country borders, coastline, lake outlines, pre-colored (§18.3). |
| `labels.json` | 48 KB | 180 countries (name, label point, tier, area), 239 marine names (NE min_label), 202 capitals (point, pop). |
| `lod2/base-{x}-{y}.jpg`, `relief-…jpg`, `lines-…png` | 1.6 / 1.2 / 2.9 MB total | 8192×4096 source cut into a 4×2 grid of 2048² tiles. Load only when zoom Z ≥ 2 (see 18.7). |
| `compose.py`, `raster.mjs`, `lines.mjs`, `source/` | small | Re-bake pipeline (Chrome canvas rasterizes Natural Earth, numpy composes). Render pipeline for the mockups is in `source/`. |

Texture mapping is plain equirect: `u = (lon+180)/360`, `v = (90−lat)/180`. Sample with bilinear + mipmaps ON for base and lines (they are used at minified sizes), OFF for relief only if LUMINANCE mips are unsupported.

### 18.2 Data sources and Natural Earth scale per layer (public domain; baked offline, NOT shipped as vectors)
| Layer | Source | Scale |
|---|---|---|
| Land / coastline | world-atlas `land-10m` (Natural Earth Land) | **10m** |
| Country fills (choropleth), borders, hit-test IDs | world-atlas `countries-10m` | **10m** (borders = shared-edge mesh only; no coast doubled) |
| Lakes | ne_10m_lakes (fill into base; outlines in lines) | **10m** |
| Rivers | ne_10m_rivers_lake_centerlines, `scalerank ≤ 5` baked (≤ 3 reads at Z1) | **10m** |
| Ocean depth bands | ne_10m_bathymetry_L_0 … A_10000 (12 bands) | **10m** |
| Ice | ne_10m_glaciated_areas | **10m** |
| Terrain relief | AWS Terrain Tiles (Terrarium, z5, SRTM/GEBCO) → Gaussian + hillshade, plus 10% of Natural Earth Gray Earth relief (`GRAY_50M_SR_OB`) for fine grain | DEM z5 (~5 km/px at equator); NE relief **50m** |
| Vegetation tint | NASA Blue Marble used only as a classifier (green > red) | 4096 |
| Ocean / sea / country / capital labels | ne_10m_geography_marine_polys, ne_10m_admin_0_countries (LABEL_X/Y), ne_10m_populated_places_simple (`Admin-0 capital`; Washington, D.C. is skipped because the origin dot sits there) | **10m** |
Vectors are baked because 10m country geometry is ~3.7 MB TopoJSON plus 60 MB of bathymetry GeoJSON. None of it is parsed on device.

### 18.3 Color tokens (dark, Standard)
**Ocean depth bands** (NE bathymetry, painted shallow → deep; very subtle, one step ≈ 2 lightness points; the shelf edge at 200 m is the most visible step):
`0 m #233950`, `200 #213650`, `1000 #20334B`, `2000 #1D3047`, `3000 #1B2C42`, `4000 #19283D`, `5000 #172539`, `6000 #152235`, `7000 #131F31`, `8000 #121C2D`, `9000 #101A2A`, `10000 #0E1726`. Lakes #223850.
**Land:** neutral #5C605E; vegetated #4E6854 (blend by vegetation factor); highland tint toward #7C7A74 from 1200 m to 4500 m at 80%; ice/glaciers #B4BDC4 (Greenland, Antarctica, big glaciers).
**Relief overlay** (above the choropleth, so mountains read through the fare color): where k > 0 draw white at alpha `0.45·k`; where k < 0 draw black at alpha `0.80·|k|`; ocean has none. Vertical exaggeration baked at 2.4 (Andes, Rockies, Alps, Himalaya read at default zoom; Option B used 3.2 and looked busy).
**Choropleth:** unchanged. Fill alpha .58 (grey no-fare .34), drawn above base, below lines and relief.
**Lines (baked in `antipode-lines`; widths are at the 8192 source):** rivers rgba(130,175,235,.34), 1.6 px source ≈ 0.6–0.8 pt on screen; country borders rgba(255,255,255,.34), 0.5 pt; coastline rgba(6,12,22,.55), 0.6 pt; lake outline rgba(6,12,22,.45).
**Layer order (shader):** base → choropleth → lines → relief shade → terminator → limb → rim → labels (DOM/SVG) → pills → UI.

### 18.4 Globe lighting (Option C)
- No outer halo (the old atmosphere halo is removed on Standard). Inside edge only.
- Limb darkening: black, alpha `0.36 · (1 − nz)^2.0`, where `nz` = view-space z of the surface normal.
- Terminator: **fixed light, not clock-based**, so the home view never goes dark at night. Light `Ls = normalize(−0.62, −0.30, 0.72)`. `night = smoothstep(0.22, −0.30, n·Ls)`; overlay rgb(3,7,18) alpha `0.40·night`. It falls across the lower-right of the disc (Africa/Europe at the home pose), a soft 25-30% darkening, never more. The fare fills sit below this overlay, so the night side stays readable.
- Rim: inside edge, rgb(120,170,250), alpha `0.55 · (1 − nz)^5`, plus a 1.1 pt hairline ring rgba(150,195,255,.55) at radius R. This replaces the halo. No glow.
- Satellite mode keeps §5.1 shading and its outer halo; none of the above applies to it.

### 18.5 Label system
Labels are an SVG (or DOM) layer above the globe, projected with the same camera. Zoom factor `Z = R / 165` (home pose R = 165 pt = Z 1). Do not rasterize labels into the texture; they stay crisp and must be able to hide.

**Fonts and style** (SF Pro; the renders use Inter as a stand-in):
| Class | Font | Size | Color | Tracking |
|---|---|---|---|---|
| Ocean (e.g. "South Atlantic Ocean") | SF Pro **italic** 400 | 14 | #93B8E6 | .08em |
| Sea / gulf / bay / strait | italic 400 | 12 if NE min_label ≤ 2 else 10.5 | #93B8E6 | .04em |
| Country, tier 1 / 2 / 3 / 4 / 5 | **small caps** (`font-variant-caps: all-small-caps`), 600 / 600 / 600 / 500 / 500 | 13 / 12 / 11 / 10 / 9.5 | rgba(255,255,255,.86) | .16 / .14 / .12 / .10 / .08em |
| Capital name | 500, no small caps | 10.5 | rgba(255,255,255,.90) | 0 |
| Capital dot | circle r 2.3 | | white .95 with 1 pt rgba(0,0,0,.65) ring | |
**Halo (all labels):** stroke rgba(5,9,15,.78) (oceans/seas .62), width 2.8 pt, `paint-order: stroke fill`, round joins. No shadows, no blur. Contrast: text is judged against its halo, not the fare fill underneath: white on the halo is ≥ 15:1 and #93B8E6 on #1B2C42 is ≈ 6.8:1, both AA. Capital names sit 5.5 pt right of the dot, vertically centered. Everything is centered on its label point except capital names.

**Country tiers by area (km²):** T1 ≥ 2.0 M, T2 ≥ 500 k, T3 ≥ 120 k, T4 ≥ 25 k, T5 ≥ 3 k. Label point = Natural Earth `LABEL_X/LABEL_Y` (hand-placed). Short names: "United States", "DR Congo", "Bosnia & Herz.".

**Zoom thresholds (when a class may appear):**
| Class | Appears at |
|---|---|
| Oceans (7) | Z ≥ 1 |
| Seas by NE `min_label` | ≤ 2 → Z ≥ 1 · ≤ 5 → Z ≥ 1.8 · ≤ 6 → Z ≥ 2.8 · > 6 → Z ≥ 4 (skip the rest) |
| Countries | T1, T2 Z ≥ 1 · T3 Z ≥ 1.8 · T4 Z ≥ 2.8 · T5 Z ≥ 4 |
| Capital dots | tier ≤ 3 countries Z ≥ 1.5 · others Z ≥ 2.5 |
| Capital names | tier ≤ 3 Z ≥ 2.5 · others Z ≥ 3.2 |
| Rivers (baked) | stronger weight at Z ≥ 2 (swap to LOD tile) |
**Limb:** hide when `nz < 0.26`, fade linearly to full at `nz = 0.46` (nz of the label point).

**Collision (pills win):** the placer runs on rotate end and at the end of zoom, never per frame.
1. Obstacles first, never moved: price pills (+6 pt padding), legend, title, round buttons and island (+4), the sheet top edge (−6), the origin dot (+10), 8 pt screen edge inset.
2. Then labels in priority order, each placed only if its box (+3.5 pt, +1.5 for dots) hits nothing already placed. Priority: country `90 − 6·tier + log10(area)`, ocean 70, sea `60 − min_label`, capital name `50 + log10(pop)`, capital dot 40.
3. A country that has a price pill gets **no label at all** (the pill already names it).
4. Oceans and seas (only) may try 12 nudges before giving up: (0,−22), (0,22), (±34,0), (±34,±22), (0,±44), (±60,0) pt. Everything else is hide-only; nothing is ever moved onto a pill.
5. Max shown labels by zoom: **Z < 1.5:** 14 countries, 3 oceans, 4 seas, 0 capital names, 6 dots (≈ 27). **1.5 ≤ Z < 2.5:** 18 / 3 / 6 / 6 / 10. **Z ≥ 2.5:** 24 / 3 / 8 / 10 / 14 (≈ 59 hard cap).
Measured in the renders: home pose (Z 1, 7 pills) shows **8** labels (5 countries, 1 ocean, 2 seas); Europe at Z 3 shows **55** (24 countries, 2 oceans, 8 seas, 7 capital names, 14 dots).
**Motion:** on drag start fade labels out over 100 ms (opacity only); on rotate end re-place and fade in over 150 ms. Reduced motion: switch instantly.

### 18.6 Satellite mode interaction
Labels stay on in Satellite, same classes, thresholds, collision rules and budgets. Changes: oceans/seas use #B8D4F5 and a heavier halo rgba(0,0,0,.70); country labels unchanged (white on halo is fine over imagery). Borders stay on at rgba(255,255,255,.30) 0.5 pt (§5.0). Rivers, lake outlines, bathymetry bands, relief overlay, terminator, limb and rim from §18.4 are all OFF (the imagery already carries them); Satellite uses its own §5.1 shading. Labels crossfade with the base in the 250 ms layer swap (they do not reload).

### 18.7 Performance budget for iPhone Safari
- **GPU texture budget ≤ 80 MB at default:** base 4096×2048 RGB (≈ 33 MB as RGBA) + relief 4096×2048 LUMINANCE (8 MB) + lines at **2048×1024 RGBA** (8 MB) + choropleth 2048×1024 (8 MB) + ID 2048×1024 (8 MB) ≈ 65 MB. Lines at 4096 (33 MB) only while Z < 2 has headroom (`deviceMemory ≥ 4`) — otherwise stay at 2048.
- Download: base 584 KB + relief 343 KB + lines 575 KB + labels 48 KB ≈ **1.55 MB** for first paint, then lazily the lines 4096 (1.5 MB). LOD tiles are fetched on first zoom.
- **LOD:** when Z ≥ 2, replace base/relief/lines with the 2048² tiles (4×2 grid, 8192 source) for the tiles intersecting the viewport, max 4 tiles resident (≈ 70 MB of RGBA tiles; use the RGB path and drop the unused neighbors) and fall back to the global texture when memory is tight. At Z 3 (Europe, R 495) the 4096 global texture is ≈ 2.3× soft; the 8192 source is what the crop render uses.
- Fragment shader: one extra texture read for relief (LUMINANCE) and ≈ 20 ALU ops for terminator/limb/rim. No extra draw calls (still ≤ 3 overlay passes).
- Labels: ≤ 59 SVG groups, placed at rotate end; collision is a single sort + greedy loop over ≤ 400 candidates (< 2 ms). Candidates are pre-filtered by zoom and `nz` first.
- **Auto-fallback ladder (never re-upgrade within a session):** (1) FPS moving average < 50 for 2 s: drop the relief overlay and the terminator (keep limb + rim). (2) Still < 50 after another 2 s: lines to 2048, capital dots off, label budget halved. (3) < 40: base to the 2048 set and stop LOD. **Cold-start low-power** (iOS Low Power Mode via a ≤ 30 fps rAF measurement, `deviceMemory ≤ 3`, or `prefers-reduced-data`): start at step (2) with the 2048 set, no relief, no terminator.
- Relief and bathymetry are baked, so "dropping bathymetry" means loading the Option A-style base (`map-options/A-base-2048.jpg`, 155 KB, flat ocean) instead of the depth-banded one. Treat it as the last-resort base.
- Release the 4096/LOD textures on `pagehide` and re-create on `pageshow`, as in §13.

### 18.8 Why C (and what the others cost)
| Option | Look | Cost vs today (50m, flat) |
|---|---|---|
| A. Detail + labels | Same flat base; crisp 10m coast and borders, lakes, faint rivers, labels. Clean but flat. | Base 462 KB (4096). No extra texture. ≈ 59 label cap. |
| B. + depth + relief | A plus subtle stepped bathymetry and visible mountains under the fills. Reads as a real map. | + relief 8 MB GPU, 1 extra texel read. Base 258 KB, shade 343 KB. |
| **C. Real Apple Maps globe** | B plus limb, terminator, brighter ice, crisp rim, no halo. Reads as a sphere, not a disc. | Same textures as B; ≈ 20 extra ALU ops. |
Recommended and specified: **C.** Everything above is C unless a fallback step says otherwise.
