"""Pulls the art the films draw as vectors out of the repo, into one script:
ICON (token faces), MEE (the meeple's front outline) and WM (the wordmark,
traced from images/wordmark.png). Usage: extract_art.py REPO OUT.js"""
import json, re, sys
import numpy as np
import potrace
from PIL import Image

repo, out = sys.argv[1:]
token = open(f'{repo}/src/toy/token_glass.svg').read()
icons = {}
for name in ('goblin-head', 'woman-elf-face', 'cowled', 'dragon-head', 'wizard-face'):
    icons[name] = re.search(r'\sd="([^"]+)"', token[token.index(f'game-icon {name}'):]).group(1)

meeple = open(f'{repo}/src/toy/meeple.svg').read()
laying = meeple[meeple.index('orientation orientation_laying'):]
outline = next(re.search(r'\sd="([^"]*)', p).group(1)
               for p in re.findall(r'<path.*?/>', laying, re.S) if 'fill:#ffffff' in p)

SCALE = 8
image = Image.open(f'{repo}/images/wordmark.png').convert('RGBA')
page = Image.new('RGBA', image.size, 'white')
page.alpha_composite(image)
title = np.array(page.convert('L'))[8:104, 120:700]
words = []
for left, right in ((0, 398), (398, 580)):   # Togetherness | Table
    word = Image.fromarray(title[:, left:right])
    big = np.array(word.resize((word.width * SCALE, word.height * SCALE), Image.LANCZOS))
    pt = lambda p: f'{p.x / SCALE:.2f} {p.y / SCALE:.2f}'
    d = ''
    for curve in potrace.Bitmap(big >= 128).trace(turdsize=30, alphamax=1.1, opttolerance=.6):
        d += 'M' + pt(curve.start_point)
        for s in curve.segments:
            d += f'L{pt(s.c)}L{pt(s.end_point)}' if s.is_corner else f'C{pt(s.c1)} {pt(s.c2)} {pt(s.end_point)}'
        d += 'Z'
    xs = np.where(big < 128)[1]
    words.append([d, float(xs.min() + xs.max()) / 2 / SCALE])

with open(out, 'w') as f:
    f.write(f'const ICON={json.dumps(icons)},MEE={json.dumps(outline)},WM={json.dumps(words)}\n')
