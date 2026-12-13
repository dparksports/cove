#!/usr/bin/env bash
# Local CI — every commit and every release must pass this.
set -euo pipefail
cd "$(dirname "$0")"

export PATH="$HOME/.cove-tools/node/bin:$PATH"

echo "▸ js: logic tests"
if command -v node >/dev/null 2>&1; then
  for t in tests/*.test.mjs; do
    echo "  · $t"
    node "$t"
  done
else
  echo "  node not found — skipping JS tests"
fi

echo "▸ rust: fmt"
(cd src-tauri && cargo fmt --all -- --check)

echo "▸ rust: clippy (-D warnings)"
(cd src-tauri && cargo clippy --all-targets -- -D warnings)

echo "▸ rust: unit tests"
(cd src-tauri && cargo test --quiet)

echo "▸ rust: debug build"
(cd src-tauri && cargo build --quiet)

echo "▸ swift: cove-browser build"
(cd browser && swift build -c release)

echo "✔ CI green"
