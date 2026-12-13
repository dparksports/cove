# TROUBLESHOOTING — Virtualization.framework blocked on this dev Mac (2026-12-12)

## Symptom

`cove-vm` (Swift + Virtualization.framework) fails at `vm.start` on every
configuration variant with:

```
Error Domain=VZErrorDomain Code=1 "The virtual machine failed to start."
NSLocalizedFailureReason = "Internal Virtualization error."
```

## What we ruled out

| Probe | Result |
|---|---|
| `com.apple.security.virtualization` entitlement | Required even for CLI; ad-hoc codesign fixes validation (errors progress past it) |
| Config bisect: MID, DISK, MEMMB/CPUS, RAMDISK=0, CMDLINE=0, MINIMAL (no console/fs devices) | **All fail identically** — config-independent |
| TCC relocation of assets out of `~/Downloads` | No effect |
| Bash sandbox off (`dangerouslyDisableSandbox`) | No effect |
| Raw `Hypervisor.framework`: `hv_vm_create(NULL)` | **Succeeds** (probe: `scripts/hvprobe.c`) |
| **Apple Development signature** (real cert, full chain: Apple Dev → WWDR → Apple Root CA, Team 63YZ2U5D8V, entitlements applied) | **Still fails identically** — signatures ruled out entirely |
| Machine | Physical Mac16,12 (M4, 10c, 16GB), macOS 27.2.1 |
| VZ XPC service (`com.apple.Virtualization.VirtualMachine`) | Launches, connects, compiles its sandbox, then errors `breadcrumb 0x73d317ba00000356` and invalidates the peer connection — every attempt, no other diagnostics |

## Conclusion

System-level restriction in the VZ XPC service path — **not signatures**
(Apple Development-signed binaries fail identically), **not corporate MDM**
(no Jamf/Intune/etc; the only profile is a near-empty Screen Time
family-controls payload `limitWebProxies=false` installed 2026-12-07).

Remaining suspects: (a) Screen Time active on this user account interfering
with the VZ service, or (b) a macOS 27.2.1 regression in Virtualization.framework.
Raw Hypervisor.framework (what QEMU's `hvf` accelerator uses) is unaffected.

## Consequence for the roadmap

- v0.2–v0.4 VM experiments run on **QEMU + hvf** via micromamba (sudo-free,
  conda-forge) — which was already the v0.3 plan for snapshot mechanics.
- `vm/` (Swift VZ host) stays: the code is correct against this SDK
  (API drift documented in git history) and should be retried on
  unmanaged hardware or after a policy change.
- Re-test cove-vm with: `vm/run.sh --assets ~/.cove-tools/vm-assets`

## Tier 3 (2026-12-13): in-page app runtime — capability bridge read fails on some launches

- Verified working: Tier-3 page boots (9 tiles @ 59 ms), OPFS adapter persists
  (state/grants/apps/notes.json all survive reloads), app install flow works,
  Notes Mini renders in-page ("No notes yet" state).
- Open issue: the app's `window.cove.read('.', 'notes.json')` rejects/returns
  empty on some launches — the seeded note ("hello from Tier 3") exists in
  OPFS and reads fine from the parent context, but the in-page app shows
  "No notes yet". Suspected: app script executes before `window.cove` is
  fully wired in one code path (bootstrap ordering). Debug channels:
  `window.__coveFrameLog` (iframe phone-home) + `tests/imports.test.mjs`.
- Browser-automation note: IAB cannot attach into srcdoc/sandboxed frames —
  verify via in-page log channels, not frame evaluation.
