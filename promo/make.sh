#!/bin/bash
# make.sh OUT.mp4: draws every frame in six browsers at once, makes the music and saves the film.
# The frames, about 450 MB, go to a temporary folder that is cleared at the end, also when something fails.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; out="${1:?Usage: make.sh OUT.mp4}"; work="$(mktemp -d "${TMPDIR:-/tmp}/film.XXXXXX")"; jobs=()
trap 'kill "${jobs[@]}" 2>/dev/null || true; wait; rm -rf "$work"' EXIT
for k in 0 1 2 3 4 5; do python3 "$here/render.py" "$work/frames" all $k 6 & jobs+=($!); done
python3 "$here/music.py" "$work/music.wav"
for j in "${jobs[@]}"; do wait "$j"; done
# Chrome's JPEGs are full range in the older color matrix. Without the conversion, reds and greens shift and flat paper shows bands.
ffmpeg -v error -y -framerate 30 -i "$work/frames/f%04d.jpg" -i "$work/music.wav" \
  -vf "scale=in_color_matrix=bt601:in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int+full_chroma_inp:sws_dither=ed,format=yuv420p" \
  -c:v libx264 -profile:v high -level 4.1 -preset slow -crf 18 -x264-params chroma-qp-offset=-5 -maxrate 10M -bufsize 16M \
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -c:a aac -b:a 192k -shortest -movflags +faststart "$out"
