#!/usr/bin/env bash
# Records the demo clip: a terminal beside a made-up house in a throwaway Home
# Assistant. Needs uv, bun, chromium, Xvfb, ffmpeg and Linux's user namespaces.
#   GW_DEMO_TAKE=<folder> scripts/demo/make.sh [clip|wide|tall]
# clip is the footage for docs/demos/ha-bridge.demo.yml; wide and tall are for
# the silent loops, which loops.sh cuts.
set -euo pipefail
framing=${1:-clip}
take=$(realpath "${GW_DEMO_TAKE:?the folder to leave the clip in}")
repo=$(cd "$(dirname "$0")/../.." && pwd)
tools=${XDG_CACHE_HOME:-$HOME/.cache}/ha-bridge-demo
home_assistant=2026.12.4
xterm=6.0.0
font="${XDG_CACHE_HOME:-$HOME/.cache}/groundwork/geist-mono-1.10.0/GeistMono[wght].ttf"
[[ -f $font ]] || {
  echo "no $font: groundwork-pages fetches it the first time it records a terminal" >&2
  exit 1
}

# Everything that needs the network happens here, before any of it starts
mkdir -p "$tools"
cd "$repo"
if [[ ! -x $tools/ha-$home_assistant/bin/hass ]]; then
  uv venv --quiet --clear --python 3.14 "$tools/ha-$home_assistant"
  python=$tools/ha-$home_assistant/bin/python
  uv pip install --quiet --python "$python" "homeassistant==$home_assistant"
  # What its web page and the lights need, and what those need in turn
  "$python" scripts/demo/requirements.py frontend template hassio image_upload \
    camera stream recorder assist_pipeline infrared radio_frequency |
    uv pip install --quiet --python "$python" --requirements -
fi
if [[ ! -d $tools/xterm-$xterm/node_modules/@xterm/xterm ]]; then
  mkdir -p "$tools/xterm-$xterm"
  (cd "$tools/xterm-$xterm" && echo '{}' >package.json && bun add --silent --exact "@xterm/xterm@$xterm")
fi
bun run build >/dev/null

work=$(mktemp -d /tmp/ha-bridge-demo.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/home" "$work/run"
ln -s "$repo/dist/ha-bridge" "$work/bin/ha-bridge"

# Its own network with nothing but 127.0.0.1, and its own processes, which all
# end with it. The real bridge's socket and config are covered over, so nothing
# here can read them.
export DEMO_WORK=$work DEMO_TAKE=$take DEMO_FRAMING=$framing DEMO_FONT=$font
export DEMO_HASS=$tools/ha-$home_assistant/bin/hass
export DEMO_XTERM=$tools/xterm-$xterm/node_modules/@xterm/xterm
# shellcheck disable=SC2016 # expanded inside the namespace
unshare --user --map-current-user --keep-caps --net --pid --mount --fork --kill-child --mount-proc -- \
  bash -c '
    set -euo pipefail
    ip link set lo up
    for folder in /tmp/.X11-unix "/run/user/$(id -u)" "$HOME/.config/ha-bridge"; do
      [[ ! -d $folder ]] || mount -t tmpfs -o mode=700 tmpfs "$folder"
    done
    [[ $(ip -br link | cut -d" " -f1) == lo ]] || { echo "more than lo here, not started" >&2; exit 1; }
    unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY DISPLAY
    exec bun scripts/demo/record.ts'
