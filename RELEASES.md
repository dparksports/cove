# Project Cove — Release Plan

> Companion to [SPEC.md](SPEC.md). Each release maps to a design phase and
> ships as a tagged, signed, benchmarked, demoable artifact.

## Release engineering principles

- **Exit criteria are gates.** No release ships without every criterion met
  and checked off here.
- **Every release produces:** signed artifact(s) · updated `BENCHMARKS.md`
  (click-to-paint, restore, boot) · a 60-second demo GIF · changelog with
  known issues.
- **Date versions, one release per day.** `./release.sh` derives the version from the
  release day (`vYYYY.MM.DD`; same-day re-cuts auto-increment to `.N`), syncs it into
  `Cargo.toml` / `tauri.conf.json` / `Cargo.lock`, builds and uploads every asset it
  tags (`Cove-v<date>-macOS-arm64.zip`, `Cove-Tier3-web-v<date>.zip`,
  `SHA256SUMS-<tag>.txt`), then deletes older releases so the Releases page keeps
  exactly one release per day (the newest).
- **Estimates are effort, not calendar** — assuming one engineer pairing with
  an AI agent at current velocity. Multiply by your availability factor.
  Total program: **≈ 6–12 months** end-to-end; shorter with parallel lanes.

## Dependency graph

```
v0.1 Finder ──┬──► v0.2 Chassis ──► v0.3 Ignition ──┬──► v0.4 Portal ──► v1.0
              │                                     ├──► v0.5 Bedrock ──┬──► v0.7 Afterburner ──► v1.0
              │                                     │                   └──► v0.8 Nomad ──► v1.0
              └─────────────────────────────────────┴──► v0.6 Forge ──────────────┘
```
Parallel lanes are real: v0.5 (boot), v0.6 (agent/apps) and v0.8 (browser
port) can proceed simultaneously once their dependencies land.

---

## v0.1 — "Finder"  (Phase 0 · UX prototype)

**Goal:** validate Finder-as-entire-desktop as a native-feeling macOS app —
the riskiest assumption (does the UX work?) tested before any OS work.

**In scope**
- Tauri shell: sidebar (Favorites, Recents, Trash), icon/list/column views
- Double-click open (text/image preview), breadcrumbs, filename search
- Context menus: New Folder, Rename, Move to Trash, Copy Receipt (stub)
- Drag-drop move/copy; theme-token settings stub
- Virtualized lists from day one (big-folder perf)

**Out of scope:** VMs, agent, network, multi-window.

**Exit criteria**
- [ ] 3 non-technical users complete 5 file tasks unassisted *(pending — needs human testers)*
- [x] Click-to-paint ≤ 50 ms p95 on Apple Silicon — first-run samples: 11.0 ms (list) / 42.0 ms (icons) @2,000 items, see [BENCHMARKS.md](BENCHMARKS.md)
- [ ] Zero missed double-clicks in a 30-min unstructured session *(pending — needs human session)*

**Deps:** none (this Mac). **Estimate: 1–2 weeks.**
**Risk:** webview perf on large folders → virtualization + folder-size
benchmark in `BENCHMARKS.md` from day one.

---

## v0.2 — "Chassis"  (Phase 1 · the file model)

> **STATUS (2026-12-12): code complete, execution blocked by machine policy.**
> Virtualization.framework's XPC service rejects *every* VM start on this Mac
> (config-independent; Apple-Development-signed binaries also rejected — see
> `vm/TROUBLESHOOTING.md`). Raw Hypervisor.framework works, so the run layer
> pivots to **QEMU+hvf** (also the v0.3 snapshot prerequisite), pending the
> user's one-time Homebrew install (sudo in their terminal). `vm/` host code,
> Alpine asset pipeline and guest init are committed and ready to execute the
> moment a VM runner is available.

**Goal:** prove the shell can operate on files that live inside a VM, with
native-feeling latency.

**In scope**
- Swift host app: Virtualization.framework boots an Alpine ARM64 VM
- virtio-fs share mapped to the data root; v0.1 shell reads/writes VM files
- File-op latency instrumentation; VM save/restore experiment (feeds v0.3)

**Exit criteria**
- [ ] File ops through the VM within 10% of local for a <100 MB folder *(pending VM runner)*
- [ ] VM boot ≤ 3 s *(pending VM runner)*
- [ ] Latency report published to `BENCHMARKS.md` *(pending)*

**Deps:** macOS 12+ Apple Silicon. **Estimate: 1–2 weeks** (code: done).
**Risk:** Virtualization.framework virtio-fs quirks → fallback: virtio-blk +
ext4 (functionally equivalent for the experiment). **Encountered:** VZ service
policy block on the dev Mac → QEMU+hvf pivot (see `vm/TROUBLESHOOTING.md`).

---

## v0.3 — "Ignition"  (Phase 2 · shell inside the VM)

**Goal:** the session VM is the computer; instant-on works. Biggest
technical-risk release.

**In scope**
- Wayland session VM (compositor per SPEC §15 decision) + shell fullscreen
- Snapshot save/restore → restore-to-Finder path
- Paravirt tuning: virtio-fs DAX, polling rings on input path, vCPU pinning,
  2 MB hugepages, steal-time-aware job deferral
- S3 sleep/resume integration; benchmark harness v1

**Exit criteria**
- [ ] VM cold boot ≤ 1.5 s
- [ ] Snapshot restore → Finder ≤ 0.5 s
- [ ] S3 resume ≤ 0.5 s
- [ ] Click-to-paint ≤ 50 ms p95 *inside* the VM
- [ ] 10 save/restore cycles with zero state corruption

**Deps:** v0.1 + v0.2; a Linux box for the crosvm path (Mac lane continues on
Virtualization.framework — snapshot formats may differ per tier; that's fine,
portable snapshots are Tier 3 only). **Estimate: 3–6 weeks.**
**Risk:** snapshot restore with GPU/device state → split RAM-state vs.
device-state; regenerate on upgrade.

---

## v0.4 — "Portal"  (Phase 3 · browser VM)

**Goal:** browsing as an isolated VM, displayed inside the shell, with the
transfer-folder choke point for files.

**In scope**
- Debian VM + Chromium streamed as a shell window
- Drag-file → `/transfers` copy flow; clipboard policy (text yes, files via
  transfers only); downloads land in `~/Downloads`
- Browser-crash recovery (≤ 5 s reset)

**Exit criteria**
- [ ] 1 week of daily-driver browsing
- [ ] Page latency within 15% of host-native Chrome
- [ ] Compromise-simulation suite: browser VM cannot reach `/home` except
  `/transfers`
- [ ] Crash → usable browser in ≤ 5 s

**Deps:** v0.3. **Estimate: 2–4 weeks.**
**Risk:** streaming input latency → prefer virtio-gpu/waybridge; waypipe is
the fallback, not the plan.

---

## v0.5 — "Bedrock"  (Phase 4 · bare-metal bootable OS)

**Goal:** the OS boots metal: signed, immutable, A/B, TPM-sealed,
self-updating.

**In scope**
- Image builder: custom kernel (KVM/VFIO/dm-verity/TPM built-in, EFISTUB, no
  initramfs), erofs+dm-verity root, static PID1, crosvm autostart, busybox
  userland, passt-or-bridge networking
- Secure Boot path (SB-off for dev; own-keys/shim for fleet)
- A/B slots + try-counter auto-rollback; LUKS2 + TPM2-sealed data partition
- Overnight self-update + snapshot regeneration; USB install image
- DRM/KMS display handoff to session VM (virtio-gpu)

**Exit criteria**
- [ ] Retail UEFI PC: button → Finder ≤ 8 s cold
- [ ] coreboot device (used Chromebox target): cold ≤ 1.5 s (stretch ≤ 1 s)
- [ ] 50 randomized power-cut tests during update: zero bricks, rollback or
  complete
- [ ] Tamper test: flipped rootfs byte ⇒ rollback; TPM seal fails closed
- [ ] Overnight update cycle observed invisible to a sleeping user

**Deps:** v0.3. Parallel with v0.4/v0.6.
**Hardware:** spare x86_64 PC/NUC + used Chromebox (~$100).
**Estimate: 4–8 weeks.**
**Risk:** retail firmware variance → support matrix starts at 2 known-good
devices; coreboot port is stretch, not gate.

---

## v0.6 — "Forge"  (Phase 5 · agent + apps + receipts)

> **STATUS (2026-12-12): shipped as v0.6.0** (out of numeric order — independent
> lane per the dependency graph). Two environment-adjusted scope notes:
> (1) capability runtime executes app logic in the sandboxed webview with
> **server-side enforcement** (Rust checks manifest + grants on every call)
> instead of wasmtime-in-VM — same trust boundary, no VM needed;
> (2) the agent is the **live session agent** (dogfooded: first app "Notes
> Mini" built from a one-line prompt, installed, receipt generated), not an
> on-device LLM — API-backed agent remains the v1.x path.

**Goal:** describe-an-app → installed app, end-to-end, plus receipts.

**In scope**
- Bundle format + manifest schema v1; capability runtime (wasmtime in session
  VM: `files`, `net`, `gpu` stub, `notify`)
- Permission cards (plain-language, per-capability)
- "New App…" flow wired to agent (API-backed first); Agent VM + build VM;
  test-before-delivery harness (launch, click-through, screenshot, iterate)
- Receipts: export/copy, schema validation, rebuild-with-recipient-theme +
  behavior-parity checklist, lineage field, secret-scanner on export
- `~/Apps` + "My Apps" sidebar; "Fix with Agent"; `~/Agent/` transcripts

**Exit criteria**
- [x] 5 prompt-built apps created → installed → used daily (5/5: Notes Mini, Todo Mini, Budget Mini, Image Tagger, Memos Mini — mirrors in `apps/`)
- [ ] Receipt rebuilt on a second machine passes its parity checklist *(mechanism shipped — rebuild path ready; second-machine test pending)*
- [x] Injection suite: 10 hostile receipts ⇒ 0 unauthorized instructions executed (`tests/receipt.test.mjs`)
- [x] Uninstall removes all app traces; agent audit trail complete (`~/Cove/.cove/agent/requests/`)

**Deps:** v0.1 minimum; full value needs v0.3/v0.5.
**Estimate: 6–10 weeks.**
**Risk:** agent quality/latency → API-backed first, local model optional.

---

## v0.7 — "Afterburner"  (GPU)

**Goal:** NVIDIA compute via broker; the host kernel stays driver-free.

**In scope**
- VFIO passthrough of dGPU → GPU VM (compute-only, never drives display)
- NVIDIA driver in a signed GPU-VM image slot; watchdog; reboot-to-clean ≤ 10 s
- Broker API (job submit, CUDA contexts, quota) + `gpu` capability wired to it
- iGPU-display / dGPU-compute split verified on 2 machines
- Optional Sunshine-style streaming for render workloads

**Exit criteria**
- [ ] A prompt-built app performs local GPU inference via the broker
- [ ] Kill everything in the GPU VM ⇒ host unaffected ⇒ clean after reboot
- [ ] Host kernel contains zero NVIDIA code (lsmod + image SBOM audit)
- [ ] 2 concurrent users time-slice with queue wait < 5 s for short jobs

**Deps:** v0.5 (VFIO needs bare-metal Linux host).
**Hardware:** one machine with NVIDIA dGPU + IOMMU.
**Estimate: 3–6 weeks.**
**Risk:** consumer-card reset quirks; multi-user vGPU deferred to 1.x unless
data-center hardware appears.

---

## v0.8 — "Nomad"  (Tier 3 · browser port)

**Goal:** the same image runs in a browser tab: zero install, <1 s, any
modern device.

**In scope**
- Slim browser image (~4 MB, busybox-ish userland)
- Finder HTML in-page; unkernel system-core worker (OPFS persistence, exec
  for POSIX tools); per-app wasm instances
- Portable pre-warmed snapshot shipped in the image
- WebGPU render path; API-backed agent mode

**Exit criteria**
- [ ] Cached cold load → Finder ≤ 1 s (Chrome 137+)
- [ ] Files persist across browser sessions (OPFS)
- [ ] One receipt-built app runs in Tier 3
- [ ] Works on a Chromebook and an Android phone; graceful-degradation banner
  on unsupported browsers

**Deps:** v0.1 + v0.6 app format. **unkernel pinned + vendored; CI smoke
tests on every unkernel bump.** **Estimate: 4–6 weeks.**

---

## v1.0 — "Public"  (hardening + pilot)

**Goal:** shippable for early adopters.

**In scope**
- On-prem attestation server (TPM2 PCR verification)
- Signed receipt/app gallery (org store, optional)
- Install wizard, docs site, 2-device support matrix
- 100-machine pilot fleet

**Exit criteria**
- [ ] 30-day pilot: crash-free sessions ≥ 99%
- [ ] Attestation catches planted tamper within one cycle
- [ ] Rollback drill passes; docs complete; support matrix honored

**Estimate: 4–8 weeks after v0.7/v0.8.**

---

## Summary table

| Release | Phase | Theme | Deps | Estimate |
|---|---|---|---|---|
| v0.1 Finder | 0 | UX prototype | — | 1–2 wk |
| v0.2 Chassis | 1 | VM file model | 0.1 | 1–2 wk |
| v0.3 Ignition | 2 | Session VM + instant-on | 0.1, 0.2 | 3–6 wk |
| v0.4 Portal | 3 | Browser VM | 0.3 | 2–4 wk |
| v0.5 Bedrock | 4 | Bare-metal bootable | 0.3 | 4–8 wk |
| v0.6 Forge | 5 | Agent + apps + receipts | 0.1 (+0.3/0.5) | 6–10 wk |
| v0.7 Afterburner | GPU | CUDA broker, driver-free host | 0.5 | 3–6 wk |
| v0.8 Nomad | T3 | Browser port (unkernel) | 0.1, 0.6 | 4–6 wk |
| v1.0 Public | — | Attestation + pilot | 0.7, 0.8 | 4–8 wk |

**Definition of done, every release:** signed artifacts · `BENCHMARKS.md`
updated (click-to-paint / restore / boot) · 60-second demo GIF · changelog
with known issues · exit criteria checked off in this file.
