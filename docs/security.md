# 安全与凭据

## 原则

1. **仓库内永无真实凭据**：只允许 `*.example.*` 占位符与明显假值（`sk-test`、`tskey-test`）。
2. **安装包零凭据**：public zip 不得包含 `pkg/secrets`、`providers.yaml`、`*.key`、`id_ed25519*`、`authkey.txt`、`apikey.txt`、`remote-key`、A2A token 或邀请包。
3. **运行时落地**：团队凭据只在安装时写入 `%LOCALAPPDATA%\mmcas\secrets\<role>\`。
4. **安装目录权限**：安装目录必须只有当前用户可写；提权阶段仍会执行包内脚本/MSI。生产部署应使用签名/校验过的发布包，并在 UAC 前完成 vendor 校验。
5. **最小权限**：secrets 目录与文件用 `icacls` 去除继承，仅当前用户 + SYSTEM。

## 凭据位置

| 凭据 | 位置 | 说明 |
|---|---|---|
| deploy key | `%LOCALAPPDATA%\mmcas\secrets\<role>\id_ed25519` | git 工作区访问 |
| Tailscale auth key | `...\secrets\<role>\authkey.txt` | 一次性上线 |
| 模型 API key | `...\secrets\<role>\provider.key` | `switch-provider` 写入 dsh `.credentials.yaml` 的 `MMCAS_PROVIDER_KEY` |
| remote-control key | `...\secrets\<role>\remote-key` | SSH 远程控制 |
| 入站 SSH 公钥 | `...\secrets\master.pub` / `...\secrets\remote-pubkeys.json` | 由邀请包导入或从本机 `remote-key` 推导，`enable-ssh.ps1` 注入 |
| A2A token | `%LOCALAPPDATA%\mmcas\a2a-token.txt` | per-device；`members.json` 只存 SHA-256 哈希 |
| 邀请包 | 用户指定路径（通常仓外） | scrypt + AES-256-GCM；邀请码单独传递 |

`providers.yaml` 只保留占位符；不得把真实 key 写回。

## ACL 检查

```powershell
icacls "$env:LOCALAPPDATA\mmcas\secrets\coder"
```

应只看到当前用户与 `SYSTEM`（以及必要的 `Administrators`）。安装器会先 `icacls /reset` 再用继承给目录授权，显式 `Everyone`/`Users`/其他用户 ACE 会被移除；`MMCAS-doctor.bat` 的 `secrets-acl` 按 SID 白名单校验（当前用户、SYSTEM、Administrators），发现其他 ACE 记 FAIL。

## 日志与脱敏

- wizard/doctor/pack 不打印 API key、邀请码、私钥内容。
- 日志中的凭据应脱敏/不打印；新增日志路径必须审查。
- 邀请码不得进入 shell 历史、CI 变量、Git 提交、安装计划 JSON。
- CI 使用 gitleaks 扫描全仓与构建产物。

## 邀请包签名与 TTL

- 默认 72 小时，最大 7 天；邀请包加密，且 `expiresAt`/`role`/`repo`/`transport` 等元数据受 AES-GCM 认证，篡改会导致导入失败。
- v2.0 起用 `keybundle.mjs keygen` 生成 Ed25519 签名密钥；`create --signing-key` 签名，成员用 `--invite-signer <公钥.pem>` 校验。未签名包默认拒绝。
- 未签名旧包可显式 `--allow-unsigned-invite`，但不会导入 `master.pub`/`remote-pubkeys.json`；请尽快重新生成签名包。
- `masterPub`/`remotePubkeys`/`remote-key` 只接受单个合法 OpenSSH 公钥；`enable-ssh.ps1` 也会二次校验，拒绝多行或 `command=` 等 options。
- 当前没有服务端一次性状态和单独的邀请包吊销列表，请按“一包一设备”管理。
- 错误/过期/被篡改邀请包不落 secrets。
- 成员退出：吊销 deploy key、Tailscale auth key、API key，删除 `members.json` 条目与 A2A token 哈希；旧版 v1 邀请包需重新生成。

## 面板与网络服务

- 面板生产环境挂载在 DSH 同源 `/mmcas`；standalone fallback 只接受无 `Origin` 的本机客户端，拒绝任何浏览器 `Origin`，并移除了 CORS `*`。
- 可通过 `MMCAS_PANEL_TOKEN` 或面板配置 `panelToken` 强制 bearer token；生产建议开启。
- 审核/指导 endpoint 默认只允许本机 `http://127.0.0.1`/`localhost`，远程地址需显式 `MMCAS_ALLOW_REMOTE_EXPERT_ENDPOINTS=1`；`apiKeyEnv` 只允许 `REVIEWER_API_KEY`/`GUIDE_API_KEY`。
- 语义检索 `apiKeyEnv` 只允许 `*EMBED_KEY`，不能指向 `MMCAS_PROVIDER_KEY`。
- codex-bridge 使用 `authToken`（由 `install-bridge` 写入 `codex-bridge.json` 和 `.credentials.yaml` 的 `MMCAS_CODEXBRIDGE_KEY`）；`/health` 例外。

## 共享仓库信任边界

`team.json`、`members.json`、`invites.json` 和 workspace 内容由团队成员共同写入。任何拥有 workspace 写权限的成员都可以改这些文件；请用仓库分支保护、签名提交和最小成员权限，并假定“仓库写权限 ≈ agent 可被影响”。`experts.dshBin` 只允许本地绝对路径，拒绝 workspace 内脚本和 UNC/网络 URL。

### 共享仓库中的个人信息

- `members.json` 的 `device` 默认取本机主机名，`person` 是面板里的“显示名”；`invites.json` 也保存 `person`。这些文件会随 workspace 提交/推送，请只填昵称，不要填真实姓名、学号、手机号或带姓名的设备名。如需使用中性设备名，安装/启动前设置 `MMCAS_DEVICE_ID=<昵称>`（向导与面板读取同一变量）。
- `team.json` 的 `repo` 可能指向私有工作区仓；不要使用带用户名/令牌的 URL（安装器会拒绝），也不要把本机绝对路径写进 `team.json`。
- 专家 `jobs.jsonl`、notices 和 `sync/transfer-*.json` 已避免写入本机绝对路径；提交前仍应人工检查 `git diff`，不要把 `C:\Users\...`、`/home/...` 或调试日志带进共享仓库。
- 共享工作区仓必须保持私有；成员退出时轮换凭据，公开/转移仓库前按“泄露处置”清理历史。

## 数据出站（材料会去哪里）

- **审核 / 指导**：把选中的 workspace 材料发送到 `reviewer.json` / `guide.json` 的 `endpoint`；默认 `http://127.0.0.1:3220`，远程 endpoint 必须是 HTTPS（`MMCAS_ALLOW_REMOTE_EXPERT_ENDPOINTS=1` 仅用于面板显式放开），URL 内不得带凭据。
- **语义检索 embeddings**：默认 `provider=hash`，不发送任何材料、不调用外部 API；只有显式配置 `provider=openai` 时，才把 memory 文本发送到配置的 `/embeddings` endpoint（同样要求 HTTPS 或本机回环）。
- **codex-bridge**：请求经本地 bridge 转给配置的上游（默认 `https://cf.api.fan/v1`）；上游 key 在 `codex-home/auth.json`，bridge token 在 `codex-bridge.json` / `.credentials.yaml`。
- 关闭这些功能不会影响面板、任务卡、notices 和 git 同步。

## 发布前检查

```bash
node scripts/verify-vendor.mjs
node scripts/pack.mjs --out build
node scripts/verify-public-package.mjs build/MMCAS-universal --json
gitleaks dir build/MMCAS-universal --config .gitleaks.toml --redact
gitleaks detect --source . --redact
```

`pack.mjs` 会拒绝在输出目录中残留旧 `MMCAS-*` 角色包（含 `pkg/secrets`）旁生成发布物；先清理这些旧构建目录，或使用独立 `--out` 目录。

## 报告漏洞

请勿在公开 issue 中粘贴真实凭据。通过仓库维护者提供的私密渠道报告，并附：

- 受影响版本/commit；
- 复现步骤；
- 是否涉及凭据泄露（不要附真实 key）。

## 泄露处置

1. 立即吊销并轮换相关 key/token。
2. 清理泄露载体（聊天记录、日志、CI 变量、提交）。
3. 全历史扫描：`gitleaks detect --source . --redact`。
4. 若已推送到公开仓库，按平台流程清理历史并通知成员。
