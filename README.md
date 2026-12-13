# Project Cove

<img src="docs/infographics/architecture.svg" width="100%" alt="Cove system architecture">

**Cove** is a hypervisor-first operating system prototype whose entire desktop is a file manager — built for two jobs, *browsing the web* and *managing files*, where an AI agent is the primary way apps are created and shared, and where the OS itself is an immutable, verified image that cannot be modified at runtime.

## What is Cove for, really?

Not replacing macOS or Windows for power users. Cove is a working answer to a narrow question: *what would a computer look like if it were designed today, for people who only ever browse and keep files — and who have an AI agent available at all times?*

The consequences compound: the desktop **is** the Finder; an **app is a file**; its **recipe is text** (a receipt anyone can rebuild); its **powers are granted in plain language**; the OS **cannot be modified** at runtime, so malware has nothing to persist in; heavy or untrusted things live in **disposable VMs**; and turning on means **restoring a snapshot, not booting**.

## What works today (Apple Silicon Mac)

| | |
|---|---|
| 🌐 Internet | Cove Browser — WebKit engine (Safari-grade HTML/CSS/JS), downloads → `Cove/Downloads` |
| 📄 Files | Full Finder-as-desktop: icon/list/column views, drag & drop, **PDF/image/text previews**, search, Recents, Trash |
| 🧩 Agent apps | Describe an app → agent builds, tests and installs it → plain-language permission card. Notes Mini & Todo Mini included; receipts make apps shareable as text |
| 🔐 Security | Immutable-by-design host, capability sandbox enforced server-side, hostile-receipt rejection (tested), `~/Cove` is the only mutable state |

**Honest status:** this is the Tier-2 shell preview running on top of macOS. The bare-metal image (own kernel + KVM + disposable VMs), sub-second snapshot-restore boot, GPU broker and unkernel browser port are designed, specified and gated in [`RELEASES.md`](RELEASES.md) — with the completed/missing parts tracked per release, no invented claims.

## Try it

**[Download from Releases](https://github.com/dparksports/cove/releases)** → unzip → `Cove.app` to `/Applications` → right-click → **Open** (unsigned build; Gatekeeper asks once) → everything lives in `~/Cove`; uninstall = delete app + folder.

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

## License

[Apache-2.0](LICENSE) © 2026 dparksports
