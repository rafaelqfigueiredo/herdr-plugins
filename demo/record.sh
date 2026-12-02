#!/bin/sh
set -eu
if [ $# -ne 1 ]; then
  echo "usage: demo/record.sh <plugin>" >&2
  exit 1
fi
name=$1
here=$(cd "$(dirname "$0")" && pwd)
html="$here/$name/demo.html"
out="$here/../docs/$name"
[ -f "$html" ] || { echo "missing $html" >&2; exit 1; }

fps=8
duration=$(sed -n 's/.*name="demo-duration" content="\([0-9.]*\)".*/\1/p' "$html")
total=$(awk "BEGIN { print int($duration * $fps) }")
frames=$(mktemp -d)

mkdir -p "$out"
seq 0 "$total" | xargs -P 6 -I{} "$here/frame.sh" {} "$fps" "$frames" "$html"

ffmpeg -y -loglevel error -framerate $fps -i "$frames/%04d.png" -c:v libx264 -pix_fmt yuv420p -crf 20 -movflags +faststart "$out/demo.mp4"
ffmpeg -y -loglevel error -framerate $fps -i "$frames/%04d.png" \
  -vf "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" "$out/demo.gif"
rm -rf "$frames"
ls -lh "$out"
