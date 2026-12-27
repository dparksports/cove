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
  while git rev-parse -q --verify "refs/tags/v$V.$n" >/dev/null; do n=$((n+1)); done
  TAG="v$V.$n"
fi
V="${TAG#v}"
# app version is the bare date (valid semver); only the tag carries a sequence
case "$V" in *.*.*.*) DATE="${V%.*}" ;; *) DATE="$V" ;; esac
echo "▸ releasing $TAG (app version $DATE)"

# --- version sync: app version = release date, everywhere it lives ------------
# (before CI, so CI validates exactly the version that ships)
sed -i '' "s/^version = \".*\"/version = \"$DATE\"/" src-tauri/Cargo.toml
python3 - "$DATE" <<'EOF'
import re, sys
v = sys.argv[1]
s = open("src-tauri/Cargo.lock").read()
s = re.sub(r'(name = "cove"\nversion = ")[^"]+(")', r'\g<1>' + v + r'\g<2>', s, count=1)
open("src-tauri/Cargo.lock", "w").write(s)
EOF
sed -i '' "s/\"version\": \".*\"/\"version\": \"$DATE\"/" src-tauri/tauri.conf.json
grep -q "^version = \"$DATE\"" src-tauri/Cargo.toml \
  && grep -q "\"version\": \"$DATE\"" src-tauri/tauri.conf.json \
  && grep -A1 '^name = "cove"$' src-tauri/Cargo.lock | grep -q "version = \"$DATE\"" \
  || { echo "✗ version sync failed" >&2; exit 1; }

# --- local CI (js tests, fmt, clippy, unit tests, builds) --------------------
./ci.sh

# --- bundle (browser sidecar ships inside Cove.app resources) ----------------
[ -f browser/.build/release/cove-browser ] || {
  echo "✗ browser sidecar missing — run (cd browser && swift build -c release)" >&2
  exit 1
}
(cd src-tauri && cargo tauri build)

APP_DIR="$(ls -d src-tauri/target/release/bundle/macos/*.app 2>/dev/null | head -1)"
[ -n "$APP_DIR" ] || { echo "✗ cargo tauri build produced no .app bundle" >&2; exit 1; }

# --- sign: ad-hoc signature over the whole bundle -------------------------------
# cargo tauri build leaves only a linker-signed executable (no sealed resources,
# no _CodeSignature/). A quarantined download of such a bundle makes Gatekeeper
# report the app as "damaged/incomplete" — the classic incomplete-download
# symptom. Strip AppleDouble junk (breaks strict verification) and sign the
# full bundle ad-hoc so Gatekeeper verifies cleanly.
find "$APP_DIR" \( -name '._*' -o -name '.DS_Store' \) -delete
# xattrs (provenance etc.) would be re-encoded as AppleDouble entries by ditto
# and extracted back as unsealed ._ files — strip them before signing
xattr -cr "$APP_DIR" 2>/dev/null || true
codesign --force --deep --sign - "$APP_DIR"
codesign --verify --deep --strict "$APP_DIR" \
  || { echo "✗ codesign verification failed" >&2; exit 1; }

# --- package -------------------------------------------------------------------
OUT="build/release"
mkdir -p "$OUT"
rm -f "$OUT"/Cove-*.zip "$OUT"/SHA256SUMS-*.txt "$OUT"/NOTES-*.md
MAC_ZIP="Cove-$TAG-macOS-arm64.zip"
WEB_ZIP="Cove-Tier3-web-$TAG.zip"

# --norsrc: no AppleDouble entries (they extract as unsealed ._ files and
# break the bundle signature's sealed-resource verification)
ditto -c -k --norsrc --keepParent "$APP_DIR" "$OUT/$MAC_ZIP"

# Tier 3 (web) build: the exact import closure of tier3/index.html
#   tier3/index.html -> ./cove.js + ../ui/app.js + ../ui/styles.css
#   ui/app.js -> ./core.mjs + ./apps.js ; ui/apps.js -> ./coveapp.mjs + ./core.mjs
STAGE="$OUT/tier3-web"
rm -rf "$STAGE"
mkdir -p "$STAGE/tier3" "$STAGE/ui"
cp tier3/index.html tier3/cove.js "$STAGE/tier3/"
cp ui/app.js ui/apps.js ui/core.mjs ui/coveapp.mjs ui/styles.css "$STAGE/ui/"
find "$STAGE" \( -name '._*' -o -name '.DS_Store' \) -delete
ditto -c -k --norsrc --keepParent "$STAGE" "$OUT/$WEB_ZIP"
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
then open it once (ad-hoc signed build): right-click → **Open**, or on newer macOS
System Settings → Privacy & Security → **Open Anyway**. If macOS ever reports the app
"damaged", re-download and verify checksums first — a mismatch means a partial download:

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

  # release-bearing date tags with (day, seq, tag); include the just-published
  # TAG so today's keeper is the newest release — a same-day re-cut must
  # supersede (and prune) the older release from the same day
  for t in $(git tag --list | grep -E '^v20[0-9]{2}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$' || true); do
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
