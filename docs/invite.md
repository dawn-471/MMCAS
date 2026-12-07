# 邀请包与邀请码

> 路径：部署者生成 → 成员导入。邀请包和邀请码**分开传递**，都不进入安装 zip。

## 部署者

1. 准备私有工作区 git 仓，例如 `git@github.com:your-org/mmcas-workspace.git`。
2. 为主机角色准备 deploy key（私钥文件）和模型 API key 文件。Tailscale 方案还需要 auth key 文件。
3. 生成邀请包：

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
  --tailscale \
  --transport tailscale-hybrid \
  --ttl-hours 72 \
  --out C:\secure\invite-coder.json
```

输出 JSON 中：

- `file`：邀请包路径；
- `code`：邀请码（生成时显示一次，不要写进任何日志/仓库/聊天群公告）；
- `expiresAt`：过期时间。

`--remote-key <file>` 会自动读取同目录的 `<file>.pub` 并写入 `remote-pubkeys.json`；`--master-pub`（或 `--master-key <file>`）把部署者/Master 公钥带入邀请包。成员向导会把它们落到 `%LOCALAPPDATA%\mmcas\secrets\master.pub` 与 `%LOCALAPPDATA%\mmcas\secrets\remote-pubkeys.json`，供 `enable-ssh.ps1` 注入入站 `authorized_keys`。

4. 把 `invite-coder.json` 与 `code` 通过不同渠道分别发给成员。

## 成员

```text
MMCAS-Install.bat
```

向导中选择 `team`，输入：

- 本机角色：`modeler|coder|writer`
- 邀请包路径
- 邀请码

或非交互：

```bash
node pkg/core/setup/wizard.mjs --base . --role coder --mode team \
  --transport tailscale-hybrid --invite C:\secure\invite-coder.json \
  --invite-code <code> --non-interactive
```

成功后：

- `%LOCALAPPDATA%\mmcas\secrets\<role>\` 出现 `id_ed25519`、`apikey.txt`、`authkey.txt`、`remote-key` 等文件；
- `%LOCALAPPDATA%\mmcas\secrets\master.pub` 与 `%LOCALAPPDATA%\mmcas\secrets\remote-pubkeys.json` 出现（邀请包携带公钥，或由本机 `remote-key` 推导）；
- 工作区被克隆；
- `MMCAS-doctor.bat` 通过。

## 过期、错码与吊销

- 邀请码错误或邀请包损坏：安装失败，**不写任何 secrets**；向部署者重新生成。
- 邀请包默认 72 小时过期，可用 `--ttl-hours` 调整（1–168）。
- 成员退出：部署者吊销 deploy key / Tailscale auth key / API key，并删除对应 `members.json` 条目。
- 邀请码采用 **加密 + TTL + 可吊销**，当前实现没有服务端一次性状态：同一包/码在过期前可被重复导入，请按“一个包对应一台设备”管理并在成员退出后吊销相关 key。

## 安全要求

- 邀请码不得出现在 shell 历史、日志、CI 变量、Git 提交或安装计划 JSON 中。
- 邀请包本身是加密的，但仍应按凭据管理：只通过可信渠道传递。
- 安装目录内出现 `pkg/secrets` 会被 setup/doctor/pack 直接拒绝；请使用 v2.0 universal 包。
