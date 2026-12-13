# Antipode: spec 19 (trip builder: sentence input, chips, results, flex grid, saved trips)

**Reference-only addition. Nothing in spec.md, spec-17-antipode.md or spec-18-antipode-ui.md is edited.** This file adds to them and wins only where it says so (19.0). Duet has the final say on build calls. Style is unchanged: near-black, SF Pro (Inter in renders), tabular figures everywhere, hierarchy from type and weight, few boxes. Blue #0A84FF is selection, you and actions; purple #BF5AF2 is deal and rare find; green and orange appear only as a price going down or up. Never use the words "verified" or "unverified" in copy, labels or code (spec-18 §18.0 CI grep applies).

Renders (393×852 @3x, Standard base, Inter standing in, every price is **mock** and labeled "Mock data"). Source and pipeline: trip-builder/states-tb.mjs, run trip-builder/make.sh; trip-builder/check.mjs = pixel contrast plus text overlap, 0 failures on all five.
- trip-builder/tb-a-input.png: sentence typed, parsed chips, keyboard up
- trip-builder/tb-b-results.png: results sheet, chained arcs, why line, savings note, alternatives
- trip-builder/tb-c-saved.png: saved trips with sparklines
- trip-builder/tb-d-flex-grid.png: flex-date grid in a half sheet
- trip-builder/tb-e-edit-chip.png: editing a chip (date wheel, ± stepper), plus the ambiguous chip

**The model (from the builder):** a trip is an ordered list of **anchors** (an airport group plus a date ± flex days) and **free segments** (a region plus N days). It always starts from and ends at **Home = DC** (DCA, IAD, BWI). Three chip types, three looks:
| Type | Look | Why |
|---|---|---|
| Anchor | filled rounded rect (rgba(118,118,128,.24)), solid white ring node on the rail | fixed point in time |
| Free segment | **dashed** outline (1.2px dashed rgba(235,235,245,.4)), no fill, **dashed** ring node | open, the search decides |
| Home | quiet fill (rgba(118,118,128,.14)), solid white filled node, no chevron | fixed, cannot be removed or reordered |

## 19.0 What this reuses or overrides
| From | What |
|---|---|
| spec-18 §18.3 timeline | Node rows, ticket rows, rail, per-ticket **Check live ↗** (Aviasales) and a **Compare ↗** (Google Flights). Reused for the results legs (19.3) |
| spec-18 §18.7 | Provenance line "age · market · seller · RT/OW" under every priced leg |
| spec-18 §18.9 | Tag family and order. Adds the **Estimate · check live** tag (19.3.5). Purple stays deal / rare find; it is also reused for "Below $1,500" (price under the alert threshold, 19.4) |
| spec-18 §18.0 | Full detent top is **108**. The Trips list and the New trip sheet use it. Results use a custom Standard detent (19.3) |
| spec.md §11 motion | Sheet and fly-to motion unchanged. New motion in 19.5 |

**Entry point:** a 44pt row on home under the Ladder entry row (spec-18 §18.4.1): plus glyph in a 16pt hairline ring, "Plan a trip" 17/22 600, right "Trips · 4" 13/18 secondary and a chevron. Tap = Trips list (19.4), whose **+ New trip** button opens the builder (19.1). If no saved trips exist the row opens the builder directly.

## 19.1 Builder input (renders a, e)
**Sheet:** "New trip", keyboard detent top **108**, bottom runs under the keyboard. Title 28/34 700 -0.01em, sub 13/18 secondary "Starts and ends in DC · DCA, IAD, BWI", close 30pt.
**Order, top to bottom: parsed chips, composer, keyboard.** Everything the thumb needs (composer, Search, keyboard) is in the bottom third; chips sit just above and are tappable without moving the hand much.
**Rail:** x 26, 1.5px rgba(235,235,245,.28). Top node = origin: 12pt #0A84FF dot, 2px white ring (blue = you). Chip nodes 14pt, 2px ring, #000 fill. Chip list starts at sheet y 90.

### 19.1.1 Chips (render a)
| Chip | Size | Content |
|---|---|---|
| Anchor | x 44→373, h **70**, radius 12 | Left: place group name 17/22 600 ("Hawaii"), under it the **airport tokens**. Right (30pt from edge): date 17/22 600 ("Jun 14") over flex 13/18 secondary ("±2 days"); chevron 8×13 rgba(235,235,245,.5) at right 12 |
| Free segment | h **62** | Left: region 17/22 600 ("Japan or nearby") over the **choice set** 13/18 secondary ("Tokyo · Osaka · Seoul +5"). Right: "7 days" 17/22 600 over "exploring" 13/18; chevron |
| Home | h **48** | "Home" 17/22 600 left, DCA IAD BWI tokens right. No chevron |
Gap between chips 8. Padding 12 left, 9 top. Tapping the row = edit (19.1.3).

**Airport token** (one per airport in the group): h 22, min-w 36, padding 0 7, radius 11, 12/16 600 +0.02em. **On** = fill rgba(10,132,255,.28), 1px rgba(10,132,255,.55) inset, white text. **Off** = no fill, 1px rgba(235,235,245,.22) inset, text rgba(235,235,245,.64). Tap toggles (hit area padded to 44 high; 6pt gaps stay). **At least one token stays on**: the last one shakes 120ms (none under reduced motion) and does not toggle. Toggling re-searches only if results are open.
**Choice set** ("Japan or nearby"): the region's candidate places. Tapping the chip opens the edit sheet (19.1.3) with a checklist of those places; the sub-line shows the first 3 that are on, then "+N". "or nearby" is a built-in set, never a free-text radius.
**Reorder / remove:** long press 300ms lifts a chip (scale 1.02, shadow 0 6 20 rgba(0,0,0,.5), light haptic) to drag. Swipe left reveals **Remove** (#D70015 fill, white 15/20 600 text, 5.6:1). Home never moves or removes. Anchors must stay in date order: a drag that breaks it snaps back and the date flashes orange once.

### 19.1.2 Composer and keyboard (render a)
- **Field box:** x 20→373, **h 100**, radius 14, fill rgba(118,118,128,.24). Text **17/22 400, -0.01em** (16pt minimum so iOS Safari never zooms on focus). Grows to 3 lines, then scrolls inside the box. Caret #0A84FF 2px.
- **Search CTA:** inside the box, bottom-right, 8pt in: h 32, padding 0 14, radius 16, #0A66E8, white 15/20 600, 14pt magnifier glyph 6pt before the label. The only primary button on the sheet. Left of it in the same row: status text 13/18 secondary ("3 stops · ends in DC"). The keyboard return key is also Search (enterkeyhint="search"), same action.
- **Input attributes:** autocapitalize="sentences" autocorrect="off" spellcheck="false" enterkeyhint="search"; the QuickType bar stays on.
- **Keyboard safety:** the iOS keyboard is 336pt tall at 852pt (render). Rule: sheet top stays 108, the composer is pinned **8pt above the keyboard top** via visualViewport (resize and scroll events), the chip list is the only thing that scrolls and gets bottom padding = composer height + 18. Never resize the globe canvas while the keyboard animates (19.7). Dismiss: swipe the sheet down, tap a chip (keyboard closes, edit sheet opens), or Search.
- **One-handed:** nothing needed is above y 200 except Close, and Close is also swipe-down.

### 19.1.3 Editing a chip (render e)
A **native-style bottom sheet** (radius 12, solid #1C1C1E, no blur), medium detent, top at **392**. The New trip sheet behind dims with rgba(0,0,0,.5). The chip being edited gets a **2px #0A84FF outline**.
- **Header (44):** "Reset" left (blue 17/22 400), title "Hawaii · date" centered 17/22 600, "Done" right (blue 17/22 600). Done commits; swipe-down also commits; Reset restores the parsed values.
- **Anchor sheet:** (1) **date wheel**: 2 columns (month, day), 5 rows of 34pt, selected band rgba(118,118,128,.24) radius 8, 21/34, center row weight 500, opacities .5 / .62 / 1 / .62 / .5. A real input type="date" is the fallback and is the native wheel on iOS. (2) **Flexible row**, 52pt: label 17/22 500 with "Searches Jun 12 – Jun 16" 13/18 beneath; right the value "±2 days" 17/22 600 and a **stepper** (94×32, radius 8, rgba(118,118,128,.24), − and + 22pt, 1px divider). Range 0 to 7, step 1; at 0 the value reads "Exact date". Hint: "0 to 7 days. Wider windows search more dates." Airport tokens are edited on the chip itself.
- **Free segment sheet:** (1) **days stepper** (1 to 30, same stepper, "7 days"); (2) **choice set** checklist, one 44pt row per place (name 17/22, checkmark #0A84FF at right), group headers "Japan" and "Nearby" 13/18 600 secondary.
- **Place change:** tapping the place name in the header opens a search field over the airport groups (native list).
- **Motion:** sheet up 300ms spring (stiffness 300, damping 30); dim 200ms; chip outline 120ms.

### 19.1.4 Parse states
| State | What the user sees |
|---|---|
| **Empty** | Field only, placeholder 17/22 secondary: "Where and when? e.g. Hawaii ~Jun 14 ±2 → 7 days exploring Japan or nearby → home". Under it three tip lines 13/18 secondary: "Anchors are fixed dates. Free days explore a region. You always end at home in DC." Search disabled (opacity .4) |
| **Typing** | Chips update **250ms after the last keystroke**. Unchanged chips do not move. New chips fade+rise 6pt, 180ms, 30ms stagger. Status reads "Reading…" for at most 400ms, then "N stops · ends in DC" |
| **Parsed** (render a) | As rendered. Search enabled |
| **Ambiguous** (render e) | Chip gets a **1.2px #FF9F0A outline** (8:1 on the sheet), node ring #FF9F0A, a third line in #FF9F0A 13/18 "Which one? Tap to choose", and **choice buttons** inline (h 28, radius 14, 1px rgba(235,235,245,.22) inset, white 12/16 600: "Oregon · PDX", "Maine · PWM"). Picking one resolves in 120ms. Search is enabled only when no chip is ambiguous or errored; tapping it while blocked scrolls to the first problem chip and pulses its outline once |
| **Error** (unreadable date, no place found) | Outline 1.2px **#FF453A**, node ring #FF453A, line 3 in #FF6961 13/18: "Couldn't read “next fall”. Pick a date" with "Pick a date" tappable (opens the edit sheet). The raw text stays in the field |
| **Dates out of order** | Same as error, copy "That's before the last stop" |
| **Searching** | Search becomes a 14pt spinner (0.9s linear; static three dots under reduced motion) and disables; the keyboard drops and the sheet morphs into results (19.3) |
| **Offline** | Status text "Offline · searches when you're back"; CTA label "Search later" |

The sentence is the source of truth: editing a chip rewrites the field text and vice versa. The Home chip's tokens default all on; an off airport is excluded from every search.

## 19.2 Globe while building
Base fades to .4. The route previews as **dotted** white arcs (1.4px, dash 1 6, round caps, .7 opacity, no under-stroke) through the resolved, non-ambiguous chips in order. No fly-to while the keyboard is up.

## 19.3 Results (render b; flex grid render d)
**Detents:** *Peek* (top 640: hero total, tag, why line), **Standard** (top **246**, render b), *Full* (top 108, same content scrolls, round buttons fade out as spec-18 18.0). Opening results lands on Standard. At Standard the globe is the top 246pt with the route framed (19.3.7).

### 19.3.1 Anatomy (Standard, sheet-relative y)
| y | Element | Spec |
|---|---|---|
| 0 | Grab | spec.md §3 |
| 16 | **Title block (left)** | "Hawaii + Osaka" 22/28 700 -0.01em (anchors and the free segment's pick joined by "+"; max 2 places then "+N"); under it 13/18 secondary "Jun 12–21 · 3 tickets" |
| 12 | **Hero total (right)** | **$2,184** 34/40 700 -0.01em tabular, right edge 20. 2pt below: the **Estimate · check live** tag (h 22, 19.3.5) |
| 86 | **Why line** | One line, h 20: "**Why this pick**" 15/20 600 white, 8pt gap, reason 15/20 400 rgba(235,235,245,.62) ("Jun 12 arrival saves $186"). About 44 characters max, ellipsis at the end, never wraps. Tap = popover (material.pill, 15/20) with the full sentence |
| 112 | **Savings note** (only when it applies) | h 36, 16pt car glyph (1.4px stroke, white) then 13/18 secondary text, text-wrap: balance, max 2 lines |
| 158 | **Timeline** | node rows 24, ticket rows 54 (19.3.2) |
| after | **Alternatives** | caption 20, 3 rows of 36 (19.3.4) |
The last row ends at least 34pt above the screen bottom (render: 802 of 852). Without the savings note the content moves up 46pt.

### 19.3.2 Timeline (spec-18 pattern, three legs)
- **Rail:** 1.5px rgba(235,235,245,.5), x 26. **Node rows (24):** 14pt ring (anchor = solid ring; free segment = **dashed** ring; home = filled white with a 3pt #1C1C1E gap), place 15/20 600 "Hawaii · HNL", date right 13/18 secondary. A flexed anchor's date reads "Jun 12 · −2 days" (offset from the requested date, true minus). The free segment's node reads "Jun 14 · 7 days". The winning airport code always shows (HNL, BWI).
- **Ticket row (54):** left: codes "IAD → HNL" 15/20 600 on a 22pt line, then the provenance line (13/18, spec-18 18.7). Right: leg price 20/24 600 over a **compact Check live ↗** (spec-18 18.6, 28 high). Leg tags (Estimate) sit on the codes line, 8pt after the codes, never on the provenance line.
- **Compare ↗** (Google Flights): tapping a leg's price opens a menu "Compare in Google Flights" for that leg (there is no room for a full-width button). Stitched hubs inside a leg follow spec-18 18.3.
- **Hero = sum of the legs**, to the dollar ($689 + $412 + $1,083 = $2,184). If a leg has no price the hero reads "—" (19.3.8).
- **Honest totals:** the sub-line always says how many tickets; a trip of separate tickets has no protection if one is delayed (VoiceOver says so, as spec-18 18.3); the Estimate tag is never removed from a total that includes an estimate.

### 19.3.3 Why this pick and the savings note
- **Why line:** a template with one number: "{what changed} saves $N". Examples: "Jun 12 arrival saves $186", "Seoul beats Osaka by $58", "BWI return saves $212". Show the largest saving the search found. No exclamation, no emoji.
- **Savings note** (a nearby airport won). Template: **"Fly from {A} instead of {B} · save $N after {drive} drive"** ("Fly into" when it is the arrival airport). Canonical example: **"Fly from SAT instead of AUS · save $212 after 1h 20m drive"**. The render shows the DC version, "Fly into BWI instead of IAD · save $212 after 1h 05m drive", because the render trip is the Hawaii one. $N is already net of the drive (the product counts it); never show a gross number. Drive time is a duration, never a distance. Tap = the winning node's ring pulses once (600ms).
- **Not shown** when the cheapest option is also the nearest.

### 19.3.4 Alternatives, top 3 (render b)
Caption "Alternatives" 13/18 600 secondary, left. Right: "**Flex dates ›**" 15/20 500 #0A84FF (opens 19.3.6). Three rows, h 36, 0.5px rgba(255,255,255,.12) separators. Row: left 15/20 500 label **in terms of what differs** ("Seoul instead of Osaka", "Leave Jun 13 · Osaka"); right: **delta vs the pick** 15/20 600 white ("+$58") and the full total 13/18 secondary in a 52pt right-aligned column. Deltas always carry a sign; a cheaper alternative (tie-break by time) shows "−$12" in #30D158. Tap = swap: the timeline crossfades 200ms, the old pick joins the alternatives, arcs redraw. Pressed rgba(255,255,255,.08).

### 19.3.5 Estimate · check live tag
The calm tag (spec-18 tag family): **h 18 on legs, h 22 on the total**, radius 5 / 6, fill rgba(118,118,128,.24), white 11/14 500 (12/16 on the total), padding 0 6 / 0 8, text exactly "Estimate · check live". **Applies when** a leg's price is derived (not a quoted seller fare) or older than 24h, and on any total that includes such a leg. Tap = popover "Built from fares seen recently. Tap Check live for today's price." Never colored, never an alert icon.

### 19.3.6 Flex-date grid (render d)
Opened from "Flex dates ›". **Half sheet, top 364.** Title "Flex dates" 28/34 700; sub 13/18 "Hawaii date × days in Japan" (the two axes in the trip's own words: the anchor and the free segment).
- **Grid:** rows = the flexed anchor's dates (±N; 5 visible, scrolls), columns = the free segment's length in days, **5 columns max** (the pick ±2). Row header column 62 (15/20 500, "Jun 12"); column headers 12/16 secondary ("5 days"), 54 wide. **Cell 54×40**, radius 8, gap 4 (pitch 58 × 44). Price 13/18 600, tabular, **no $ sign** (the legend tag says estimate). Width 20 + 62 + 5×58 − 4 = 368 at 393.
- **Heat (delta from the cheapest):** cheapest = **solid #30D158 with #000 text** (11:1); ≤ $40 over = rgba(48,209,88,.26); ≤ $100 = rgba(48,209,88,.13); ≤ $200 = rgba(118,118,128,.20); over $200 = rgba(255,159,10,.20). Text is white on all but the cheapest (measured ≥ 4.5:1 on every cell).
- **Pick mark:** blue ring, 2px #0A84FF outside a 2px #1C1C1E gap ring. When the cheapest and the pick differ both show (green fill here, blue ring there).
- **Legend row (20):** 12pt green square "Cheapest", 12pt blue-ringed square "Your pick", right: Estimate · check live tag.
- **Tap a cell:** previews it; its ring turns blue; the hint line becomes "Jun 14 · 7 days  $2,258  +$74 vs your pick" with a compact **Use this** primary (28 high). Use this = swap as in 19.3.4.
- **Loading:** static rgba(255,255,255,.08) blocks, no shimmer. **No fare in a cell:** "—" secondary, no fill. **Grid empty:** "Not enough fares for those dates" 15/20 secondary. **Error:** "Couldn't refresh · showing as of 3h ago".
- **VoiceOver:** "June 12, 7 days, 2,184 dollars, cheapest" / "…, 74 dollars more than your pick".

### 19.3.7 Globe: chained arcs (renders b, d)
- Spec-18 18.3 route grammar: **solid 2px #fff over a 4.2px rgba(0,0,0,.45) under-stroke**; lift 0.12 / 0.14 / 0.22 · d · sin(πt) for legs 1, 2, 3 (bigger lift on the return so it clears leg 1); screen bulge +0.04 / −0.04 / +0.05 · chord.
- **Numerals** 1, 2, 3 at each arc's midpoint: 16pt white disc, black 10/16 600. **Stop dots** 12pt white with a 2pt rgba(0,0,0,.55) ring; Home is the blue DC dot.
- **Pills** (24pt, material.pill, no price): "Hawaii", "Osaka · 7 days", "Washington". The free segment pill carries its days. Pills sit below the node when the node is near the wordmark.
- **Camera:** fit every stop with a 28pt margin in the **top 246pt** (render: center (196, 138), R 126, rotation [150, −42]); spec.md §6.5 fly-to timing.
- **Dimming:** others .34, each stop's country .62. Tap a leg row: that arc goes 3px, others .5 for 1s.
- Cost: 3 paths plus under-strokes in spec-18's route layer; no new draw calls.

### 19.3.8 States
| State | Spec |
|---|---|
| **Loading** | Hero "—" 34/40 700, tag hidden, why line "Searching 48 combinations" 15/20 secondary; timeline shows the trip's own stops from the chips with skeleton ticket rows (3 bars rgba(255,255,255,.08), static); globe keeps the dotted preview. 8s max, then error |
| **Partial** | Priced legs normal; an unpriced leg reads "No fare seen yet" 13/18 secondary with Check live disabled; hero "—", footer "Needs every leg" |
| **No results** | Hero hidden. Title "No trip found" 22/28 700, body 15/20 secondary "Nothing from DC covers those dates. Try widening the flexibility.", compact secondary button "Edit trip" |
| **Error** | Footnote 13/18 secondary under the timeline "Couldn't refresh · showing as of 3h ago", last values kept, "Retry" 13/18 500 blue |
| **Stale (>24h)** | Provenance drops to .55 (spec-18 18.7); Estimate tag appears on the total |

## 19.4 Saved trips (render c)
**Where:** the Trips sheet, full detent top 108, opened from the home row (19.0) and after saving from results. **Save trip** is a compact secondary at the top-right of the results title block when not saved; once saved it becomes the bell chip "Watching". Saving is one tap, no form.
- **Header:** "Trips" 28/34 700; sub 13/18 secondary "Watching 4 · Estimates · updated 2h ago"; right: **+ New trip** compact primary (h 32, padding 0 14, radius 16, 15/20 600, #0A66E8).
- **Row (h 92, top hairline 0.5px rgba(255,255,255,.12), list starts at y 92):**
  - Left (padding-top 14): name 17/22 600; sub 13/18 secondary "Jun 12–21 · 3 tickets"; 8pt below, the **watching chip** (h 18, radius 5, 11/14 500): **Watching** = 11pt bell #0A84FF + white label on tag.fill; **Paused** = no bell, white label; **Under threshold** = purple flag style (no fill, 1px rgba(191,90,242,.7) inset, #BF5AF2 11/14 600, purple bell): "Below $1,500".
  - **Sparkline:** x 176, y +20, **76×28**, 1.5px rgba(235,235,245,.7), round caps and joins, no fill, no gridlines, no axes. Last point is a 6pt dot with a 1.5px #1C1C1E ring in the direction color (green down, orange up, grey #8E8E93 flat). About 14 points (last 30 days sampled), y range = series min to max, 4pt padding.
  - Right (right aligned): current price 20/24 600; change since saved 13/18 600 colored (**#30D158** down, **#FF9F0A** up, rgba(235,235,245,.62) flat "No change"), true minus and "$": "−$84", "+$42"; under it "since saved" 12/16 secondary.
- **Order:** under-threshold first, then by change since saved (biggest drop first), paused last.
- **Tap** = trip detail (19.4.1). Swipe left: **Pause** (grey) and **Delete** (#D70015; native "Delete this trip?" alert).
- **Empty:** centered: 28pt dashed ring glyph, "No trips yet" 17/22 600, "Describe a trip in one sentence and Antipode watches the price." 15/20 secondary, **+ New trip** full width 44. **Loading:** skeleton rows (3 bars, static). **Error:** "Couldn't refresh · showing as of 3h ago". **Footer:** "Prices are estimates. Check live before you book." 13/18 secondary.

### 19.4.1 Trip detail (no render; same family)
Full detent (top 108): "Hawaii + Osaka" 28/34 700, sub "Jun 12–21 · 3 tickets", close. In order:
1. **Price block:** current price 34/40 700 right of the title; under it "−$84 since saved Dec 4" 13/18 green and the Estimate tag.
2. **Price chart** (calm): 353×168, 20pt margins, **no gridlines, no axis lines**. Line 2px rgba(255,255,255,.92), round joins, no fill. **Saved price:** 0.5px dashed 3 3 rgba(235,235,245,.4) hairline across the width, label "Saved $2,268" 11/14 secondary above its left end. **Alert threshold:** 1px dashed 4 3 #0A84FF, label "Alert below $2,050" 11/14 #0A84FF right-aligned above the line. End point: 8pt dot in the change color with a 2px #1C1C1E ring. Y labels: min and max only, 11/14 secondary, right edge. X labels: start date, middle date, "Today", 11/14 secondary. **Range control** below: segmented "1W 1M All", h 32, default 1M.
   - **Scrub:** hold 150ms then drag: 1px vertical hairline rgba(255,255,255,.4), the dot follows, a tooltip (material.pill, 24pt) "$2,231 · Dec 4" at the top; selection haptic per point; release returns to Today in 150ms.
   - **Too little data** (fewer than 3 samples): 3 dotted grey points and "Collecting prices. Check back tomorrow." 15/20 secondary.
3. **Legs:** the 19.3.2 timeline with Check live per leg.
4. **Watching row (56):** "Watching" 17/22 600, sub 13/18 secondary "Alerts when the price drops below your threshold"; right a native switch. Below (44): "Alert below" 17/22 with a stepper and value "$2,050" 17/22 600 (step $25). The default is the product's call.
5. **Edit trip** (opens the builder pre-filled) and **Delete** (red text, native confirm).

**Price-drop notification copy** (banner, two lines max):
| Case | Title (≤ 40 chars) | Body (≤ 90 chars) |
|---|---|---|
| Dropped | "Hawaii + Osaka dropped $84" | "Now $2,184 for Jun 12–21. Estimate · check live before you book." |
| Under threshold | "Bali is under $1,500" | "Now $1,432, $212 below when you saved it. Estimate · check live." |
| Cheaper dates | "Hawaii + Osaka: Jun 13 saves $58" | "A day later now costs $2,126. Open to compare. Estimate · check live." |
Tap opens the trip detail with the chart at Today. No emoji, no "deal alert", no urgency words.

## 19.5 Motion (springs; reduced motion = 200ms crossfades or none)
| Motion | Timing |
|---|---|
| Sheet open / detent change | 300ms spring, stiffness 300, damping 30 (spec.md §11). Reduced: 200ms crossfade |
| Chip appears after parse | fade + rise 6pt, 180ms ease-out, 30ms stagger. Reduced: none |
| Chip edit outline / dim | 120ms / 200ms |
| Ambiguous resolve | outline fades 120ms, node ring recolors 120ms |
| Searching → results | chips collapse to the title line, 260ms spring; hero fades in 180ms; arcs **draw leg by leg**, each 450ms ease-in-out, 90ms overlap; numerals pop at 90% of each leg (scale .6→1, 120ms). Reduced: all arcs fade in together 200ms |
| Alternative swap | 200ms crossfade of timeline and hero (no count-up) |
| Flex grid open | rows fade + rise 6pt, 180ms, 30ms row stagger. Reduced: none |
| Sparkline | draws once on first list open: 350ms ease-out left to right, 40ms row stagger. Reduced: static |
| Chart | line draws 450ms on open; the scrub dot follows without easing |
| Pressed | row bg rgba(255,255,255,.08) 80ms; buttons .75 opacity / .98 scale 80ms |

## 19.6 Tokens added
| Token | Value |
|---|---|
| chip.anchor | fill rgba(118,118,128,.24), r 12, h 70 |
| chip.free | 1.2px dashed rgba(235,235,245,.4), no fill, r 12, h 62 |
| chip.home | fill rgba(118,118,128,.14), r 12, h 48 |
| token.airport.on | fill rgba(10,132,255,.28), 1px rgba(10,132,255,.55), #FFF |
| token.airport.off | 1px rgba(235,235,245,.22), text rgba(235,235,245,.64) |
| chip.warn | outline #FF9F0A 1.2px, text #FF9F0A |
| chip.error | outline #FF453A 1.2px, text #FF6961 |
| composer | r 14, fill rgba(118,118,128,.24), h 100, 17/22 |
| cta.search | #0A66E8, h 32, r 16, 15/20 600 |
| tag.estimate | tag.fill, #FFF 11/14 500 (h 18) / 12/16 500 (h 22) |
| delta.down / delta.up | #30D158 / #FF9F0A, 13/18 600 |
| heat.* | 19.3.6 |
| spark | 76×28, 1.5px rgba(235,235,245,.7) |
| chart | 353×168, line 2px #FFF .92, threshold 1px dashed #0A84FF |
| hero.total | 34/40 700 -0.01em |
| danger | #D70015 (white text 5.6:1) |

## 19.7 iPhone Safari limits and performance
- **Keyboard:** use visualViewport, not 100vh. A fixed bottom element sits behind the iOS keyboard unless it follows visualViewport. Input font at least 16px or Safari zooms.
- **Blur:** one backdrop-filter layer at a time (the sheet). While the keyboard animates, a sheet is dragged or arcs draw, swap the sheet to solid rgba(28,28,30,.96) and restore after 150ms idle. The edit sheet (19.1.3) is solid always.
- **Globe:** never repaint the texture during typing; only the dotted preview path updates (at most one path redraw per parse). Arc draw runs one requestAnimationFrame loop, one animated path at a time, stopping when the last leg ends. Pause auto-rotation while the builder or results are open.
- **Budgets:** results first paint < 100ms after data; chip parse < 16ms main thread per update; sparkline = one SVG path per row, ≤ 14 points; chart = one SVG path, ≤ 90 points; flex grid ≤ 35 DOM cells.
- **Safe areas:** results and Trips sheets pad the bottom with max(34, env(safe-area-inset-bottom)); the keyboard detent has none (the keyboard covers it). Wordmark stays at y 66.
- **Dark only,** color-scheme: dark so the date wheel, stepper and alerts are dark.
- **Notifications:** web push needs the installed home-screen app (iOS 16.4+). Ask permission the first time the user taps Watch or the bell, not on open. If denied, the chip reads "Watching · alerts off" with a text link "Turn on alerts".

## 19.8 Accessibility and copy
- Dynamic Type: chips and rows use min-height; at the largest sizes airport tokens wrap to a second row and the date column stacks; the hero total scales down to 28 minimum.
- VoiceOver: anchor "Anchor, Hawaii, June 14, plus or minus 2 days, airports H N L, O G G, K O A. Double tap to edit." Free segment "Free segment, 7 days exploring Japan or nearby." Total "Total 2,184 dollars, estimate, 3 tickets. Check live before booking." Sparkline "Price down 84 dollars since saved."
- Banned words: "verified", "unverified", "guaranteed", "best price", "deal alert". Say "estimate" and "check live".
- Measured on the five renders: every text node ≥ 4.5:1 at its 5th-percentile background (0 failures), no overlapping text (0).

## 19.9 Checklist and open items
1. Chip parser → chip model (anchor, free, home); ambiguous and error states (19.1.4); the sentence stays the source of truth.
2. Airport token toggles, at least one on (19.1.1).
3. Composer pinned with visualViewport, 17px field, Search CTA + return key (19.1.2).
4. Edit sheet: date wheel (input type="date" is fine), stepper, choice-set list (19.1.3).
5. Results: hero sum, why line, savings note when it applies, timeline with Check live per leg, Estimate tag, alternatives with signed deltas (19.3).
6. Flex grid: ≤ 5 columns, heat rule, solid-green cheapest, blue ring on the pick, Use this (19.3.6).
7. Chained arcs, numerals, pills, leg-by-leg draw (19.3.7, 19.5).
8. Trips list with sparklines, watching chip, since-saved delta, empty/loading/error (19.4); detail with chart, threshold, alert switch, notification copy (19.4.1).
9. Web push permission on first Watch (19.7).
**Open for the product owner:** default alert threshold; whether grid columns can be the return date instead of stay length; whether "Save trip" sits above or below the legs.
**Known differences between render and spec:** the render's savings note is the BWI/IAD version (canonical SAT/AUS copy is in 19.3.3); the Remove and Delete swipe actions are specified but not drawn; the Trip detail (19.4.1) has no render.
