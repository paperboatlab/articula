#!/usr/bin/env bash
# usage: scripts/sandbox.sh -- scripts/pack-check.sh <articula-<version>.tar.gz> <dir> : shares a made-up hub with the
# archive installed, signs in as a guest and opens Articula: its page, its script, its docs, and who it says the guest
# is. <dir> has a release archive of each other app: Malachite and Simplicial, which every shared hub runs on, and Julix,
# when it is there: then the hub is shared a second time, with Julix beside. The share is the terminal's own with a
# developer code (`paperboat share <hub folder> --run-code`): on this computer only, no Tailscale and no service, and it
# takes the apps as they are unpacked. `--open` instead would install the apps it has no record of over them.
set -euo pipefail
pid=
# what the check starts, it stops: the share, and the sandbox's paperboatd and podman pause process when they didn't
# run before (an npm test of the same sandbox)
pause=${XDG_RUNTIME_DIR:-/nonexistent}/libpod/tmp/pause.pid
had_daemon=$(paperboat daemon status >/dev/null 2>&1 && echo 1 || true)
had_pause=$([ -f "$pause" ] && kill -0 "$(cat "$pause")" 2>/dev/null && echo 1 || true)
scripts/sandbox.sh --check  # its podman info starts the pause process
tgz=$(realpath "$1")
others=$(realpath "$2")
here=$(mktemp -d)
unshare() { [ -z "$pid" ] || { kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null || true; }; pid=; }
stop() {
  unshare
  [ -n "$had_daemon" ] || paperboat daemon stop >/dev/null 2>&1 || true
  [ -n "$had_pause" ] || [ ! -f "$pause" ] || kill "$(cat "$pause")" 2>/dev/null || true
  rm -rf "$here"
}
trap stop EXIT
fail() { echo "pack-check.sh: $1" >&2; [ ! -f "$here/share.log" ] || cat "$here/share.log" >&2; exit 1; }

export PAPERBOAT_HOME=$here/home  # no app but these
installed() { mkdir -p "$PAPERBOAT_HOME/apps/$1" && tar -xzf "$2" -C "$PAPERBOAT_HOME/apps/$1" --strip-components=1; }
installed articula "$tgz"
# the archive of $1 in <dir>, and never a guess which: a release may have more than one for Linux (Malachite's -app)
other() {
  local all
  mapfile -t all < <(cd "$others" && compgen -G "$1-*.tar.gz")
  [ ${#all[@]} = 1 ] || fail "$others has ${#all[@]} archives of $1 and must have exactly one${all[*]:+: ${all[*]}}"
  installed "$1" "$others/${all[0]}"
}
for app in malachite simplicial; do other "$app"; done
paperboat hub new "Furuta Lab" --in "$here/hub" >/dev/null

# the hub shared, and a guest in it. $1: with what, for the messages
guest() {
  local base code app="$here/app"
  : >"$here/share.log"  # not the lines of the share before
  PAPERBOAT_SHARE_PORT=$(node -e 's=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})') \
    paperboat share "$here/hub" --run-code >"$here/share.log" 2>&1 &
  pid=$!
  for _ in $(seq 120); do grep -q '^Developer code' "$here/share.log" && break; kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  base=$(sed -n 's/^Shared hub \(.*\)\/$/\1/p' "$here/share.log")
  code=$(sed -n 's/^Developer code in //p' "$here/share.log")
  [ -n "$base" ] && [ -n "$code" ] || fail "the hub isn't shared ($1)"
  rm -f "$here/cookies"
  as() { curl -sS --max-time 10 -b "$here/cookies" -c "$here/cookies" -H "Origin: $(cut -d/ -f1-3 <<< "$base")" "$@"; }
  as -o /dev/null --data-urlencode "name=Ada" --data-urlencode "code=$(cat "$code")" "$base/auth/sign-in" || fail "the hub doesn't answer ($1)"
  [ "$(as -o "$app" -w '%{http_code}' "$base/articula/")" = 200 ] || fail "a guest doesn't get Articula ($1)"
  grep -q 'data-app="articula"' "$app" || fail "what a guest gets isn't Articula's page ($1)"
  [ "$(as -o /dev/null -w '%{http_code}' "$base/articula/main.js")" = 200 ] || fail "the page a guest gets has no script ($1)"
  as "$base/articula/docs/reader/help.json" | grep -q '"articula.panel.files"' || fail "a guest doesn't get the docs F1 opens ($1)"
  [ "$(as -o /dev/null -w '%{http_code}' "$base/articula/docs/no-such-page.html")" = 404 ] || fail "a docs page that isn't there isn't a 404 ($1)"
  as "$base/articula/live/access" | grep -q '"name":"Ada"' || fail "Articula doesn't know its guest ($1)"
  unshare
  echo "pack-check.sh: a guest of a shared hub gets Articula from $(basename "$tgz") ($1)"
}
guest "with Malachite and Simplicial"
if compgen -G "$others/julix-*.tar.gz" >/dev/null; then
  other julix
  guest "with Julix beside"
fi
