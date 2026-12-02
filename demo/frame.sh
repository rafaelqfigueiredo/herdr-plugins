#!/bin/sh
set -eu
index=$1
fps=$2
dir=$3
html=$4
chrome="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
t=$(awk "BEGIN { printf \"%.3f\", $index / $fps }")
name=$(printf %04d "$index")
"$chrome" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1280,720 --screenshot="$dir/$name.png" "file://$html?t=$t" >/dev/null 2>&1
