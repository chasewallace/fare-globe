#!/usr/bin/env python3
"""Bakes the Satellite and Calm globe textures (map styles, Dec 15) into design/:
satellite-{4096,2048}.jpg and calm-{4096,2048}.jpg, equirectangular 2:1 like standard-*.jpg.

Sources, all already in design/ and free to use:
  bluemarble-4096.jpg  NASA Blue Marble 2002 (NASA Goddard / Reto Stockli), public domain
  relief-4096.jpg      Natural Earth Gray Earth 50m shaded relief with ocean bottom, public domain
  land-mask-4096.png   Natural Earth 50m land (via world-atlas), public domain; made by mask.mjs

Satellite: Blue Marble land as is; its flat navy ocean is replaced by a blue ramp shaded by the
ocean-bottom relief, so shelves and trenches read like a topo-bathy globe.
Calm: flat, low-contrast paper colours (warm grey land, soft blue-grey sea, white ice) with a light
touch of relief. No photography; meant to sit quietly behind the pills.

Run: python3 design/bake-styles.py   (needs Pillow and numpy; only when the look changes)
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent


def load(name, mode="RGB"):
    return np.asarray(Image.open(HERE / name).convert(mode), dtype=np.float32)


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    return a + (b - a) * t[..., None]


def save(rgb, stem):
    img = Image.fromarray(np.clip(rgb + 0.5, 0, 255).astype(np.uint8), "RGB")
    img.save(HERE / f"{stem}-4096.jpg", quality=84, optimize=True, progressive=True)
    img.resize((2048, 1024), Image.LANCZOS).save(HERE / f"{stem}-2048.jpg", quality=84, optimize=True, progressive=True)


bm = load("bluemarble-4096.jpg")
relief = load("relief-4096.jpg", "L")
land = load("land-mask-4096.png", "L") / 255.0
land = np.asarray(Image.fromarray((land * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2)), np.float32) / 255.0
r, g, b = bm[..., 0], bm[..., 1], bm[..., 2]

# Ocean depth from the relief raster: 0 = deep basin, 1 = coastal shelf.
sea = land < 0.5
lo, hi = np.percentile(relief[sea], [3, 97])
depth = smooth(relief, lo, hi)
depth = np.asarray(Image.fromarray((depth * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5)), np.float32) / 255.0

# Land relief, centred on its median: about -1 (low) .. +1 (high).
llo, lmed, lhi = np.percentile(relief[~sea], [5, 50, 97])
hill = np.clip((relief - lmed) / (lhi - llo) * 2.0, -1.0, 1.0)

# Ice: bright, unsaturated Blue Marble land (Greenland, Antarctica, high mountains).
bright = (r + g + b) / 3
sat = bm.max(-1) - bm.min(-1)
ice = smooth(bright, 165, 205) * (1 - smooth(sat, 40, 80)) * land

# ---- Satellite ---------------------------------------------------------------------------------------
# Blue Marble's own ocean pixels (so its coastlines win over the vector mask where they differ).
bm_sea = smooth(b - np.maximum(r, g), 10, 30) * (1 - smooth(r + g, 110, 150))
ocean_w = np.maximum(bm_sea, 1 - land) * (1 - ice)
deep = np.array([6, 22, 58], np.float32)
mid = np.array([14, 52, 112], np.float32)
shelf = np.array([26, 86, 136], np.float32)
t = depth ** 1.9
ocean = np.where((t < 0.6)[..., None], lerp(deep, mid, t / 0.6), lerp(mid, shelf, (t - 0.6) / 0.4))
# Land: a touch more contrast and saturation than the 2002 mosaic, which reads a little flat.
lum = (0.299 * r + 0.587 * g + 0.114 * b)[..., None]
land_rgb = lum + (bm - lum) * 1.12
land_rgb = (land_rgb - 128) * 1.06 + 128
satellite = lerp(land_rgb, ocean, ocean_w)
save(satellite, "satellite")

# ---- Calm --------------------------------------------------------------------------------------------
sea_c = np.array([152, 178, 192], np.float32)  # soft blue-grey
sea_shelf = np.array([168, 192, 204], np.float32)
land_c = np.array([222, 215, 200], np.float32)  # warm paper grey
land_low = np.array([206, 212, 194], np.float32)  # faint green in lowlands
ice_c = np.array([244, 245, 246], np.float32)
ocean_c = lerp(sea_c, sea_shelf, smooth(depth, 0.45, 1.0))
lowness = np.clip(-hill, 0, 1) * smooth(sat, 20, 60)  # green only where Blue Marble is coloured
ground = lerp(land_c, land_low, lowness * 0.8)
ground = ground * (1 + 0.07 * hill)[..., None]
ground = lerp(ground, ice_c, ice)
calm = lerp(ocean_c, ground, land)
save(calm, "calm")
print("ok: satellite-*.jpg, calm-*.jpg")


# ---- Layers popover thumbnails: a small globe over the North Atlantic, 140x100 (70x50 @2x) ----------------
def small(rgb, w=1024):
    img = Image.fromarray(np.clip(rgb + 0.5, 0, 255).astype(np.uint8), "RGB").resize((w, w // 2), Image.LANCZOS)
    return np.asarray(img, np.float32)


land_small = np.asarray(Image.fromarray((land * 255).astype(np.uint8)).resize((1024, 512), Image.LANCZOS), np.float32) / 255.0


def thumb(tex, stem, tint=None):
    tex = small(tex)
    W, H, R = 140, 100, 58
    lat0, lon0 = np.radians(28), np.radians(-45)
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    x = (xs - W / 2 + 0.5) / R
    y = -(ys - H / 2 - 6 + 0.5) / R
    rho = np.sqrt(x * x + y * y)
    inside = rho <= 1
    c = np.arcsin(np.clip(rho, 0, 1))
    with np.errstate(invalid="ignore", divide="ignore"):
        lat = np.arcsin(np.cos(c) * np.sin(lat0) + np.where(rho > 0, y * np.sin(c) * np.cos(lat0) / rho, 0))
        lon = lon0 + np.arctan2(x * np.sin(c), rho * np.cos(c) * np.cos(lat0) - y * np.sin(c) * np.sin(lat0))
    th, tw = tex.shape[:2]
    u = ((lon / (2 * np.pi) + 0.5) % 1.0) * (tw - 1)
    v = (0.5 - lat / np.pi) * (th - 1)
    px = tex[np.clip(v.astype(int), 0, th - 1), np.clip(u.astype(int), 0, tw - 1)]
    if tint is not None:
        lm = land_small[np.clip(v.astype(int), 0, th - 1), np.clip(u.astype(int), 0, tw - 1)]
        px = lerp(px, tint(np.degrees(lat), np.degrees(lon)), lm * 0.62)
    shade = (0.78 + 0.22 * np.sqrt(np.clip(1 - rho * rho, 0, 1)))[..., None]
    edge = np.clip((1 - rho) * R, 0, 1)[..., None]
    out = px * shade * edge
    out[~inside] = 0
    Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGB").save(HERE / f"thumb-{stem}.jpg", quality=86)


def price_tint(lat, lon):
    # Not real fares: a stand-in pattern in the five legend colors, so the tile reads as "colored by price".
    pal = np.array([[48, 209, 88], [164, 214, 60], [255, 214, 10], [255, 159, 10], [255, 69, 58]], np.float32)
    k = np.clip(((np.abs(lon + 77) / 40) + np.sin(np.radians(lat) * 3) * 0.6 + 0.2), 0, 4).astype(int)
    return pal[k]


thumb(load("standard-4096.jpg"), "prices", price_tint)
thumb(satellite, "satellite")
thumb(calm, "calm")
print("ok: thumb-*.jpg")
