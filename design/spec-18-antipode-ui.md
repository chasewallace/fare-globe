# Antipode: spec 18 (antipode UI: km to go, pin, two-ticket fares, Ladder, no-fare card, check buttons, provenance, stale outline, pinned Rare find)

**This file supersedes spec.md and spec-17-antipode.md wherever they conflict.** Neither is edited by this change. Everything not mentioned here stays as written there. Renders (393×852 @3x, Standard base, Inter standing in for SF Pro, all prices and ages are mock):
- `antipode-ui/antipode-a-stitched-card.png`: pin, two-ticket route via a hub, stale outline (India), fare card with km to go, provenance, check buttons
- `antipode-ui/antipode-b-ladder.png`: the Antipode Ladder at full detent
- `antipode-ui/antipode-c-perth-nofare.png`: Perth, no fare seen yet
- `antipode-ui/antipode-d-home-edge-chip.png`: home with km-to-go rows, far-side edge chip, pinned Rare find row, stale legend row, Ladder entry row
Render source: `antipode-ui/states-ui.mjs` (run `antipode-ui/make.sh`; `check.mjs` = pixel contrast + text overlap check, 0 failures on all four). Layout numbers below are the ones in the renders.

**Principles (unchanged):** near-black, SF Pro with tabular figures on every number, hierarchy from type and weight, few boxes, color only where it means something. Antipode's own symbol is the **hollow white ring** (the icon's antipode ring); blue #0A84FF is "you / origin".

## 18.0 What this overrides (read first)
| Earlier spec | Change |
|---|---|
| spec.md §3, full detent | Full detent top is now **y = 108** (safe-top 59 + 49), not 67, so the "Antipode" wordmark stays visible above every full sheet. Round buttons fade out (150ms) at full detent. |
| spec.md §5.2 legend | Adds a dashed-swatch row, "Fare over 7 days old" (18.8). Legend text gets a soft text-shadow and a radial vignette (18.8) |
| spec.md §5.4 combos | Adds the stitched two-ticket route style (18.3) |
| spec.md §6.2 list rows | Right column is no longer a fixed 78pt: price over a km-to-go line (18.1). Adds the pinned Rare find row (18.9) and the Ladder entry row (18.4.1) |
| spec.md §6.4 and §9 "No current fare" | Replaced for a destination with no fare of any kind by the no-fare card (18.5). Copy is "No fare seen yet" |
| spec.md §8 "Indicative · as of" on cards, and its "Check live" quiet text link | Cards use the provenance line (18.7) plus the check buttons (18.6). The word "Indicative" stays on every price surface (18.7). §8's "Seen N days ago" style for fares 24h+ stays (it is the first element of provenance). |
| spec.md §16.10 tag table: the **Rare find** row and the **neutral second row of that pair** | Both deleted. Replaced by one flag, 18.9. Tag order is now in 18.9 |
| spec.md §16.9 / Q19 and spec-17 §17.5 "Rare find and Unverified" (all of it: definition, priority change, the two card detail lines, the "Seen 2 times in 30 days · … " lines that end in a check-time clause) | Deleted. The flag has no check-time clause and no second state. Keep "Seen 2 times in 30 days · 31% under usual" as the flag's detail line, nothing after it |
| spec-17 §17.5 "Check live and Multi-city" (Google Flights for Check live) | **Check live = Aviasales** (primary), **Compare = Google Flights** (secondary). Both carry the external-link glyph. Multi-city keeps its §16.1 place and glyph |
| spec-17 §17.5 closing note on glyph sizing | Superseded by 18.6 (glyph 10pt in buttons) |
| spec-17 §17.1 "never put Antipode in cards" | unchanged. The wordmark stays the label in the header |

**Banned word:** never use "verified" (or "unverified") in UI copy, accessibility labels, code identifiers, analytics names or comments. Add a CI grep for `verif` over src and copy that fails the build. Say "check live" instead.

## 18.1 Km to go
- **Value:** great-circle distance from the destination (city point of the fare) to the antipode, 6,371 km sphere, rounded to whole km, thousands separator. Antipode constant `[103.0°E, 38.9°S]` (lon, lat). Start (Washington) is 20,012 km.
- **Copy:** "3,566 km to go". Under 100 km: "62 km to go". Exactly the antipode: "At your antipode". No miles toggle in v1.
- **List rows, ladder rows, "Closest priced" rows:** a second line in the **right column**, under the price. 12/16, 400, rgba(235,235,245,.62) (6.3:1), tabular, right-aligned, no wrap. Price stays 20/24 600 (band dot to its left, 10pt gap). Left column unchanged (name 17/22 600 over sub-line 13/18). Row height stays 56. Right column is auto width (min 78).
- **Cards (fare card, combo card, chain card):** a dedicated line **under the title block**, 20pt left, top = title block bottom + 8, height 18: "3,566 km to go" in 13/18 500 secondary, then the **progress cue**.
- **Progress cue (cards only, never in rows):** a hairline track 72×2, radius 1, 10pt after the text, track rgba(235,235,245,.2); fill rgba(255,255,255,.72) from the left = **1 − km/20,012**; at the right end a **8pt hollow ring** (1.5px white stroke, #1c1c1e fill, centered on the end, 3pt overhang) = the antipode. No animation except a 400ms ease-out fill from 0 when the card opens (none under reduced motion). Hidden from VoiceOver; the text carries the meaning.
- **Tap:** the line is not interactive. (The pin is; see 18.2.)
- **a11y:** the row/card announces "3,566 kilometers to go".

## 18.2 Antipode pin and edge chip
**Pin** (CSS overlay, one element, repositioned each frame with the same camera as the arcs; never baked into the textures):
| Part | Value |
|---|---|
| Size | 18×18 CSS px, centered on the projected point (`margin:-9px 0 0 -9px`) |
| Ring | `border: 2.5px solid #fff; border-radius: 50%` (same hollow ring as the icon) |
| Fill | rgba(8,14,24,.55) so the ring reads hollow but the ocean is dimmed 55% behind it |
| Contrast edge | `box-shadow: 0 0 0 1px rgba(0,0,0,.5), inset 0 0 0 1px rgba(0,0,0,.35)` (no glow, no halo, no pulse) |
| z-order | above arcs, below pills and the sheet |
| Visibility | show while the point is on the near side: `z = cosφ'·cosλ' > 0.05` in the view-rotated frame. Opacity `clamp((z − 0.05)/0.15, 0, 1)` so it fades over the last ~9° before the limb. No foreshortening: the ring stays round |
| Hit area | 44×44 invisible |
| Tap | fly to the pin (0.9s, the standard fly-to), R → 260, and open the **Ladder** at half detent (18.4). Tapping again while the Ladder is open does nothing |
| Press state | ring scale .92, 80ms |
| a11y label | "Your antipode, 38.9 degrees south, 103.0 degrees east. Opens the Antipode Ladder." |
**Label** "Your antipode": a standard pill (material.pill, 24pt, radius 12, 12/16 500 white, 0.5px hairline, no dot), placed 14pt to the right of the pin and 12pt up (flip to the left if it would pass 8pt from the screen edge, as in render c). **Shown when** R ≥ 220 (close zoom) **or** a fare card, the no-fare card or the Ladder is open (render a, c). Hidden at default zoom on the home globe so the home stays quiet. Pills of fares win collisions; if the label collides it drops to the pin's other side, then hides. Fade 150ms.
**Edge chip** (pin on the far side, i.e. not shown): "Antipode" with the ring glyph (11pt) and a **direction arrow** that rotates toward the pin.
- Direction: take the pin's view-frame (x, y) (valid even when z < 0); screen angle θ = atan2(−y, x). Chip center = globe center + (R − 6)·(cosθ, sinθ), then clamped to the safe rectangle (8pt margin from the screen sides, below the top scrim, 8pt above the sheet top) and nudged along the limb to clear the round buttons (x > 333, y 63–159) and the title/legend block (x < 190, y < 215).
- Chip: height 28, padding 0 10 0 8, radius 14, material.pill, 12/16 500, inner hairline .5px rgba(255,255,255,.18). Contents: ring 11pt · "Antipode" · arrow 12pt (stroke 1.8, rotated θ).
- Shown when the pin is hidden (z ≤ 0.05) and no sheet card is open; hidden when a card is open. Fade 150ms, re-evaluated on rotate end and once per frame while dragging only for position.
- **Tap:** fly to the pin (same as the pin tap, no sheet change). Chip a11y: "Antipode is behind the globe, toward the lower right. Double tap to turn the globe."
- Render: `antipode-d-home-edge-chip.png`.

## 18.3 Stitched two-ticket fares
A **stitched** fare is two separate tickets joined at a hub the traveler connects themselves (for example IAD ⇄ DXB, then DXB ⇄ DPS). It is a derived price (the Estimate tag rules of §16.8 apply). It shows wherever a fare shows.
- **Price:** the card's hero price is the **total** (34/40 700, right). Directly under it, the **sum expression** "$1,144 + $288" in 13/18 400 secondary, right-aligned, tabular, same line height as the band label it replaces. Rows and ladder rows show only the total.
- **Chip "2 separate tickets"** (card) / **"2 tickets"** (rows, ladder): neutral tag family. Card: height 22, radius 6, 12/16 500 white, tag.fill rgba(118,118,128,.24), padding 0 8, under "Total · indicative". Rows: height 18, radius 5, 11/14 500, padding 0 6, 8pt after the sub-line text. Not tappable. a11y: "Two separate tickets. Booked separately; no protection if the first one is delayed." (copy for VoiceOver only).
- **Card anatomy (half detent, sheet top 364, height 488), sheet-relative y:** title 22 (28/34 700 "Bali", sub 13/18 "Indonesia · Round trip · Mar 6–20") · km line 82 (18.1) · timeline from 108: **node row 30** (14pt ring node, 17/22 600 "Washington · IAD", date right 13/18 secondary) → **ticket row 66** (solid rail 2px rgba(235,235,245,.55); left: codes "IAD ⇄ DXB" 15/20 600 over the provenance line, 13/18; right: ticket price 20/24 600 over the **Check live** button) → **hub node row 30** ("Dubai · DXB", right "Hub" 13/18 secondary) → ticket row → destination node row → **total row** at 340 (left "Total · indicative" 15/20 secondary and the chip; right total 34/40 700 and the sum expression) → **Compare** button at 410, 44pt.
- **One check button per ticket:** each ticket row has its own **Check live ↗** (compact primary, 18.6) that opens Aviasales for that ticket only (its route, dates, one-way or round trip). **Compare ↗** (full-width secondary) opens a menu with one row per ticket ("Ticket 1 · IAD ⇄ DXB", "Ticket 2 · DXB ⇄ DPS"), each opening Google Flights for that ticket. The two tickets are never combined into one multi-city search (it would price a single ticket).
- **Globe route:** two arcs meeting at the hub. Both arcs are solid 2px #fff with the 4.2px rgba(0,0,0,.45) under-stroke, lifted arcs as §5.4 (lift 0.12·d·sin(πt) for ticket 1, 0.16 for ticket 2; screen bulge −0.05·chord and +0.05·chord). **Hub dot** 12pt white with a 2pt rgba(0,0,0,.55) ring (the node style of §5.4), **hub label** pill "Dubai · hub" (24pt, 12/16 500) placed 30pt right and 36pt below the dot, clear of both arcs. **Destination** dot same style plus the selected pill ("Bali $1,432", blue, 28pt) offset 34pt left, 28pt below. **Ticket numerals:** a 16pt white disc with black 10/16 600 "1" or "2" centered on each arc (at 60% and 72% of the visible run) tie the arcs to the rows. The origin is usually behind the globe: pin an edge chip "↖ Washington" (pill 24pt, same rules as the combo origin chip in §6.5, text without the code to stay short) on the limb in the direction of the origin.
- **Camera:** the combo fly-to rules of §6.5 with the hub included in the fit; render a uses R 134, centered on the Indian Ocean so hub, destination and pin are all visible above the sheet.
- **Map dimming while open:** others at .34 (existing), hub country and destination country at .62. Their stale outline (18.8) still draws.
- **States:** loaded; **partial** (one ticket priced: total "—", hub row shows "Needs both tickets", one Check live enabled); **loading** (skeleton bars in the two ticket rows); **error** (footnote "Couldn't refresh · showing as of 3h ago", last values kept).

## 18.4 The Antipode Ladder  (**first cut if time is short; ship everything else first**)
A staircase of the cheapest fare for each step closer to the antipode. It is a calm ranked list on a timeline rail, not a chart.
- **Rungs:** the Pareto frontier of priced destinations: sort by price ascending; a destination is a rung only if it is **closer (smaller km to go) than every cheaper rung**. Row 1 is therefore the cheapest fare anywhere and the last row is the closest priced destination. RT and OW fares are compared as seen (no conversion); each row says which it is.
- **Row count:** show up to **7** by default (render b shows "7 of 14 steps"): always the first and last, every "2 tickets" rung, then fill by the largest km jumps. The "7 of 14 steps ⌄" menu (same style as the airport menu) switches to "All 14 steps" and the list scrolls. Hidden when the frontier has fewer than 3 rungs: show the empty note "Not enough fares yet to build a ladder" (15/20 secondary).
### 18.4.1 Entry points
(1) A 44pt row under the home meta row: ring glyph (16pt, 2px white) · "Antipode Ladder" 17/22 600 · right "Closest priced · 3,168 km" 13/18 secondary and a chevron. (2) Tapping the pin (18.2). (3) The "See the Ladder ›" link on the no-fare card (18.5). All open the Ladder at **half** detent; dragging up goes to full (top 108).
### 18.4.2 Layout (full detent, render b; sheet-relative to top 108)
1. Title row 22: "Antipode Ladder" 28/34 700 -0.01em; sub 13/18 secondary "The cheapest fare for each step closer"; close button 30pt.
2. Meta row 80 (24pt): left "7 of 14 steps ⌄" (15/20 600); right "Indicative · as of 2h ago" 13/18 secondary.
3. List from y = 114 (page y 222):
   - **Start row** (32): 11pt blue dot (#0A84FF, 2px white ring), "Washington" 15/20 500 rgba(235,235,245,.82), right "20,012 km to go" 13/18 secondary.
   - **Rung rows** (56): rail node at x 26: **10pt dot in the fare band color** with a 3pt #1c1c1e gap ring (semantic color only). Content from x 56: name 17/22 600; sub-line 13/18 secondary "IAD · RT · Mar" (airport · RT or OW · month), then chips: "2 tickets" (neutral) and, if flagged, the Rare find flag (18.9, short form). Right column: price 20/24 600 over "N km to go" 12/16.
   - **Step rows** (20) between rungs: 12/16 400 secondary at x 56: "+$399 · 3,885 km closer" (price rise · km gained to the next rung). This is the staircase: every step costs this much for this much closer. No other chart.
   - **End row** (40): 16pt hollow ring node (2.5px white) · "Your antipode" 15/20 600 · right "38.9°S 103.0°E" 13/18 secondary.
   - **Rail:** 1.5px rgba(235,235,245,.28) from the start dot to the end ring.
4. **Cheapest and closest:** two micro-labels in the first part of the sub-line, same pattern as DEAL: **CHEAPEST** (row 1) 11/14 600 +0.04em #30D158 (8.6:1) and **CLOSEST** (last row) same style in #FFF, each followed by " · ". A row can carry only one of them.
5. Bottom 34pt is the home-indicator inset; content may scroll under it.
- **Row tap:** same as tapping that destination (fly-to the destination, sheet to its fare card; the Ladder stays one back-step away: the card's close button returns to the Ladder if it was opened from there). **Two-ticket rows** open the stitched card (18.3) and draw the route.
- **Pressed:** row bg rgba(255,255,255,.08), 80ms. Rail and dots never animate.
- **Globe while open:** at full detent the globe is a dimmed sliver behind the sheet, no pills. At half detent the globe shows the pin with its label and the arc of the selected rung only (none selected: none).
- **Motion:** rows fade+rise 6pt, 180ms, 30ms stagger, once on open; none under reduced motion.
- **Empty/loading:** skeleton rows (3 lines, rgba(255,255,255,.08), static).

## 18.5 No-fare destination card (render c)
For a destination with **no fare of any kind seen** (direct or stitched). A priced stitched fare is a fare, so the card in 18.3 is used instead.
1. Title "Perth" 28/34 700; sub 13/18 secondary "Australia · 1,408 km from the antipode" (distance from the antipode, not "to go": this is a place, not a trip). Close 30pt.
2. **Status line** at 82: 8pt grey dot (fare.none #8E8E93) · "No fare seen yet" 17/22 600 white.
3. **Explanation** at 110, 15/20 secondary, max 2 lines: "Nothing from DCA, IAD or BWI has turned up for Perth." If a past fare is known, replace with "Last seen $2,140 · 41 days ago" (never greyed, §8).
4. **Closest priced** caption at 170: 13/18 600 secondary. Then up to **3 rows** (56), the priced destinations nearest to the antipode, ascending by km to go. They are normal rows (18.1): name, "IAD · OW · Jan" sub-line, "2 tickets" chip where it applies, right: band dot, price, km to go. Tap = open that destination.
5. **See the Ladder ›** at 376 (blue 15/20 500, chevron 80%).
- **No** Check live, Compare or "Indicative" line (there is no price). No facts block above the fold; the country's About/Facts sit under "More facts ›" as in §6.4, collapsed.
- **Globe (render c):** camera centered between the city and the pin, R 290; the city has a white 5pt node, the selected pill reads grey-dot "Perth · No fare" (blue pill per §5.3 but with the grey dot), and the pin carries its label (left of the pin here). A **dotted measure line** from the city to the pin (round dots 2px, one per 8px, 3.6px black .5 under-dot, same grammar as the ground leg) with a small pill "1,408 km" at its midpoint offset 38pt right and 8pt down. Countries stay at the normal card alpha .52; nothing is dimmed.
- **a11y:** "Perth. No fare seen yet. 1,408 kilometers from your antipode."

## 18.6 Check buttons (replaces "Check live" text links; spec-17's Google Flights wording is gone)
| Button | Opens | Look |
|---|---|---|
| **Check live ↗** (primary) | Aviasales search for that exact route and dates (one-way if the fare is one-way). One per ticket | fill #0A66E8 (white text 5.15:1), text #FFF |
| **Compare ↗** (secondary) | Google Flights for the same route and dates. For a two-ticket fare, a menu with one row per ticket | fill rgba(118,118,128,.24), text #FFF (13:1) |
- **Sizes:** *compact* (in ticket rows): height 28, padding 0 11, radius 14, 13/18 600, glyph 10pt, 5pt gap; hit area padded to 44 high. *Full* (single-ticket cards): height 44, radius 12, 17/22 600 (secondary 500). A single-ticket card shows **[Check live ↗][Compare ↗]** side by side, 8pt gap, equal widths, 20pt page margins, 12pt below the last content row. A stitched card shows a compact Check live in each ticket row and one full-width **Compare ↗** at the bottom (render a).
- **Glyph:** "arrow.up.right" style, 10pt (12pt in full buttons), stroke 1.7, round caps, `currentColor`, 5pt after the label. Label text is plain ("Check live", "Compare"); the glyph is an icon.
- **States:** default / pressed (opacity .75, scale .98, 80ms) / disabled (opacity .4, only when the fare has no route/date to search) / external-open (no spinner; the app hands off).
- **Behavior:** `target="_blank" rel="noopener"`. In a standalone iPhone app iOS may show an in-app Safari sheet; accept either. Never "Book", "Buy" or a price on the button. URL shapes are Code's call (see spec-17 §17.5 open items; Aviasales needs the same report-back).
- **a11y:** "Check live, opens Aviasales" / "Compare, opens Google Flights".
- Where they appear: fare card, combo/chain card (per ticket), each row of "Ways to book this trip" (§16.1) as **Check live** compact only. Not in list rows or the Ladder rows.

## 18.7 Provenance line
- **Format:** `age · market · seller · trip`, e.g. "2h ago · US · Kiwi · RT". 13/18 400, rgba(235,235,245,.62) (6.3:1), tabular, `·` with normal spaces, one line, no wrap.
- **Fields:** age (m/h/d: "12m ago", "2h ago", "3d ago"); market = the two-letter search market the price was seen in; seller = the agency or airline that offered it (short name; ellipsize the seller first, max ~14 characters, then drop nothing else); trip = **RT** or **OW**. No other fields.
- **Old prices:** from 24h on, the whole line drops to rgba(235,235,245,.55) (5.3:1) and the age reads "3d ago". Never dimmed beyond that, never hidden (§8).
- **Placement:** directly under the thing it describes: one per priced ticket (under the codes in a ticket row), and under the price block on a single-ticket card. It replaces the "Indicative · as of 2h ago" line on cards. **"Indicative" stays**: the card's total label reads "Total · indicative" and list meta rows keep "Indicative · as of 2h ago". Ladder meta keeps it too.
- **Tap:** the line opens a small popover (material.pill, 15/20): "Seen 2:14 PM ET · Market: United States · Seller: Kiwi.com · Round trip". Tapping elsewhere closes it. a11y: "Seen 2 hours ago, United States market, Kiwi, round trip."
- Not on list rows, Ladder rows, or pills.

## 18.8 Stale fares on the globe (older than 7 days)
- **Rule:** a country whose fare is **older than 7 days** keeps its **full** band color and alpha (§1 choropleth alpha values; no dimming, no desaturation) and gets a thin dashed outline. Age never changes the pill or the price text (§8).
- **Outline:** two strokes along the country border, on top of the choropleth, under arcs and pills: (1) separation stroke **#000 at .35, 2.6px**; (2) **#EBEBF5 at .90, 1.5px, dash 5 3, butt caps, round joins**. Dashed on purpose: the selected state is a **solid 2px #0A84FF**; the "cheap, not visited" overlay is a **solid 1.4px white .9**; a dash is the only pattern that is neither. At 3x the dash reads at default globe zoom and does not merge with the 0.5px white borders because of the dark separation stroke.
- **Stacking:** if the country is also selected, the blue solid outline replaces it. If also visited: hatch (§16.4) stays, outline draws on top. If also cheap-not-visited: both can apply only when the fare is stale and cheap; draw the solid white outline and skip the dash.
- **Legend:** one more row under "No fare" (4pt gap): 10×6 dashed-border swatch (1px dashed #EBEBF5, radius 2) · "Fare over 7 days old" in the legend text style. Shown with the home legend only.
- **Legend legibility (fix):** legend text becomes rgba(235,235,245,.82) with `text-shadow: 0 0 3px rgba(0,0,0,.95), 0 0 8px rgba(0,0,0,.8)`, over a soft vignette `radial-gradient(closest-side at 50% 50%, rgba(0,0,0,.62) 0, rgba(0,0,0,.5) 45%, rgba(0,0,0,0) 100%)` that extends 24pt left, 40 right, 14 up, 12 down. No visible box edge. Needed because the legend sits over bright Canada/Greenland (measured contrast otherwise 2.1:1).
- **Render:** India in render a (and Brazil in render d). Cost: one extra stroke path per stale country in the baked overlay texture; no extra draw call (draw into the same RGBA overlay at bake time, 1.5px at 2048 wide equivalent = 3px at the texture).

## 18.9 Rare find flag and the pinned row (replaces Rare find / Unverified)
- **Trigger (product owns thresholds):** the first two conditions of Q19: **3 or fewer sightings in 30 days** and **at least 20% under the country's typical cheapest**. No extra gate and no second state. A fare either carries the flag or it doesn't.
- **Flag look (calm tag family):** height 18 (card: 22), radius 5 (6), `box-shadow: inset 0 0 0 1px rgba(191,90,242,.7)`, text **#BF5AF2** 11/14 600 (4.9:1), no fill, padding 0 6 (0 8).
- **Copy:** on the **pinned row and the card** the text is **"Rare find · check live"**. On any other row or ladder row it is the short form **"Rare find"** (the card carries the full text). Never "error fare", "glitch", "too good to be true", and never any wording about checking status.
- **Card detail line** (under the provenance line, 13/18 secondary, tabular): "Seen 2 times in 30 days · 31% under usual". One sighting: "Seen once in 30 days".
- **Tag order (replaces §16.10 priority):** Deal → Rare find → Estimate → 2 tickets → Day stop / Stopover. Rows: **at most 2 tags**, **the "2 tickets" chip always shown if it applies** and counts toward the 2. Cards up to 3 tags then wrap.
- **Pinned row (Anywhere view only)** (render d):
  - Appears **above the price-ranked list** when at least one rare find exists; **one row only**, the rarest (highest % under typical; ties: cheaper). Not shown in Country or Dates views.
  - Same anatomy as a list row (56pt: name 17/22 600 over the sub-line; right column band dot + price over km to go) with **no rank numeral** (22pt blank so names align with the list). Sub-line: the **full flag "Rare find · check live"** (8pt gap) then "IAD · Mar".
  - **Set apart:** 12pt gap below, then a **hairline** (0.5pt rgba(255,255,255,.14), starting at x 20, running to the screen edge) then the list. No box, no tint.
  - **The pinned fare is not repeated below.** The ranked list stays sorted by price over everything else and its rank numerals start at 1 (design call; if Ideas wants it repeated at its true rank, drop it from the pinned row's exclusion and nothing else changes).
  - **Tap:** same as tapping the country/destination. **Pressed:** rgba(255,255,255,.08).
  - Fades in with the list (150ms). If the flag no longer applies after a refresh, the row is removed with a 150ms fade and the list moves up (no animation of the list itself).
  - a11y: "Rare find, check live. Lisbon, 412 dollars, 14,277 kilometers to go."

## 18.10 Tokens added or changed
| Token | Value |
|---|---|
| ring.antipode | 18pt, 2.5px #FFF border, fill rgba(8,14,24,.55), 1px rgba(0,0,0,.5) outer edge |
| km.row | 12/16 400 rgba(235,235,245,.62) |
| km.card | 13/18 500 rgba(235,235,245,.62) |
| progress.track | 72×2, rgba(235,235,245,.2); fill rgba(255,255,255,.72); end ring 8pt 1.5px #FFF |
| button.primary | #0A66E8, #FFF text, compact 28 / full 44 |
| button.secondary | rgba(118,118,128,.24), #FFF text |
| chip.tickets | tag.fill, #FFF 11/14 500 (row, h18) or 12/16 500 (card, h22) |
| flag.rare | outline 1px rgba(191,90,242,.7), #BF5AF2 11/14 600 |
| prov | 13/18 400 .62 (.55 from 24h) |
| stale.outline | 1.5px #EBEBF5 .9 dashed 5 3 over 2.6px #000 .35 |
| sheet.fullTop | 108 |
| micro.cheapest / closest | 11/14 600 +0.04em, #30D158 / #FFF |

**Contrast (AA):** measured with the render check: every text node in renders a to d clears 4.5:1 (large text 3:1) at its 5th-percentile background. Token ratios on the sheet (≈ #1A1A1D): white 17.4, secondary .62 = 6.3, muted .55 = 5.3, link #0A84FF 4.8, purple #BF5AF2 4.9, green #30D158 8.6, white on #0A66E8 5.15, white on tag.fill 13.1. **Rank/tertiary .50 (4.6) is for decorative numerals only; never put information in it.**

## 18.11 Performance and motion
- Pin, label, edge chip, hub label, ticket numerals: 5 absolutely positioned elements, transform-only updates (`translate3d`), no layout reads per frame. Pill/label collision runs on rotate end only.
- The stitched route is two SVG/Canvas paths (≤ 3 paths total with the pin overlay); no change to the globe shader or texture budget (§13).
- Stale outline is baked with the choropleth overlay; rebuilding it is a data-change event, not per frame.
- Sheet and fly-to motion are unchanged (§11). New motion: pin tap press 80ms; Ladder rows 180ms stagger; progress fill 400ms. All off under reduced motion.

## 18.12 Checklist for Code
1. km-to-go helper (haversine to `[103.0, -38.9]`), right-column line in rows, card line + progress cue (18.1).
2. CSS pin overlay, label rule, far-side edge chip with direction clamp (18.2).
3. Stitched fare data shape (two tickets + hub), card, two-arc route with numerals, per-ticket Check live, Compare menu (18.3).
4. Ladder: Pareto frontier, entry row, view, step rows (18.4). Cut this first if time runs out; the pin and entry points must not point at it if it is cut (hide the entry row; pin tap just flies).
5. No-fare card and "Closest priced" rows (18.5).
6. Aviasales Check live + Google Flights Compare buttons, both external-glyph (18.6). Report the Aviasales URL shape back to Ideas.
7. Provenance line on every price (18.7).
8. Stale dashed outline + legend row + legend legibility fix (18.8).
9. Rare find flag, pinned row, delete the old Rare find / second-tag code and copy, add the CI grep for `verif` (18.9, 18.0).
10. Full-detent top 108 and button fade (18.0).
