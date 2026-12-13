#!/bin/busybox sh
# Cove guest init — initramfs-only boot.
# 1. mount proc/sys/dev, load virtio + fuse modules
# 2. mount the "cove" virtiofs share (the data root) at /mnt/cove
# 3. write vm-ready.json (boot gate marker)
# 4. run /mnt/cove/.cove/vm-workload.sh if present (file-model experiment)
# 5. write vm-done.json, then keep a shell (keep=1) or power off
BB=/bin/busybox
export PATH=/bin:/sbin

$BB mkdir -p /proc /sys /dev /tmp /mnt/cove
$BB mount -t proc proc /proc
$BB mount -t sysfs sysfs /sys
$BB mount -t devtmpfs devtmpfs /dev

$BB --install -s /bin 2>/dev/null || true

# load modules; several passes tolerate dependency order
for pass in 1 2 3; do
  $BB find /lib/modules -name '*.ko' 2>/dev/null | while read -r f; do
    insmod "$f" 2>/dev/null || true
  done
done

# mount the share, then keep trying for up to ~60s
MOUNTED=""
for i in $(seq 1 60); do
  if mount -t virtiofs cove /mnt/cove 2>/dev/null; then
    MOUNTED=1
    break
  fi
  sleep 1
done

if [ -z "$MOUNTED" ]; then
  echo "FATAL: could not mount virtiofs cove" > /mnt/cove/.cove/vm-failed.txt 2>/dev/null || true
  exec sh
fi

echo '{"ready": true}' > /mnt/cove/.cove/vm-ready.json

KEEP=0
for w in $(cat /proc/cmdline); do
  [ "$w" = "keep=1" ] && KEEP=1
done

if [ -f /mnt/cove/.cove/vm-workload.sh ]; then
  sh /mnt/cove/.cove/vm-workload.sh > /mnt/cove/.cove/vm-workload.log 2>&1
  echo '{"done": true}' > /mnt/cove/.cove/vm-done.json
fi

if [ "$KEEP" = "1" ]; then
  exec sh
fi
poweroff -f
