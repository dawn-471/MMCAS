# 凭证暴露面登记（模板）

> 原则：**仓库内永无真实凭证**。本文件登记一次 MMCAS 部署涉及的所有凭证渠道、性质与退役/公开处理方式；新增任何凭证渠道前必须先在此登记。
> 开源版本仅保留本模板：部署方请复制本文件为本地登记表（可按需不入公开仓），逐条填写实际位置。

| # | 凭证类型 | 存放位置（示例） | 是否入仓 | 性质 | 退役 / 公开处理 |
|---|---|---|---|---|---|
| 1 | 模型 API key（多 provider） | `%LOCALAPPDATA%\mmcas\secrets\<role>\provider.key` → dsh `.credentials.yaml` 的 `MMCAS_PROVIDER_KEY` | 否 | 每成员一把，可单独吊销 | 仓库只保留 `providers.example.yaml` 占位；v2.0 不再把 key 写入 `providers.yaml` |
| 2 | 仓库访问凭据（deploy key） | `%LOCALAPPDATA%\mmcas\secrets\<role>\id_ed25519`，由邀请包运行时导入 | 否 | 每成员一把、限单仓、可吊销 | 成员退出即吊销；安装 zip 内不得出现 |
| 3 | 组网预授权 key（Tailscale auth key） | `%LOCALAPPDATA%\mmcas\secrets\<role>\authkey.txt`，由邀请包运行时导入 | 否 | 部署者生成，带过期时间与 tag | 按策略过期/吊销；由 tailnet 管理员自建 |
| 4 | SSH 私钥（远程控制） | `%LOCALAPPDATA%\mmcas\secrets\<role>\remote-key` | 否 | 公钥分发，私钥不离开本机 | 成员退役后清理成员机 `authorized_keys` |
| 5 | 网盘 / 共享盘凭证 | 由对应工具独立管理（OAuth 等） | 否 | 与 MMCAS 代码无关 | 按各服务自身流程吊销 |
| 6 | 语义检索 embeddings API key（可选） | `<MMCAS_HOME>/memory-embed.json` 的 `apiKeyEnv` 指向的环境变量，或 dsh `.credentials.yaml` 的 `refs` | 否 | 可复用现有 provider key，也可独立一把；默认 `provider=hash` 时不需要 | 不启用语义检索即无需；吊销/缺失时自动回退 hybrid |
| 7 | A2A token（v1.5 / v1.8.1 per-device） | 本机 `%LOCALAPPDATA%\mmcas\a2a-token.txt`；旧兼容映射 `a2a-tokens.json` / `MMCAS_A2A_TOKEN` | 否 | v2.0 安装时生成 per-device token；服务端用 `members.json` 的 SHA-256 哈希识别 device→role | 面板/CLI 轮换或吊销当前设备 token；缺失时 A2A 关闭，notices 仍可用 |
| 8 | 专家角色 API key（Guide / Reviewer） | `<MMCAS_HOME>/guide.json` / `reviewer.json` 的 `apiKeyEnv` 指向的环境变量，或 dsh `.credentials.yaml` 的 `refs` | 否 | 可复用现有 provider key，也可各配一把 | 不启用对应角色即无需；吊销/缺失时明确报错，不静默 |
| 9 | 加密角色密钥包（v2.0 keybundle v2） | 仓外路径（部署者指定）+ 单独传递的邀请码；成员向导解密后写入 `%LOCALAPPDATA%\mmcas\secrets\<role>`，入站公钥写入 `secrets\master.pub` / `secrets\remote-pubkeys.json` | 否 | 包含 deploy key / Tailscale auth key / API key / remote key / A2A token / 入站公钥；scrypt + AES-256-GCM + 元数据 AAD（TTL/role/repo/transport）；v2.0 支持 Ed25519 部署者签名 | 当前无服务端一次性状态和单独吊销列表，同一包/码在过期前可重复导入（按“一包一设备”管理）；成员退出时吊销包内相关 key；v1 旧包不再接受，需重新生成 |
| 10 | per-device A2A token 哈希（v1.8.1+） | `members.json` 的 `a2aTokenHash`（仅 SHA-256 哈希） | 是（仅哈希） | 设备 token 明文只在 `<MMCAS_HOME>/a2a-token.txt` | 轮换后更新哈希；吊销需同步 members.json |
| 11 | 邀请包测试夹具 | 仅 `packages/**/test-*.mjs` 中的 `sk-test` / `tskey-test` 假值 | 是（明显假值） | 不指向任何真实服务 | 不得替换为真实 key；发布前 gitleaks/verify-public-package 扫描 |
| 12 | 邀请包签名私钥（Ed25519） | 部署者仓外路径（`keybundle keygen` 输出 `invite-signing-key.pem`） | 否 | 只用于签名邀请包；公钥 `invite-signing-key.pub.pem` 分发给成员 | 私钥泄露即重新生成并重签所有邀请包；成员用 `--invite-signer` 校验 |
| 13 | codex-bridge token / PackyAPI key | `<MMCAS_HOME>/codex-bridge.json` 的 `authToken`、`<MMCAS_HOME>/codex-home/auth.json`、dsh `.credentials.yaml` 的 `MMCAS_CODEXBRIDGE_KEY` | 否 | 本地 bridge bearer token 与上游 PackyAPI key | `install-bridge` 生成/轮换；轮换后重启 bridge；按成员吊销上游 key |
| 14 | 远程控制 key 的兼容布局 | `%LOCALAPPDATA%\mmcas\remote-keys\<role>\mmcas-<role>`、维护者 `%LOCALAPPDATA%\mmcas\master-key\mmcas-master` | 否 | 面板远程执行/维护者 SSH；安装器复制 `remote-key` 时会同步收紧目录 ACL | 成员退役或轮换时删除；不要复制进 workspace |

## 共享仓库数据纪律

- `team.json`、`members.json`、`invites.json` 会随 workspace 提交/推送。`members.json` 的 `device` 默认是主机名、`person` 是显示名；只填昵称，不填真实姓名/学号/手机号。
- 专家 `jobs.jsonl`、notices、`sync/transfer-*.json` 不写本机绝对路径；`team.json.repo` 与 relay URL 不得内嵌用户名/密码/令牌（安装器和 `validateGitUrl` 会拒绝）。
- 提交前人工检查 `git diff`：不得出现 `C:\Users\...`、`/home/...`、调试日志、邀请码或加密邀请包。

## v2.0 打包纪律

1. public zip 不得包含：`pkg/secrets/`、运行时 `secrets/`（源码模块 `pkg/core/secrets/store.mjs` 除外）、`remote-keys/`、`master-key/`、`providers.yaml`、`*.key`、`id_ed25519*`、`authkey.txt`、`apikey.txt`、`remote-key`、`a2a-token*`、`invite-*`、`mmcas-invite-*`、`devices.json`、`install-plan.json`、`*.bundle`。
2. `scripts/pack.mjs` 不再从 `%LOCALAPPDATA%\mmcas` 读取或注入任何凭据；`verifyPublicPackage` 在打包末端强制验尸。
3. 凭据只在安装时写入 `%LOCALAPPDATA%\mmcas\secrets\<role>`（ACL：`icacls /reset` 后仅当前用户 + SYSTEM；doctor 按 SID 白名单校验）。
4. CI 用 gitleaks 扫描源码与构建产物；`verify-vendor` 校验 vendor 二进制 SHA-256；测试夹具只允许明显假值。

## 凭证生命周期纪律

1. **项目结束**：吊销全部仓库 deploy key、组网 auth key、成员 API key。
2. **成员退出**：单独吊销其全部凭证，不影响他人；删除 `members.json` 条目与 A2A token 哈希。
3. **泄露处置**：立即吊销并轮换；随后全量扫描仓库历史（`git log -S` 或 `gitleaks detect`）确认未被污染。
4. **发布纪律**：公开发布前逐条过一遍本表——凡标注"入仓"的条目必须完成脱敏或移除后方可发布。
