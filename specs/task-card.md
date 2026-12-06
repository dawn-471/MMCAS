# 任务卡格式规范 v5

任务卡是 MMCAS 协同的指挥面。一卡一文件，放在比赛工作区仓 `tasks/` 目录，git 同步。

> 版本历史：v1 骨架 / v2 三状态简化 / v3 DAG 偏序调度（依赖门控+原子认领）/ v3.1 端点权限 / v4 实战修订（打回机制强化、回程卡受限通道、WIP 硬限制移除）/ **v5 角色平权与 captain**（`team.json`、角色前缀卡号、`createdBy`、任意角色建卡、队长可配置）。

## 文件与命名

- 路径：`tasks/T-XXX.md`。
- **equal 模式**（`team.json.permissions.mode=equal`）：新卡号按创建者角色前缀：
  - `T-M001`（modeler 创建）、`T-C001`（coder）、`T-W001`（writer）；各前缀独立递增。
- **legacy 模式**（无 `team.json` 或 `mode=legacy`）：沿用 `T-001` 全局递增。
- 旧 `T-001` 在两种模式下都合法；解析、排序、deps 同时接受两种格式。
- 正式卡与回程/问题卡都由创建者分配卡号；角色前缀从根上避免三端同时建卡撞号。

## Frontmatter

```yaml
---
id: T-C001
title: 建立问题一的需求预测模型
status: todo          # todo | doing | done
spec: v5              # 可选：卡规范版本；缺失按 v4 兼容
owner: coder          # 执行者角色：modeler | coder | writer
createdBy: modeler    # 创建者角色（v5；旧卡缺失时按 owner 推断）
priority: P0          # P0（关键路径，先做）| P1 | P2（可延后）
created: 2026-11-14
updated: 2026-11-14
deps: [T-M002]        # 依赖的任务 id 列表（可为空；支持新旧卡号）
origin: coder         # 可选：回程/问题卡来源角色（正式卡不写）
rework: 1             # 可选：打回次数（出现打回后由工具维护）
---
```

## 团队配置与权限（v5）

工作区根 `team.json`（git 同步）：

```json
{
  "version": 1,
  "repo": "git@github.com:org/mmcas-workspace.git",
  "tailscale": { "enabled": true },
  "captain": "coder",
  "deputy": "writer",
  "permissions": { "mode": "equal" },
  "experts": { "host": "coder", "mode": "observe" }
}
```

- `captain` 可为任意角色；只负责裁决、专家预算/模式确认和冲突兜底，不是日常工作的门禁。
- `deputy` 可选；captain 离线时接管裁决通知。
- 缺失 `team.json` = legacy：captain=modeler、modeler-only 建卡/远程控制、专家关闭。
- `team.json` 存在但非法 ⇒ 工具与面板显式报错，不静默降级、不放开建卡。

**能力矩阵**

| 能力 | Modeler | Coder | Writer | Captain |
|---|---|---|---|---|
| 建正式卡 / 指派任意 owner | equal 全员；legacy 仅 modeler | 同左 | 同左 | 是 |
| 改卡状态 | owner | owner | owner | 可兜底 |
| 回程/问题卡 | equal 全员；legacy coder/writer | 同左 | 同左 | 是 |
| 跨端派发 | equal 全员；legacy modeler | 同左 | 同左 | 是 |
| 远程控制 / 终端 | equal 全员；legacy modeler | 同左 | 同左 | 是 |
| 发起 Guide/Reviewer | equal 全员；legacy modeler | 同左 | 同左 | 是 |
| 专家预算/模式审批 | — | — | — | 是 |
| 裁决 / 平票 | — | — | — | 是 |

> 平权 = 能力可用，不等于绕过单写者：卡状态仍由 owner（或 captain 兜底）写；报告仍由 owner 追加；任意角色可提问/回答/建新卡。

## 状态机（v5 不变）

```
todo ──开始──> doing ──完成──> done
  ^              │              │
  │   退回 ──────┘              │
  │                             │
  └───────── 打回（需原因）─────┘
```

合法迁移（其余一律拒绝）：

| 从 | 到 | 说明 |
|---|---|---|
| todo | doing | 执行者认领开始（依赖门控：所有 deps 必须 done） |
| doing | done | 产出物提交并自检通过 |
| doing | todo | 退回待办（重新排队） |
| done | todo | **打回**（发现新问题/需求变更/结果不达标；**reason 必填**） |

- 删除状态：blocked、review。阻塞/审批需求由人类直接在卡片正文批注，不走状态。
- **进行中谁在执行** = owner 字段（面板以 W/C/M 头像显示）。
- 打回与退回的区别：**打回** = 对已完成成果的推翻重做（触发续做通知 + 追溯计数）；**退回** = 执行中途重新排队（轻量）。

## 调度规则 v5

### 依赖门控（不变）

1. 卡从 todo → doing 前，**所有 deps 必须 status=done**；护栏拒绝未满足的迁移并提示等待项。
2. deps 表达“产出物依赖”：论文卡依赖编程卡；编程卡可依赖建模卡的符号/数据约定。
3. 依赖未满足的卡留在 todo 列，面板显示「⏳ 等待 T-XXX」，不渲染“开始”按钮。
4. 打回一张卡时，若其下游卡已开始/完成，护栏**提示受影响的卡**（级联提醒，不自动级联）。

### 接取规则（v5）

1. **owner 匹配**：agent 只接 owner 为自己角色的卡。
2. **顺序**：同角色多卡就绪时，先 priority 高的；同优先级先接“被他人 deps 引用”的卡（关键路径优先）。
3. **WIP 软约束**：`wipLimit` 默认 **0 = 不限制**（可配正整数；面板配置项 `wipLimit` / 环境变量 `MMCAS_WIP_LIMIT`）。
4. **原子认领**：todo→doing 的迁移即认领（git 单写者 + 状态机护栏保证不双接）。
5. **跨角色派发**：把手上的卡转给其他 owner 时，更新 `owner` 并通知对方；不直接注入对方会话（A2A `task-handoff` 或 notices）。
6. **权限**：改卡状态仅 owner 或 captain；其他角色需要变更时走问题卡/通知，不直接改他人卡。

### 发布纪律（v5）

1. equal 模式下任何角色都可发布正式卡；legacy 模式下仅 modeler。
2. 发布粒度 = 独立可交付单元（一个子问题一张卡；一题多方法时按方法拆卡）。
3. 发布时必填 owner、priority、deps；在卡正文写明**验收标准**（什么算完成）。
4. 发布后确认：卡出现在 todo 列、deps 指向正确、下游已开始或等待中。
5. 任务变更：改卡正文 + 批注区说明；涉及依赖/优先级调整时同步相关卡。

### 打回机制（v5 不变）

- **触发纪律**：对已完成任务的需求变更、追加要求、结果不达标 ⇒ **必须打回**，禁止默默改；打回即时生效。
- 操作：`update tasks <id> todo --reason <原因>`——护栏强制 reason 非空；工具自动：
  1. status → todo，updated 刷新；
  2. reason 写入批注区（`- <日期> 打回：<原因>`）；
  3. frontmatter `rework` 计数 +1；
  4. 发出续做通知：原会话存在 ⇒ 注入原会话续做；已删/不存在 ⇒ 新建会话兜底。
- 面板按钮文案：“打回（需填原因）”。
- 人类（owner 或 captain）拥有同样的打回通道。

### 回程/问题卡（v5）

- 目的：任何角色把需要裁决/上报/资源的问题回传给 captain，不再依赖“正文里写、人类手动转达”。
- `create tasks "<标题>" --from <role> [--owner <role>] [--desc <说明>] [--evidence <证据>]`：
  - `origin` = 提问角色；`createdBy` = 提问角色；
  - `owner` 默认 captain（legacy 固定 modeler），equal 可显式指定任意角色；
  - `priority` 固定 P1、deps 为空；同通道传入 `--priority/--deps` 一律拒绝；
  - 正文含「问题描述」与「证据引用」区段。
- 处置：captain 面板“收件箱”过滤（`origin` 非空且 status=todo）→ 一键转正式卡或回复批注后置 done。
- legacy 下仍只允许 coder/writer 发回程卡；equal 下全员可发。

### 异常处理

- 卡死：执行者失败/停滞时在卡上写进度记录；captain 终审兜底，必要时 owner 改派。
- 插队：captain 调整 priority（`taskcard.mjs edit <id> --priority <P0-P2>` 或面板编辑）并在批注说明。
- 裁决：captain 离线时推 deputy；再离线则广播并标记“待裁决”，不阻塞其他工作。

## 正文约定

```markdown
## 目标
一句话说清要交付什么。

## 产出物
- [ ] workspace/code/xxx.py
- [ ] workspace/figures/xxx.png

## 进度记录
- 2026-11-14 20:34 [coder|waiting] 问题：缺失值如何处理？证据：code/clean.py:42
- 2026-11-14 20:51 [modeler|answer] 用中位数填补，并在论文写明假设。

## 批注
（任意成员的意见，不改他人卡片状态；打回原因也记在这里）
```

- v1.7 起“进度记录”使用结构化报告行（六态 + 单一 Attention）；未采用结构化格式的旧文本继续可读，解析失败降级，不阻塞。

## 结构化报告与 Attention（v1.7 M1）

- 报告行追加在“进度记录”区末尾；格式：
  `- YYYY-MM-DD HH:MM [<role>|<state>] <正文>`。
- 六态：`progress / waiting / ready / blocked / failed / dropped`；回答用 `answer`。
- `waiting` 必须带 `--question <一个具体问题>`；一张卡同时最多一个未回答 Attention。
- 回答：任意人类角色可 `--state answer --note <回答>`；回答行关闭当前 Attention。
- 派生阶段（只读，不写回卡面）：`done / delivery-failed / awaiting-answer / blocked / failed / ready-unflipped / stalled / working / waiting-deps / queued / idle / unknown`；优先级见 `packages/core/taskcard/stage.mjs`。
- 旧自由文本不匹配报告正则时忽略；阶段按状态/deps 兜底，不阻塞。

## 单写者纪律（v5）

- owner 角色的 agent/人类管理卡片 status 与正文；captain 可兜底改任意卡。
- 其他人意见写“批注”区；不得直接改他人卡状态。
- 冲突处理靠 git 保底：并发编辑产生的冲突文件由人类裁决。
- 报告行 append-only；禁止把高频状态写进 frontmatter。

## 操作接口（agent 与人类的增删改查通道）

任务卡本体是 `tasks/*.md` 文件（git 同步），三种操作通道共享同一状态机护栏：

> 路径约定：下表 `{CORE}` 是各端包内 core 目录的实际路径——队友端 `<包根>/pkg/core`，开发机 `packages/core`。

| 操作 | Agent 通道 | 人类通道 |
|---|---|---|
| 增-正式卡 | `node {CORE}/taskcard/taskcard.mjs create tasks <标题> --owner <role> --priority <P0-P2> [--deps <ids>] --desc <说明> --as <role>` | 面板“新建任务”（equal 全员；legacy 仅 modeler） |
| 增-回程卡 | `taskcard.mjs create tasks <标题> --from <role> [--owner <role>] --desc <说明> --as <role>` | 面板“提交问题卡” |
| 查 | `taskcard.mjs list tasks` 或直接读 `tasks/*.md` | 面板看板 / 直接看文件 |
| 改-状态 | **仅** `taskcard.mjs update tasks <id> <todo\|doing\|done> [--reason <原因>] --as <role>`（owner 或 captain） | 面板状态按钮（同护栏） |
| 改-正文 | 直接编辑卡文件，或 `taskcard.mjs edit tasks <id> --title/--owner/--priority/--deps/--desc --as <role>` | 面板详情“编辑”（owner/captain） |
| 报告 | `taskcard.mjs report tasks <id> --as <role> --state <progress\|waiting\|ready\|blocked\|failed\|dropped\|answer> [--question <问题>] [--evidence <证据>] [--note <说明>]` | 面板“回答/报告”按钮（v1.7 M1） |
| 删 | `taskcard.mjs delete tasks <id> [--force] --as <role>`（owner/captain；被依赖时拒绝） | 面板删除按钮（同护栏） |

纪律：

- **状态迁移必须走 update 命令或面板**——直接改文件会绕过依赖门控与打回纪律。
- `--as` 缺省时读 `MMCAS_ROLE`；legacy 下缺省按 modeler 兼容旧调用，但 agent 应显式传 `--as`。
- `--as` 与 owner/captain 不匹配时拒绝；captain 可兜底。
- 校验命令：`taskcard.mjs validate tasks`（CI/交接前跑一遍）。

### 端点权限

- 建正式卡：equal 全员；legacy 仅 modeler（或 captain）。
- 改/删卡：owner 或 captain；API 403 拒绝，UI 同步隐藏按钮（前端隐藏只是第一层）。
- 改 owner：仅 captain。
- 删除被依赖的卡会被拒绝（显式 `--force` / `force:true` 可强制），防止 DAG 死锁。
- 回程卡：equal 全员；legacy 仅 coder/writer。

## 迁移与兼容

| 对象 | 规则 |
|---|---|
| 无 `team.json` | legacy 行为；captain=modeler；旧 `T-001` 与新 `T-C001` 都可读 |
| 旧 `T-001` | 继续合法；deps、面板、poller、notices scope 同时接受两种格式 |
| 旧卡缺 `createdBy` | 按 `owner` 推断；不阻塞读写 |
| `team.json` 非法 | 工具/面板拒绝写操作并显式报错；不静默降级 |
| 从 legacy 切 equal | 新卡用角色前缀；旧卡保留；无需迁移文件 |
| 从 equal 切 legacy | 新卡回到全局递增；已有前缀卡保留可读 |
