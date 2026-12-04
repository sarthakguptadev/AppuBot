#!/usr/bin/env bash
# The driver bench as the workflow runs it, from apps/desktop: each build of the driver in LIBS (a folder per build,
# holding <npm triple>/<library>) runs the bench in turn on this one machine, after the npm package as it is. Runners
# differ by a third in speed, so builds are only compared within one run of this script.
#   LIBS=<dir> [LATEST=<node_modules dir>] [KEY="look,..."] bash bench/driver/ci.sh
set -u
N=${RUNS:-15}
status=0
bench() { pnpm exec tsx bench/driver/run.mts "$@" --n "$N" || status=1; }
key=(--only "${KEY:-look|look: tree only|look: picture only|list windows on screen|foreground window|desktop picture|click button by element|click field by element|click button at point, background|click button at point, foreground|scroll at point, background|scroll list by element|type 20 characters, 5 ms apart|type into field by element|set field value|press Return|click button on the desktop|type 20 characters on the desktop|press Return on the desktop}")
lib() { ls "$1"/*/*cua_driver_sdk* 2>/dev/null | head -1; }
bench npm
for dir in "$LIBS"/*/; do
  name=$(basename "$dir")
  l=$(lib "$dir")
  [ -n "$l" ] || { echo "no library in $dir"; status=1; continue; }
  if [ "$name" = prof ]; then
    rm -f "$RUNNER_TEMP/profile.jsonl"
    CUA_DRIVER_PROFILE="$RUNNER_TEMP/profile.jsonl" bench "$name" --lib "$l" "${key[@]}"
  else
    bench "$name" --lib "$l" "${key[@]}"
  fi
done
# bench branch only: the UIA cache request's variants (CUA_UIA_EXP, zz-bench-windows-uia-variants.patch)
if [ -n "${EXPS:-}" ] && [ -d "$LIBS/patched" ]; then
  for v in $EXPS; do CUA_UIA_EXP=$v bench "patched-$v" --lib "$(lib "$LIBS/patched")" --only "look|look: tree only|click button at point, background"; done
fi
if [ -n "${LATEST:-}" ]; then bench latest --driver "$LATEST" "${key[@]}"; fi
bench npm-again "${key[@]}"
exit $status
