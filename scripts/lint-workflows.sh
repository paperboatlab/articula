#!/usr/bin/env bash
# usage: scripts/lint-workflows.sh [<workflow>...] : lint .github/workflows/*.yml (actionlint when installed, else a YAML parse)
# A workflow GitHub can't parse never runs and says so nowhere but its own run list: a tag would start no release.
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || set -- .github/workflows/*.y*ml .github/actions/*/action.yml
# actionlint reads workflows only: an action gets the YAML parse
if command -v actionlint >/dev/null; then
  workflows=()
  for f in "$@"; do [[ $f == */actions/* ]] || workflows+=("$f"); done
  exec actionlint -shellcheck= "${workflows[@]}"
fi
command -v python3 >/dev/null && python3 -c 'import yaml' 2>/dev/null ||
  { echo "lint-workflows.sh: needs actionlint, or python3 with PyYAML (python3-yaml)" >&2; exit 1; }
python3 - "$@" <<'PY'
import sys, yaml
bad = 0
for f in sys.argv[1:]:
    try:
        doc = yaml.safe_load(open(f))
        # `on` parses as True in YAML 1.1
        if "/actions/" in f:
            if not isinstance(doc, dict) or "runs" not in doc:
                raise ValueError("not an action: no `runs`")
        elif not isinstance(doc, dict) or "jobs" not in doc or not ({"on", True} & doc.keys()):
            raise ValueError("not a workflow: no `on` or `jobs`")
        print(f"ok   {f}")
    except (yaml.YAMLError, ValueError) as e:
        bad += 1
        print(f"FAIL {f}: {e}", file=sys.stderr)
sys.exit(1 if bad else 0)
PY
