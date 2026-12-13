#!/usr/bin/env bash
# Build, sign and run cove-browser.
# usage: browser/run.sh [url]
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
BIN=.build/release/cove-browser
codesign --force --sign - "$BIN"
exec "$BIN" "$@"
