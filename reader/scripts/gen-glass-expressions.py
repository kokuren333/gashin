#!/usr/bin/env python3
"""Derive public/brand/expressions-glass/*.webp from the glass expression set
(~/workspace/goals/slophilia/files/gashin-assets/maki-assets-glass/expressions/,
Ren approved 2026-12-10 23:34). Run by hand; outputs are committed, like the
v3 set in public/brand/expressions-v3/ (Calm theme).

Head-width normalization: encourage/thinking have narrow poses, so the 81%
character-width framing makes their heads look larger (char_height 0.85/0.84
vs 0.69-0.75 for the rest, per the set's measurement JSON). Those two are
scaled down so char_height matches the set median (~0.74) and re-centred.
"""
import json
import os
import sys

from PIL import Image

SRC = os.path.expanduser(
    "~/workspace/goals/slophilia/files/gashin-assets/maki-assets-glass/expressions"
)
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "brand", "expressions-glass")
NAMES = ["normal", "joy", "encourage", "thinking", "teaching", "surprised", "cheer", "sleepy"]
TARGET_CHAR_HEIGHT = 0.74
SIZE = 512


def main() -> int:
    os.makedirs(OUT, exist_ok=True)
    for name in NAMES:
        src = os.path.join(SRC, f"maki-expr-{name}.png")
        meta = json.load(open(os.path.join(SRC, f"maki-expr-{name}.json")))
        im = Image.open(src).convert("RGBA")
        scale = min(1.0, TARGET_CHAR_HEIGHT / meta["char_height"])
        inner = round(SIZE * scale)
        resized = im.resize((inner, inner), Image.LANCZOS)
        canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
        canvas.paste(resized, ((SIZE - inner) // 2, (SIZE - inner) // 2), resized)
        out = os.path.join(OUT, f"{name}.webp")
        canvas.save(out, "WEBP", quality=88, alpha_quality=100, method=6)
        print(f"{name}: char_height={meta['char_height']:.3f} scale={scale:.3f} -> {out} ({os.path.getsize(out)} B)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
