# MMCAS · 数学建模竞赛辅助系统

**Mathematical Modeling Competition Assistance System** —— 让三人数学建模小队像一个人一样协同。

[English](README.en.md) | 中文

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078D6.svg)
![Status: v1.8.1](https://img.shields.io/badge/Status-v1.8.1--gap--closure-brightgreen.svg)
![Roadmap: v1.8.1](https://img.shields.io/badge/Roadmap-v1.8.1-8A2BE2.svg)

> 状态：v1.6.0 已发布（2026-11-05，tag `v1.6.0`）；v1.7 / v1.8 代码完成，**v1.8.1 缺口收口代码完成**（专家 HA、设置中心、transport 覆盖、角色切换闭环、密钥包、per-device token 等），真实 Tailnet/relay/角色切换/专家调用待验收；专家费用标定不作为验收项 → [ROADMAP.md](ROADMAP.md) / [v1.8.1 计划](docs/v1.8.1-gap-closure-plan.md)

## 这是什么

MMCAS 是面向**三人数学建模竞赛小队**的协同工作系统。每位成员 = **1 个人类 + 1 个 AI Agent（dsh）**，人类随时可干预。三个角色各司其职：

- **建模手（Modeler）**：问题分析、模型选择、任务卡创建与分派、关键结论终审。队长（`captain`）由赛前选定，可为任意角色，只负责裁决、专家预算与兜底；`equal` 模式下三角色建卡/派发/远程控制平权，`legacy` 模式保留 v1.6 的 modeler-only 行为（见 `team.json`）。
- **编程手**：代码实现、实验与数值计算、结果可复现
- **论文手**：论文撰写与排版、图表整合、数字溯源

三条设计原则：**人类在环**（关键节点可随时卡停/改写）、**永不静默丢数据**（同步冲突显式上报，人类裁决）、**零注册一键安装**（成员机不注册任何外部账号）。

## 最新更新（v1.8.1：缺口收口 / 专家 HA / 设置中心 / 设备 token）

- **v1.8.1 缺口收口**：跨宿主专家 HA（租约/心跳/接管）、Connections/Models/Memory/Experts/Security 设置中心、transport 高级覆盖、角色切换 skills/git author/模型闭环、加密邀请密钥包、relay-only 备份守门、notices 支持 guide/reviewer、outbox 跨进程锁、per-device A2A token 哈希；真实三端验收待做。
- **v1.7 M0 角色平权（进行中）**：`team.json` 团队配置（repo / Tailscale / captain / deputy / permissions / experts）；三角色能力位平权；新卡角色前缀卡号（`T-M001/T-C001/T-W001`，旧 `T-001` 兼容）；`createdBy`；legacy 工作区保持 v1.6 行为。
- **v1.6 专家双角色**：**Guide（指导者）**默认仅 modeler 发起，用更强专家模型判断方向、关键路径与攻坚路线（direction / model / code）；**Reviewer（审核者）**只审数学模型与代码漏洞（model / code，A/B/C 分级 + 证据）。共享运行器、独立 `guide.json` / `reviewer.json`、审核室 / 指导室、工作项持久化、报告转候选卡、预算守门；参考 `dsh-superagent-prototype` 的“只在被请求时运行、报告即交付”。
- **v1.5 A2A 直连 MVP**：Tailscale 内 Agent 间实时消息（询问/回复/任务转交/停止/裁决），HTTP 19400 + 每角色 token（可轮换/吊销）+ 幂等/TTL/限流；离线或失败自动回落 `notices/`；`a2a.mjs send/ping/status/peers/config/tokens` + 面板总控状态/发送；桌面端沿用同一面板宿主与 token，面板走同源 /mmcas，A2A 19400 独立；57 项 A2A 回归。
- **v1.5 WebTTY**：管理面板终端支持完整 PTY（随包 `node-pty` / Windows ConPTY，支持 TAB、Ctrl+C 与交互程序），缺失时自动回退 pipes；命令审计落本地，不开放入站终端；7 项面板终端测试。
- **v1.4 记忆向量检索**：零依赖本地索引（中文 bigram + 英文/数字词元 TF-IDF + 余弦）＋可选语义嵌入（OpenAI 兼容 `/embeddings`）＋可选 sqlite-vec KNN；`memory-search` 支持 `word|vector|hybrid|semantic`，默认混合，语义失败自动回退。
- **v1.4 面板搜索**：共享记忆抽屉新增搜索框、模式/角色筛选、分数与降级提示；`GET /api/memory/search` 三端一致，索引缓存于 `MMCAS_HOME`、不随 git 同步。
- **v1.4 运维**：`--stats --stale-days N` 过期条目提示；`memory-archive.mjs` 按日期归档；`download-vendor.sh` 拉取 sqlite-vec，`pack.mjs` / `audit-recheck.sh` 已接线；87 项记忆相关回归。
- **v1.3.0 已发布（tag `v1.3.0`）**，以下保留 v1.3 内容。
- **dsh 0.2.1 全兼容（CLI + 桌面端）**：适配 `0.2.1-rc.3`，支持官方 DeepSeek Harness Desktop；统一修复 profile / preset / 会话注入链路。
- **桌面端一键接入**：新增 `MMCAS-Desktop` 启动器；使用 MMCAS 独立 `DSH_HOME`、自动生成 `profiles/desktop`、面板走同源 `/mmcas`（无需端口）；桌面端运行中安全跳过 profile 更新。
- **profile 合并式配置**：`write-config`、`switch-provider`、`install-bridge` 改为按条合并 `cordis.patch.yml`，保留 dsh 设置、已装插件和已有 panel 配置；重跑 setup 不再清空。
- **0.2.1 standard preset 同步**：加入 `time-context` / `tool-schedule`，移除已废弃的 `backgroundMode`、`tool-ralph` 与旧 subagent 配置行。
- **Reviewer 配置迁移**：审阅室改用 MMCAS 自有 `reviewer.json`；旧 `settings.yaml` 与 `.imported` 只读兼容，配置不再被 dsh 导入流程丢弃。
- **稳定性修复**：冷会话 `sessionController.prompt` 补 `AbortSignal`；目标会话按最后事件时间选择；审计报告文件名唯一化；credentials `refs` 安全写入；New Session 本地化匹配。

## 功能特性

- **三角色 Agent**：各角色独立的提示词（persona）、技能与工具边界。
- **任务卡 DAG 调度**：三状态（todo/doing/done）+ 依赖门控（deps 全 done 才可开始）+ 优先级 + 原子认领；CLI 与面板双通道同护栏；任务轮询器支持 Agent 自动接取就绪任务。
- **共享工作区同步**：git 私有仓为唯一事实源——工作区 / 任务卡 / 记忆文件三端自动同步（守护进程 v0.2.1：自动 commit/push、定时 pull、入库前体检、冲突守卫、过期锁接管）。
- **记忆检索（v1.4）**：共享记忆文件流 + 本地向量索引；支持词匹配 / 哈希向量 / 混合 / 语义四种模式，可选 OpenAI 兼容 embeddings 与 sqlite-vec KNN；角色/日期/limit/JSON/stats，索引本机缓存并按文件变更自动重建，面板可直接搜索。
- **dsh 内嵌面板（CLI web + 桌面端）**：总控（成员设备 / 同步水位 / 任务轮询器）、任务看板、共享记忆、审核室、指导室；不是独立服务，随 dsh 侧栏运行，自动跟随宿主明暗主题。
- **专家双角色（v1.6）**：Guide 往前指方向、定关键路径、给 2–3 条攻坚路线；Reviewer 往回查模型/代码漏洞（A/B/C + 证据）。两者都不接任务卡、不执行，报告落 `guidance/` / `audit/` 并通知 captain。
- **A2A 直连（v1.5）**：Tailscale 内 Agent 间实时消息（询问/回复/任务转交/停止/裁决）；HTTP 19400 + 每角色 token（轮换/吊销）+ 幂等/限流，失败自动回落 notices；面板/CLI 双入口，桌面端同宿主。
- **WebTTY（v1.5）**：管理面板终端默认走随包 `node-pty`（Windows ConPTY，支持 TAB/Ctrl+C/交互程序），缺失时自动回退 pipes；命令审计落本地，Slave 不开放。
- **跨设备控制**：Tailscale 组网 + SSH 运维通道；防火墙只放行 Tailscale 网段；legacy 下 modeler 不可被反向控制，equal 下全员可发起但目标端需确认 + 审计。
- **多 API 来源**：官方 API 与中转站多 URL / 多 key，一键切换；内置 `codex-bridge` 让“仅接受标准 Codex 客户端”的通道也能接入。
- **环境同步**：lockfile + 三方同意 + P2P wheelhouse——接收端离线对齐，uv 自动 diff 只装缺失（不碰镜像源）。
- **能力层 skills**：每角色专属技能集（dsh 原生 skills 机制，按需加载）；蒸馏整合自社区 MIT 建模 skill 生态（见 `docs/capability-design.md`）。
- **会话与上下文（v1.2）**：任务自动接取即开新会话（一卡一会话、打回回原会话续做）；上下文压缩三件套（自动压缩 / `/compact` / 溢出恢复）+ token 水位守门。
- **跨端通道（v1.2）**：notices 消息层（工作区 git 通道，紧急消息 steer 打断）+ 停止指令 + 回程卡（Slave→Modeler 受限建卡）+ 打回机制（done→todo 必填原因）。
- **同步守护看门狗（v1.2）**：同步心跳显性化（面板心跳行 + 停滞告警）；启动器自动确保守护进程在跑。
- **零注册一键安装**：推荐一份 unified zip 包，解压双击 `setup.bat`，首次选择角色后全自动（Tailscale 上线 → SSH → 便携 Git/Node/uv → 克隆工作区 → **检测用户已安装的官方 DSH** → 安装插件并生成配置 → 自启 + 快捷方式）；官方 DSH 由用户自行安装，MMCAS 不代装/不锁定版本；旧三角色包仍兼容。

## 架构

```mermaid
flowchart LR
    subgraph 三位成员
        M["建模手 Modeler"]
        C["编程手 Coder"]
        W["论文手 Writer"]
    end
    M <-- "git 工作区仓 · 事实源" --> C
    C <-- "git 工作区仓 · 事实源" --> W
    M -. "Tailscale 组网 + SSH（控制 / 运维）" .-> C
    M -. "Tailscale 组网 + SSH（控制 / 运维）" .-> W
```

- **状态同步**：git 私有仓（走 ssh.github.com:443，NAT 环境下稳定）
- **控制通道**：Tailscale（WireGuard 组网，ACL 即权限）
- **大文件**：网盘（可选）
- **桌面端**：官方 DeepSeek Harness Desktop + MMCAS 独立 `DSH_HOME`；通过 `MMCAS-Desktop` 启动，面板同源 `/mmcas`

## 仓库结构

```
docs/               设计文档与凭证暴露面登记（模板）
specs/              任务卡规范
packages/
  core/             共享核心：同步守护、profile 合并、provider 切换、任务卡护栏、team 配置、记忆、A2A、专家运行器、SSH 工具、setup
  dsh-panel-mmcas/  dsh 内嵌面板插件（CLI web + 桌面端）
  guide/            指导者包（role.md + 提示词 + 配置模板）
  reviewer/         审核者包（role.md + 模型/代码审核提示词 + 配置模板）
  modeler/          建模手包（role.md + skills/）
  coder/            编程手包（role.md + skills/）
  writer/           论文手包（role.md + skills/）
  common/           三端共享 skills（写入工作区仓 .dsh/skills/，git 同步）
scripts/            打包 / 离线组件下载 / 资源索引生成 / 调试脚本
```

## 快速开始

```bash
# 生成统一安装包（推荐：一个包 + setup 首次选角色；三角色旧包仍兼容）
node scripts/pack.mjs --role unified
# 旧模式（仍支持）：node scripts/pack.mjs --role <coder|writer|modeler>

# 可选：生成加密角色密钥包（把包和一次性码分开发给成员；setup 自动导入）
node packages/core/team/keybundle.mjs create --role coder --out pkg/secrets/invite-bundle.json \
  --deploy-key <id_ed25519> --authkey <authkey.txt> --apikey <apikey.txt>

# 初始化团队配置（工作区根；equal=三角色平权，legacy=兼容 v1.6）
node packages/core/team/team.mjs setup <workspace>            # 交互向导
node packages/core/team/team.mjs init <workspace> --mode equal --captain <modeler|coder|writer>

# 下载离线组件（Node / PortableGit / Tailscale / uv）
bash scripts/download-vendor.sh
```

成员机：**先自行安装官方 DeepSeek Harness**（CLI 和/或桌面端；MMCAS 只提供插件，不再打包或代装官方 DSH）→ 解压 zip → 双击 `setup.bat`（检测 DSH、安装插件、生成配置，约 9 步）→ 运行 `MMCAS-doctor.bat` 自检 → 日常双击桌面 `MMCAS-Agent` 打开助手页面。

> 版本要求：DSH `>=0.2.1-rc.3 <0.3.0`。setup 只检测，不会升级或锁定 DSH；版本不符时请先从官方渠道升级。桌面端使用同源 `/mmcas` 面板，无需配置端口；桌面端运行中请先完全退出，再启动/重跑配置。

> 打包假定部署者已准备本机凭据配置（**全部外置、仓库零明文**——所有凭证位置与处理方式见 `docs/secrets-registry.md` 模板；成员机凭据由部署者预生成注入）。

### 自检（doctor）

双击 `MMCAS-doctor.bat`，或运行：

```bash
node pkg/core/setup/doctor.mjs
```

它会检查官方 DSH CLI/桌面端版本（`>=0.2.1-rc.3 <0.3.0`）、plugin 的 `engines.dsh`、web/desktop profile 是否声明 `@mmcas/dsh-panel`、插件链接、`mmcas-panel` patch、是否残留旧 `port`、A2A 19400 占用、Node/pnpm/git/Tailscale、A2A token、工作区与凭据。输出 `OK/WARN/FAIL`，有 `FAIL` 时退出码为 1。加 `--json` 可供脚本读取。

## 文档

| 文件 | 内容 |
|---|---|
| `docs/design.md` | 架构与设计决策（**唯一事实源**，改架构先改文档） |
| `docs/v1.7-superagent-alignment.md` | v1.7 借鉴设计（平权、报告/阶段、outbox、同步、常驻专家） |
| `docs/v1.7-implementation-plan.md` | v1.7 实施状态、任务清单、决策日志、parking lot |
| `docs/v1.8-role-switch-spike.md` | v1.8 统一客户端角色切换 spike（多 agent preset） |
| `docs/capability-design.md` | 能力层（skills）设计 |
| `specs/task-card.md` | 任务卡格式与调度规则 |
| `ROADMAP.md` | 版本规划（与 Milestones / Issues 同步） |
| `CHANGELOG.md` | 版本更新日志 |

## Roadmap（v1.8.1 代码完成，真实环境验收待做）

- **v1.8.1（代码完成）**：v1.7 角色平权 + v1.8 产品化 + v1.8.1 缺口收口；详见 [CHANGELOG.md](CHANGELOG.md)
- **v1.6（已落地）**：Guide / Reviewer 专家双角色（独立配置、审核室/指导室、预算守门、B-Audit 提示词迁入、工作项持久化、Guide→任务卡联动）；待实机专家调用；费用标定不做
- **v1.5（MVP 已落地）**：A2A 直连 + WebTTY（PTY/pipes）+ 记忆归档；待三端实机演练 / ACL 放行、背压与消息分片
- **v1.4（随 v1.6.0 发布）**：向量化记忆检索（零依赖索引、混合/语义检索、语义嵌入、sqlite-vec、面板搜索、87 项回归）
- **v1.3.0（已发布）**：dsh 0.2.1 全兼容（CLI + 桌面端）、profile 合并、standard preset 同步
- **桌面端接入**：`MMCAS-Desktop`、独立 `DSH_HOME`、同源 `/mmcas` 面板
- **配置迁移**：`reviewer.json`、provider/bridge 直写 profile patch、旧 `settings.yaml` 兼容
- **稳定性**：冷会话注入、目标会话活跃度、审计报告与 credentials 修复

详见 [ROADMAP.md](ROADMAP.md)、[Releases](https://github.com/dawn-471/MMCAS/releases)、[Milestones](https://github.com/dawn-471/MMCAS/milestones) 与 Issues。

## 隐私与安全

- **仓库零明文**：所有凭证外置（`.gitignore` 覆盖 + `*.example` 占位）；新增凭证渠道须先登记 `docs/secrets-registry.md`。
- **发布扫描**：发布前对 Git 跟踪树执行 gitleaks；`build/`、`logs/`、`feedback/`、`vendor/` 与比赛工作区均不入仓。
- **零注册**：成员机不注册任何外部服务，凭据由部署者统一预生成、可单独吊销。
- **合规姿态**：系统内不含任何自动 AI 标注/声明功能。

## 致谢

- [DeepSeek Harness (dsh)](https://github.com/deepseek-ai/deepseek-harness) —— Agent 运行时
- [node-pty](https://github.com/homebridge/node-pty-prebuilt-multiarch)（MIT）—— 面板 WebTTY 的 PTY 后端（随包预编译）
- 能力层部分技能蒸馏自社区 MIT 开源项目（明细见 `docs/capability-design.md`）

## License

[MIT](LICENSE)
