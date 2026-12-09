#!/usr/bin/env bash
# usage: scripts/format-cpp.sh [--check] : clang-format the tracked C++ (.clang-format); --check only reports.
# clang-format is clang-format-node's, from node_modules (npm ci), so every machine runs the same version.
set -euo pipefail
cd "$(dirname "$0")/.."
cf=node_modules/.bin/clang-format
[ -x "$cf" ] || { echo "format-cpp.sh: no $cf; run npm ci" >&2; exit 1; }
mode=(-i)
[ "${1:-}" = --check ] && mode=(--dry-run --Werror)
# said.hpp is written by npm run docs:export, which checks it byte for byte; examples/dc-drive-cpp is generated too
# (its own .clang-format turns formatting off there, for editors as well).
git ls-files -z '*.cpp' '*.hpp' '*.h' '*.cc' ':!server/include/articula/said.hpp' | xargs -0 -n 4 -P "$(nproc 2>/dev/null || echo 4)" "$cf" "${mode[@]}"
