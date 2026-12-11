#!/usr/bin/env python3
"""Derive the transparent glass icon master (candidate B, Ren 2026-12-10) from its opaque render.

Usage: python3 scripts/gen-glass-icon-master.py [source.png] [out.png]
  default source: brand-src/maki-icon-glass-b.png           (1254x1254, pale #EEF1F4-like ground)
  default out:    brand-src/maki-icon-glass-b-alpha.png     (square RGBA, wide framing, COMMITTED)
                  + brand-src/maki-icon-glass-b-alpha.json  (measurements)

Needs numpy + Pillow. numpy is NOT needed by the normal build: the output master is committed and
scripts/gen-brand-icons.py (Pillow only) derives every public icon from it. Re-run this script only
when the source render changes, e.g. with a venv: ~/csp-venv/bin/python scripts/gen-glass-icon-master.py

Why not the old floodfill/pocket key (gen-brand-icons.py v3): the glass interior is close to the
background colour, so a key that removes bg-coloured pixels punches holes through the body that show
on dark backgrounds. Instead (prototype alpha-prototype.py, refined):
  1. Background: robust quadratic surface fit (1, x, y, x², xy, y² per channel) to the 90px border,
     4 iterations dropping border pixels > 10 from the current fit (removes the vignette/gradient).
  2. dist = max-channel |pixel − bg|.  alpha = smoothstep(dist, 4 → 42); alpha < 0.015 → 0.
  3. Floor shadow: soft pixels darker than bg in EVERY channel (dist < 42) that lie outside the
     character silhouette (solid mask dist > 42, closed, holes filled, dilated 6px) or on the floor
     band (bottom 25 % of the render, under the logs) use the minimal darkening alpha
     1 − min(pixel/bg) instead, so on dark backgrounds the (warm-tinted) shadow becomes a faint dark
     tint instead of a pale grey smear. The glass body keeps the prototype alpha (its darker-grey
     glass stays visible on dark grounds); amber logs are > 42 away from bg and are unaffected.
  4. Colour decontamination against the estimated bg: fg = (pixel − (1 − a)·bg) / a (a floored at
     0.08 for the division), original pixel kept where alpha > 0.98. Composited back over the
     estimated bg this reproduces the source.
  5. Framing: character bbox = dist > 16 (shadow included), square canvas side = bbox width / 0.81,
     bbox centred.
Deterministic: no randomness; same source → same output bytes (Pillow PNG, optimize=False).
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'brand-src' / 'maki-icon-glass-b.png'
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / 'brand-src' / 'maki-icon-glass-b-alpha.png'

CHAR_W = 0.81            # character bbox width / canvas width (brief: 78–84 %)
BORDER = 90              # px band used for the background fit
LO, HI = 4.0, 42.0       # smoothstep range of the alpha ramp (max-channel distance)
BBOX_T = 16              # distance counted as "character" for the bbox
SHADOW_MAX = 42          # a shadow pixel is darker than bg in every channel by at most this much
FLOOR_Y = 0.75           # rows below this fraction of the height are floor (under the logs, below the body)

im = np.asarray(Image.open(SRC).convert('RGB')).astype(np.float64)
h, w, _ = im.shape

# 1. background surface
yy, xx = np.mgrid[0:h, 0:w]
x = xx / (w - 1) * 2 - 1
y = yy / (h - 1) * 2 - 1
feat = np.stack([np.ones_like(x), x, y, x * x, x * y, y * y], axis=-1)
border = np.zeros((h, w), bool)
border[:BORDER, :] = border[-BORDER:, :] = border[:, :BORDER] = border[:, -BORDER:] = True
mask = border.copy()
for _ in range(4):
    coef, *_ = np.linalg.lstsq(feat[mask], im[mask], rcond=None)
    bg = feat @ coef
    mask = border & (np.max(np.abs(im - bg), axis=2) < 10)
bg = np.clip(bg, 1, 254)
diff = im - bg
dist = np.max(np.abs(diff), axis=2)

# 2. prototype alpha
t = np.clip((dist - LO) / (HI - LO), 0, 1)
alpha = t * t * (3 - 2 * t)

# 3. silhouette (solid mask, holes filled, dilated) → floor shadow outside it
solid = Image.fromarray(((dist > HI) * 255).astype(np.uint8))
solid = solid.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))   # close 2px gaps
outside = solid.copy()
from PIL import ImageDraw  # noqa: E402
for seed in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
    if outside.getpixel(seed) == 0:
        ImageDraw.floodfill(outside, seed, 128)
inside = np.asarray(outside) != 128                       # solid + enclosed holes
inside = np.asarray(Image.fromarray((inside * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(13))) > 0
floor = (yy >= FLOOR_Y * h) & (dist < SHADOW_MAX)
shadow = np.all(diff < 0, axis=2) & (dist < SHADOW_MAX) & ~inside
soft = floor | shadow
# minimal unmixing alpha: the smallest alpha for which fg stays inside [0, 255] in every channel
a_min = np.max(np.where(diff < 0, -diff / bg, diff / (255 - bg)), axis=2)
alpha = np.where(soft, np.minimum(alpha, a_min), alpha)
alpha[alpha < 0.015] = 0

# 4. decontaminate
a = np.maximum(alpha, 0.08)[..., None]
fg = np.clip((im - (1 - a) * bg) / a, 0, 255)
fg = np.where(alpha[..., None] > 0.98, im, fg)
rgba = np.dstack([np.rint(fg), np.rint(alpha * 255)]).astype(np.uint8)
rgba[alpha == 0, :3] = 0                                  # tidy fully transparent pixels

# 5. framing
ys, xs = np.where(dist > BBOX_T)
x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
cw, ch = x1 - x0, y1 - y0
side = round(cw / CHAR_W)
ox, oy = round((side - cw) / 2) - x0, round((side - ch) / 2) - y0
canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
canvas.alpha_composite(Image.fromarray(rgba, 'RGBA'), (max(ox, 0), max(oy, 0)), (max(-ox, 0), max(-oy, 0)))
canvas.save(OUT)

bgc = bg[h // 2, w // 2]
meta = {
    'source': SRC.name, 'source_size': [w, h], 'bg_center_rgb': [round(v) for v in bgc],
    'bbox': {'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1}, 'canvas': side, 'offset': [ox, oy],
    'char_width': round(cw / side, 4), 'char_height': round(ch / side, 4),
    'alpha': {'method': 'smoothstep(maxdist,4,42); darkening-tint alpha for floor shadow', 'soft_px': int(soft.sum()),
              'opaque_px': int((rgba[..., 3] == 255).sum()), 'transparent_px': int((rgba[..., 3] == 0).sum())},
}
OUT.with_suffix('.json').write_text(json.dumps(meta, indent=1) + '\n')
print(json.dumps(meta))
