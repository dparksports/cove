# Project Cove

> Working codename. A hypervisor-first consumer OS whose entire desktop is a
> Finder-style file manager — for browsing and files — where an AI agent is
> the primary way apps are created, and which turns on in under a second on
> any PC or Mac.

## Documents

- **[SPEC.md](SPEC.md)** — architecture specification: pillars, system layers,
  distribution tiers, security model, GPU strategy, app model, agent, receipts,
  instant-on, bare-metal boot, browser port, speed strategy, stack, risks,
  open decisions.
- **[RELEASES.md](RELEASES.md)** — release plan: v0.1 → v1.0, each with scope,
  measurable exit criteria, dependencies, risks, and estimates.

## The one-paragraph pitch

A tiny verified Linux kernel with KVM boots straight from firmware; everything
the user sees lives in VMs, and the whole desktop *is* a file manager. The OS
is a signed immutable image with A/B slots and TPM-sealed user data — the only
mutable state on the machine is your files. Apps are WASM + webview bundles
built by the built-in agent from a plain-language description, shareable as
text "receipts" that rebuild on any machine wearing the recipient's own look.
The desktop returns from a snapshot in under half a second; on coreboot
hardware it powers on to Finder in under a second; the same image runs inside
macOS/Windows as an appliance and in a browser tab via unkernel. The NVIDIA
GPU lives in a disposable VM behind a CUDA broker, so the trusted host kernel
never loads the driver.

## Status

Design approved. Next step: **v0.1 "Finder"** — the Tauri Finder-shell UX
prototype (see [RELEASES.md](RELEASES.md)).
