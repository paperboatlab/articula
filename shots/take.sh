#!/usr/bin/env bash
# take.sh [<name>...]: takes the scenes beside this script (all, or those named) and moves the pictures into
# ../docs/shots/. A scene with a line "# corners <radius>" has its corners cleared (corners.sh). In a shell that sourced a copy's env.sh. A scene that fails is named at the end; the rest are taken.
set -uo pipefail
: "${PBD_NAME:?first: . <docs-next-env>/copies/<name>/env.sh}"
here=$(cd "$(dirname "$0")" && pwd)
names=("$@")
[ ${#names[@]} -gt 0 ] || { names=("$here"/*.scene.toml); names=("${names[@]##*/}"); names=("${names[@]%.scene.toml}"); }
mkdir -p "$here/../docs/shots"
failed=()
for n in "${names[@]}"; do
  SECONDS=0
  if shots run "$here/$n.scene.toml" > /dev/null; then
    mv "$here/$n-light.webp" "$here/$n-dark.webp" "$here/../docs/shots/"
    # "# corners 14" in a scene: what lies outside the rounded border of a dialog becomes clear
    r=$(sed -n 's/^# corners \([0-9]*\).*/\1/p' "$here/$n.scene.toml")
    [ -z "$r" ] || "$here/corners.sh" "$r" "$here/../docs/shots/$n-light.webp" "$here/../docs/shots/$n-dark.webp"
    echo "$n ${SECONDS}s  light $(du -k --apparent-size "$here/../docs/shots/$n-light.webp" | cut -f1) KB, dark $(du -k --apparent-size "$here/../docs/shots/$n-dark.webp" | cut -f1) KB"
  else
    failed+=("$n"); echo "$n FAILED after ${SECONDS}s"
  fi
done
[ ${#failed[@]} -eq 0 ] || { echo "failed: ${failed[*]}"; exit 1; }
