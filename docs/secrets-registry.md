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
| 9 | 加密角色密钥包（v1.8.1+） | 仓外路径（部署者指定）+ 单独传递的邀请码；成员向导解密后写入 `%LOCALAPPDATA%\mmcas\secrets\<role>`，入站公钥写入 `secrets\master.pub` / `secrets\remote-pubkeys.json` | 否 | 包含 deploy key / Tailscale auth key / API key / remote key / A2A token / 入站公钥；scrypt + AES-256-GCM | 加密 + TTL + 可吊销；当前无服务端一次性状态，同一包/码在过期前可重复导入（按“一包一设备”管理）；过期/离职即作废邀请码与包；不得把邀请码与包放在同一仓库/日志 |
| 10 | per-device A2A token 哈希（v1.8.1+） | `members.json` 的 `a2aTokenHash`（仅 SHA-256 哈希） | 是（仅哈希） | 设备 token 明文只在 `<MMCAS_HOME>/a2a-token.txt` | 轮换后更新哈希；吊销需同步 members.json |
| 11 | 邀请包测试夹具 | 仅 `packages/**/test-*.mjs` 中的 `sk-test` / `tskey-test` 假值 | 是（明显假值） | 不指向任何真实服务 | 不得替换为真实 key；发布前 gitleaks/verify-public-package 扫描 |

## v2.0 打包纪律

1. public zip 不得包含：`pkg/secrets/`、`providers.yaml`、`*.key`、`id_ed25519*`、`authkey.txt`、`apikey.txt`、`remote-key`、`a2a-token*`、`invite-*`。
2. `scripts/pack.mjs` 不再从 `%LOCALAPPDATA%\mmcas` 读取或注入任何凭据；`verifyPublicPackage` 在打包末端强制验尸。
3. 凭据只在安装时写入 `%LOCALAPPDATA%\mmcas\secrets\<role>`（ACL：当前用户 + SYSTEM），升级只替换安装目录。
4. CI 用 gitleaks 扫描源码与构建产物；测试夹具只允许明显假值。

## 凭证生命周期纪律

1. **项目结束**：吊销全部仓库 deploy key、组网 auth key、成员 API key。
2. **成员退出**：单独吊销其全部凭证，不影响他人；删除 `members.json` 条目与 A2A token 哈希。
3. **泄露处置**：立即吊销并轮换；随后全量扫描仓库历史（`git log -S` 或 `gitleaks detect`）确认未被污染。
4. **发布纪律**：公开发布前逐条过一遍本表——凡标注"入仓"的条目必须完成脱敏或移除后方可发布。
