#!/usr/bin/env bash
# usage: scripts/pack.sh <out dir> [<version>] : packs the built app (npm run build, and the server in server/build
# first) as <out dir>/articula-<version>.tar.gz, the asset `paperboat app install articula` unpacks (one top folder:
# bin/, dist/, share/, ...), and prints its path. The version is package.json's, or the one given (a pre-release tag's).
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mkdir -p "$1" && cd "$1" && pwd -P)  # macOS's realpath has no -m
v=${2:-$(node -p 'require("./package.json").version')}
top=$out/articula-$v
rm -rf "$top" "$top.tar.gz"
mkdir -p "$top/bin" "$top/share"
cp bin/articula server/build/articula-server "$top/bin/"
cp share/gateway.mjs "$top/share/"  # what `paperboat share` loads: without it a shared hub has no Articula
cp -r dist examples LICENSE README.md app.toml "$top/"
cp node_modules/@paperboatlab/ui/src/marks/articula/icon.png "$top/icon.png"  # the desktop entry's icon (paperboat app install)
tar -czf "$top.tar.gz" -C "$out" "articula-$v"
rm -rf "$top"
echo "$top.tar.gz"
