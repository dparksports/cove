# Cove — Benchmarks

Tracked from v0.1 (RELEASES.md definition of done: every release updates
this file). Raw lines: `~/Cove/.cove/benchmarks.jsonl` on the data root.

## Method

- **click-to-paint**: `performance.now()` at action start → two nested
  `requestAnimationFrame`s after the view re-renders. Measures the full
  input → layout → paint path of a folder navigation, in-app, no screen
  capture needed.
- **First-run autobench**: seeds 2,000 files under `~/Cove/Bench/` and
  navigates each primary view once. Runs once per data root.

## Results — v0.1.0 (Tauri shell, macOS host · Apple M4)

| Metric | Value | Gate | Notes |
|---|---|---|---|
| click-to-paint, list view @2,000 items | **11.0 ms** | ≤50 ms p95 | windowed DOM (≤ ~40 rows rendered) |
| click-to-paint, icon view @2,000 items | **42.0 ms** | ≤50 ms p95 | chunk-paged (400 cells/page) |

First-run autobench samples (single-shot; p95 distribution accumulates in
`benchmarks.jsonl` as the app is used).

Columns to add at v0.3+: restore-from-snapshot (ms), cold VM boot (s),
S3 resume (s). Release gates live in [RELEASES.md](RELEASES.md).

## How to re-run

Delete `~/Cove/.cove/state.json` (or the whole `~/Cove/.cove`) and relaunch
Cove — the autobench runs once on the next boot.
