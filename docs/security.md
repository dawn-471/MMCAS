# 安全与凭据

## 原则

1. **仓库内永无真实凭据**：只允许 `*.example.*` 占位符与明显假值（`sk-test`、`tskey-test`）。
2. **安装包零凭据**：public zip 不得包含 `pkg/secrets`、`providers.yaml`、`*.key`、`id_ed25519*`、`authkey.txt`、`apikey.txt`、`remote-key`、A2A token 或邀请包。
3. **运行时落地**：团队凭据只在安装时写入 `%LOCALAPPDATA%\mmcas\secrets\<role>\`。
4. **最小权限**：secrets 目录与文件用 `icacls` 去除继承，仅当前用户 + SYSTEM。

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

应只看到当前用户与 `SYSTEM`（以及必要的继承管理员组，取决于本机策略）。`MMCAS-doctor.bat` 的 `secrets-acl` 检查失败会记为 FAIL；安装器写入密钥时会尝试自动收紧，失败时仍应手动修复。

## 日志与脱敏

- wizard/doctor/pack 不打印 API key、邀请码、私钥内容。
- 日志中的凭据使用 `redact()` 脱敏。
- 邀请码不得进入 shell 历史、CI 变量、Git 提交、安装计划 JSON。
- CI 使用 gitleaks 扫描全仓与构建产物。

## 邀请码 TTL 与吊销

- 默认 72 小时，最大 7 天；加密 + TTL + 可吊销。当前没有服务端一次性状态，请按“一包一设备”管理。
- 错误/过期邀请包不落 secrets。
- 成员退出：吊销 deploy key、Tailscale auth key、API key，删除 `members.json` 条目与 A2A token 哈希。

## 发布前检查

```bash
node scripts/pack.mjs --out build
node scripts/verify-public-package.mjs build/MMCAS-universal --json
gitleaks detect --source . --redact
```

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
