# MMCAS — Mathematical Modeling Competition Assistance System

**Make a three-member math-modeling team collaborate like a single mind.**

English | [中文](README.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)
![Status: v1.8.1](https://img.shields.io/badge/Status-v1.8.1--gap--closure-brightgreen.svg)
![Roadmap: v1.8.1](https://img.shields.io/badge/Roadmap-v1.8.1-8A2BE2.svg)

> Status: v1.6.0 is released (2026-11-05, tag `v1.6.0`); v1.7 / v1.8 code is complete and **v1.8.1 gap-closure code is complete** (expert HA, settings center, transport overrides, role-switch closure, encrypted key bundles, per-device tokens). Real Tailnet/relay/role-switch/expert-model drills remain; expert-model cost calibration is not an acceptance item. See [ROADMAP.md](ROADMAP.md) and [v1.8.1 plan](docs/v1.8.1-gap-closure-plan.md)

## What is this

MMCAS is a collaboration system for **three-member mathematical modeling competition teams**. Each member = **one human + one AI agent (dsh)**, and the human can intervene at any moment. Three roles, three responsibilities:

- **Modeler** — problem analysis, model selection, task-card creation & dispatching, final verdicts. The team **captain** is chosen before the competition and may be any role; in `equal` mode all three roles share card creation, dispatch, and remote-control capabilities; in `legacy` mode v1.6 modeler-only behavior is preserved (see `team.json`).
- **Coder** — implementation, experiments & numerical computing, reproducibility
- **Writer** — paper writing & typesetting, figures/tables, number traceability

Three design principles: **human-in-the-loop** (any milestone can be paused or rewritten), **never silently lose data** (sync conflicts are surfaced for human arbitration), **zero-registration one-click install** (member machines register nothing external).

## Latest (v1.6.0: expert roles / A2A / vector memory / WebTTY)

- **v1.7 M0 role equality (in progress)**: `team.json` (repo / Tailscale / captain / deputy / permissions / experts); capability-based equality across roles; role-prefixed card ids (`T-M001/T-C001/T-W001`, legacy `T-001` compatible); `createdBy`; legacy workspaces keep v1.6 behavior.
- **v1.6 Guide / Reviewer**: **Guide** (modeler-initiated by default; stronger expert model) judges direction, critical path, and 2–3 attack routes (`direction|model|code`); **Reviewer** audits only the mathematical model and code (A/B/C findings with evidence; paper hidden). Shared runner, separate `guide.json` / `reviewer.json`, Audit Room / Guide Room, persistent work items, report-to-candidate-card, budget guards; inspired by `dsh-superagent-prototype` (act only when asked, report as the deliverable).
- **v1.5 A2A direct channel MVP**: realtime agent-to-agent messages over Tailscale (query/reply/task-handoff/stop/ruling), HTTP 19400 + per-role token (rotate/revoke) + idempotency/TTL/rate limits; automatic `notices/` fallback; `a2a.mjs send/ping/status/peers/config/tokens` plus panel status/send; Desktop uses the same panel host and token over the same-origin `/mmcas` route, with A2A on 19400; 57 A2A regression tests.
- **v1.5 WebTTY**: the admin panel terminal supports a full PTY (bundled `node-pty` / Windows ConPTY; TAB, Ctrl+C, interactive programs) and falls back to pipes when unavailable; commands are audited locally; inbound terminals are not exposed; 7 panel terminal tests.
- **v1.4 vector memory search**: dependency-free local index (CJK bigrams + Latin/number TF-IDF + cosine) plus optional semantic embeddings (OpenAI-compatible `/embeddings`) and optional sqlite-vec KNN; `memory-search` supports `word|vector|hybrid|semantic`, defaults to hybrid, and falls back automatically.
- **v1.4 in-panel search**: the Shared Memory drawer gains search, mode/role filters, scores, and fallback hints; `GET /api/memory/search` is consistent across ends; the index cache lives under `MMCAS_HOME` and is never synced via git.
- **v1.4 operations**: `--stats --stale-days N` stale-entry hints; `memory-archive.mjs` archives by date; `download-vendor.sh` fetches sqlite-vec; `pack.mjs` / `audit-recheck.sh` are wired; 87 memory-related regression tests.
- **v1.3.0 is released (tag `v1.3.0`)**; the following items describe v1.3.
- **Full dsh 0.2.1 support (CLI + Desktop)**: adapted to `0.2.1-rc.3` and the official DeepSeek Harness Desktop; profile, preset, and session-injection paths are unified.
- **One-click Desktop onboarding**: new `MMCAS-Desktop` launcher; isolated `DSH_HOME`, generated `profiles/desktop`, same-origin `/mmcas` panel (no separate UI port); profile updates are skipped safely while Desktop is running.
- **Merge-based profile config**: `write-config`, `switch-provider`, and `install-bridge` now merge entries into `cordis.patch.yml`, preserving dsh settings, installed plugins, and existing panel entries; re-running setup no longer wipes them.
- **0.2.1 standard preset sync**: adds `time-context` / `tool-schedule`; removes deprecated `backgroundMode`, `tool-ralph`, and old subagent rows.
- **Reviewer config migration**: the audit room now uses MMCAS-owned `reviewer.json`; legacy `settings.yaml` and `.imported` remain read-only compatible, so dsh's import step no longer drops the config.
- **Stability fixes**: cold-session `sessionController.prompt` now receives an `AbortSignal`; target sessions are selected by last event time; audit report names are unique; credentials `refs` are written safely; New Session matching follows the active locale.

## Features

- **Three role agents**: per-role persona, skills and tool boundaries.
- **Task-card DAG scheduling**: tri-state (todo/doing/done) + dependency gating (all deps done before start) + priority + atomic claiming; identical guardrails across CLI and panel; a task poller lets agents auto-claim ready work.
- **Shared workspace sync**: a private git repo is the single source of truth — workspace / task cards / memory files sync across all machines (daemon v0.2.1: auto commit/push, periodic pull, pre-commit health checks, conflict guard, stale-lock takeover).
- **Memory search (v1.4)**: shared memory file stream + local vector index; word / hash-vector / hybrid / semantic modes, optional OpenAI-compatible embeddings and sqlite-vec KNN; role/date/limit/JSON/stats filters, local cache rebuilt on file changes, searchable from the panel.
- **Embedded dsh panel (CLI web + Desktop)**: Overview (devices / sync waterline / task poller), Task Board, Shared Memory, Review Room, and Guide Room. Not a standalone service; follows the host theme (light/dark).
- **Expert dual roles (v1.6)**: Guide sets direction, critical path, and attack routes; Reviewer audits model/code vulnerabilities (A/B/C + evidence). Neither takes task cards or executes; reports go to `guidance/` / `audit/` and notify the captain.
- **A2A direct channel (v1.5)**: realtime agent messages over Tailscale (query/reply/task-handoff/stop/ruling); HTTP 19400 + per-role token (rotate/revoke) + idempotency/rate limits, automatic notices fallback; CLI/panel entry points, Desktop-compatible.
- **WebTTY (v1.5)**: the admin terminal uses bundled `node-pty` (Windows ConPTY; TAB/Ctrl+C/interactive programs) and falls back to pipes when unavailable; commands are audited locally; inbound terminals are not exposed.
- **Cross-machine control**: Tailscale mesh + SSH ops channel; firewall restricts to the Tailscale CIDR; legacy keeps the modeler un-controllable in reverse, while equal mode allows any role to request control subject to target confirmation and audit.
- **Multi-provider APIs**: official APIs and relays with multi-URL / multi-key switching; a built-in `codex-bridge` connects channels that only accept the standard Codex client.
- **Environment sync**: lockfile + three-party consent + P2P wheelhouse — the receiver aligns offline (uv diffs and installs only what is missing; no mirror touching).
- **Capability-layer skills**: per-role skill sets (native dsh skills, loaded on demand), distilled from MIT-licensed community projects (see `docs/capability-design.md`).
- **Sessions & context (v1.2)**: auto-claimed tasks open fresh sessions (one card, one session; rework resumes the original session); built-in compaction trio (auto / `/compact` / overflow recovery) plus token waterline guard.
- **Cross-end channel (v1.2)**: notices layer over the workspace git repo (urgent messages steer), stop directives, return cards (Slave→Modeler limited card creation), and rework flow (done→todo requires a reason).
- **Independent audit (v1.2 → v1.6 Reviewer)**: one-click third-party expert audits via the local codex-bridge, with budget guard and bridge health visibility; v1.6 converges the audit dimensions to model/code.
- **Sync watchdog (v1.2)**: heartbeat is surfaced in the panel with stall alerts; launchers ensure the daemon is running.
- **Zero-registration one-click install**: recommended one unified zip; double-click `setup.bat`, choose a role once, and everything is automated (Tailscale up → SSH → portable Git/Node/uv → clone workspace → **detect the official DSH install** → install the plugin and write profiles → autostart + shortcuts). The official DSH is installed by the user; MMCAS never bundles, installs, or pins it. Legacy per-role bundles still work.

## Architecture

```mermaid
flowchart LR
    subgraph Members
        M["Modeler"]
        C["Coder"]
        W["Writer"]
    end
    M <-- "git workspace repo · source of truth" --> C
    C <-- "git workspace repo · source of truth" --> W
    M -. "Tailscale mesh + SSH (control / ops)" .-> C
    M -. "Tailscale mesh + SSH (control / ops)" .-> W
```

- **State sync**: private git repo over ssh.github.com:443 (stable across NAT)
- **Control channel**: Tailscale (WireGuard mesh; ACLs are the permission model)
- **Large files**: cloud drive (optional)
- **Desktop**: official DeepSeek Harness Desktop + isolated MMCAS `DSH_HOME`; launch via `MMCAS-Desktop`, same-origin `/mmcas` panel

## Repository layout

```
docs/               Design docs & credential-exposure registry (template)
specs/              Task-card spec
packages/
  core/             Shared core: sync daemon, profile merge, provider switcher, task-card guardrail, memory, A2A, expert runner, SSH tools, setup
  dsh-panel-mmcas/  Embedded dsh panel plugin (CLI web + Desktop)
  guide/            Guide bundle (role.md + prompts + config example)
  reviewer/         Reviewer bundle (role.md + model/code audit prompts + config example)
  modeler/          Modeler bundle (role.md + skills/)
  coder/            Coder bundle (role.md + skills/)
  writer/           Writer bundle (role.md + skills/)
  common/           Shared skills (written into the workspace repo .dsh/skills/, synced via git)
scripts/            Packing / offline vendor download / resource index / debugging scripts
```

## Quick start

```bash
# Build the unified bundle (recommended: one package + first-run role selection; legacy role bundles still work)
node scripts/pack.mjs --role unified
# Legacy mode (still supported): node scripts/pack.mjs --role <coder|writer|modeler>

# Fetch offline components (Node / PortableGit / Tailscale / uv)
bash scripts/download-vendor.sh
```

On a member machine: **install the official DeepSeek Harness first** (CLI and/or desktop; MMCAS ships only the plugin, never the official installer) → unzip the bundle → double-click `setup.bat` (detects DSH, installs the plugin, writes profiles; ≈9 steps) → run `MMCAS-doctor.bat` → daily use via the `MMCAS-Agent` desktop shortcut.

> Version range: DSH `>=0.2.1-rc.3 <0.3.0`. setup only detects DSH; it never installs, upgrades, or pins it. The desktop panel uses the same-origin `/mmcas` route, so no port configuration is needed. Fully quit the desktop app before launching or re-running configuration.

> Packing assumes the deployer has prepared local credential config (**all external, zero plaintext in the repo** — see the template in `docs/secrets-registry.md`; member credentials are pre-generated and injected by the deployer).

### Doctor

Double-click `MMCAS-doctor.bat`, or run:

```bash
node pkg/core/setup/doctor.mjs
```

It checks the official DSH CLI/desktop version (`>=0.2.1-rc.3 <0.3.0`), the plugin's `engines.dsh`, whether the web/desktop profiles declare `@mmcas/dsh-panel`, the plugin link, the `mmcas-panel` patch, stale `port` keys, A2A port 19400, Node/pnpm/git/Tailscale, A2A tokens, the workspace, and credentials. It prints `OK/WARN/FAIL` and exits 1 on any `FAIL`; `--json` is available for scripts.

## Docs

| File | Content |
|---|---|
| `docs/design.md` | Architecture & design decisions (**single source of truth**; change the doc before the code) |
| `docs/capability-design.md` | Capability-layer (skills) design |
| `specs/task-card.md` | Task-card format & scheduling rules |
| `ROADMAP.md` | Version plan (mirrored to Milestones / Issues) |
| `CHANGELOG.md` | Version changelog |

## Roadmap (v1.8.1 code complete; real-environment acceptance pending)

- **v1.8.1 (code complete)**: v1.7 role parity + v1.8 productization + v1.8.1 gap closure; see [CHANGELOG.md](CHANGELOG.md)

- **v1.6 (shipped)**: Guide / Reviewer expert roles (separate configs, Audit/Guide rooms, budget guards, B-Audit prompts migrated, persistent work items, Guide→task-card proposals); remaining: real expert-model calls; cost calibration not required
- **v1.5 (MVP shipped)**: A2A direct channel + WebTTY (PTY/pipes) + memory archive; remaining: three-end Tailnet drill / ACL, backpressure and message fragmentation
- **v1.4 (shipped with v1.6.0)**: vector memory search (dependency-free index, hybrid/semantic retrieval, embeddings, sqlite-vec, in-panel search, 87-test regression)
- **v1.3.0 (released)**: full dsh 0.2.1 support (CLI + Desktop), merge-based profile config, standard preset sync
- **Desktop onboarding**: `MMCAS-Desktop`, isolated `DSH_HOME`, same-origin `/mmcas` panel
- **Config migration**: `reviewer.json`, provider/bridge write active profile patch, legacy `settings.yaml` compatibility
- **Stability**: cold-session injection, target-session activity, audit report and credentials fixes

See [ROADMAP.md](ROADMAP.md), [Releases](https://github.com/dawn-471/MMCAS/releases), [Milestones](https://github.com/dawn-471/MMCAS/milestones) and the Issues.

## Privacy & Security

- **Zero plaintext in the repo**: all credentials live outside (covered by `.gitignore`, `*.example` placeholders only); every new credential channel must be registered in `docs/secrets-registry.md` first.
- **Release scanning**: the tracked Git tree is scanned with gitleaks before release; `build/`, `logs/`, `feedback/`, `vendor/`, and the competition workspace are never committed.
- **Zero registration**: member machines register no external services; credentials are pre-generated and individually revocable by the deployer.
- **Compliance posture**: the system contains no automatic AI labeling/disclosure features.

## Acknowledgements

- [DeepSeek Harness (dsh)](https://github.com/deepseek-ai/deepseek-harness) — the agent runtime
- [node-pty](https://github.com/homebridge/node-pty-prebuilt-multiarch) (MIT) — PTY backend for the panel WebTTY (bundled prebuilt)
- Parts of the capability-layer skills are distilled from MIT-licensed community projects (see `docs/capability-design.md`)

## License

[MIT](LICENSE)
