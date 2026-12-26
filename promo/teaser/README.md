# Teaser

Two vertical (1080×1920) films, written as web pages and shot frame by frame.

| Page | Length | Story | Look |
|---|---|---|---|
| `film.html` | 32 s | Four friends are dealt apart, and a d20 rolls them back to one table | The app's own rendered toys, on the app's own backgrounds |
| `cartoon.html` | 30 s | The table wakes up | The toys redrawn as cartoons, with faces |

## Build

Needs Python 3, `ffmpeg`, and `pip install -r requirements.txt` with
`playwright install chromium`.

```bash
promo/teaser/build.sh            # film.html
promo/teaser/build.sh cartoon    # cartoon.html
```

The result lands in `promo/teaser/build/`, which git ignores.

## How it works

- `snap_toys.py` opens the app, builds each toy with `buildToyPreview` from
  `layer_toys.js`, and photographs it at 6x. Change a toy's SVG and the next
  build picks it up.
- `extract_art.py` pulls out what the films draw as vectors: the token faces,
  the meeple's outline (extruded into 3D while one is in the air) and the
  wordmark, traced from `images/wordmark.png`.
- Each page has a `draw(t)` that paints the frame at `t` seconds. It is a
  pure function of `t`, so any frame can be drawn alone.
- `audio.py` and `audio_cartoon.py` synthesize the music and effects, on the
  same timeline, at 120 bpm.
- `render.py` films a page. It also makes stills, the quick way to check a
  change: `python3 render.py film.html build/stills.png 2.6 9 14.7 18 23 28`

The scenes are the functions `s1`, `s2` and so on; `draw` says when each
starts. Captions are the `cap(t, from, to, lines, colour)` calls, and the web
address is at the end of the last scene. In `film.html`, a word that starts
with `*` is highlighted, and `DEAL` holds each meeple's card and its walk: as
many steps as the card says.

## Fonts

Captions are Luckiest Guy, and the city names and address are Atkinson
Hyperlegible, both from `src/fonts`. In `film.html` the lettering on the toys
is whatever the app shows: they ask for the system's `sans-serif` and `serif`.

## Credit

The token faces in `cartoon.html` carry `game-icon` classes and appear to come from
[game-icons.net](https://game-icons.net), which licenses most icons CC BY 3.0.
Credit the artists wherever that film is published.
