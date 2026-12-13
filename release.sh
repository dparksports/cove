#!/usr/bin/env bash
# Release: ci -> version bump -> bundle -> tag -> push
# usage: ./release.sh <version>    (e.g. ./release.sh 0.1.0)
set -euo pipefail
V="${1:?usage: ./release.sh <version>}"
cd "$(dirname "$0")"

./ci.sh

# bump version everywhere it lives (Cargo.lock: only the cove block!)
sed -i '' "s/^version = \".*\"/version = \"$V\"/" src-tauri/Cargo.toml
sed -i '' "s/\"version\": \".*\"/\"version\": \"$V\"/" src-tauri/tauri.conf.json
python3 - "$V" <<'EOF'
import re, sys
v = sys.argv[1]
p = "src-tauri/Cargo.lock"
s = open(p).read()
s = re.sub(r'(name = "cove"\nversion = ")[^"]+(")', r'\g<1>' + v + r'\g<2>', s, count=1)
open(p, "w").write(s)
EOF

# browser engine binary ships inside the Cove.app resources
(cd browser && swift build -c release)

(cd src-tauri && cargo tauri build)

git add -A
git commit -q -m "release: v$V" || true
git tag -a "v$V" -m "Cove v$V"
git push origin main "v$V"

echo "✔ released v$V"
echo "  artifact: src-tauri/target/release/bundle/macos/Cove.app"
