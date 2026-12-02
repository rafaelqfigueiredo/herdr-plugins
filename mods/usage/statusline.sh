#!/bin/sh
set -eu
target="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/data/usage-limits.json"
mkdir -p "$(dirname "$target")"
input=$(cat)
tmp="$target.$$"
printf '{"captured_at":%s,"input":%s}' "$(date +%s)" "$input" > "$tmp"
mv "$tmp" "$target"
if [ $# -gt 0 ]; then
  printf '%s' "$input" | "$@"
fi
