# MMCAS · Mathematical Modeling Competition Assistance System

**MMCAS** helps a three-person modeling team work like one: each member = one human + one AI agent (dsh).

[中文](README.md) | English

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)
![Version: v2.0.0](https://img.shields.io/badge/Version-v2.0.0-brightgreen.svg)
![Installer: universal](https://img.shields.io/badge/Installer-universal-8A2BE2.svg)

> v2.0 ships a single credential-free `MMCAS-<version>-universal.zip`. Legacy role-custom packages (`--role` / `--edition team`) are rejected by the installer.

## What it is

MMCAS is built for three-person mathematical modeling competition teams. Roles: **Modeler**, **Coder**, **Writer**. A captain is chosen before the competition for rulings and fallback.

v2.0 also offers **panel trial (solo)**: installs only the dsh panel plus a local demo workspace for UI preview. It is **not** full collaboration.

## Who are you?

### 1. I just want to see the panel

1. Download and unzip `MMCAS-<version>-universal.zip`.
2. Double-click **`MMCAS-Trial.bat`**.
3. No API key, no UAC, no Tailscale; demo task cards/memory/notices are ready.

### 2. I am a team member

1. Get the **invite bundle JSON + invite code** from your captain.
2. Unzip the universal package and run **`MMCAS-Install.bat`**.
3. Choose `team`, enter your role, invite bundle and code; provide a model API key if requested.
4. UAC appears only for Tailscale/SSH transports; `github-only` needs none.

### 3. I am the captain / deployer

1. Prepare a private git workspace repository.
2. Generate an encrypted, time-limited, Ed25519-signed invite bundle and code with `keybundle` (see [docs/invite.md](docs/invite.md)).
3. Send the universal zip, the bundle, and the code through separate channels.
4. Ask members to run `MMCAS-doctor.bat` after installation.

## Requirements

| Item | Requirement |
|---|---|
| OS | Windows 10/11 x64 |
| Disk | ~500 MB (bundled Node 24 / PortableGit / Tailscale / uv) |
| DSH | Official DeepSeek Harness **CLI** (`dsh` command used by `MMCAS-Trial`/`MMCAS-Agent`), `>=0.2.1-rc.3 <0.3.0`; desktop users must launch it themselves with `DSH_HOME` |
| Node | Bundled Node 24 LTS (>=24.9.0, required by the DSH CLI) |
| Git / uv / pnpm | Git and uv are bundled; pnpm 11 is prepared by setup via corepack/npm (network required) |
| Network | git remote for team mode; Tailscale/relay networks only for those transports |

## Verify after install

```text
MMCAS-doctor.bat
```

or in a new terminal:

```text
mmcas doctor --json
```

`FAIL` must be fixed; `WARN` is usually informational. `mmcas repair` runs safe `doctor --fix` repairs and rewrites configuration without touching workspace content.

## Credentials and security

- The package contains **no** `pkg/secrets`, deploy key, auth key, API key, or A2A token.
- Team credentials live in `%LOCALAPPDATA%\mmcas\secrets\<role>\`, ACL-restricted to the current user + SYSTEM.
- Model API keys are referenced by dsh `.credentials.yaml` (`MMCAS_PROVIDER_KEY`), never written back to `providers.yaml`.
- Invite bundles are encrypted with authenticated metadata (TTL/role/repo/transport) and, since v2.0, signed with the deployer's Ed25519 key; members verify with `--invite-signer`. There is no server-side single-use state, so manage one bundle per device. Revoke by rotating/revoking the bundled deploy key, Tailscale auth key and API key. Wrong, expired or tampered bundles write no secrets.
- See [docs/security.md](docs/security.md) for incident handling.

## Features

- **Three role agents** with independent personas, skills and tool boundaries.
- **Task-card DAG**: todo/doing/done + dependency gates + priorities + atomic claims.
- **Workspace sync** via a private git repository, conflict guards and outbox retries.
- **Embedded dsh panel**: command center, kanban, memory, audit/guidance rooms, settings.
- **Memory search**: file log + local vector index; optional embeddings and sqlite-vec.
- **Expert roles**: Guide for direction, Reviewer for model/code audits.
- **A2A / notices** over Tailscale with per-device token hashes and notices fallback.
- **WebTTY** with ConPTY and pipes fallback.
- **Multiple API providers** and an optional codex bridge.

## Docs

- [Install](docs/install.md) · [Invite](docs/invite.md) · [Panel trial](docs/trial.md) · [Upgrade](docs/upgrade.md)
- [Security](docs/security.md) · [Release](docs/release.md) · [Design](docs/design.md) · [Secrets registry](docs/secrets-registry.md)
- [v2.0 baseline](docs/v2.0-baseline.md) · [Acceptance](docs/v2.0-acceptance.md) · [CHANGELOG](CHANGELOG.md)

## Development

```bash
node scripts/test-all.mjs
node scripts/pack.mjs --out build
```

See [docs/v2.0-baseline.md](docs/v2.0-baseline.md) for the Windows port-conflict baseline and [docs/release.md](docs/release.md) for releases.

## License

MIT, see [LICENSE](LICENSE).
