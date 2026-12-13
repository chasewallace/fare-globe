# Usage: python3 ui/scripts/make-icons.py .   (needs Pillow + numpy; outputs are committed)
# Renders the Antipode app icon: a dark Standard-base globe crop on black, one white arc lifting
# off from DC toward the upper right (spec §12). Writes ui/public/icons/*.
import sys, math
import numpy as np
from PIL import Image, ImageDraw

root = sys.argv[1]
tex = np.asarray(Image.open(f"{root}/design/standard-2048.jpg").convert("RGB")).astype(np.float32)
TH, TW, _ = tex.shape

def globe(size, cx, cy, r, lat0, lon0):
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    x = (xx - cx) / r
    y = -(yy - cy) / r
    rho2 = x * x + y * y
    inside = rho2 <= 1
    z = np.sqrt(np.clip(1 - rho2, 0, 1))
    p0, l0 = math.radians(lat0), math.radians(lon0)
    lat = np.arcsin(np.clip(z * math.sin(p0) + y * math.cos(p0), -1, 1))
    lon = l0 + np.arctan2(x, z * math.cos(p0) - y * math.sin(p0))
    u = ((lon / (2 * math.pi) + 0.5) % 1) * (TW - 1)
    v = (0.5 - lat / math.pi) * (TH - 1)
    col = tex[v.astype(int).clip(0, TH - 1), u.astype(int).clip(0, TW - 1)]
    shade = (0.82 + 0.18 * z)[..., None]
    rim = ((1 - z) ** 3 * 0.35)[..., None]
    col = col * shade + np.array([90, 140, 235]) * rim
    img = np.zeros((size, size, 3), np.float32)
    img[inside] = col[inside]
    # anti-aliased edge
    edge = np.clip((1 - np.sqrt(rho2)) * r, 0, 1)[..., None]
    img = img * edge
    return Image.fromarray(img.clip(0, 255).astype(np.uint8)), (lat0, lon0)

def project(lat, lon, size, cx, cy, r, lat0, lon0):
    p, l = math.radians(lat), math.radians(lon)
    p0, l0 = math.radians(lat0), math.radians(lon0)
    x = math.cos(p) * math.sin(l - l0)
    y = math.cos(p0) * math.sin(p) - math.sin(p0) * math.cos(p) * math.cos(l - l0)
    return cx + x * r, cy - y * r

def icon(S, maskable=False):
    big = S * 4
    r = big * (0.62 if not maskable else 0.5)
    cx, cy = big * 0.40, big * 0.66
    img, _ = globe(big, cx, cy, r, 28, -62)
    d = ImageDraw.Draw(img)
    sx, sy = project(38.9, -77.4, big, cx, cy, r, 28, -62)
    ex, ey = big * 0.80, big * 0.20
    # quadratic arc from DC up and to the right
    mx, my = (sx + ex) / 2 - big * 0.02, min(sy, ey) - big * 0.10
    pts = []
    for i in range(80):
        t = i / 79
        pts.append(((1 - t) ** 2 * sx + 2 * (1 - t) * t * mx + t * t * ex, (1 - t) ** 2 * sy + 2 * (1 - t) * t * my + t * t * ey))
    w = int(big * 0.025)
    d.line(pts, fill=(255, 255, 255), width=w, joint="curve")
    for px, py in (pts[0], pts[-1]):
        d.ellipse([px - w / 2, py - w / 2, px + w / 2, py + w / 2], fill=(255, 255, 255))
    return img.resize((S, S), Image.LANCZOS)

out = f"{root}/ui/public/icons"
base = icon(1024)
for s, name in [(180, "apple-touch-icon.png"), (120, "icon-120.png"), (152, "icon-152.png"), (167, "icon-167.png"), (192, "icon-192.png"), (512, "icon-512.png")]:
    base.resize((s, s), Image.LANCZOS).save(f"{out}/{name}", optimize=True)
icon(512, maskable=True).save(f"{out}/icon-maskable-512.png", optimize=True)
# Splash globe (centered, transparent corners)
sp, _ = globe(640, 320, 320, 300, 20, -40)
sp.save(f"{out}/splash-globe.png", optimize=True)
print("ok")
