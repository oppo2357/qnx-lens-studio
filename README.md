# QNX-Lens

**Cross-Platform Host-Based Static Analyzer, POSIX `SCHED_SPORADIC` Real-Time Simulator, `slog2info`/`pidin` Fault Correlator, and 5-Lab Interactive Codelab for QNX OS 8.0**

- **Live Host Workbench:** https://oppo2357.github.io/qnx-lens-studio/
- **Direct Interactive Codelab URL:** https://oppo2357.github.io/qnx-lens-studio/?tab=codelab
- **License:** MIT
- **Hackathon Category:** Developer Tooling & Host Tools (+ Best Codelab or Tutorial Bonus)

## Why QNX-Lens?

Teams adopting or migrating to **QNX SDP 8.0** hit recurring host-side failure modes before an image ever boots on Raspberry Pi 5 or QEMU:

1. **QNX 7.1 → 8.0 `mkifs` breakage** — legacy `sched_aps` / `aps create` directives (APS removed in QNX 8.0), legacy `io-pkt*` stacks (replaced by `io-sock`), `libc.so.5` references, legacy `/usr/lib/ldqnx-64.so.2=/proc/boot/libc.so` symlinks (the runtime linker is now standalone), missing `waitfor` boot barriers, and non-instrumented kernels paired with `tracelogger`.
2. **Replacing legacy APS CPU partitions with POSIX `SCHED_SPORADIC`** — sizing `sched_ss_init_budget` and `sched_ss_repl_period` alongside `SCHED_FIFO` hard real-time tasks and QNX Neutrino `MsgSend` priority inheritance.
3. **Offline field fault triage** — correlating `slog2info` drops/timeouts with `pidin` `REPLY` → `MUTEX` thread stalls without tying up a live target console.

## What QNX-Lens Provides

| Module | What It Does |
| --- | --- |
| **1. `mkifs` Buildfile Linter & Auto-Fix** | Deterministic 12-rule QNX OS 8.0 analyzer (`QNX001`–`QNX012`), 1-click migration patcher, and GitHub Code Scanning **SARIF 2.1.0** export. |
| **2. `SCHED_SPORADIC` & IPC Simulator** | 100ms deterministic microkernel timeline modeling `SCHED_FIFO`, `SCHED_RR`, `SCHED_SPORADIC` budget depletion/replenishment, and `MsgSend` server priority inheritance. |
| **3. `slog2info` & `pidin` Inspector** | Parses real `slog2info` and `pidin` dumps, detects chained `REPLY -> MUTEX` stalls and `io-sock` mbuf packet drops, and exports a Markdown incident brief. |
| **4. 5-Lab Interactive QNX 8.0 Codelab** | Self-verifying hands-on tutorial covering QNX 8.0 migration, boot barriers, `SCHED_SPORADIC`, log correlation, and SARIF CI gating (`?tab=codelab`). |
| **5. Cross-Platform CLI (`cli/qnx-lens.mjs`)** | Zero-dependency Node.js CLI for Windows, macOS, and Linux CI pipelines (`--format text\|json\|sarif`, exits `1` on blocking errors). |
| **6. QNX 8.0 Companion Target (`target/`)** | Authentic QNX OS 8.0 C11 probe (`qnx8_telemetry_probe.c` using `<sys/neutrino.h>`, `<sys/slog2.h>`, `SCHED_SPORADIC`), `Makefile` (`qcc -Vgcc_ntoaarch64le` / `qcc -Vgcc_ntox86_64`), and clean Raspberry Pi 5 + QEMU x86_64 `.build` files. |

## Quick Start (Host: Windows / macOS / Linux)

```bash
npm install
npm test          # Runs 11 Vitest unit + CLI integration tests
npm run build     # Type-checks and builds the static host workbench
npm run dev       # Starts local workbench at http://localhost:5173
```

### Host CLI Usage

```bash
# Lint a clean QNX 8.0 Raspberry Pi 5 buildfile (exits 0)
node cli/qnx-lens.mjs lint target/rpi5-robotics.build

# Lint a legacy QNX 7.1 buildfile and emit SARIF 2.1.0 for CI (exits 1)
node cli/qnx-lens.mjs lint target/legacy-qnx71-broken.build --format sarif
```

## Target Build Instructions (QNX SDP 8.0 — QEMU x86_64 / Raspberry Pi 5)

```bash
source ~/qnx800/qnxsdp-env.sh
cd target

# Lint and build QEMU x86_64 IFS
make qemu ifs-qemu

# Lint and build Raspberry Pi 5 (aarch64le) IFS
make rpi5 ifs-rpi5
```

## Architecture

- `src/core/buildfileLinter.ts` — QNX OS 8.0 `mkifs` parser, 12 rules (`QNX001`–`QNX012`), auto-fixer, SARIF 2.1.0 serializer
- `src/core/schedulerSim.ts` — `SCHED_FIFO`/`SCHED_RR`/`SCHED_SPORADIC` + `MsgSend` priority-inheritance simulator
- `src/core/logInspector.ts` — `slog2info` + `pidin` parser, stall correlator, Markdown incident exporter
- `src/core/codelabData.ts` — 5 guided QNX 8.0 labs with live pass/fail verification
- `cli/qnx-lens.mjs` — Standalone cross-platform host CLI
- `target/` — QNX OS 8.0 C11 `SCHED_SPORADIC` + `slog2` probe, `Makefile`, and `.build` recipes
