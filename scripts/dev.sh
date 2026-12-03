#!/usr/bin/env bash
# One-shot dev bootstrap: install, build the MCP bridge + Swift helper, then launch the desktop app.
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm install
pnpm -C packages/mcp-bridge build
# The Swift helper is macOS-only; Windows and Linux use teach mode's own input hooks.
if [ "$(uname -s)" = "Darwin" ]; then
  if command -v swift >/dev/null 2>&1; then
    (cd native/appubot-helper && swift build -c release)
  else
    echo "swift not found; install the Xcode Command Line Tools with: xcode-select --install" >&2
  fi
fi
exec pnpm dev:desktop
