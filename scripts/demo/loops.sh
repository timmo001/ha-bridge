#!/usr/bin/env bash
# Records and cuts the two silent loops, wide (16:9) and tall (4:5, at phone
# size): the light comes on, then turns turquoise, and the end fades into the
# typing that the start carries on from. Needs what make.sh needs, and jq.
#   scripts/demo/loops.sh <folder to put them in>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath "${1:?the folder to put the loops in}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fade=0.5
before=2.5 # from the dark room, before the first key, to Enter
lead=0.92  # from the loop's start to Enter: the light is on about 0.1 s later
enc=(-an -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart)

for framing in wide tall; do
  take=$work/$framing
  mkdir "$take"
  GW_DEMO_TAKE=$take "$here/make.sh" "$framing"

  # The loop starts late in the typing, so that the light comes on early. The
  # typing up to there fades in under the end, and runs on into the start.
  lit=$(jq '.keys[0].t' "$take/marks.json")
  end=$(jq '.steps[-1].end' "$take/marks.json")
  start=$(jq -n "$lit - $before")
  skip=$(jq -n "$before - $lead")
  join=$(jq -n "$end - $start - $skip - $fade")
  ffmpeg -v error -y -i "$take/clip.mp4" -filter_complex "
[0:v]trim=$start:$end,setpts=PTS-STARTPTS,fps=60,split[m][h];
[m]trim=start=$skip,setpts=PTS-STARTPTS[m1];
[h]trim=0:$skip,setpts=PTS-STARTPTS[h1];
[m1][h1]xfade=duration=$fade:offset=${join}[v]" -map '[v]' "${enc[@]}" "$work/$framing.mp4"

  hash=$(sha256sum "$work/$framing.mp4" | cut -c1-12)
  name=$out/ha-bridge-loop-$framing-$hash
  cp "$work/$framing.mp4" "$name.mp4"
  # The poster is the room with its light on
  ffmpeg -v error -y -ss 2 -i "$name.mp4" -frames:v 1 -c:v libwebp -quality 85 "$name.webp"
  echo "$name.mp4"
done
