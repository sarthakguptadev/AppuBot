#!/usr/bin/env bash
# The bench as the workflow runs it, from apps/desktop. With BEFORE set to a git ref, the same bench runs twice on
# this one machine: first with the computer-use code of that ref (results/before-<platform>.json), then with this
# commit's (results/after-<platform>.json). Runners differ by a third in speed, so a comparison needs one machine.
set -u
code_paths=(src/main/core/services ../../native/appubot-helper)
helper() { if [ "$(uname)" = Darwin ]; then (cd ../../native/appubot-helper && swift build -c release -q); fi; }
bench() { pnpm exec tsx bench/computer/run.mts "$1" --n "$RUNS" $MORE; }
if [ -z "${BEFORE:-}" ]; then bench "$LABEL"; exit; fi
git checkout "$BEFORE" -- "${code_paths[@]}" && helper || exit 1
bench before; first=$?
git checkout HEAD -- "${code_paths[@]}" && git clean -fdq -- "${code_paths[@]}" && helper || exit 1
bench after; second=$?
exit $(( first || second ))
