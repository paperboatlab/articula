#!/usr/bin/env bash
# usage: scripts/test-shared.sh [node --test options] : three people of one shared hub, end to end (test/shared/),
# one scenario at a time, in this checkout's sandbox. Set CHROME to a Chrome or Chromium, or the browser ones skip.
set -euo pipefail
cd "$(dirname "$0")/.."
# the computer's first start before the scenarios (test/shared/first.ts), so none of them waits for it
exec scripts/sandbox.sh -- nice -n 15 bash -c \
  'node --test test/shared/first.ts && exec node --test --test-concurrency=1 "$@" test/shared/*.test.ts' bash "$@"
