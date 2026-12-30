#!/bin/bash
# Start Lumen at login on this Mac (a LaunchAgent) and back it up every night at 03:17.
#   ops/install-macos.sh --backups <folder> [--data <folder>] [--port 3100] [--print]
# --print shows the two files and changes nothing. Run it again after moving the project.
# Works with macOS's default bash 3.2.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="$HOME/Library/Application Support/Lumen/data"
BACKUPS="" PORT=3100 PRINT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --data) DATA="$2"; shift 2 ;;
    --backups) BACKUPS="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --print) PRINT=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
die() { echo "Not installed: $1" >&2; exit 1; }
[ -n "$BACKUPS" ] || die "say where the backups go: --backups <folder>"
case "$DATA$BACKUPS" in *"/Mobile Documents/"*) die "keep live data and backups out of iCloud Drive" ;; esac
case "$DATA" in /*) ;; *) die "--data must be an absolute path" ;; esac
case "$BACKUPS" in /*) ;; *) die "--backups must be an absolute path" ;; esac
case "$PORT" in ''|*[!0-9]*) die "--port must be a number" ;; esac
NODE="$(command -v node)" || die "node is not on the PATH"
[ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "Node 22 or newer is needed"
[ -d "$ROOT/node_modules/@modelcontextprotocol" ] || die "run npm ci in $ROOT first"
# Never start empty next to chats that are still in the old place.
if [ -f "$ROOT/data/chats.json" ] && [ "$DATA" != "$ROOT/data" ] && [ ! -f "$DATA/chats.json" ]; then
  die "your chats are still in $ROOT/data. Stop Lumen, then copy them:
  mkdir -p \"$DATA\" && rsync -a \"$ROOT/data/\" \"$DATA/\""
fi

LOGS="$HOME/Library/Logs/Lumen"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
plist() { # label, log name, extra keys, program arguments…
  local label="$1" log="$2" extra="$3"; shift 3
  echo '<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>'
  echo "  <key>Label</key><string>$label</string>"
  echo "  <key>ProgramArguments</key><array>"
  for a in "$@"; do echo "    <string>$(xml "$a")</string>"; done
  echo "  </array>
  <key>WorkingDirectory</key><string>$(xml "$ROOT")</string>
  <key>EnvironmentVariables</key><dict>
    <key>PORT</key><string>$PORT</string>
    <key>LUMEN_DATA</key><string>$(xml "$DATA/chats.json")</string>
    <key>PATH</key><string>$(xml "$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")</string>
  </dict>
  <key>StandardOutPath</key><string>$(xml "$LOGS/$log")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOGS/$log")</string>
  <key>Umask</key><integer>63</integer>
  $extra
</dict></plist>"
}
# Restarted after a crash, not after a normal stop; at most every 30 seconds.
SERVER="$(plist local.lumen.server lumen.log '<key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>' "$NODE" "$ROOT/server.js")"
BACKUP="$(plist local.lumen.backup backup.log '<key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>17</integer></dict>' "$NODE" "$ROOT/ops/backup.js" "$BACKUPS")"
if [ "$PRINT" = 1 ]; then printf '%s\n%s\n' "$SERVER" "$BACKUP"; exit 0; fi

[ "$(uname)" = Darwin ] || die "this is not a Mac"
GUI="gui/$(id -u)"
launchctl bootout "$GUI/local.lumen.server" 2>/dev/null && sleep 2 || true
launchctl bootout "$GUI/local.lumen.backup" 2>/dev/null || true
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then die "port $PORT is in use. Stop the Lumen that already runs there first."; fi
AGENTS="$HOME/Library/LaunchAgents"
mkdir -p "$AGENTS" "$LOGS" "$DATA" "$BACKUPS"
printf '%s\n' "$SERVER" > "$AGENTS/local.lumen.server.plist"
printf '%s\n' "$BACKUP" > "$AGENTS/local.lumen.backup.plist"
plutil -lint "$AGENTS/local.lumen.server.plist" "$AGENTS/local.lumen.backup.plist"
launchctl bootstrap "$GUI" "$AGENTS/local.lumen.server.plist"
launchctl bootstrap "$GUI" "$AGENTS/local.lumen.backup.plist"
i=0
until curl -fs -o /dev/null "http://localhost:$PORT/api/config"; do
  i=$((i + 1)); [ $i -lt 40 ] || { tail -5 "$LOGS/lumen.log" >&2; echo "Installed, but Lumen does not answer. See $LOGS/lumen.log" >&2; exit 1; }
  sleep 0.5
done
echo "Lumen runs at http://localhost:$PORT and starts at login.
Data:    $DATA
Logs:    $LOGS
Backups: $BACKUPS (every night at 03:17)"
