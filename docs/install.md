# 安装 MMCAS v2.0

> 只支持 Windows 10/11 x64。安装包为 `MMCAS-<version>-universal.zip`，零凭据。

## 0. 环境要求

| 组件 | 提供方式 |
|---|---|
| Node.js 24（>=24.9.0） | 随包 `pkg/node.zip`，启动器自动解压 |
| Git | 随包 `pkg/portablegit.exe`，自动解压到 `pkg/git` |
| uv | 随包 `pkg/uv.zip`（环境同步用） |
| pnpm 11 | setup 通过 Node 自带 corepack 或 npm 准备（需要网络） |
| DSH | 用户自行安装官方 CLI，`>=0.2.1-rc.3 <0.3.0`；`MMCAS-Trial`/`MMCAS-Agent` 使用 `dsh` 命令 |
| Tailscale/OpenSSH | 仅 tailscale/SSH 传输方案；setup 在 UAC 阶段安装 |

## 1. 选择安装路径

| 我想… | 入口 | 需要 |
|---|---|---|
| 只看面板 | `MMCAS-Trial.bat` | 无 API key / 无 UAC / 无 Tailscale |
| 加入小队 | `MMCAS-Install.bat` → `team` | 邀请包 + 邀请码（加密/TTL/元数据认证）；模型 API key 可随邀请包提供或稍后配置 |
| 部署小队 | 先生成邀请包 | 私有工作区仓；见 [invite.md](invite.md) |

## 2. 解压与启动

1. 把 zip 解压到可写目录（建议 `D:\MMCAS`，避免中文/空格路径）。
2. 双击 `MMCAS-Install.bat`（团队）或 `MMCAS-Trial.bat`（试用）。
3. 不要直接在 zip 内运行；Windows 会解压到临时目录，升级时会丢配置。

首次启动会：

1. 解压随包 Node 24 / PortableGit / uv，并准备 pnpm；
2. 交互式询问 `team|solo`、邀请包/邀请码或工作区 Git URL、角色、传输方案与 API key；
3. 运行 `wizard.mjs --plan-only` 生成 `config/install-plan.json`；
4. `needsAdmin=false` → 直接 apply；`needsAdmin=true` → 弹一次 UAC，执行 Tailscale/SSH/防火墙/自启，再 apply。

## 3. 向导输入

| 模式 | 必填 | 可选 |
|---|---|---|
| solo | `--role` | 无 |
| team + github-only | `--role`、`--transport github-only`、`--repo` | 邀请包 + 签名公钥、API key |
| team + tailscale-hybrid | 上述 + Tailscale auth key | remote key、签名公钥 |
| team + relay-* | 上述 + relay URL/host；relay-only 的 `--repo` 填 relay bare 仓地址 | 备份导出、签名公钥 |

团队模式推荐用邀请包：见 [invite.md](invite.md)。双击 `MMCAS-Install.bat` 时会直接询问邀请包路径/邀请码；若不用邀请包，会询问工作区 Git URL。手动模式可加 `--generate-deploy-key`，向导会打印公钥，需自行加到 GitHub 仓的 deploy key。
API key 可留空稍后在 dsh/面板配置；非交互脚本可显式使用 `--skip-api-key`。

## 4. 命令行备选

```bash
# 计划（不安装）
node pkg\core\setup\wizard.mjs --base . --role coder --mode solo --plan-only --non-interactive

# 应用
node pkg\core\setup\wizard.mjs --base . --apply

# 团队 + 邀请
node pkg\core\setup\wizard.mjs --base . --role coder --mode team `
  --transport tailscale-hybrid --invite C:\secure\invite.json --invite-code-file C:\secure\invite-code.txt `
  --invite-signer C:\secure\invite-signing-key.pub.pem `
  --api-key-file C:\secure\api-key.txt --non-interactive

# 团队手动模式（无邀请包）
node pkg\core\setup\wizard.mjs --base . --role coder --mode team `
  --transport github-only --repo git@github.com:your-org/mmcas-workspace.git `
  --api-key-file C:\secure\api-key.txt --non-interactive
```

退出码：`0` 成功；`1` 需要用户操作（缺少 DSH/管理员/key）；`2` 参数或校验失败。team 模式在 plan 阶段就要求工作区 Git URL；缺少时会直接失败，不会留下半成品 workspace。

## 5. 安装后验证

```text
MMCAS-doctor.bat
```

或：

```bash
mmcas doctor --json
mmcas doctor --fix     # 仅安全修复：建目录/修链接/清 stale port/补 plan 字段
```

`FAIL` 必须处理；`WARN` 可继续。手工 doctor 会按传输方案检查 Tailscale 是否在线、sshd 是否运行、relay 是否可达；`mmcas repair` = `doctor --fix` + 重写配置，不碰 workspace。

## 6. 失败排查

| 现象 | 原因/处理 |
|---|---|
| 双击闪退 | 从 cmd 运行 `MMCAS-Install.bat`；查看 `logs\setup-error.log` |
| UAC 被拒绝/取消 | 只有 Tailscale/SSH 方案需要管理员；可改 `--transport github-only` |
| 杀软拦截 | 将安装目录加入信任；PortableGit/Tailscale MSI 可能被拦截，可手动安装后重跑 |
| 代理问题 | `HTTPS_PROXY` 供 vendor/下载；模型 API 代理在 dsh 设置中配置 |
| DSH 缺失/版本错 | 安装官方 `>=0.2.1-rc.3 <0.3.0`；`dsh --version` 自检 |
| DSH 0.3+ | 明确不支持；doctor 会 FAIL，不静默降级 |
| Tailscale 未就绪/缺 authkey | tailscale/relay 方案要求 Tailscale 在线；先 `tailscale up`，或重新生成携带 auth key 的邀请包后重跑安装 |
| 端口 19400 占用 | 设置 `MMCAS_A2A_PORT` 后重跑向导/重启；或关闭占用进程 |
| pnpm install 失败 | 检查网络/代理；重试一次仍失败时看 profile 目录日志 |
| `node-version` FAIL | 使用随包 Node 24，不要用系统 Node 22 覆盖 PATH |
| 旧包报错 | v2.0 不支持 `pkg/secrets`；改用 universal 包，见 [upgrade.md](upgrade.md) |
| `workspace-repo.txt` 缺失 | 重新运行向导并填写 `--repo`/邀请包 |
| ACL WARN | 手动 `icacls` 收紧 secrets 目录，见 [security.md](security.md) |

## 7. 目录

```text
<install>\                 # 代码 + vendor + 模板；升级时整体替换
<install>\config\install-plan.json
%LOCALAPPDATA%\mmcas\secrets\<role>\
%LOCALAPPDATA%\mmcas\dsh-home\
%LOCALAPPDATA%\mmcas\trial\workspace\   # solo only
%LOCALAPPDATA%\mmcas\logs\
```

安装目录内不应出现 `pkg\secrets`；出现即视为旧包/泄露，setup/doctor/pack 会拒绝。
