#!/usr/bin/env bash
# usage: scripts/sandbox.sh <dir> scripts/omc-docker.sh <bin dir> <omc home> : an `omc` in <bin dir> that runs OpenModelica's image (docker), its HOME (the Modelica Standard Library) in <omc home>
# In CI it puts <bin dir> on the PATH. Pulls the image first.
set -euo pipefail
[ $# -eq 2 ] || { sed -n 2p "$0" >&2; exit 2; }
"$(dirname "$0")/sandbox.sh" --check
image=docker.io/openmodelica/openmodelica:v1.27.1-minimal
mkdir -p "$1" "$2"
bin=$(cd "$1" && pwd -P) home=$(cd "$2" && pwd -P)
docker pull -q "$image"
printf '#!/bin/sh\nexec docker run --rm -v "$PWD:$PWD" -v "%s:/omc" -w "$PWD" -u "$(id -u):$(id -g)" --tmpfs /tmp -e HOME=/omc %s omc "$@"\n' "$home" "$image" > "$bin/omc"
chmod +x "$bin/omc"
[ -z "${GITHUB_PATH:-}" ] || echo "$bin" >> "$GITHUB_PATH"
"$bin/omc" --version
