#!/usr/bin/env bash
# Print every address the game can be opened at, and whether the local server is up.
#   tools/urls.sh          show the addresses
#   tools/urls.sh --start  also start the local server (from the main checkout) if it is down
set -u
PORT=8765
ROOT="$(git -C "$(dirname "$0")" worktree list --porcelain | awk 'NR==1{print $2}')"

up() { curl -s -o /dev/null --max-time 2 -w '%{http_code}' "http://127.0.0.1:$PORT/index.html" | grep -q 200; }

if ! up && [ "${1:-}" = "--start" ]; then
  (cd "$ROOT" && nohup python3 -m http.server "$PORT" --bind 0.0.0.0 >/dev/null 2>&1 &)
  sleep 1
fi

echo "Uptime Tycoon"
if up; then
  pid=$(pgrep -f "http.server $PORT" | head -1)
  echo "  Local server: UP (pid ${pid:-?}, serving $(readlink /proc/${pid:-0}/cwd 2>/dev/null || echo '?'))"
  echo "    this machine: http://localhost:$PORT/"
  for ip in $(hostname -I); do
    case "$ip" in
      192.168.*|10.*) echo "    LAN (phone on wifi): http://$ip:$PORT/" ;;
      100.*)          echo "    Tailscale:           http://$ip:$PORT/" ;;
    esac
  done
else
  echo "  Local server: DOWN  (run: tools/urls.sh --start)"
fi
echo "  GitHub Pages (public, auto-deploys from main): https://paulmez.github.io/mezuptimetycoon/"
echo "  Claude artifact (private phone link):           https://claude.ai/artifact/Cgtjfq8t93YAzzi27CDjHc"
