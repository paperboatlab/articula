#!/usr/bin/env bash
# usage: scripts/build-pbr-service.sh [<cmake configure args>...] : Paperboat's results service, paperboat-pbr, for the
# tests of /__paperboat/pbr, once server/build is configured: from the Paperboat source that build has
# (server/cmake/pins.cmake), so the service and the server's own library are of one commit. In server/build/pbr-service.
# Prints its path for `eval` or $GITHUB_ENV:
#   PBR_SERVICE=<checkout>/server/build/pbr-service/paperboat-pbr
# Niced, two jobs (JOBS).
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${BUILD_DIR:-server/build}
export CMAKE_GENERATOR=${CMAKE_GENERATOR:-Ninja} CMAKE_BUILD_PARALLEL_LEVEL=${JOBS:-2}
[ -f "$dir/CMakeCache.txt" ] || { echo "build-pbr-service.sh: no build in $dir: configure the server first" >&2; exit 1; }
# a checkout the configure was told to take instead of the pinned one, or the one it unpacked
src=$(sed -n 's/^FETCHCONTENT_SOURCE_DIR_PAPERBOAT_SRC:[A-Z]*=//p' "$dir/CMakeCache.txt")
[ -n "$src" ] || src=$dir/_deps/paperboat_src-src
nice -n 15 cmake -S "$src" -B "$dir/pbr-service" -DCMAKE_BUILD_TYPE=Release -DPAPERBOAT_BUILD_TESTS=OFF "$@" >&2
nice -n 15 cmake --build "$dir/pbr-service" --target paperboat-pbr >&2
echo "PBR_SERVICE=$(cd "$dir/pbr-service" && pwd)/paperboat-pbr"
