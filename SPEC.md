# Project Cove — Architecture Specification

> **Cove** is a working codename (placeholder — rename freely).
> Version: 0.1-draft · Date: 2026-12-12 · Status: approved design direction
> Release plan: see [RELEASES.md](RELEASES.md)

**What it is:** a hypervisor-first consumer OS whose entire desktop is a
Finder-style file manager, built for exactly two jobs — browsing the web and
managing files — where an AI agent is the primary way software is created,
and which turns on in under a second on any PC or Mac.

---

## 1. Product pillars

1. **The desktop is the Finder.** One maximized, file-centric surface. No dock,
   no menu-bar system, no floating windows in v1. Opening a file launches the
   right app "inside" the Finder.
2. **The hypervisor is the OS.** The host is a minimal Linux kernel + KVM and
   nothing else. All user experience lives in virtual machines.
3. **Immutable, verified, attested.** A/B image slots, dm-verity root,
   TPM-sealed data. User files are the *only* mutable state on the machine.
4. **The agent builds the software.** "New App…" + a sentence is the primary
   creation path. Apps stay conversational forever ("Fix with Agent").
5. **Everything is a file.** Apps, receipts, agent transcripts, settings —
   all visible and shareable in the Finder.
6. **Instant on.** Sleep-resume is the daily path; snapshot restore is the
   fallback; cold boot is a rare maintenance event.
7. **Subtraction discipline.** Refusing features *is* the UX strategy. The
   hard part is saying no: no terminal, no package manager, no settings sprawl.

---

## 2. System architecture

```
┌─────────────────────────────────────────────────────────┐
│ Finder Shell (the whole desktop)                        │
│ sidebar · icon/list/column views · drag&drop · receipts │
├────────────────┬────────────────┬───────────────────────┤
│ Browser VM     │ GPU VM (opt.)  │ Agent VM + Build VM   │
│ Chromium,      │ NVIDIA driver  │ writes/tests apps     │
│ isolated       │ CUDA broker    │ never touches host    │
├────────────────┴────────────────┴───────────────────────┤
│ Session VM — Wayland compositor + shell + apps (WASM)   │
├─────────────────────────────────────────────────────────┤
│ Minimal Linux host: KVM, crosvm, static PID1,           │
│ erofs/dm-verity A/B root, passt-or-kernel networking    │
├─────────────────────────────────────────────────────────┤
│ Hardware — VT-x/EPT · AMD-V/NPT · IOMMU · TPM2 · NVMe   │
└─────────────────────────────────────────────────────────┘
```

**Host invariants**

- Root filesystem: erofs + dm-verity, hash baked into the signed kernel
  command line. A/B slots. Host is stateless (`/etc` = tmpfs overlay).
- PID 1 is ~200 lines of static C: unlock data partition (LUKS2, TPM2-sealed),
  mount verity root, launch crosvm, restore session snapshot.
- Host userland is ~5 binaries (busybox, crosvm, tpm2-tools, updater, passt).
  No shell reachable by users, no package manager, no services.
- The host kernel never loads the NVIDIA driver. Ever.

**Data partition** — the only writable area: `/home` (LUKS2, TPM-bound key,
mounted `noexec,nosuid`), holding files, apps, receipts, agent transcripts.

---

## 3. Distribution tiers — one signed image, three custody models

| Tier | Runs on | Isolation | Boot | Security story |
|---|---|---|---|---|
| 1 · Dedicated | Bare metal PC (KVM) | Hypervisor VMs | sleep-resume <0.5s | Full: verified boot, TPM attestation |
| 2 · Appliance | Mac/PC via Hypervisor.framework, KVM, WSL2 | Host-hypervisor VM | snapshot restore ~0.3s | OS guarantees intact; host OS is TCB |
| 3 · Browser | Any modern browser (incl. phones, Chromebooks) | wasm sandbox + origin | ~0.3–0.6s, zero install | Signed wasm kernel + dm-verity; weakest tier |

- Tier 3 is built on [unkernel](https://github.com/pithings/unkernel)
  (real Linux kernel compiled to wasm; see §10).
- Apple Silicon Macs cannot run Tier 1 (locked boot chain) — Tier 2 is the
  Mac path by design, not by omission.
- Apps are WASM + webview ⇒ the app ecosystem is architecture-independent.
  Only the core OS image is built per-arch (arm64, x86_64).

---

## 4. Security model (image-based, attack-resistant)

**Verified boot chain (every link signed, every step measured):**

```
UEFI Secure Boot → signed kernel (slot A/B) → dm-verity rootfs
TPM2 PCRs measure each stage; LUKS key sealed against PCRs
```

- Flipping one byte of the OS anywhere ⇒ boot failure ⇒ auto-rollback to the
  last good slot. No rootkit or backdoor survives a reboot, even with physical
  access.
- **A/B updates with try-counter:** new image written to the inactive slot;
  3 failed boots ⇒ automatic rollback. A hijacked update cannot brick the fleet.
- **User data cannot execute:** `/home` mounted `noexec,nosuid` — downloaded
  malware cannot run there; it needs a VM, and VMs are disposable.
- **Overnight self-update:** machine wakes at 03:00, applies update, boots
  once, regenerates snapshots, returns to sleep. Users never see the cold path.
- **Remote attestation:** TPM2 PCR quotes to an on-prem server verify at any
  time that a machine runs our signed image. Compromise of a VM is detected at
  the next attestation instead of silently persisting.

**Threat model — honest ledger**

| Protected against | Not protected against (mitigations) |
|---|---|
| Persistence/rootkits on host (immutability) | 0-day in host kernel (tiny TCB, minimal attack surface) |
| Tampered OS or hijacked updates (A/B + signing) | VM→VM attacks (isolation policy, per-VM snapshots) |
| Offline physical tampering (TPM sealing fails closed) | Data exfiltration by a *legitimately permitted* app (permission cards, auditing) |
| Malware executing from user files (`noexec`) | Browser-compromise data theft beyond `/transfers` (transfer-folder choke point) |
| Silent fleet drift (attestation) | Evil-maid w/ user PIN absent (optional PIN entry = future hardening) |

---

## 5. GPU strategy

- **Desktop UI:** virtio-gpu + Venus (virtio-native Vulkan). Near-native
  graphics for the HTML shell; no display handoff problems.
- **The dGPU is compute-only, always.** The NVIDIA card is VFIO-passthrough'd
  into a dedicated, disposable **GPU VM** that exposes CUDA via a local broker
  API. The GPU VM never drives a display. Compromise through the driver is
  contained: reboot the GPU VM ⇒ clean state (possible *because* images are
  immutable).
- **Host kernel never loads the NVIDIA driver** — the proprietary blob stays
  out of the trusted computing base entirely.

| Sharing option | Hardware | Users per card | Catch |
|---|---|---|---|
| VFIO passthrough | Any GeForce (official since driver 465) | 1 | One user at a time |
| NVIDIA vGPU / SR-IOV | Data-center (A16/L40S/H100…) or RTX 6000-class | Many | vGPU licensing; not sold for GeForce |
| GPU server VM + broker (default) | Any GeForce | Many, queued | Workloads go through the broker/stream |

- Passthrough prerequisites: IOMMU (VT-d/AMD-Vi), isolated IOMMU group (ACS),
  above-4G decoding / Resizable BAR, pinned guest memory.
- **UX:** the GPU appears in the Finder sidebar as a first-class resource
  ("GPU · idle" / "GPU · in use by Photo Studio"). Users never configure it.
- Tier 3 (browser) has **no CUDA**: WebGPU (kwvk: Vulkan→WebGPU) and
  WebCodecs only. GPU broker story is Tier 1/2.

---

## 6. App model — an app is a file in the Finder

```
Notes.app/
├── manifest        ← name, icon, entry point, requested capabilities
├── ui/             ← HTML/CSS/JS rendered in the system webview
├── core/           ← logic compiled to WebAssembly
└── assets/
```

- **UI layer:** system webview (same tech as the shell) — trivially generated
  by the agent, instant preview, themed by system tokens.
- **Logic layer:** WebAssembly with capability APIs (`files`, `net`, `gpu`,
  `notify`, `agent`). WASM touches nothing except capabilities granted in the
  manifest and approved at install time. No compilers on user machines;
  builds happen in the agent's build VM.

**Permission card (plain language, one click):**

> *Voice Memos can: record audio · read ~/Documents/Recordings · use the GPU
> for transcription. Allow?*

**Progressive complexity — one system, three levels:**

| User | How they create |
|---|---|
| Novice | Describe it → agent builds → approve permissions. Never sees code |
| Intermediate | "Show me the UI file" → edits HTML/CSS with agent help |
| Expert | Full SDK + CLI in a dev VM, agent as pair-programmer |

---

## 7. The agent — primary creator, strictly sandboxed

**Invariants**

1. The agent has **no host access, ever.** It works through the same
   capability system apps do (scoped file access, build VMs, sandboxed app
   launches). Its own VM is disposable and image-restored.
2. **Agent-written code earns no extra privileges.** It is sandboxed like any
   other app. This also defuses prompt injection: no receipt or file can talk
   the agent into an "app" that escapes its sandbox, because there is no escape.
3. **The agent verifies its own work before delivery:** launches the app,
   clicks through it, screenshots, iterates — behavior-parity proven, then the
   permission card is shown.
4. **Everything the agent does is a file:** session transcripts, diffs, build
   logs under `~/Agent/` — auditable in the Finder like everything else.

**Creation flow**

```
right-click in Finder → "New App…" → describe it in a sentence
  → Agent VM: write manifest+UI+WASM → build in build VM
  → run + screenshot + click-through + fix → parity tests pass
  → permission card → app installed to ~/Apps ("My Apps" sidebar)
Maintenance: right-click → "Fix with Agent" / "Add a feature…" / "Explain"
```

---

## 8. Receipts — the app ecosystem's distribution format

A receipt captures **intent and decisions, not bytes**. Saved automatically
with every app (`~/Apps/Voice Memos.app/receipt`); "Copy Receipt" puts a
plain-text, pasteable-anywhere snippet on the clipboard:

```
receipt/v1 · Voice Memos · by Dana · 2026-12-12

[prompts]
1. "a voice-memo app that transcribes using the GPU"
2. "add a search bar, make recordings sortable by date"

[spec]   ← the agent's distilled blueprint (the durable artifact)
purpose : record audio, transcribe locally on GPU
features: record · list · search · sort · transcribe
data    : ~/Documents/Recordings (one .wav + .txt per memo)
capabilities requested: microphone, files(read Recordings), gpu(transcribe)

[ui]     theme-ref: system · layout: sidebar+list · accent: author's (discarded on rebuild)

[tests]  ✓ records 10s memo → .wav appears in Recordings
         ✓ transcription completes offline <30s for 1min audio
         ✓ search filters list live

[verify] build: reproducible · app-hash: blake3:… · signed: Dana
[lineage] original receipt, 0 forks
```

**Why spec + prompts + tests, not raw code:** the prompt alone is ambiguous;
the spec makes rebuilds reliable; the tests let the recipient's agent *prove*
its rebuild behaves like the original.

**Rebuild flow:** paste receipt (or drop the file in Finder) → agent reads the
spec **as reference, not commands** → regenerates the app applying *this*
user's theme/locale → runs the receipt's test checklist → permission card →
installed. Two people, same receipt ⇒ same app wearing different clothes.

**Security — receipts are untrusted input**

- Structured data, schema-validated. `[prompts]` is historical reference;
  live instructions embedded in receipts fail validation and are flagged.
- **Capabilities never travel in a receipt.** Receipts request; only the
  recipient's permission card grants.
- Authors sign receipts ("signed by Dana" vs. "unsigned"). Reproducible
  builds allow hash-comparison against the original.
- Secret-scanning at export — the agent refuses to embed keys/tokens,
  because receipts *will* be pasted into chats.

**Ecosystem effects:** apps become forks (`lineage`); the receipt is the
source of truth and the built app a cache (wipe `~/Apps` + rebuild from
receipts = provably clean app set); a signed public "Receipts" gallery is the
future app store — a signed index of text snippets, not binaries.

---

## 9. Instant-on — three layers

```
power / lid open
  ├─ Layer 1: S3 sleep resume ────────── 100–300 ms   ← 99% of "boots"
  ├─ Layer 2: VM snapshot restore ────── 200–500 ms   ← the hypervisor trick
  └─ Layer 3: Cold boot ──────────────── 3–10 s       ← ~never (maintenance)
```

- The session VM is never *booted* in daily use — it is **restored** from a
  pre-warmed snapshot (KVM/crosvm migration-to-file; ~125 ms restore measured
  for comparable microVMs). The Finder comes back mid-frame.
- Cold boot is a maintenance event, made invisible by the overnight
  self-update + snapshot regeneration cycle (§4).
- Tier 3 uses **portable wasm snapshots**: the "hardware" (wasm runtime) is
  identical everywhere, so a pre-warmed snapshot ships *inside the signed
  image* and restores on any device — portability KVM snapshots can't offer.

| Stage | Arbitrary PC | Hardware we control (coreboot) |
|---|---|---|
| Firmware | 3–20 s (vendor UEFI, rare path) | 0.3–1 s |
| Host kernel + init | 0.5–2 s | <0.5 s |
| VM restore | 0.2–0.5 s | 0.1–0.3 s |
| **User-perceived "on"** | **<0.5 s from sleep** | **<0.5 s (cold <1.5 s)** |

---

## 10. Bare-metal boot design (Tier 1)

```
Power button
  ↓
Firmware: UEFI today → coreboot/LinuxBoot later       0.3–8 s
  ↓  Secure Boot: signed shim → signed kernel
Custom kernel (~4 MB, all drivers built-in, no initramfs)  ~0.2 s
  KVM (VT-x/EPT, AMD-V/NPT) · NVMe/AHCI · VFIO · dm-verity · TPM · virtio
  ↓
Static PID 1 (~200 LOC C)                              ~50 ms
  1. unlock LUKS2 data partition (key sealed to TPM2 PCRs)
  2. mount erofs/dm-verity root (hash in signed cmdline)
  3. start crosvm → RESTORE session-VM snapshot        ~0.2 s
  4. start GPU VM if dGPU present (VFIO)
  ↓
Finder on screen — nothing else exists on the machine
```

- **No GRUB, no initramfs, no modules.** EFISTUB kernel = its own bootloader.
- **VMM: crosvm** (ChromeOS's launcher — sandboxed device processes, virtio-fs
  DAX, virtio-gpu, snapshot restore). Cloud Hypervisor (Rust) is the fallback;
  QEMU is too much surface for an immutable appliance.
- **Display strategy (the trap, avoided):** virtio-gpu/KMS for the desktop;
  dGPU is compute-only via VFIO — sidesteps primary-GPU passthrough handoff
  and reset bugs entirely.
- **Hardware honesty:** retail UEFI POST (3–8 s) is unbudgetable ⇒ cold boot
  2–8 s on retail PCs, and users never see it (Layer 1). On coreboot devices
  (dev target: used Chromebox or System76 — coreboot out of the box, ~$100
  used) true button-to-Finder <1.5 s, stretch <1 s. Macs: Tier 2 only.

---

## 11. Tier 3 — the unkernel browser port

**What unkernel is:** the real Linux kernel compiled to WebAssembly
(kernel→`/init` ~70 ms; Alpine shell ~0.3 s), running in any modern browser
(JSPI: Chrome 137+, Firefox 153+, Safari 27+) or Node.js. Unmodified aarch64
Linux binaries run via kwemu (Zig interpreter + JIT, ~250–300 M instr/s).
It is **not** a hypervisor — do not use it to replace KVM tiers.

**Wiring**

- Finder HTML runs in the page; unkernel instances are workers underneath:
  rootfs on OPFS, ext4 semantics, 9p mounts, exec/pty, vsock via the SDK.
- One instance = "system core"; per-app instances where isolation matters.
- WASM apps run natively in the page; POSIX-needing apps exec into the core.
- **Portable pre-warmed snapshot** shipped in the signed image (§9).
- Agent in Tier 3 is API-backed (cloud) or a small on-device wasm model.

**Boot budget (cold, cached):**

```
cached OS image (slimmed ~4 MB)   ~200 ms
kernel → /init                      70 ms
core services                      ~300 ms
Finder HTML (parallel)              ~0 ms
─────────────────────────────────────────
cold start → Finder              ~0.3–0.6 s ✓
```

**Limits (accepted):** CPU-bound work ~10–30× slower than native (fine for
files/shell, not Chromium or builds — those stay Tier 1/2); no IPv6, limited
UDP/ICMP, no inbound TCP (Tailscale works); WebGPU not CUDA; pin the unkernel
version and vendor the build (fast-moving external project — the architecture
survives its disappearance).

---

## 12. Speed strategy — faster than the host, honestly

Raw-hardware microbenchmarks are unwinnable (every byte crosses the host
stack). Users don't live there. They live in app-launch, search, click
latency, and battery — four levers:

1. **Do 100× less.** ~20 processes, ~300 MB working set: cache-resident, never
   swaps, tickless ⇒ deeper idle ⇒ more turbo headroom ⇒ guest bursts run
   faster and longer than macOS's before throttling. Free-page reporting hands
   RAM back to the host cache (virtuous cycle).
2. **Never be cold.** App launch = snapshot restore (~100–200 ms) vs. macOS
   dyld/link/font cold start. WASM AOT at install time. The agent personalizes
   warm-up ("pre-restores Mail at 08:50 on weekdays") — a model of *this*
   user; host prefetch can't match it.
3. **Go direct.** virtio-fs DAX (near-native file ops); polling rings on the
   input path (tens of µs off every interaction — felt, not benchmarked);
   vCPU pinning + 2 MB hugepages + UI-vCPU isolation; **steal-time-aware
   scheduling** — the guest sees host load and defers heavy jobs to idle
   valleys (a native OS can't; it *is* the busy thing); small log-structured
   trimmed data partition vs. years-old fragmented volume.
4. **Win the UI path.** Lean HTML compositor with few layers vs. WindowServer
   compositing every app's blur/shadow/transparency ⇒ lower frame latency,
   120 Hz that stays 120 Hz.

**Speed ledger (publish, don't claim):**

| Workload | Guest vs. host-native |
|---|---|
| Cold app launch, search, click latency, sustained bursts on battery | **Guest wins 2–10×** |
| Warm app switching, UI smoothness | Guest wins or ties |
| Sequential disk read, raw network throughput | Host wins slightly (virtio crossing) |
| GPU compute (CUDA passthrough) | Host wins slightly (~1–5%) |

**Headline metric from day one: click-to-paint latency** — the pitch is that
the isolation layer everyone assumes is a tax is where the speed comes from.

---

## 13. Technology stack summary

| Layer | Choice | Rationale |
|---|---|---|
| Prototype hypervisor | Swift + Virtualization.framework | Already on the dev Mac; virtio-fs; zero setup |
| Production VMM | crosvm | ChromeOS-proven; sandboxed devices; snapshots |
| Host kernel | Custom minimal Linux (KVM, VFIO, dm-verity, TPM built-in) | ~4 MB, no initramfs, boots ~0.2 s |
| Host root | erofs + dm-verity, A/B slots | Verified, compressed, immutable |
| Host init | Static C PID1 (~200 LOC) | Nothing to compromise, nothing to wait for |
| Session VM | Alpine/Debian + Wayland (smithay or wlroots — TBD) | Shell owns the screen |
| Shell | Tauri (Rust + webview) | Finder polish at web speed; a file browser isn't perf-critical |
| Apps | WASM core + webview UI + theme tokens | Sandboxed, arch-independent, agent-generatable |
| Browser VM | Chromium in Debian VM | Displayed via virtio-gpu/waybridge (waypipe fallback) |
| GPU | virtio-gpu+Venus UI · VFIO→GPU VM + CUDA broker | NVIDIA blob out of the host TCB |
| Tier 3 | unkernel (pinned + vendored) | Zero-install portability; portable snapshots |
| Attestation | TPM2 PCR quotes → on-prem server | Fleet-level tamper detection |
| Networking | Kernel bridge or passt | passt keeps net out of host TCB |

---

## 14. Risks

1. **Display/remote-window plumbing is the biggest time sink** (resize,
   clipboard, drag-drop, scroll feel). Budget real time (v0.4).
2. **Snapshot restore with GPU buffers** is fiddly (v0.3) — mitigation: device
   state vs. RAM-state split, regenerate on upgrade.
3. **Per-app VMs multiply maintenance** — start with session+browser+GPU VMs;
   Flatpak-style sandboxing inside the session VM for ordinary apps.
4. **unkernel is young and fast-moving** — pin, vendor, CI smoke tests.
5. **Agent quality/latency** — API-backed agent first; local model optional.
6. **"Finder-simple" is a discipline** — the roadmap must keep subtracting.
7. **Firmware variance across retail PCs** — support matrix starts at 2
   known-good devices.

---

## 15. Open decisions (tracked; resolve per-release)

| Decision | Default leaning | Resolve by |
|---|---|---|
| Project name (codename "Cove") | rename before v1.0 | v0.5 |
| Session compositor: smithay vs. wlroots | smithay (Rust, single-process) | v0.3 |
| VMM confirm: crosvm vs. Cloud Hypervisor | crosvm | v0.3 |
| WASM app SDK language | Rust→wasm first; any-language via build VM later | v0.6 |
| Agent backend: local model vs. API | API-backed first | v0.6 |
| Attestation server design | on-prem single binary | v1.0 |
| Multi-user support | single-user v1 (one `/home`) | 1.x |
| File sync (cloud/peer) | none in v1 — files are local + shareable | 1.x |
| Licensing / branding | kernel GPL-2.0-compatible; SDK MIT-friendly | v0.5 |
