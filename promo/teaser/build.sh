#!/usr/bin/env bash
# Builds a teaser into build/. Usage: build.sh [film|cartoon]
set -euo pipefail
cd "$(dirname "$0")"
film="${1:-film}"
case "$film" in
  film)    audio=audio.py;         out=togetherness-table-teaser.mp4 ;;
  cartoon) audio=audio_cartoon.py; out=togetherness-table-teaser-cartoon.mp4 ;;
  *) echo "Usage: $0 [film|cartoon]"; exit 1 ;;
esac
mkdir -p build/toys

python3 extract_art.py ../.. build/art.js

if [ "$film" = film ]; then
  port="${PORT:-3997}"
  python3 -m http.server "$port" --bind 127.0.0.1 --directory ../../src >/dev/null 2>&1 &
  server=$!
  trap 'kill $server 2>/dev/null || true' EXIT
  sleep 1
  python3 snap_toys.py "http://127.0.0.1:$port" build/toys
fi

python3 "$audio" build/audio.wav
python3 render.py "$film.html" build/a.mp4 0 450 & a=$!
python3 render.py "$film.html" build/b.mp4 450 end & b=$!
wait $a; wait $b
printf "file a.mp4\nfile b.mp4\n" > build/parts.txt
ffmpeg -v error -y -f concat -i build/parts.txt -i build/audio.wav -map 0:v -map 1:a -c:v copy \
  -af loudnorm=I=-15:TP=-1.5 -ar 48000 -c:a aac -b:a 192k -movflags +faststart "build/$out"
echo "promo/teaser/build/$out"
