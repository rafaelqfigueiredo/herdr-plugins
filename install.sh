#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
target="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods"
mkdir -p "$target"
for mod in "$here"/mods/*/; do
  name=$(basename "$mod")
  mkdir -p "$target/$name"
  cp -R "$mod". "$target/$name/"
  echo "installed $name"
done
