# the folders and the hub that the Start page lists as recent; opening this folder adds "pendulum" on top
cat > "$PAPERBOAT_HOME/recent.json" <<EOF
{
  "version": 1,
  "recent": [
    { "app": "articula", "at": $(($(date +%s) - 3600)), "hub": "h_my2wexotca029884", "kind": "hub", "path": "$HOME/Furuta Lab" },
    { "app": "articula", "at": $(($(date +%s) - 86400)), "kind": "folder", "path": "$HOME/motor" },
    { "app": "articula", "at": $(($(date +%s) - 172800)), "kind": "folder", "path": "$HOME/tank-loop" }
  ]
}
EOF
