# Changelog

自 v1.6.0 起，本项目采用「版本主题 + 本地回归 + 真实环境验收」双轨记录：本地回归项合入时勾选，真实设备/真实链路项单独记录在 `docs/v1.8-acceptance.md`，未完成项不勾选。

## v2.0.0 — 2026-12-06

> 公开发布、零凭据、首启向导、doctor 自检、CI 自动发布。旧角色定制包不再支持。

### 新增

- **通用安装包**：每个 tag 只发布 `MMCAS-<version>-universal.zip`，安装包内零凭据；`verify-public-package` + gitleaks 双重验尸。
- **首启向导**：`wizard.mjs` 支持 `team|solo`、邀请包/手动 deploy key、API key、安装计划、apply 与断点续跑；`MMCAS-Install.bat` 两阶段启动，仅在需要 Tailscale/SSH 时提权。
- **面板试用（solo）**：`MMCAS-Trial.bat` 安装面板 + 本地演示工作区，无 API key/UAC/同步/专家/A2A。
- **运行时密钥库**：`%LOCALAPPDATA%\mmcas\secrets\<role>`，原子写 + `icacls` 收紧；`pkg/secrets` 在安装目录内被拒绝。
- **邀请码运行时导入**：部署者 `keybundle create` 生成加密邀请包 + 码（keybundle v2：TTL + 元数据认证；当前无服务端一次性状态），成员向导导入；邀请码不入日志/计划/安装包。
- **入站 SSH 公钥闭环**：`keybundle create` 可携带 `--master-pub` / `--remote-pubkeys`（`--remote-key` 自动读取 `.pub`）；成员向导写入 `secrets\master.pub` 与 `secrets\remote-pubkeys.json`，`setup-apply.ps1` 在提权/续跑时兜底生成，`enable-ssh.ps1` 注入 `administrators_authorized_keys`。
- **doctor 重构**：`doctor-lib.mjs` + `--json` + `--mode team|solo` + `--fix` 安全修复；新增 node-version/install-layout/secrets-dir/workspace-remote/transport/provider-key 检查。
- **`mmcas` CLI**：`setup/trial/doctor/repair/invite/update/version`，安装后加入用户 PATH。
- **CI/Release**：`windows-latest` 测试 → 打包 → 验尸 → gitleaks；tag 自动上传 zip + sha256。
- **文档**：install/invite/trial/upgrade/security/release、v2.0 基线与验收记录。

### 变更

- **DSH 0.3.x 适配（2026-12-14）**：DSH 兼容范围由 `>=0.2.1-rc.3 <0.3.0` 放宽到 `>=0.2.1-rc.3 <0.4.0`；`@mmcas/dsh-panel` 的 `engines.dsh`、doctor 的 `versionSupported()`（0.3.0-rc.2 起）与 `SUPPORTED_DSH_RANGE` 文案同步更新。0.3.0-rc.2 上实测：插件激活、客户端模块注入、同源 `/mmcas/api/state|team` 返回 200、A2A 19400 正常；0.4+ 仍明确拒绝。
- **Node 24 LTS**：随包 Node 从 22 升级到 24（>=24.9.0，DSH CLI 要求）；doctor 低于 24.9.0 直接 FAIL。
- **setup 两阶段**：先解压 Node + `wizard --plan-only`，按 `needsAdmin` 决定是否提权；elevated 阶段只执行系统步骤并复用已落地的 secrets。
- **provider key**：`switch-provider` 支持 `--api-key-file`，通过 dsh `.credentials.yaml` 的 `MMCAS_PROVIDER_KEY` 引用；`providers.yaml` 只保留占位符。
- **A2A token**：安装时生成 per-device token，`members.json` 只存 SHA-256 哈希。

### 修复

- **安全/隐私审计加固（2026-12-07–08）**：
  - 面板 standalone 数据面拒绝浏览器 `Origin`、移除 CORS `*`，并支持 `MMCAS_PANEL_TOKEN`；终端/执行端点不再可被跨站页面驱动。
  - `team.json`/邀请包中的 Git URL 增加 scheme/前导 `-` 校验和 `--` 参数边界，阻断 `--upload-pack` 选项注入；`git ls-remote`/`git clone` 回归覆盖。
  - 任务卡 `id` 只允许安全字符，阻断 `tasks/` 之外的路径穿越读写/删除。
  - `icacls` 收紧先 `/reset` 再授权，doctor 按 SID 白名单校验；显式 `Everyone`/其他 ACE 会 FAIL。
  - 邀请包支持 Ed25519 签名，向导默认要求 `--invite-signer`；入站 SSH 公钥只接受单个合法 OpenSSH key，未签名包不导入。
  - 审核/指导 endpoint 默认限制本机，`apiKeyEnv` 固定枚举；memory embeddings 只允许 `*EMBED_KEY`。
  - `sync-daemon` 入库前扫描凭据文件/内容，命中即阻断自动提交/推送；邀请包、`.ppk`、加密私钥也纳入阻断。
  - 共享仓库 PII 收口：专家 `jobs.jsonl`、notices、`sync/transfer-*.json` 不再写本机绝对路径；`team.json`/relay URL 拒绝内嵌用户名/密码/令牌；`pack`/`test-all-mapped` 排除运行时凭据与本机状态。
  - Tailscale auth key 改用 `TS_AUTHKEY` 环境变量传递，不再出现在进程命令行；`keybundle open` 与 `remote-keys` 兼容目录同步收紧 ACL；`install-bridge --dry-run` 不再按 `sk-` 前缀猜测而泄露 key。
  - 审核/指导与 embeddings 的远程 endpoint 强制 HTTPS（或本机回环），CLI 路径与面板同一围栏。
  - codex-bridge 增加 bearer token；vendor 二进制加入 SHA-256 校验清单；`pack` 拒绝在旧 `build/` 凭据目录旁生成发布物。
- **GitHub SSH-over-443 主机错误**：`buildSshCommand` / `update-ssh-command` 不再把 `github.com` 指向 HTTPS 端口；改为 `-p 443 -o HostName=ssh.github.com`，非 GitHub 远端不再注入 443。doctor 会拒绝旧的 `github.com:443` 写法，避免假绿。
- **发布包清理**：`pack.mjs` 与 `verify-public-package` 排除并阻断 `test/`、`test-*.mjs` 进入公开包。
- **测试稳定性**：终端面板 dispose 关闭 keep-alive 连接，`test-terminal-panel` 显式退出，避免偶发 180s 挂起。
- **启动器模式校验**：`MMCAS-Agent.bat` 校验 plan.mode=team，solo 安装误点会提示改用 `MMCAS-Trial.bat`。
- **交互式安装闭环**：双击向导现在询问 `team|solo`、邀请包/邀请码或工作区 Git URL；team plan 缺 repo 会在 plan 阶段拒绝，不再留下半成品 workspace。
- **邀请包元数据认证**：keybundle v2 用 AES-GCM AAD 覆盖 TTL/role/repo/transport，篡改或旧版 v1 包会被拒绝。
- **`mmcas` CLI 运行环境**：自动注入随包 Node/PortableGit/uv/ssh-keygen 与 pnpm-global PATH，并复用 install-plan 的自定义 mmcasHome/dshHome。
- **传输就绪体检**：手工 doctor 校验 Tailscale 在线、sshd running、relay 可达；setup 提权阶段不再在 Tailscale 未就绪时假成功，`--tailscale-authkey` 会写入运行时 secrets。
- **A2A / 角色切换**：roster 认领/角色切换后发布 per-device token 哈希并重启 A2A；write-config 写入 skills manifest，旧安装切换角色时按 profile 角色清理旧 skills。
- **发布包/测试稳定性**：公开包补 LICENSE/README/docs；测试跑器用文件重定向输出，避免 PTY 子进程持有管道造成 300s 假超时。
- **`write-config` 重跑更新 panel**：修复已有 `mmcas-panel` 时 `panelScalars` 未传入导致的 workspaceDir/coreDir/a2aPort 不更新；github-only 安装显式写 `a2a: false`。

### 移除

- 旧角色定制包（`pack.mjs --role coder|writer|modeler` / `--edition team`）与 `pkg/secrets` 安装布局；v2.0 安装器直接拒绝旧包。
- `pack.mjs` 从 `%LOCALAPPDATA%\mmcas` 读取并注入 deploy key / Tailscale auth key / API key / A2A token 的路径。
- 公开包不再携带 `start-sync.bat` / `doctor.bat` / `mmcas.bat` 等 v1 相对路径死启动器。

### 兼容

- workspace 数据格式（任务卡 v5、memory、notices、team.json）不变，但安装方式必须换成 universal 包。
- DSH 兼容范围 `>=0.2.1-rc.3 <0.4.0`；0.4+ 明确拒绝。
- 旧 `a2a-tokens.json` / per-role token 映射继续兼容一个版本。

## v1.8.1 — 2026-12-06

> 汇总 v1.7（角色平权与 superagent 对齐）、v1.8（产品化）与 v1.8.1（缺口收口）。代码与本地回归完成；真实三端验收待做。

### 新增

- **团队配置与角色平权（v1.7 M0）**：`team.json`（repo / Tailscale / captain / deputy / permissions / experts）与 `team` CLI（`init|show|validate`）；`equal` 模式下三角色建卡、派发与远程控制平权，`legacy` 保留 v1.6 的 modeler-only 行为。
- **任务卡 v5**：角色前缀卡号 `T-M / T-C / T-W`（兼容旧 `T-001`）、`createdBy`、owner/captain 权限、任意角色回程卡。
- **结构化报告与阶段派生（v1.7 M1）**：卡正文 append-only 报告行 + 单一 Attention；`taskcard report`；`stage.mjs` 只读派生 `done / delivery-failed / awaiting-answer / blocked / failed / ready-unflipped / stalled / working / waiting-deps / queued / idle / unknown`。
- **持久 assignment 与 poller 四级模式**：`assignments.json`（pending / running / ended）、session 复用、`off / observe / notify / auto`。
- **durable outbox**：先落盘、幂等、退避、stream 保序、lease 与崩溃恢复；poller / notices / A2A receive 统一入队。
- **同步加速**：panel 与 daemon 的阶段计时、2 秒文件唤醒、push 后 `sync-hint`、冲突年龄。
- **专家体系扩展（v1.7 M4 / v1.8）**：headless runner、沙箱副本、只读权限、专家记忆、`experts/jobs.jsonl`、里程碑 auto 执行、跨宿主任务日志与重启恢复。
- **传输 presets（v1.8）**：`github-only / tailscale-hybrid / relay-hybrid / relay-only`，自动推荐 + 显式选择 + 结构化依赖错误 + Transport Doctor。
- **relay 事实源**：bare git remote、镜像/回落、relay-only 备份导出与备份年龄守门、`init-relay.ps1`。
- **统一客户端 + 运行时角色切换（v1.8）**：`pack.mjs --role unified`，一个 profile 三 preset，`switch-role.mjs` 与面板「设置 → 角色切换」。
- **团队 roster 与邀请配对**：`members.json`（device → person → role）、一次性邀请码、凭码认领与配对体检。
- **GUI 设置中心（v1.8 / v1.8.1）**：Connections / Models / Memory / Experts / Security 分组可编辑。
- **Prompt / role 版本化**：`role.md` SHA-256 与 `override.md` 合并版本记录，面板显示当前版本。
- **跨宿主专家 HA（v1.8.1）**：host lease、优先级 / 心跳 / 过期接管，A2A、supervisor 与 run 只认有效宿主。
- **角色密钥分发（v1.8.1）**：`keybundle.mjs` 加密邀请包（scrypt + AES-256-GCM），setup 导入 `pkg/secrets/<role>/`。
- **per-device A2A token（v1.8.1）**：`members.json` 只存 SHA-256 哈希，本机只存本设备 token；轮换/吊销更新哈希，旧 per-role 映射兼容一个版本。
- **`MMCAS-doctor` 自检**：检查 DSH 版本、profile / patch、端口、A2A token、工作区与凭据，输出 `OK / WARN / FAIL`，支持 `--json`。

### 变更

- **术语**：Master → Modeler；新增 `captain`（赛前选定，负责裁决、专家预算与兜底）。
- **桌面端面板**：改为同源 `/mmcas`，不再使用独立 19398 数据端口。
- **安装**：推荐 unified 包；官方 DSH 由用户自行安装，setup 只检测、不代装、不锁版本（`>=0.2.1-rc.3 <0.3.0`）。
- **A2A 接收**：增加背压与 per-device token 识别，旧 per-role 映射兼容一个版本。

### 修复

- relay 本地 URL 与 Windows 路径兼容；sync guard 依赖复制；outbox 跨进程锁；A2A 接收背压；面板与打包布局下的 `/api/memory/search` 路径解析。

### 文档

- 新增 `docs/v1.7-superagent-alignment.md`、`docs/v1.7-implementation-plan.md`、`docs/v1.7-expert-profile-spike.md`、`docs/v1.8-role-switch-spike.md`、`docs/v1.8-acceptance.md`、`docs/v1.8.1-gap-closure-plan.md`。
- `specs/task-card.md` 升级到 v5；README / README.en / ROADMAP / design 同步。

### 隐私与仓库卫生

- 仓库零明文：`docs/secrets-registry.md` 仅保留凭证暴露面模板；`providers.yaml` / `.env` / `pkg/secrets/` / `build/` / `feedback/` 均不入仓。
- 运行期工作区 `workspace/` 加入忽略列表（notices 与任务卡运行产物含比赛内容）。
- 文档中的本机绝对路径统一改为仓库相对路径或占位符。

### 验证

- `node scripts/test-all.mjs`：73/73 通过（本机 Windows 动态保留端口段 58985–59184 与面板测试固定端口 59xxx 冲突，验证在临时副本中把测试端口映射到 47xxx 后运行；被测代码未改动）。
- `gitleaks` 全历史扫描（所有本地 refs）：无泄露。
- 仓库隐私扫描：无真实姓名、学号、邮箱、电话、本机路径或凭据；测试夹具均为占位符。
- 打包后 `scripts/audit-recheck.sh` 与真实环境项（三端 Tailnet / relay、真实 session 角色切换、专家真实模型 / read-only、多机 HA、统一包密钥分发）见 `docs/v1.8-acceptance.md`。

## 更早版本

- **v1.6.0**（2026-11-05）：专家双角色 Guide / Reviewer、A2A 直连、WebTTY、向量记忆。
- **v1.3.0**（2026-10-29）：dsh 0.2.1 适配、桌面端接入、profile 合并式配置。
- **v1.2.0**（2026-09-16）：实战修订。
- **v1.0.0**（2026-09-15）：开源首发。
