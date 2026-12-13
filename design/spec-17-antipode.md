# Antipode: spec 17 (rename, icon, splash, product answers)

**This file supersedes spec.md wherever they conflict.** spec.md is not edited by this change (another pass is editing it for the base map). Everything not mentioned here stays as in spec.md. Sections touched: §0 and every title that says "Fare Globe", §11 (splash to app), §12 (icon and splash, replaced entirely), §8 and §16.1 (Check live, Multi-city), §16.4 (visited storage, export/import), §16.10 (tags), and open questions 19, 20 and 21 (answered below). Owner message for citation: pt14u.

Assets: `/workspace/fare-globe-design/apple/brand/`. New home render: `/workspace/fare-globe-design/apple/fare-globe-apple-1-home-antipode.png`.

---

## 17.1 Name and wordmark
- **Name:** Antipode. App name everywhere: manifest `name` and `short_name` = "Antipode", `<title>` = "Antipode", `apple-mobile-web-app-title` = "Antipode" (eight letters, fits the home-screen label with room).
- **Home-screen label:** "Antipode", set by iOS in SF Pro 11pt under the icon. Nothing to design; just make sure the title meta is set.
- **Wordmark:** plain type, no logotype, no mark beside it. SF Pro Text (Inter is the stand-in in renders), **600, 20/24, tracking -0.01em**, sentence-case, color #FFF. Same as the old title spec, so layout does not move.
- **In-app header (home):** wordmark at left 20pt, top = safe-area-top + 22pt (66pt on a 59pt-inset phone as rendered), over the existing top scrim. The legend caption sits under it as before. It is a label, not a button, and carries no tap action. Detail states (country card, combo card) keep the title where it is in the renders.
- **Never** put "Antipode" in the splash image (see 17.3), in pills, or in cards.
- **Renamed storage and files** (migrate once, then delete the old keys; Chase is the only user, so a simple copy is enough):
  - `fareGlobe.baseMap` → `antipode.baseMap` (default "standard")
  - `fareGlobe.visited` → `antipode.visited` (see 17.5 for the stored shape)
  - export file `fare-globe-visited.json` → `antipode-visited.json`
  - repo, package name and URL path are Code's call, not design.

## 17.2 App icon (replaces §12 icon)
**Choice: a globe with a point and its antipode joined by one thin line through the center.** Revised after design review: the first version put the hollow antipode ring in the South Atlantic, which was a stylised mirror, not DC's real antipode. The icon is now geographically honest.

**Geometry rule:** a point and its antipode can both be visible on an orthographic globe only when both lie on the limb. So the view center is exactly 90° from DC (38.9N, 77.04W). DC then sits on the limb, its true antipode (38.9S, 103.0E) sits exactly opposite on the limb, and the line between them is a true diameter through the center of the Earth. Verified: distance from view center to DC = 90.00°, to the antipode = 90.00°; projected DC at (229.2, 229.2), antipode at (794.8, 794.8) on the 1024 master.

**View center: 12.96°E, 0.0°N** (Gulf of Guinea, on the equator). d3 rotation **[-12.96, 0, -6.1]** (λ, φ, γ). The roll γ turns the picture so the diameter runs upper-left to lower-right: DC at the upper-left limb, antipode at the lower-right limb.
Tested 24 view centers spaced 15° around the 90° great circle, then compared the best six (t = 120° to 195°) closely. The chosen one shows the most recognizable land: all of Africa, Europe and the Mediterranean, the Middle East and western Asia on the right limb, South America on the left, and North America and Greenland at the top. The Atlantic-centered alternatives were more ocean; the Pacific-centered ones were mostly empty ocean. The antipode ring lands in open ocean on the lower-right limb, southwest of Australia, so it never sits on land.

**Why this concept:** it was the only one of the three that still read as "a point and its opposite" at 60pt on a dark home screen; the split-hemisphere version turned into a busy two-tone disc and the limb-arc version lost the globe.

**Construction (1024 master, full-bleed opaque square, no baked rounding, no text, no transparency):**
| Part | Value |
|---|---|
| Plate | #000000, full bleed |
| Globe | orthographic, center (512,512), **R 400** (was 374; larger, still well inside the iOS squircle, whose nearest edge is 512 from center). Clip 90°. Ocean #182434, land #5C6862 (Natural Earth 110m), no relief, no gradient, no shadow |
| Atmosphere rim | soft, hugs the globe, **no gap and no separate ring**. Radial gradient centered on the globe, in #0A84FF: transparent at R − 4, **.55 at R + 1**, .28 at R + 7, transparent at R + 26. Drawn before the globe disc, so only the outer half shows. Replaces the old detached 6px ring at R + 16 |
| DC dot (38.9N, 77.04W) | centered on the limb at (229.2, 229.2), r 36, fill #0A84FF, 12px white stroke |
| Line | true diameter from the DC dot to the antipode ring, through (512,512), 9px, #FFF at .94, round caps |
| Center dot | **removed** |
| Antipode ring (38.9S, 103.0E) | centered on the opposite limb at (794.8, 794.8), r 36, fill #182434, 11px white stroke (hollow) |

The dots sit centered on the limb, so they extend outside the globe but stay inside the plate: outermost content is 443 from center, against 512 to the plate edge. Half of each dot overlaps the globe.

**Files** (all in `brand/`):
| File | Use |
|---|---|
| `antipode-icon-1024.png`, `antipode-icon.svg` | master |
| `apple-touch-icon.png` (180), `apple-touch-icon-167.png`, `-152.png`, `-120.png` | iOS home screen. Opaque, no alpha, no rounding (iOS masks it) |
| `icon-192.png`, `icon-512.png` | manifest, purpose "any" |
| `icon-maskable-192.png`, `icon-maskable-512.png` | manifest, purpose "maskable". The artwork is the master scaled to **90%** about the center, on the same black plate. Outermost content is then 200px from center at 512 (limit 204.8, the 40% safe circle), checked by measurement, so a circular mask loses only black |
| `favicon.ico` (16/32/48), `favicon-16/32/48.png`, `favicon.svg` | browser tab. The favicon uses the same honest geometry, simplified: no atmosphere rim, thicker line and dots, black rounded plate, so it holds at 16px |
| `antipode-mark.svg` | the icon with no plate, cropped to the outer edge of the two dots (viewBox 62 62 900 900). Used for the splash and the in-app first frame |

**Head tags:**
```html
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="apple-touch-icon" sizes="167x167" href="/brand/apple-touch-icon-167.png">
<link rel="apple-touch-icon" sizes="152x152" href="/brand/apple-touch-icon-152.png">
<link rel="apple-touch-icon" sizes="120x120" href="/brand/apple-touch-icon-120.png">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/favicon.ico" sizes="48x48">
<meta name="apple-mobile-web-app-title" content="Antipode">
<meta name="theme-color" content="#000000">
```
Manifest: `"background_color": "#000000"`, `"theme_color": "#000000"`, `"display": "standalone"`, icons = 192 and 512 purpose "any", plus maskable 192 and 512 as separate entries (do not combine "any maskable" in one entry).

## 17.3 Splash (replaces §12 splash)
- **Image:** pure #000, with only `antipode-mark.svg` centered **exactly** at the screen center, **108pt** square (the mark's crop, which includes the dots; the globe itself is about 96pt across), no wordmark, no spinner, no text. Reason: the app's first frame is the same mark in the same place on #000, so the handoff is invisible. A wordmark would vanish at handoff, and the header already carries the name.
- **Files** (`brand/splash/`, portrait, named by pixel size):
| Device class (pt @scale) | File | Media query |
|---|---|---|
| 393×852 @3 (15, 16, 15 Pro, 14 Pro) | apple-splash-1179x2556.png | `(device-width: 393px) and (device-height: 852px) and (-webkit-device-pixel-ratio: 3)` |
| 402×874 @3 (16 Pro) | apple-splash-1206x2622.png | `402 / 874 / 3` |
| 430×932 @3 (15 Plus, 15 Pro Max, 14 Pro Max) | apple-splash-1290x2796.png | `430 / 932 / 3` |
| 440×956 @3 (16 Pro Max) | apple-splash-1320x2868.png | `440 / 956 / 3` |
| 390×844 @3 (12, 13, 14) | apple-splash-1170x2532.png | `390 / 844 / 3` |
| 375×812 @3 (X, 11 Pro, 12/13 mini) | apple-splash-1125x2436.png | `375 / 812 / 3` |
| 428×926 @3 (12/13 Pro Max) | apple-splash-1284x2778.png | `428 / 926 / 3` |
| 414×896 @3 (11 Pro Max, XS Max) | apple-splash-1242x2688.png | `414 / 896 / 3` |
| 414×896 @2 (11, XR) | apple-splash-828x1792.png | `414 / 896 / 2` |
| 375×667 @2 (SE) | apple-splash-750x1334.png | `375 / 667 / 2` |
Write each as `<link rel="apple-touch-startup-image" href="/brand/splash/FILE" media="(device-width: Wpx) and (device-height: Hpx) and (-webkit-device-pixel-ratio: D) and (orientation: portrait)">`. Portrait only; the app is portrait-locked. Required meta: `apple-mobile-web-app-capable` = yes, `apple-mobile-web-app-status-bar-style` = black-translucent, viewport `viewport-fit=cover`. Chase's current phone model is not recorded, so all common sizes are covered; the first four rows matter most.
- iOS caches startup images hard. After changing them, Chase has to delete and re-add the home-screen icon.

## 17.4 First-load moment (replaces "splash fades to live globe over 300ms" in §11)
No gimmicks. Sequence, all on #000:
1. **t = 0:** page's first paint is a DOM copy of the splash: #000 with `antipode-mark.svg` at 108pt square, screen center. Inline it in the HTML so it paints before JS. This is the handoff from the iOS splash; nothing moves.
2. **While loading:** the mark stays still. No spinner, no pulse. Load the 2048 texture first, then swap to 4096 when decoded.
3. **When the globe is ready** (first frame drawn, texture bound): globe **fades 0 → 1 and scales 0.94 → 1 over 600ms**, curve cubic-bezier(.2,.8,.2,1) (settles gently), centered on its resting position. Simultaneously the mark **fades out over 200ms** (0 → 200ms) and is removed from the DOM.
4. **UI:** header, buttons and sheet fade in over 250ms starting at 250ms. The sheet does not spring on first load; it simply fades into its resting detent. Idle rotation starts at 800ms.
5. **Budget:** no more than 100ms of black-with-mark beyond the globe being ready; if the globe takes longer than 2.5s, keep the mark and still do not show a spinner.
- **prefers-reduced-motion:** no scale, no idle rotation start. A 200ms cross-fade (mark out, globe + UI in together).
- **Return from background:** no splash, no replay. Resume the globe where it was.

## 17.5 Product answers (closes open questions 19, 20, 21)

### Rare find and Unverified (closes Q19, updates §16.10)
- **Rare find** = a route with **3 or fewer sightings in the last 30 days**, priced **at least 20% under the country's typical cheapest**, and that **passed a recent verification**.
- **Unverified:** a fare that meets the first two conditions but has not passed a recent verification shows **Unverified instead of Rare find. Never hide it.** The price, pill and choropleth color are unchanged either way.
- **Tag looks are unchanged** from §16.10 (Rare find: 1px #BF5AF2 at .7 outline, purple text, 11/14 600. Unverified: neutral tag.fill at .6, text rgba(235,235,245,.62), 11/14 500).
- **Priority change:** Unverified, when it is standing in for a Rare find, takes Rare find's rank. Order is now: **Deal → Rare find or Unverified (a fare gets one of the two, never both) → Estimate → Day stop / Stopover**. The cap of **2 tags per list row** holds; extra tags appear on the card in the same order. Example: a row that qualifies for Deal, Unverified and Estimate shows Deal + Unverified; Estimate moves to the card.
- **Card detail line** (under the age line, 13/18, rgba(235,235,245,.55), tabular):
  - Rare find: "Seen 2 times in 30 days · 31% under usual · verified 3h ago"
  - Unverified: "Seen 2 times in 30 days · 31% under usual · not yet re-checked"
  The numbers are real values, not rounded copy. If sightings = 1: "Seen once in 30 days".
- Copy never says "error fare", "glitch", or "too good to be true".
- **Open (for Ideas/Code, not design):** what "recent" means for verification (design assumes about 24h and does not show a threshold), and whether Unverified ever applies to fares that are not Rare find candidates. Design assumes **no**: a fare that is simply not verified shows nothing, so the tag stays meaningful.

### Check live and Multi-city (closes Q20, updates §8 and §16.1)
- **Check live** opens a **Google Flights search for that exact route and dates** (origin airport, destination, depart date, return date; one-way if the fare is one-way).
- **Multi-city** opens a **Google Flights multi-city search with the legs prefilled** (the legs as listed in the card, ground legs excluded).
- Both leave the app and open in Safari. **Both get a small external-link glyph:** SF-style "arrow.up.right" (square-corner variant optional), 11pt, weight 600, same blue #0A84FF, 3pt after the text, optical baseline aligned. Label stays plain: "Check live ↗" and "Multi-city ↗" (glyph is an icon, not a character). Text stays 13/18 500 #0A84FF, no underline, 44pt hit area. Accessibility label: "Check live, opens Google Flights" and "Multi-city, opens Google Flights".
- Still no booking CTAs, no "Book", no prices on the link, no button chrome. Links open with `target="_blank" rel="noopener"`.
- **Open (Code to verify and report back):**
  1. The exact Google Flights URL shapes. A natural-language `q` parameter for a single route and dates is widely used (for example `https://www.google.com/travel/flights?q=Flights%20from%20IAD%20to%20LIS%20on%202027-03-07%20through%202027-03-14`) but is not a documented API. Multi-city prefill has no documented URL; if it can't be built reliably, fall back to opening the first leg via `q` and say so, rather than guessing. Do not ship a multi-city link that opens an empty search without telling Chase.
  2. In a standalone iPhone web app, iOS may show external links in an in-app Safari sheet instead of switching to the Safari app. Design accepts either; the glyph is correct in both. Don't add custom handling.

### Import and export (closes Q21, updates §16.4)
- **Export** produces `antipode-visited.json`:
  ```json
  { "version": 1, "exportedAt": "2026-12-12T21:14:00Z", "visited": [ { "iso2": "PT", "visitedOn": "2023-05-14" }, { "iso2": "IS" } ] }
  ```
  `iso2` is the ISO 3166-1 alpha-2 code (replaces the old alpha-3 id list in §16.4). `visitedOn` is optional, `YYYY-MM-DD`, omitted when unknown. `exportedAt` is UTC ISO 8601. Web Share when available, else a download.
- **Stored shape** (`antipode.visited`): the same `visited` array, so export is a straight serialization.
- **Import defaults to Merge (union).** Confirmation sheet after the file validates: title "Import 23 countries?", three actions in this order: **Merge** (default, 17/22 600, #0A84FF), **Replace** (17/22 400, white, plain), **Cancel**. When Replace is highlighted or tapped, the sheet shows a secondary line: "Replace removes 4 countries that aren't in this file." Replace never uses red; no new loud colors.
- **Merge rules:** union of countries. For a country in both, **keep the existing `visitedOn`**; if the existing one has none and the file does, take the file's.
- **Validation:** unknown or malformed `iso2` values are skipped; footnote after import: "Imported 21 countries · 2 skipped" (2s, label.secondary). A file with `version` greater than 1: "This file is from a newer version" and nothing changes. Not valid JSON: "Couldn't read that file", nothing changes. The old alpha-3 format (`"visited": ["PRT"]`, from the spec.md draft) is not supported, since nothing has shipped.
- Row labels in the layers popover stay "Export visited…" and "Import visited…".

## 17.6 Checklist for Code
1. Rename in title, meta, manifest, header text, storage keys, export file name (17.1).
2. Drop in `brand/` files and head tags (17.2); add the ten splash links (17.3).
3. Inline the mark in the first HTML paint and do the 600ms globe-in (17.4), with the reduced-motion branch.
4. Tag priority and Unverified (17.5), Check live and Multi-city external glyph and Google Flights URLs (17.5), import/export format and Merge default (17.5).
5. Report back on the two open items under Check live. Everything else here is decided.
