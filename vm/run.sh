#!/usr/bin/env bash
# Build, entitlement-sign and run cove-vm.
# usage: vm/run.sh [cove-vm args...]
set -euo pipefail
cd "$(dirname "$0")"
swift build -c release
BIN=.build/release/cove-vm
codesign --force --sign - --entitlements entitlements.plist "$BIN"
exec "$BIN" --assets "$(pwd)/../vm-assets" "$@"
