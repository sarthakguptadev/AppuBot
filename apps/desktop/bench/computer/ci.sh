#!/usr/bin/env bash
# The bench as the workflow runs it, from apps/desktop. With BEFORE set to a git ref, the same bench runs twice on
# this one machine: first with the computer-use code of that ref (results/before-<platform>.json), then with this
# commit's (results/after-<platform>.json). Runners differ by a third in speed, so a comparison needs one machine.
set -u
# the bridge's tools and their descriptions are part of what a bot gets: a real model (--model) reads each version's own
code_paths=(src/main/core/services ../../native/appubot-helper ../../packages/mcp-bridge/src)
helper() { if [ "$(uname)" = Darwin ]; then (cd ../../native/appubot-helper && swift build -c release -q); fi; }
bench() { pnpm exec tsx bench/computer/run.mts "$1" --n "$RUNS" $MORE; }
# the code of one version exactly: files the other one added are gone, not left to build beside it
code_of() { git ls-files -z -- "${code_paths[@]}" | xargs -0 rm -f && git checkout "$1" -- "${code_paths[@]}"; }
# the bot's own browser on the same page and machine (results/<label>-browser-<platform>.json)
browser() { pnpm exec tsx bench/browser/run.mts "$1" --n "$RUNS" --sites $([[ "$MORE" == *--verbose* ]] && echo --verbose); }
if [ -z "${BEFORE:-}" ]; then bench "$LABEL"; first=$?; browser "$LABEL"; exit $(( first || $? )); fi
code_of "$BEFORE" && helper || exit 1
bench before; first=$?
code_of HEAD && helper || exit 1
bench after; second=$?
exit $(( first || second ))
