#!/usr/bin/env bash
# Records and cuts the two silent loops, wide (16:9) and tall (4:5, at phone
# size): the light comes on, then turns turquoise, and the end fades into the
# start. Needs what make.sh needs, and jq.
#   scripts/demo/loops.sh <folder to put them in>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath "${1:?the folder to put the loops in}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fade=0.5
before=2.5 # from the first key to Enter, which puts the light on
enc=(-an -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart)

for framing in wide tall; do
  take=$work/$framing
  mkdir "$take"
  GW_DEMO_TAKE=$take "$here/make.sh" "$framing"

  # The start is taken early enough to fade in under the end
  lit=$(jq '.keys[0].t' "$take/marks.json")
  end=$(jq '.steps[-1].end' "$take/marks.json")
  start=$(jq -n "$lit - $before")
  join=$(jq -n "$end - $start - 2 * $fade")
  ffmpeg -v error -y -i "$take/clip.mp4" -filter_complex "
[0:v]trim=$start:$end,setpts=PTS-STARTPTS,fps=60,split[m][h];
[m]trim=start=$fade,setpts=PTS-STARTPTS[m1];
[h]trim=0:$fade,setpts=PTS-STARTPTS[h1];
[m1][h1]xfade=duration=$fade:offset=${join}[v]" -map '[v]' "${enc[@]}" "$work/$framing.mp4"

  hash=$(sha256sum "$work/$framing.mp4" | cut -c1-12)
  name=$out/ha-bridge-loop-$framing-$hash
  cp "$work/$framing.mp4" "$name.mp4"
  # The poster is the room with its light on
  ffmpeg -v error -y -ss 3 -i "$name.mp4" -frames:v 1 -c:v libwebp -quality 85 "$name.webp"
  echo "$name.mp4"
done
