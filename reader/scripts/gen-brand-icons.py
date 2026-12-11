#!/usr/bin/env python3
"""Deterministic brand icon set (wide framing). Pillow only — no numpy.

Usage: python3 scripts/gen-brand-icons.py [public_dir] [--contact PATH]

Entrance symbol = glass icon candidate B (透明ガラス＋炎, Ren 2026-12-10). Source of truth is the
COMMITTED transparent master brand-src/maki-icon-glass-b-alpha.png, derived from the opaque render
brand-src/maki-icon-glass-b.png by scripts/gen-glass-icon-master.py (numpy; see its docstring for
the alpha method). That master is already square with the wide framing (full figure + margin,
character width 81 %), so every icon here is a plain resize:

  brand/icon-192.png          transparent  header lockup + exercise header chips
  brand/icon-512.png          transparent  app-icon size variant
  brand/kuma-256.png          transparent  256px icon (expression fallback + share image)
  brand/kuma-512.png          opaque #EEF1F4  legacy app-icon path
  brand/apple-touch-icon.png  opaque #EEF1F4  180px
  brand/favicon.png           opaque #EEF1F4  32px
  favicon.ico                 opaque #EEF1F4  16/32/48

Ren 2026-12-10 23:04: EVERY icon is remade from glass B, kuma-256 included. The in-scene
expression set is glass too (23:34, brand/expressions-glass/, gen-glass-expressions.py);
brand/expressions-v3/ remains for the Calm theme.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
args = sys.argv[1:]


def opt(name):
    if name in args:
        i = args.index(name)
        v = args[i + 1]
        del args[i:i + 2]
        return Path(v)
    return None


opt('--v3-master')  # legacy flag, ignored: kuma-256 is glass B now (kept so old callers don't break)
CONTACT = opt('--contact')
PUB = Path(args[0]) if args else ROOT / 'public'
GLASS = ROOT / 'brand-src' / 'maki-icon-glass-b-alpha.png'
GROUND = (0xEE, 0xF1, 0xF4)    # tokens.css --bg (v4); opaque variants sit on it

brand = PUB / 'brand'
brand.mkdir(parents=True, exist_ok=True)

# ---------- glass icon (entrance symbol) ----------
glass = Image.open(GLASS).convert('RGBA')
assert glass.width == glass.height, 'glass master must be square (framed)'
opaque = Image.new('RGBA', glass.size, GROUND + (255,))
opaque.alpha_composite(glass)
opaque = opaque.convert('RGB')


def g(size, transparent):
    return (glass if transparent else opaque).resize((size, size), Image.LANCZOS)


g(192, True).save(brand / 'icon-192.png', optimize=True)
g(256, True).save(brand / 'kuma-256.png', optimize=True)
g(512, True).save(brand / 'icon-512.png', optimize=True)
g(512, False).save(brand / 'kuma-512.png', optimize=True)
g(180, False).save(brand / 'apple-touch-icon.png', optimize=True)
g(32, False).save(brand / 'favicon.png', optimize=True)
g(48, False).save(PUB / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)],
                  append_images=[g(16, False), g(32, False)])
a = glass.getchannel('A')
print(f'glass master {glass.width}x{glass.height}  alpha extrema {a.getextrema()}  '
      f'alpha bbox {a.getbbox()}  ground #{GROUND[0]:02X}{GROUND[1]:02X}{GROUND[2]:02X}')

# ---------- optional verification contact sheet ----------
if CONTACT:
    grounds = [('light #EEF1F4', GROUND), ('white', (255, 255, 255)), ('dark #121720', (18, 23, 32)), ('navy #1C304C', (28, 48, 76))]
    sheet = Image.new('RGB', (1100, 1060), (250, 250, 250))
    dr = ImageDraw.Draw(sheet)
    for j, (label, c) in enumerate(grounds):
        tile = Image.new('RGBA', (256, 256), c + (255,))
        tile.alpha_composite(Image.open(brand / 'icon-512.png').resize((256, 256), Image.LANCZOS))
        sheet.paste(tile.convert('RGB'), (20 + j * 270, 20))
        dr.text((20 + j * 270, 282), f'icon-512 on {label}', fill=(0, 0, 0))
    small = [(192, 'icon-192.png'), (48, 'icon-192.png'), (32, 'icon-192.png'), (24, 'icon-192.png')]
    for row, (label, c) in enumerate([grounds[0], grounds[2]]):
        for j, (size, f) in enumerate(small):
            tile = Image.new('RGBA', (200, 200), c + (255,))
            ic = Image.open(brand / f).resize((size, size), Image.LANCZOS)
            tile.alpha_composite(ic, ((200 - size) // 2, (200 - size) // 2))
            sheet.paste(tile.convert('RGB'), (20 + j * 210, 310 + row * 230))
            dr.text((20 + j * 210, 512 + row * 230), f'{size}px on {label}', fill=(0, 0, 0))
    for j, f in enumerate(['favicon.png', 'apple-touch-icon.png', 'kuma-256.png (glass B)']):
        ic = Image.open(brand / f.split(' ')[0]).convert('RGBA')
        tile = Image.new('RGBA', (260, 260), (255, 255, 255, 255))
        tile.alpha_composite(ic, ((260 - ic.width) // 2, (260 - ic.height) // 2))
        sheet.paste(tile.convert('RGB'), (20 + j * 280, 770))
        dr.text((20 + j * 280, 1036), f, fill=(0, 0, 0))
    sheet.save(CONTACT)
    print(f'contact sheet {CONTACT}')
