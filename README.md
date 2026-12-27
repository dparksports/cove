# Project Cove

<img src="docs/infographics/architecture.svg" width="100%" alt="Cove system architecture">

**Cove** is a hypervisor-first operating system prototype whose entire desktop is a file manager — built for two jobs, *browsing the web* and *managing files*, where an AI agent is the primary way apps are created and shared, and where the OS itself is an immutable, verified image that cannot be modified at runtime.

## What is Cove for, really?

Four honest answers, in declining order of marketing-safety:

1. **A thesis, demonstrated.** Most of a modern computer's complexity exists to manage software. If apps are files, built from sentences, permissioned in plain language, and shareable as text receipts — then package managers, installers, registries, app stores and DMGs all dissolve. Every part of this repo tests a piece of that claim, and the repo says honestly where it fails.

2. **A security posture, not a feature list.** "Agent builds and runs software on your behalf" is a terrifying product concept unless the trust boundary is structural rather than behavioral. Cove's core pattern: **agent-written code earns no privileges from having been written by the agent.** Immutable image, capability sandbox enforced server-side, hostile-content rejection tested, disposable VMs for heavy/untrusted things.

3. **A vehicle.** A public, multi-language systems project (Rust · Swift · TypeScript) with real CI discipline, real benchmarks, real forensics, and honest release engineering — whatever direction it goes, the artifact carries its own evidence.

4. **Not a macOS or Windows killer — and that's load-bearing.** It targets the enormous slice of computer use that is: browser, files, a few small personal tools. ChromeOS proved that market; HyperCard proved the agent-era dream 35 years early. Cove is what HyperCard would be if the agent and the hypervisor had existed then. Refusing scope *is* the product.

One sentence for a stranger: **a computer you can't break, whose apps you can build by asking, and whose software you can share by copying text.**

## What works today (Apple Silicon Mac)

| | |
|---|---|
| 🌐 Internet | Cove Browser — WebKit engine (Safari-grade HTML/CSS/JS). **Type `youtube` or `yahoo` — no `.com` needed**; unreachable names auto-fall back to search. Downloads → `Cove/Downloads` |
| 📄 Files | Full Finder-as-desktop: icon/list/column views, drag & drop, **PDF/image/text previews**, search, Recents, Trash |
| 🧩 Agent apps | Describe an app → agent builds, tests and installs it → plain-language permission card. Five sample apps ship in `apps/` (Budget Mini, Image Tagger, Memos Mini, Notes Mini, Todo Mini); receipts make apps shareable as text |
| 🔐 Security | Immutable-by-design host, capability sandbox enforced server-side, hostile-receipt rejection (tested), `~/Cove` is the only mutable state |

**Honest status:** this is the Tier-2 shell preview running on top of macOS. The bare-metal image (own kernel + KVM + disposable VMs), sub-second snapshot-restore boot, GPU broker and unkernel browser port are designed, specified and gated in [`RELEASES.md`](RELEASES.md) — with the completed/missing parts tracked per release, no invented claims.

## Try it

**[Download from Releases](https://github.com/dparksports/cove/releases)** → unzip → `Cove.app` to `/Applications` → right-click → **Open** (unsigned build; Gatekeeper asks once) → everything lives in `~/Cove`; uninstall = delete app + folder. Releases are date-versioned, packaged automatically, and pruned to **one release per day** (the newest): `Cove-v<date>-macOS-arm64.zip` (Apple Silicon only; verify with the attached `SHA256SUMS-<tag>.txt`) plus a **Tier 3 (web)** build (`Cove-Tier3-web-v<date>.zip`) — the same desktop as a static web page, built from `tier3/`.

## How it's built

<img src="docs/infographics/instant-on.svg" width="100%" alt="Instant-on: three layers of sub-second startup">

<img src="docs/infographics/app-flow.svg" width="100%" alt="Agent app creation and receipt flow">

## Documents

- **[SPEC.md](SPEC.md)** — full architecture: security model, GPU broker, app format, receipts, boot design, speed strategy, risks
- **[RELEASES.md](RELEASES.md)** — the phased release plan with measurable exit criteria
- **[BENCHMARKS.md](BENCHMARKS.md)** — measured numbers (click-to-paint, boot, restore) — never claims without a benchmark
- **[vm/TROUBLESHOOTING.md](vm/TROUBLESHOOTING.md)** — the documented Virtualization.framework investigation on macOS 27

## Build from source

```bash
./ci.sh                  # JS tests + fmt + clippy + unit tests + builds
./release.sh <version>   # CI → version bump → bundle → tag → push
```

Requires: Rust, Swift, Xcode CLT, Node (local install at `~/.cove-tools/node`), Python 3. VM assets: `./scripts/fetch-vm-assets.sh`.

---

Copyright © 2026 Dan Park.
Released under the [Apache License 2.0](LICENSE).
Made with ❤️ in California.
