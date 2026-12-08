# MMCAS · 数学建模竞赛辅助系统

**Mathematical Modeling Competition Assistance System** —— 让三人数学建模小队像一个人一样协同。

[English](README.en.md) | 中文

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)
![Version: v2.0.0](https://img.shields.io/badge/Version-v2.0.0-brightgreen.svg)
![Installer: universal](https://img.shields.io/badge/Installer-universal-8A2BE2.svg)

> v2.0 起只发布 **一个零凭据通用安装包** `MMCAS-<version>-universal.zip`。旧的角色定制包（`--role` / `--edition team`）不再支持，安装器会明确拒绝。

## 安装方式

| 方式 | 命令 | 说明 |
|---|---|---|
| **npm（推荐）** | `npm install -g mmcas`<br>`mmcas install` | 需 Node 20+；自动下载对应版本 universal zip 并解压 |
| **Git 地址** | `npm install -g git+https://github.com/dawn-471/MMCAS.git` | npm 对 GitHub 的 git+https 会走 ssh，需要机器上有 GitHub SSH key |
| **Git 归档（无 SSH key）** | `npm install -g https://github.com/dawn-471/MMCAS/archive/refs/heads/main.tar.gz` | 纯 HTTPS，不需要 git/ssh |
| **Release zip** | 下载 `MMCAS-<version>-universal.zip` 解压 | 完全离线；无需预装 Node |

`mmcas install` 会查询 GitHub Releases，下载 `MMCAS-<version>-universal.zip`，解压到 `%LOCALAPPDATA%\mmcas\app`（可用 `--dir` 或 `MMCAS_HOME` 覆盖），随后提示运行 `MMCAS-Install.bat`。

```bash
mmcas install                 # 最新版本
mmcas install --version v2.0.0 --dir D:\MMCAS
mmcas doctor|trial|agent      # 运行已安装包的对应启动器
mmcas version
```

## 这是什么

MMCAS 面向**三人数学建模竞赛小队**：每位成员 = 1 个人类 + 1 个 AI Agent（dsh）。三个角色分别是建模手（Modeler）、编程手（Coder）、论文手（Writer）；队长（captain）赛前选定，负责裁决与兜底。

v2.0 另外提供 **面板试用（solo / trial）**：只安装 dsh 面板 + 一份本地演示工作区，用于预览界面，**不是完整协作**。

## 我是谁？三条路径

### 1. 只想看面板

1. 下载 `MMCAS-<version>-universal.zip` 并解压。
2. 双击 **`MMCAS-Trial.bat`**。
3. 无需 API key、无需 UAC、无需 Tailscale；示例任务卡/记忆/notices 已就绪。

### 2. 小队成员

1. 向队长/部署者索取 **邀请包 JSON + 邀请码**。
2. 解压 universal zip，双击 **`MMCAS-Install.bat`**。
3. 向导选择 `team`，输入角色、邀请包与邀请码；按需填写模型 API key。
4. 只有 Tailscale/SSH 方案才会弹一次 UAC；`github-only` 不弹。

### 3. 队长 / 部署者

1. 准备一个私有 git 工作区仓（GitHub 或其他可达 remote）。
2. 用 `keybundle` 生成加密、带 TTL、元数据认证和 Ed25519 签名的邀请包与邀请码（密钥可轮换/吊销；见 [docs/invite.md](docs/invite.md)）。
3. 把 `MMCAS-<version>-universal.zip`、邀请包、邀请码分别发给成员。
4. 成员安装完成后用 `MMCAS-doctor.bat` 验收。

## 系统要求

| 项 | 要求 |
|---|---|
| 操作系统 | Windows 10/11 x64（v2.0 不支持 Linux/macOS） |
| 磁盘 | 约 500 MB（含随包 Node 24 / PortableGit / Tailscale / uv） |
| DSH | 官方 DeepSeek Harness **CLI**（`MMCAS-Trial`/`MMCAS-Agent` 使用 `dsh` 命令），`>=0.2.1-rc.3 <0.3.0`；桌面端需自行启动并设置 `DSH_HOME` |
| Node | 随包 Node 24 LTS（>=24.9.0，DSH CLI 要求） |
| Git / uv / pnpm | Git 与 uv 随包；pnpm 11 由 setup 通过 corepack/npm 准备（需要网络） |
| 网络 | team 模式需要访问 git remote；tailscale/relay 方案另需对应网络 |

## 安装后验证

```text
MMCAS-doctor.bat
```

或在新终端：

```text
mmcas doctor --json
```

`FAIL` 必须处理；`WARN` 通常可继续。`mmcas repair` 会执行安全的 `doctor --fix` 并重写配置，不碰 workspace 内容。

## 凭据与安全

- 安装包内**没有** `pkg/secrets`、deploy key、auth key、API key 或 A2A token。
- 团队凭据统一存放在 `%LOCALAPPDATA%\mmcas\secrets\<role>\`，安装时用 `icacls` 收紧为当前用户 + SYSTEM。
- 模型 API key 通过 dsh `.credentials.yaml` 的 `MMCAS_PROVIDER_KEY` 引用，不写回 `providers.yaml` 明文。
- 邀请包加密且元数据（TTL/角色/repo/transport）受 AES-GCM 认证，v2.0 起使用 Ed25519 部署者签名；成员用 `--invite-signer` 校验。当前没有服务端一次性状态，请按“一包一设备”管理。吊销请轮换/吊销包内的 deploy key、Tailscale auth key 与 API key。
- 发现泄露请按 [docs/security.md](docs/security.md) 处置。

## 功能特性

- **三角色 Agent**：独立 persona、skills 与工具边界；equal 模式下建卡/派发/远程控制平权。
- **任务卡 DAG**：todo/doing/done + 依赖门控 + 优先级 + 原子认领；CLI 与面板同护栏。
- **工作区同步**：git 私有仓为事实源，自动 commit/push/pull、冲突守卫、outbox 重试。
- **dsh 内嵌面板**：总控、任务看板、共享记忆、审核室/指导室、设置中心。
- **记忆检索**：文件流 + 本地向量索引；可选 OpenAI 兼容 embeddings 与 sqlite-vec。
- **专家双角色**：Guide 指方向，Reviewer 审模型/代码；报告落 `guidance/` / `audit/`。
- **A2A / notices**：Tailscale 内实时消息，失败回落 notices；per-device token 哈希。
- **WebTTY**：完整 PTY（ConPTY），缺失时回退 pipes。
- **多 API 来源**：官方 API 与中转站多 URL/多 key，一键切换；可选 codex-bridge。

## 文档索引

- [安装](docs/install.md) · [邀请](docs/invite.md) · [面板试用](docs/trial.md) · [升级](docs/upgrade.md)
- [安全](docs/security.md) · [发布](docs/release.md) · [设计](docs/design.md) · [凭证暴露面](docs/secrets-registry.md)
- [v2.0 基线](docs/v2.0-baseline.md) · [验收记录](docs/v2.0-acceptance.md) · [CHANGELOG](CHANGELOG.md)

## 开发与测试

```bash
node scripts/test-all.mjs
node scripts/pack.mjs --out build
```

端口冲突排查与基线说明见 [docs/v2.0-baseline.md](docs/v2.0-baseline.md)。发布流程见 [docs/release.md](docs/release.md)。

## License

MIT，见 [LICENSE](LICENSE)。
