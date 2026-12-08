# 邀请包与邀请码

> 路径：部署者生成 → 成员导入。邀请包和邀请码**分开传递**，都不进入安装 zip。

## 部署者

1. 准备私有工作区 git 仓，例如 `git@github.com:your-org/mmcas-workspace.git`。
2. 为主机角色准备 deploy key（私钥文件）和模型 API key 文件。Tailscale 方案还需要 auth key 文件。
3. 生成部署者邀请签名密钥（只生成一次；私钥不进仓库）：

```bash
node packages/core/team/keybundle.mjs keygen --out C:\secure\mmcas-invite-signing
```

输出中的 `privateFile` 是签名私钥，`publicFile` 是公钥，`fingerprint` 是公钥指纹。把
`invite-signing-key.pub.pem` 与指纹通过可信渠道发给成员；成员安装时必须提供该公钥。

4. 生成邀请包：

```bash
node packages/core/team/keybundle.mjs create \
  --role coder \
  --repo git@github.com:your-org/mmcas-workspace.git \
  --deploy-key C:\secure\coder_deploy_key \
  --apikey C:\secure\coder_api_key.txt \
  --authkey C:\secure\ts_authkey.txt \
  --remote-key C:\secure\remote_key \
  --remote-pubkeys C:\secure\remote-pubkeys.json \
  --master-pub C:\secure\master.pub \
  --signing-key C:\secure\mmcas-invite-signing\invite-signing-key.pem \
  --tailscale \
  --transport tailscale-hybrid \
  --ttl-hours 72 \
  --out C:\secure\invite-coder.json
```

输出 JSON 中：

- `file`：邀请包路径；
- `code`：邀请码（生成时显示一次，不要写进任何日志/仓库/聊天群公告）；
- `signer`：签名公钥指纹（应与发给成员的指纹一致）；
- `expiresAt`：过期时间。

`--remote-key <file>` 会自动读取同目录的 `<file>.pub` 并写入 `remote-pubkeys.json`；`--master-pub`（或 `--master-key <file>`）把部署者/Master 公钥带入邀请包。成员向导会把它们落到 `%LOCALAPPDATA%\mmcas\secrets\master.pub` 与 `%LOCALAPPDATA%\mmcas\secrets\remote-pubkeys.json`，供 `enable-ssh.ps1` 注入入站 `authorized_keys`。公钥必须是单个合法 OpenSSH 公钥行（不接受 `command=`/多行/options）。

> `--out` 省略时邀请包默认写到当前目录。请在仓外路径生成（如 `C:\secure\...`），或确认仓库 `.gitignore` 已覆盖 `mmcas-invite-*.json`；邀请码优先用 `--invite-code-file`，不要留在 shell 历史里。

5. 把 `invite-coder.json`、`code` 和签名公钥通过不同渠道分别发给成员。

## 成员

```text
MMCAS-Install.bat
```

向导中选择 `team`，输入：

- 本机角色：`modeler|coder|writer`
- 邀请包路径
- 邀请码
- 部署者签名公钥（PEM 路径）

或非交互：

```bash
node pkg/core/setup/wizard.mjs --base . --role coder --mode team \
  --transport tailscale-hybrid --invite C:\secure\invite-coder.json \
  --invite-code-file C:\secure\invite-code.txt \
  --invite-signer C:\secure\invite-signing-key.pub.pem --non-interactive
```

未签名或签名不匹配的邀请包默认拒绝；旧版未签名包必须显式加
`--allow-unsigned-invite`，此时不会导入入站 SSH 公钥。

成功后：

- `%LOCALAPPDATA%\mmcas\secrets\<role>\` 出现 `id_ed25519`、`apikey.txt`、`authkey.txt`、`remote-key` 等文件；
- `%LOCALAPPDATA%\mmcas\secrets\master.pub` 与 `%LOCALAPPDATA%\mmcas\secrets\remote-pubkeys.json` 出现（仅签名校验通过的邀请包会导入）；
- 工作区被克隆；
- `MMCAS-doctor.bat` 通过。

## 过期、错码与吊销

- 邀请码错误、邀请包损坏或被篡改：安装失败，**不写任何 secrets**；向部署者重新生成。
- 邀请包默认 72 小时过期，可用 `--ttl-hours` 调整（1–168）。
- v2.0 的邀请包版本为 2：`expiresAt`、`role`、`repo`、`transport` 等元数据参与 AES-GCM 认证，修改任一字段都会导致解密失败；旧版（v1）邀请包不再接受，需要重新生成。
- 成员退出：部署者吊销 deploy key / Tailscale auth key / API key，并删除对应 `members.json` 条目。
- 当前实现没有服务端一次性状态，也没有单独的邀请包吊销列表：同一包/码在过期前可被重复导入，请按“一个包对应一台设备”管理，并在成员退出后吊销相关 key。

## 安全要求

- 邀请码不得出现在 shell 历史、日志、CI 变量、Git 提交或安装计划 JSON 中。
- 邀请包本身是加密的，但仍应按凭据管理：只通过可信渠道传递。
- 安装目录内出现 `pkg/secrets` 会被 setup/doctor/pack 直接拒绝；请使用 v2.0 universal 包。
