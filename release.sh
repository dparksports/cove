#!/usr/bin/env bash
# Release: local CI -> date-version bump -> bundle -> package -> GitHub release -> prune
#
# Versioning is date-based, derived from the release day (local time):
#   ./release.sh            -> tag v2026.12.26, app version 2026.12.26
#   ./release.sh 2026.12.26 -> same, pinned to an explicit date
# Same-day re-cuts auto-increment the tag sequence (v2026.12.26.2, .3, ...);
# the app version stays 2026.12.26 — only the tag carries the sequence.
#
# After publishing, every older date-versioned release/tag is pruned so that
# GitHub keeps exactly one release per day (the newest). Opt out with
# COVE_RELEASE_PRUNE=0.
#
# usage: ./release.sh [YYYY.MM.DD[.N]]
set -euo pipefail
cd "$(dirname "$0")"

V="${1:-$(date +%Y.%m.%d)}"
V="${V#v}"
case "$V" in
  20[0-9][0-9].[0-1][0-9].[0-3][0-9]|20[0-9][0-9].[0-1][0-9].[0-3][0-9].[0-9]*) ;;
  *) echo "✗ bad version '$V' — expected YYYY.MM.DD or YYYY.MM.DD.N" >&2; exit 1 ;;
esac
TAG="v$V"

# sync tags first: the local clone may not have them, and we must never clobber
git fetch origin --tags --prune --prune-tags -q || true

# never clobber an existing tag; auto-pick the next same-day sequence
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  if [ -n "${1:-}" ]; then
    echo "✗ tag $TAG already exists (delete it first or pick a later sequence)" >&2
    exit 1
  fi
  n=2
  while git rev-parse -q --verify "refs/tags/$V.$n" >/dev/null; do n=$((n+1)); done
  TAG="$V.$n"
fi
V="${TAG#v}"
echo "▸ releasing $TAG"

# --- local CI (js tests, fmt, clippy, unit tests, builds) --------------------
./ci.sh

# --- version sync: app version = release date, everywhere it lives -----------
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
grep -q "^version = \"$V\"" src-tauri/Cargo.toml \
  && grep -q "\"version\": \"$V\"" src-tauri/tauri.conf.json \
  && grep -A1 '^name = "cove"$' src-tauri/Cargo.lock | grep -q "version = \"$V\"" \
  || { echo "✗ version sync failed" >&2; exit 1; }

# --- bundle (browser sidecar ships inside Cove.app resources) ----------------
[ -f browser/.build/release/cove-browser ] || {
  echo "✗ browser sidecar missing — run (cd browser && swift build -c release)" >&2
  exit 1
}
(cd src-tauri && cargo tauri build)

APP_DIR="$(ls -d src-tauri/target/release/bundle/macos/*.app 2>/dev/null | head -1)"
[ -n "$APP_DIR" ] || { echo "✗ cargo tauri build produced no .app bundle" >&2; exit 1; }

# --- package -------------------------------------------------------------------
OUT="build/release"
mkdir -p "$OUT"
rm -f "$OUT"/Cove-*.zip "$OUT"/SHA256SUMS-*.txt "$OUT"/NOTES-*.md
MAC_ZIP="Cove-$TAG-macOS-arm64.zip"
WEB_ZIP="Cove-Tier3-web-$TAG.zip"

# macOS app: zip with resource fork/metadata preserved (ditto, not zip)
ditto -c -k --keepParent "$APP_DIR" "$OUT/$MAC_ZIP"

# Tier 3 (web) build: the exact import closure of tier3/index.html
#   tier3/index.html -> ./cove.js + ../ui/app.js + ../ui/styles.css
#   ui/app.js -> ./core.mjs + ./apps.js ; ui/apps.js -> ./coveapp.mjs + ./core.mjs
STAGE="$OUT/tier3-web"
rm -rf "$STAGE"
mkdir -p "$STAGE/tier3" "$STAGE/ui"
cp tier3/index.html tier3/cove.js "$STAGE/tier3/"
cp ui/app.js ui/apps.js ui/core.mjs ui/coveapp.mjs ui/styles.css "$STAGE/ui/"
ditto -c -k --keepParent "$STAGE" "$OUT/$WEB_ZIP"
rm -rf "$STAGE"

( cd "$OUT" && shasum -a 256 "$MAC_ZIP" "$WEB_ZIP" > "SHA256SUMS-$TAG.txt" )

# --- commit, tag, push ----------------------------------------------------------
if [ -z "$(git config user.email || true)" ]; then
  echo "✗ git identity unset — run: git config --global user.name '…'; git config --global user.email '…'" >&2
  exit 1
fi
git add -A
git commit -q -m "release: $TAG" || true
git tag -a "$TAG" -m "Cove $TAG"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
git push origin "$BRANCH" "$TAG"

# --- publish ---------------------------------------------------------------------
NOTES="$OUT/NOTES-$TAG.md"
cat > "$NOTES" <<EOF
Cove $TAG

**macOS (Apple Silicon):** download \`$MAC_ZIP\`, unzip, move \`Cove.app\` to /Applications,
right-click → **Open** (unsigned build; Gatekeeper asks once). Verify the download is complete:

    shasum -a 256 -c SHA256SUMS-$TAG.txt

**Tier 3 (web, zero install):** download \`$WEB_ZIP\`, unzip, open \`tier3-web/tier3/index.html\`
in any modern browser.

Date-versioned release; only the newest release per day is kept.
EOF
if ! gh release create "$TAG" \
     "$OUT/$MAC_ZIP" "$OUT/$WEB_ZIP" "$OUT/SHA256SUMS-$TAG.txt" \
     --title "Cove $TAG" --notes-file "$NOTES" --latest; then
  echo "✗ release upload failed — tag $TAG is already pushed. retry manually:" >&2
  echo "  gh release create $TAG $OUT/$MAC_ZIP $OUT/$WEB_ZIP $OUT/SHA256SUMS-$TAG.txt --title 'Cove $TAG' --notes-file $OUT/NOTES-$TAG.md --latest" >&2
  exit 1
fi

# --- prune: keep only the newest release per day ----------------------------------
if [ "${COVE_RELEASE_PRUNE:-1}" = "1" ]; then
  RL="$OUT/REL-$TAG.txt"
  KEEP="$OUT/KEEP-$TAG.txt"
  : > "$RL"

  # release-bearing date tags with (day, seq, tag)
  for t in $(git tag --list | grep -E '^v20[0-9]{2}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$' || true); do
    [ "$t" = "$TAG" ] && continue
    d=$(printf '%s\n' "$t" | sed -E 's/^v([0-9]{4}\.[0-9]{2}\.[0-9]{2}).*/\1/')
    s=$(printf '%s\n' "$t" | sed -nE 's/^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.([0-9]+)$/\1/p')
    s=${s:-0}
    if gh release view "$t" >/dev/null 2>&1; then
      printf '%s %010d %s\n' "$d" "$s" "$t" >> "$RL"
    fi
  done

  # keeper per day = highest-seq release-bearing tag (list is sorted day, then seq)
  sort -k1,1 -k2,2 "$RL" | awk '{ if ($1 != pd && pd != "") print pt; pd = $1; pt = $3 }
                                 END { if (pd != "") print pt }' > "$KEEP"

  # delete every other date tag (superseded releases + release-less remnants)
  for t in $(git tag --list | grep -E '^v20[0-9]{2}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$' || true); do
    [ "$t" = "$TAG" ] && continue
    grep -qxF "$t" "$KEEP" && continue
    echo "▸ prune: $t"
    if gh release view "$t" >/dev/null 2>&1; then
      gh release delete "$t" --yes --cleanup-tag || true
    fi
    git push -q origin --delete "refs/tags/$t" 2>/dev/null || true
    git tag -d "$t" >/dev/null 2>&1 || true
  done
fi

echo "✔ released $TAG"
echo "  $OUT/$MAC_ZIP  (also uploaded as a release asset)"
echo "  $OUT/$WEB_ZIP  (also uploaded as a release asset)"
echo "  $OUT/SHA256SUMS-$TAG.txt"
