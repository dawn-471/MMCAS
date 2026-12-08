# Roadmap

> 本文件与 GitHub 的 [Milestones](https://github.com/dawn-471/MMCAS/milestones) / Issues 同步维护。
> 当前版本：**v2.0.0（2026-12-06 / tag `v2.0.0`）**；公开发布零凭据 universal 安装包、首启向导、运行时密钥库、doctor 自检、`mmcas` CLI 与 CI/Release。旧角色定制包不再支持（见 `CHANGELOG.md`、`docs/install.md`、`docs/v2.0-acceptance.md`）。本地回归全绿；真实 Tailnet/SSH/relay 三端与 GitHub Actions 运行待验收。

## v1.3 · dsh 0.2.1 适配（已发布，2026-10-29 / tag `v1.3.0`）

- [x] **CLI + 桌面端统一适配官方 dsh**：兼容范围 `>=0.2.1-rc.3 <0.3.0`；profile / preset / 会话注入链路回归
- [x] **profile 合并式配置**：`write-config` / `switch-provider` / `install-bridge` 按条合并 `cordis.patch.yml`，保留 dsh 设置、已装插件与已有 panel 配置
- [x] **桌面端接入**：`MMCAS-Desktop` 启动器、独立 `DSH_HOME`、`profiles/desktop` 自动生成、面板走同源 `/mmcas`（无独立端口）
- [x] **standard preset 0.2.1 同步**：加入 `time-context` / `tool-schedule`，移除 `backgroundMode` / `tool-ralph` / 旧 subagent 行
- [x] **Reviewer 配置迁移**：审阅室改用 MMCAS 自有 `reviewer.json`；旧 `settings.yaml` / `.imported` 只读兼容
- [x] **稳定性修复**：冷会话 `prompt` signal、目标会话活跃度、审计报告唯一文件名、credentials `refs` 安全写入、New Session 本地化匹配
- [x] **回归**：poller 47、audit 16、profile-patch 16、switch-provider 全部通过；notices / taskcard / sync 回归通过

## v1.4 · 向量化记忆检索（随 v1.6.0 发布，2026-11-02）

- [x] **零依赖向量索引**：中文 bigram + 英文/数字词元 TF-IDF，倒排表 + 余弦相似度；索引缓存于 `MMCAS_HOME/memory-index`，属本机派生数据、不随 git 同步
- [x] **检索模式**：`memory-search --mode word|vector|hybrid|semantic`，默认 hybrid；保留原词匹配模式并作为无索引降级路径
- [x] **索引生命周期**：按 memory 文件 mtime/size 自动重建；文件删除同步移除；UTF-8 BOM 兼容；原子写缓存
- [x] **筛选与输出**：角色 / `--since` / `--until` / `--limit` / `--json` / `--stats`
- [x] **语义嵌入后端**：OpenAI 兼容 `/embeddings`（`memory-embed.json` + `apiKeyEnv`）；批处理、超时、归一化、模型/维度校验；失败自动回退 hybrid
- [x] **sqlite-vec 后端**：`memory-index --backend sqlite` 建 `vec0`（role/date 元数据过滤、KNN、索引元数据校验）；无扩展/`node:sqlite` 时回退 JSON 向量；`download-vendor.sh` 拉取 Windows 扩展并随包
- [x] **面板共享记忆搜索**：共享记忆抽屉搜索框 + 模式/角色筛选 + 分数/回退提示；`GET /api/memory/search` 兼容开发仓与打包布局
- [x] **记忆维护（提示）**：`--stats --stale-days N` 输出过期条数与最早日期（非破坏性）
- [x] **回归**：87 项记忆相关单测（基础 28 / 语义 26 / sqlite-vec 17 / 面板 16），覆盖 mock embeddings、批量、鉴权、回退、KNN、元数据过滤、BOM、缓存
- [x] **记忆归档工具**：`memory-archive.mjs` 按角色/日期归档旧文件（已于 v1.5 M3 完成）

## v1.5 · A2A 直连通道（MVP 已落地，2026-11-03）

> 主线：Agent 间实时直连（A2A），补足 git / notices 文件通道的时延；并行：面板 WebTTY、角色技能与审计维度；可选：记忆归档。原则不变：零注册、Tailscale 组网、凭证不入仓、人类在环。

### M0 · 设计冻结（约 1 周）

- [x] **A2A 协议 v1**：envelope `{v, id, from, to, kind, urgency, scope, body, at, replyTo, ttl}`；类型 `ping / query / reply / task-handoff / stop / error / ruling / info`；幂等键、TTL、错误码、消息大小上限（64KB）、非法 from/to/kind 校验
- [x] **传输选型**：Tailscale 100.x 直连 + HTTP（WS 留作后续）；A2A 端口默认 19400（与同源 `/mmcas` 面板分离）；peer 发现（Tailscale status / 配置覆盖）
- [x] **鉴权边界**：Tailscale ACL + 应用层每角色 token 双保险；拒绝未知 peer/错误 from；日志不打印 token；轮换/吊销入口列入 M2
- [x] **降级契约**：A2A 超时/离线/投递失败 ⇒ 自动回落 `notices/` 文件通道（沿用现有语义、去重与回执）
- [x] **入口草图**：`a2a.mjs` CLI（send/ping/status/peers/config）+ 面板总控 A2A 状态与发送；测试矩阵与验收清单

### M1 · A2A MVP（约 2 周）

- [x] **服务端**：`packages/core/a2a/a2a-server.mjs`（监听、Bearer 鉴权、幂等去重、TTL、速率限制、状态落盘、IP→role 校验）
- [x] **客户端**：`packages/core/a2a/a2a-client.mjs`（send/broadcast/ping/status；超时、重试、失败分类）
- [x] **会话注入**：query/task-handoff/stop 按 urgency 走 followup/steer，复用 poller 注入与 scope→会话解析
- [x] **notices 降级**：不可达/503 自动写 notices（保留 kind/urgency/scope）；面板与 CLI 均显式提示回落
- [x] **面板 + CLI**：在线 peer / 收发/失败/回落计数；消息收发入口；桌面端沿用同一面板宿主与端口
- [x] **测试**：57 项 A2A 测试（核心 22 / 面板适配 10 / 面板集成 13 / CLI 12），覆盖 ping/query/幂等/超时/限流/非法输入/降级/token 轮换

### M2 · A2A 加固（约 1–2 周）

- [x] **每角色独立 token**：`a2a-tokens.json`（role→token），服务端校验 token→from；单 token 回退
- [x] **token 轮换/吊销入口**：`a2a.mjs tokens list|rotate|revoke` + 面板总控按钮；轮换后自动重启本端 A2A（其他端需同步映射）
- [x] **稳定性（基础）**：幂等、TTL、速率限制、状态落盘、Broken peer 自动回落
- [x] **心跳/peer 探测**：面板每 60s ping 在线 peer，展示 RTT/离线
- [x] **重连/退避**：客户端指数退避；429 返回 `Retry-After`；离线/失败=notices 回落
- [ ] **背压/消息分片/队列上限**（可选增强）
- [x] **可观测**：面板显示 peer 在线数、收/发/失败/回落计数与最近错误；日志不打印 token
- [x] **打包安装**：`pack.mjs` 生成/注入每角色 token 映射，`setup.bat` 复制 token + 防火墙规则，`write-config` 写 `a2aPort`（web/desktop 均生效），`audit-recheck.sh` 校验
- [ ] **实机演练**：三端 Tailscale 下 A2A ⇄ notices 故障切换；断网/重启/重复投递；Slave→Master 19400 ACL 放行

### M3 · 并行项（可与 M1/M2 并行）

- [x] **完整 PTY WebTTY**：随包 `node-pty` 预编译（Windows ConPTY），支持 TAB/Ctrl+C/交互程序；缺失时自动回退 pipes；命令审计、Slave 403；7 项测试
- [x] **半交互回退**：PTY 不可用时保留持久 shell + 轮询输出 + 审计，面板标注 pipes 模式
- [x] **角色技能**：新增 `mm-sensitivity-analysis`（建模手）、`mm-experiment-ledger`（编程手）、`mm-figure-number-traceability`（论文手）
- [x] **审计维度收敛**：Reviewer 从三通用维度收敛为 model/code；Guide 增加 direction/model/code 三分支（替代泛化维度堆叠）
- [x] **记忆归档**：`memory-archive.mjs --before <date>`（默认 dry-run，`--apply` 移动），旧日文件移入 `memory/<role>/archive/`；搜索默认排除、`--include-archive` 可选；10 项测试

### v1.5 验收标准

- [x] **A2A（本地）**：loopback 双实例 ping/query/幂等/限流/错误 token 拒绝/降级全通过
- [ ] **A2A（实机）**：同 tailnet 两端 ping/query < 2s；Slave→Master 19400 ACL 放行；三端演练
- [x] **WebTTY（PTY）**：Master 终端 + PTY/pipes 自动选择 + 命令审计 + Slave 403
- [x] **面板**：通道状态可见、消息可发可收；离线/降级显式提示（含桌面端）
- [x] **技能/审计**：新增 3 个角色技能；Reviewer 收敛 model/code，Guide 增加 direction/model/code；旧包兼容
- [x] **回归（本地）**：A2A + notices + poller + memory + audit + Guide/终端/归档 全绿
- [ ] **回归（发行）**：三端重打包与实机演练通过
- [x] **文档**：design §17 / ROADMAP / secrets-registry / README / core README 同步

### 风险与约束

- dsh 预览期 API 变动：A2A 走独立模块 + 本地 HTTP，减少对 dsh 内部接口的耦合；消息注入复用面板宿主
- Windows PTY 需原生依赖；失败则降级为半交互 WebTTY，不阻塞主线
- Tailscale ACL / 端口策略需部署者配合：需放行 Slave→Master TCP 19400（仅 A2A 消息，非远程控制）；零注册原则不变
- 消息风暴/重放：幂等键 + TTL + 速率限制 + 每角色 token；token 轮换/吊销入口列入 M2
- 桌面端：A2A 运行在面板宿主内，使用同一 token 文件与 19400 端口；面板走 DSH 同源 `/mmcas`，无独立 UI 端口
- **不在 v1.5 范围**：跨 tailnet 联邦、公网中继、完整 RBAC、独立中心服务

## v1.6 · 专家双角色 Guide / Reviewer（核心已落地，2026-11-04）

> 参考 `deepseek-ai/dsh-superagent-prototype`（MIT，研究原型）的“少占用人类注意力”原则：只在被请求时运行、一次请求一个工作项、报告即交付、面板只显示需要人处理的事。

- [x] **角色包**：`packages/guide/`（方向/模型/实现路线提示词 + 配置模板）与 `packages/reviewer/`（模型/代码审核提示词 + 配置模板）；B-Audit 审计提示词迁入 Reviewer
- [x] **共享运行器**：`audit-run.mjs --mode reviewer|guide`；双层配置 `reviewer.json` / `guide.json`；报告分别落 `audit/` / `guidance/`
- [x] **Guide**：Master 显式发起；维度 `direction|model|code`；输出方向判断、关键路径、2–3 条候选路线、分工与收益/代价排序；不写代码/论文
- [x] **Reviewer 收敛**：只审数学模型/代码漏洞；面板移除 paper 维度（CLI 保留兼容）；A/B/C 分级与证据引用
- [x] **面板**：新增「指导室」（仅 Master），「审阅室」更名「审核室」并收敛为 model/code；两室均支持配置、状态、预算确认、报告与通知
- [x] **配置/预算**：默认本地桥 3220；Guide 阈值 ¥50，Reviewer ¥30；key 存 `.credentials.yaml`，不回显；材料脱敏与字符上限沿用 v1.2
- [x] **测试**：Guide 9 项（配置/dry-run/全链/维度校验）+ 面板 Guide 全链 7 项；Reviewer 16 项回归通过
- [x] **工作项持久化**：`experts-state.json` 记录 Guide/Reviewer 任务；面板显示最近历史；重启把 running 标记 interrupted；8 项测试
- [x] **Guide→任务卡联动**：指导完成后可一键「转候选任务卡」（todo，需 Master 确认/复核，不自动执行）
- [ ] **实机专家调用**：三端网络/桥/专家模型调用（不做费用标定）

## v1.7 · 角色平权与 superagent 对齐（设计 v0.2 / M0 已落地）

> 设计：`docs/v1.7-superagent-alignment.md`；实施状态/任务清单：`docs/v1.7-implementation-plan.md`；专家 profile spike：`docs/v1.7-expert-profile-spike.md`。

### M0 · 平权基础（已落地，2026-11-14）

- [x] **team.json 与 team CLI**：repo / Tailscale / captain / deputy / permissions / experts；`init|show|validate`；缺失=legacy，非法=拒绝写操作
- [x] **taskcard v5**：`--as`、角色前缀卡号 `T-M/T-C/T-W`（旧 `T-001` 兼容）、`createdBy`、owner/captain 权限、任意角色回程卡
- [x] **面板**：读取 team.json，`/api/state` 暴露 `team/capabilities/teamValid/teamError`；建卡/回程卡/状态/owner 变更/终端/token/notices/Guide 接入能力位
- [x] **前端**：按钮按 capabilities 显示；Board 支持 owner/captain 操作；Guide/Terminal 文案去 Master 化
- [x] **文档**：`specs/task-card.md` v5、三份 role.md、README/README.en、design §20
- [x] **测试**：team 35 + taskcard legacy 30 + taskcard v5 21 + team panel 18；poller/A2A/Guide/终端/记忆回归全绿
- [x] **赛前向导**：写入 team.json（repo/Tailscale/captain/deputy/专家宿主/模式）；面板表单 + `/api/team`，非法配置可修复，captain 变更需确认
- [x] **远程控制**：每角色 SSH key 生成/install/打包/setup 注入；target 请求/批准/拒绝 + 15 分钟 lease + `execOnSlave` 守门；9+9 测试
- [ ] **三端实机**：equal 建卡/回程卡/captain 兜底/远程 SSH/lease

### M1+ · 可靠性 / 同步 / 常驻专家

- [x] **结构化报告 + stage 派生**：卡正文 append-only 六态报告行 + 单一 Attention；`taskcard report` CLI；`stage.mjs` 只读派生 `done/delivery-failed/awaiting-answer/blocked/failed/ready-unflipped/stalled/working/waiting-deps/queued/idle/unknown`
- [x] **面板 M1 首屏**：`/api/state` 带 `cards[].stage/stageLabel/needsPerson` 与 `attention[]`；总控“待你处理”列表；看板阶段徽标
- [x] **面板回答/报告按钮**：进度/等待回答/报告完成/回答，后端复用 `taskcard report` 护栏；10 项测试
- [x] **Attention 跨端 outbox**（answer 行 → owner outbox → owner 会话注入；10s 扫描/去重；5 项测试）
- [x] **跨角色 task-handoff**（改 owner + 进度行 + A2A/notices 通知；8 项测试）
- [x] **持久 assignment + poller 四级模式**：assignments.json（pending/running/ended）、session 复用（注入失败不新建会话）、`off/observe/notify/auto`、stage `delivery-failed`/assignment 证据；测试 17+12+9
- [x] **durable outbox 核心**：先落盘/幂等/退避/stream 保序/lease/crash recovery；22 项测试
- [x] **poller/notices/A2A receive 走 outbox**：enqueue + drain；失败在 `/api/state` 汇总、`/api/outbox` 可查看/retry/drop
- [x] **A2A send 走 outbox + 回落**：先入队；离线/永久错误立即写 notices；瞬时错误退避
- [x] **同步加速（panel）**：ls-remote 跳过 fetch、变更→commit→push→fetch/merge 计时、2s 文件监听、A2A `sync-hint`、冲突年龄
- [x] **同步加速（daemon）**：阶段计时落 `sync.state.json`、2s 文件唤醒、push 后 hint 文件；panel 转发 A2A；7 项测试
- [x] **专家核心（M4）**：headless runner（session/usage/final/超时）+ profile 配置 + 里程碑检测（done/rework/P0/deps/phase，去重持久化）；15+11+11 项测试
- [x] **专家 supervisor/panel（observe/notify）**：host 检测、周期扫描、would 记录、notify 通知、面板状态；10 项测试
- [x] **专家手动执行（M4）**：沙箱副本、budget 确认、headless runner、报告回写 `audit/`/`guidance/`；`read-only` 权限（final 文本报告）；专家记忆 + `experts/jobs.jsonl` 跨宿主任务日志；12+20 项测试
- [x] **专家 A2A 端点 + 面板运行表单**：19400 单端口按 `to=guide|reviewer` 路由到 expert outbox；4 项测试
- [x] **专家 auto 执行器**：里程碑 auto → expert outbox → 预算/单模式并发守门 → 报告；9 项测试
- [x] **远端 expert peers / A2A 多角色 token**：host peer 合成 guide/reviewer、host 可轮换专家 token；5 项测试
- [ ] **三端实机演练**：A2A/outbox/专家/同步全链路
- [ ] **read-only 真机验证**：真实写工具下的只读边界

## v1.8 · 产品化（代码完成，2026-11-16）

> 代码与本地回归完成；剩余为真实环境验收：三端 equal/relay/A2A/专家链路、真实 dsh session 角色切换、统一包角色密钥分发、跨宿主专家 HA。

- [x] **传输方案 presets**：`github-only / tailscale-hybrid / relay-hybrid / relay-only`；`team.transport`、自动推荐、显式选择、结构化依赖错误、Transport Doctor、团队向导下拉/体检；core 24 + panel 15 项测试
- [x] **relay 服务与事实源切换（代码完成）**：relay-hybrid 镜像/回落、relay-only 备份导出、`init-relay.ps1`、Doctor `ls-remote` 实际探测
  - 已落地核心：bare git remote、sync-daemon + panel 优先级/回落、`/api/relay/backup|status`、`init-relay.ps1`、`Transport Doctor` 实际 `ls-remote` 探测；core 11 + panel 13 + daemon 7 项测试
  - 验收待：真实 relay 宿主、Tailscale/SSH ACL、三端 RTT/断线/备份恢复
- [x] **统一客户端 + 运行时角色切换（代码完成）**：一个安装包、setup 选角色、多 agent preset 新会话切换
  - 已落地：`write-role-presets.mjs`（一个 profile 三 preset）、`switch-role.mjs`（本地角色 + 默认 preset）、面板“设置 → 角色切换”/`/api/roles`；`pack.mjs --role unified` + setup 首次选角色 + 多 preset 配置；core 21+10 + panel 11 + dsh dump-config 5 项测试
  - 验收待：真实 session 创建/切换、角色密钥分发（当前 bring-your-own：`pkg/secrets/<role>`）
- [x] **members.json roster（基础）**：device→person→role 认领、角色冲突/force、captain 显式确认/转移、配对体检；core 16 + panel 12 项测试
- [x] **邀请/配对 bundle**：一次性邀请码（默认 24h、captain 显式确认）+ 可选邀请文件下载、邀请列表脱敏、凭码认领；core 16 + panel 13 项测试
- [x] **完整 GUI 设置中心**：Connections / Models / Memory / Experts / Security
  - 已落地“设置”抽屉：角色/预设切换、连接状态（repo/Tailscale/A2A/sync）、传输体检、relay 状态/备份、专家/模型状态、安全/成员/token 轮换、记忆入口；编辑入口沿用现有房间/团队设置
- [x] **Prompt/role 版本化**：`role.md` SHA-256 记录到 `mmcas-role-versions.json`；`roles/<role>/override.md` 追加并记录 base/override/combined revision；面板设置显示当前版本；core 21 项测试
- [x] **专家记忆 / 重启恢复 / 跨宿主任务日志**：专家报告摘要写入 `memory/<host>/YYYY-MM-DD.md`；`experts/jobs.jsonl` 随 git 同步；`expertStore.recoverInterrupted` 处理重启
- [ ] **跨宿主专家调度 HA**：多宿主选举/自动接管；需要真实多机验收

## v1.8.1 · 缺口收口（代码完成，2026-11-17；真实验收待做）

- [x] **测试基线**：relay 本地 URL、sync guard 依赖复制、`scripts/test-all.mjs` 全量回归
- [x] **跨宿主专家 HA**：`team.experts.ha` + host lease + 优先级/心跳/过期接管；A2A/supervisor/run 只认有效宿主
- [x] **完整 GUI 设置中心**：Connections / Models / Memory / Experts / Security 可编辑分组；provider/memory/专家/权限/token/relay
- [x] **transport 高级覆盖**：github/tailscale/a2a/relay/syncHint/factSource/fastPath/backup；冲突校验与 Doctor 展示
- [x] **角色切换闭环**：skills 清单、git author、`team.roleModels`、active-role；真实 session 验收待做
- [x] **角色密钥分发**：`keybundle.mjs` 加密邀请包；setup 导入 `pkg/secrets/<role>/`；unified 不再内置全角色 token
- [x] **relay 守门**：relay-only 同步前备份年龄检查；`/api/relay/status.backupFresh`
- [x] **notices 专家角色**：`to/from=guide|reviewer`；专家宿主消费并转 expert outbox
- [x] **专家 setup/治理**：setup 生成 `profiles/guide|reviewer`；`manageExperts` 限制宿主/模式/预算/HA；超预算需 captain/deputy；报告通知 captain + owner/requester
- [x] **可靠性/配置**：outbox 跨进程锁、`team.sync.hint`、`team.stage.stallMin`、A2A 接收背压
- [x] **per-device A2A token**：members.json 存哈希；本机只存本设备 token；轮换/吊销更新哈希；旧 per-role 映射兼容
- [x] **任务卡/提示词**：新卡 `spec: v5`；专家 prompt override `<MMCAS_HOME>/prompts/<mode>/<dimension>.md`
- [x] **feature flags 决策**：不引入 reportV2/outbox/a2aDurable/experts.resident 双重路径；保留 permissions.mode / poller.mode
- [x] **本地回归**：`scripts/test-all.mjs` 72/72；四包 `audit-recheck.sh` 各 133/133；gitleaks 无泄露
- [ ] **真实环境**：三端 Tailnet/relay、真实 session 角色切换、专家真实模型/read-only、多机 HA、统一包密钥分发

## v1.2 · 实战修订（已完成，2026-09-16 发布）

- [x] **调度核心**：面板合并（自动接取轮询器 + 看板 30s git 同步）、修复重复/过期派发、去掉 WIP 硬限制（依赖门控为准）、补齐轮询器回归测试
- [x] **会话与上下文**：启用 dsh 内置压缩（compaction）三件套；新任务自动开新会话接取、打回回原会话续做；上下文水位告警
- [x] **跨端通道与治理**：消息层（裁决请求 / 错误上报 / 停止指令）、回程卡（成员 → Master 的问题卡）、打回机制强化（原因必填 + 通知 + 追溯）
- [x] **Reviewer（审阅人）**：一键对数学模型 / 代码 / 论文成品做第四方独立审阅；通道可配置（本地桥或任意 OpenAI 兼容端点，responses/chat 双协议）
- [x] **同步基建**：sync-daemon v0.2.1 收口与下发、迁移自检（repo 配置刷新）、守护看门狗、凭据额度可见
- [x] **打包发布**：出厂默认项统一（模型目录 / 视觉能力）、三端重打包与升级流程验证

## 更远（v1.6 之后候选）

- 跨 tailnet 联邦 / 公网中继
- 完整 RBAC / 审批工作流
- 移动端只读面板

---

## English

- Current: **v2.0.0** (2026-12-06) — universal zero-credential installer, first-run wizard, runtime secret store, doctor self-check and `mmcas` CLI. Trial and invite-only team installs are locally verified; real Tailnet/SSH/relay drills and GitHub Actions remain acceptance items.
- **v2.0 (universal installer)**: one credential-free `MMCAS-<version>-universal.zip`; `wizard.mjs` `team|solo`, invite bundle/code or manual repo, runtime secrets under `%LOCALAPPDATA%\mmcas\secrets\<role>`; keybundle v2 authenticated metadata; doctor transport readiness; `mmcas` CLI with bundled runtime PATH; CI/release workflows.
- **v1.5 (MVP shipped)**: A2A realtime direct channel — Tailscale 100.x + HTTP on port 19400 (separate from panel 3210/19398), peer discovery, per-role token auth with rotate/revoke, idempotency/TTL/rate limits/state persistence, heartbeat/RTT probes, exponential backoff + 429 Retry-After, session injection (followup/steer), automatic `notices/` fallback, CLI (`a2a.mjs send/ping/status/peers/config/tokens`), panel status/send, full PTY WebTTY via bundled node-pty (pipes fallback), desktop-compatible; 57 A2A tests (core 22 / adapter 10 / panel 13 / CLI 12). Remaining: backpressure/message fragmentation, real three-end Tailscale drill + Slave→Master 19400 ACL.
- **v1.6 (core shipped; Guide / Reviewer)**: two expert roles integrated from the former external B-Audit flow — **Guide** (Master-only; stronger model; direction / model / implementation routes; `direction|model|code`) and **Reviewer** (model/code only; A/B/C findings with evidence; paper hidden). Shared runner `audit-run.mjs --mode reviewer|guide`, configs `reviewer.json`/`guide.json`, reports `audit/`/`guidance/`, panel rooms, budget guards, persistent expert work items (`experts-state.json` + history/restart recovery), Guide→candidate task card, superagent-inspired explicit-request / one-work-item / report-only discipline; guide 9 + panel 7 + expert-state 8 tests and reviewer 16 regressions. Remaining: real expert-model calls; cost calibration is not an acceptance item.
- **v1.4 (shipped with v1.6.0)**: dependency-free vector memory search (CJK bigram + Latin/number TF-IDF, inverted index, cosine, local index cache under `MMCAS_HOME`); `word|vector|hybrid|semantic` modes; optional OpenAI-compatible embeddings with batch/timeout/model checks and hybrid fallback; optional sqlite-vec `vec0` backend with role/date metadata filtering and JSON fallback; in-panel shared-memory search (`/api/memory/search`); stale-entry stats; memory archive; 87-test regression.
- **v1.3 (shipped)**: full dsh 0.2.1 support for CLI and Desktop; merge-based profile configuration; one-click Desktop onboarding (`MMCAS-Desktop`, isolated `DSH_HOME`, panel 19398); standard preset sync (`time-context` / `tool-schedule`); reviewer config migration to `reviewer.json` with legacy `settings.yaml` / `.imported` compatibility; cold-session injection, target-session activity, audit report naming, credentials refs, and localized New Session fixes; full regression.
- **v1.2 (shipped)**: scheduler core hardening (auto-claim poller into the mainline, fix duplicate/stale dispatch, remove the hard WIP cap, regression tests); sessions & context (enable built-in compaction, per-task session lifecycle, context waterline warnings); cross-end messaging & governance (notices, stop commands, return cards, rework flow); independent audit instance (one-click third-party audits via a local bridge); sync infra (v0.2.1 rollout, migration self-check, watchdog); packaging & defaults.
- **Later (after v1.6)**: cross-tailnet federation / public relay, full RBAC / approval workflows, mobile read-only panel.
