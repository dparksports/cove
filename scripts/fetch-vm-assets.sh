#!/usr/bin/env bash
# Fetch Alpine aarch64 kernel + virtio/fuse modules + static busybox and
# assemble the VM boot assets: vm-assets/{Image,initramfs.cpio.gz}
# Deterministic inputs: APKINDEX pins the exact package versions.
set -euo pipefail
cd "$(dirname "$0")/.."

ASSETS=vm-assets
if [ -f "$ASSETS/Image" ] && [ -f "$ASSETS/initramfs.cpio.gz" ]; then
  echo "vm assets present — skipping fetch"
  exit 0
fi
mkdir -p "$ASSETS"

MIRROR="${ALPINE_MIRROR:-https://dl-cdn.alpinelinux.org/alpine}"
BRANCH="${ALPINE_BRANCH:-v3.21}"
ARCH=aarch64
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

echo "▸ APKINDEX ($BRANCH/$ARCH)"
curl -fsSL "$MIRROR/$BRANCH/main/$ARCH/APKINDEX.tar.gz" | tar -xz -C "$WORK" APKINDEX

getver() {
  python3 - "$1" "$WORK/APKINDEX" <<'EOF'
import sys
pkg, path = sys.argv[1], sys.argv[2]
for block in ('\n' + open(path, encoding='utf-8', errors='replace').read()).split('\n\n'):
    if f'\nP:{pkg}\n' in block:
        for line in block.splitlines():
            if line.startswith('V:'):
                print(line[2:].strip())
                break
        break
EOF
}
KVER=$(getver linux-virt)
BBVER=$(getver busybox-static)
[ -n "$KVER" ] || { echo "could not resolve linux-virt"; exit 1; }
[ -n "$BBVER" ] || { echo "could not resolve busybox-static"; exit 1; }
echo "▸ linux-virt $KVER · busybox-static $BBVER"

curl -fsSL -o "$WORK/linux-virt.apk" "$MIRROR/$BRANCH/main/$ARCH/linux-virt-$KVER.apk"
curl -fsSL -o "$WORK/busybox.apk" "$MIRROR/$BRANCH/main/$ARCH/busybox-static-$BBVER.apk"
mkdir "$WORK/k" "$WORK/b"
tar -xzf "$WORK/linux-virt.apk" -C "$WORK/k"
tar -xzf "$WORK/busybox.apk" -C "$WORK/b"

cp "$WORK/k/boot/vmlinuz-virt" "$ASSETS/Image"

BB=$(find "$WORK/b" -type f -name 'busybox*' | head -1)
[ -n "$BB" ] || { echo "busybox binary not found in apk"; exit 1; }

# assemble initramfs root: busybox + only the modules we need
R="$WORK/initramfs"
mkdir -p "$R/bin" "$R/dev" "$R/proc" "$R/sys" "$R/tmp" "$R/mnt/cove"
cp "$BB" "$R/bin/busybox"
chmod 755 "$R/bin/busybox"
KREL=$(ls "$WORK/k/lib/modules")
# Alpine ships modules gzip-compressed (.ko.gz) — decompress for busybox insmod
for f in $(cd "$WORK/k/lib/modules/$KREL" && find . -type f \( -name 'virtio*.ko*' -o -name 'fuse*.ko*' \)); do
  case "$f" in
    *.gz)
      mkdir -p "$R/lib/modules/$KREL/$(dirname "$f")"
      gunzip -c "$WORK/k/lib/modules/$KREL/$f" > "$R/lib/modules/$KREL/${f%.gz}"
      ;;
    *)
      mkdir -p "$R/lib/modules/$KREL/$(dirname "$f")"
      cp "$WORK/k/lib/modules/$KREL/$f" "$R/lib/modules/$KREL/$f"
      ;;
  esac
done
echo "▸ modules: $(find "$R/lib/modules" -name '*.ko' | wc -l | tr -d ' ') ko files ($KREL)"
[ "$(find "$R/lib/modules" -name '*.ko' | wc -l | tr -d ' ')" -gt 0 ] || echo "⚠ no modules found (virtio may be built-in)"

cp vm/guest/init.sh "$R/init"
chmod 755 "$R/init"

(cd "$R" && find . | cpio -o -H newc --quiet | gzip -1) > "$ASSETS/initramfs.cpio.gz"
ls -la "$ASSETS"
echo "✔ vm assets ready"
