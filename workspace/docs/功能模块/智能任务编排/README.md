---
title: 智能任务编排
type: module-spec
created: 2026-11-03
updated: 2026-11-06
status: draft
---

# 智能任务编排

模块 ID：`智能任务编排`（顶层模块，无子模块）。状态：draft，尚未评审进入基线。
需求台账见 [requirements.yaml](../requirements.yaml)，模块索引见 [功能模块 README](../README.md)。
工程规格见 [superagent.md](../../../code/docs/modules/superagent.md)。

本模块负责把 SuperAgent 的任务编排机制引入开发工作台：主控 Agent 理解目标，Ticket 管理任务，
Assignment 管理分配，Session 管理执行，Eval 管理验收，Policy/Mandate 管理边界。它是开发工作台的
伴生插件 `dsh-workbench-superagent`，项目、需求、方案、测试和证据仍以开发工作台为权威。

## 需求索引

| 需求 ID | 标题 | 风险 | 状态 | 覆盖用例 |
|---|---|---|---|---|
| DEV_WORKBENCH-SA-001 | SuperAgent 智能任务编排 | high | draft | 见下方功能用例索引 |

## 评审表

| 评审人 | 日期 | 结论 | 依据 | 遗留项 |
|---|---|---|---|---|
|  |  |  |  |  |

## 功能用例索引

本轮功能用例见 [功能用例.csv](功能用例.csv)。用例覆盖建单、执行、重试、Eval、权限、恢复和项目隔离；
正式执行仍由工程师在工作台手动发起，不在本文件另立一套运行记录。当前首期执行边界为单 Worker、阶段串行；Worker 槽位满时任务排队，消息投递与派发副作用进入持久队列并退避重试。实现细节以工程规格为准。

---

## DEV_WORKBENCH-SA-001 SuperAgent 智能任务编排

### 1. 背景与问题

开发工作台已有需求、方案、测试、证据和 Agent 执行记录，但任务形态仍是「一次性 Agent 对话」：
用户把目标交给 Agent，会话结束即结束，没有 Ticket 级生命周期、没有独立于会话的分配与执行记录，
也无法在失败后继续同一个业务任务。现有「开发任务」是只读派生视图，明确不建第二套状态机，不能
承担重试、多 Agent 协作和验收。

受影响的人：产品负责人（无法确认研发目标是否真正完成）、研发工程师（失败后只能重新开对话，
上下文和证据丢失）、测试工程师（无法把验收标准与执行证据对应）、项目负责人（看不到任务阻塞原因
和完整执行链路）。

不做会怎样：研发目标停留在聊天记录里，失败即重建任务，证据散落，验收只能靠 Agent 自述，
高风险操作没有宿主级边界。

### 2. 目标与非目标

目标：
- 提供统一任务入口：主控 Agent 对话、页面创建、Remote API；来源记录可追溯。
- Ticket 生命周期独立于 DSH Session；失败重试在同一 Ticket 下追加 Assignment/Session。
- Agent 作为执行资源注册与匹配，一个 Agent 可处理多个 Ticket。
- 复用宿主原生 Session、Agent 消息、工具 guard、权限预设和 storage domain，不自建运行时。
- Eval 按验收标准与证据判定，关键阶段由人确认；Policy/Mandate 由宿主机制强制执行。
- 页面可下钻 Ticket → Assignment → Session，查看报告、交付物、审批与事件。

非目标：
- 不做并行多 Agent 自组织、动态 Agent 生成、Agent Teams 编排。
- 不做定时任务、外部事件触发、跨工作区调度、工作流市场。
- 不自动合并、部署，不自动启动正式测试，不自动写回需求/方案台账；Git push/merge 必须逐次审批，不属于自动合并。
- 不做同步执行；首期 `mode` 固定异步。
- 不替代工作台的项目、需求、方案、测试与证据页面。

### 3. 用户与场景

| 角色 | 场景 |
|---|---|
| 产品负责人 | 提交研发目标，查看阶段与验收结论，确认关键阶段 |
| 研发工程师 | 在主控会话拆解任务，打开 Worker 会话接管执行，失败后重试 |
| 测试工程师 | 查看测试阶段证据，确认正式运行归档完整且有效通过 |
| 项目负责人 | 查看任务阻塞原因、待审批项与完整执行链路 |

触发条件：用户提交研发目标；页面创建任务；Remote API 提交任务。

主流程：选择工作台项目 → 打开主控会话 → 描述目标 → 主控建 Ticket → 选择 Agent → 创建
Assignment → 启动原生 Session → Worker 执行并汇报 → Eval → 人工决策 → 下一阶段或完成。

### 4. 行为规则

- **R1** 使用前必须显式选择工作台项目；未选择时不得创建、启动或派发 Ticket，不得使用默认项目。
- **R2** 主控 Agent 必须先判断目标是否需要建单；可直接回答的问题不创建 Ticket，需要执行的目标创建 Ticket 并记录来源。
- **R3** 每个 Ticket 必须有稳定 `ticket_id`、目标、项目、来源、验收标准和当前状态；状态变更按状态机执行。
- **R4** Ticket 与 Session 分离：Session 结束不改变 Ticket 的完成语义；Ticket 完成必须有 Eval 与人工决策。
- **R5** 同一 Ticket 同一时刻最多一个 active Assignment；失败重试追加 Assignment 或 Session，不新建业务 Ticket。
- **R6** Agent 必须来自注册表，按阶段、能力标签和权限匹配；主控 Agent 不可被分配为 Worker。
- **R7** Worker 必须在结束前调用汇报工具；未汇报、证据缺失或状态不符时，Eval 不得判 PASS。
- **R8** 高风险工具、命令、路径、网络与委派默认拒绝；需要审批的操作生成待审批项并阻塞 Ticket，批准后才授予有期限的 Mandate。
- **R9** 主控与 Worker 都不得启动工作台正式测试、写需求/方案台账或部署；Git 写操作只允许 Worker 在开发/交付阶段通过 `dsh_superagent_git` 执行，push/merge 必须先审批，shell Git 写命令仍硬拒绝。
- **R10** 宿主重启后未完成执行标记为中断，不自动重放；人工确认后才能重试。
- **R11** 重复 `request_id` 不产生重复副作用；并发更新检测版本冲突。
- **R12** 页面必须展示 Ticket 到 Session 的完整链路、Eval 结论、审批与事件；状态用中文标签。

### 5. 验收标准

| AC | 判据 | 验证层次 |
|---|---|---|
| DEV_WORKBENCH-SA-001-AC-001 | 选项目并提交研发目标后创建 1 个 Ticket，记录项目、来源、目标，状态 READY/CREATED | api + ui |
| DEV_WORKBENCH-SA-001-AC-002 | 简单问答不创建 Ticket，Ticket 总数不变 | api |
| DEV_WORKBENCH-SA-001-AC-003 | Session 失败重试后 ticket_id 不变，追加 Assignment/Session，旧 Session 可见 | api + ui |
| DEV_WORKBENCH-SA-001-AC-004 | 指定 Agent 时 Assignment 与执行预设一致；未指定时按能力匹配 | api |
| DEV_WORKBENCH-SA-001-AC-005 | 详情列出全部 Assignment 与 Session，可打开原生命名会话 | ui |
| DEV_WORKBENCH-SA-001-AC-006 | 失败/超时后 Ticket 为 BLOCKED 且记录原因，不判完成 | api |
| DEV_WORKBENCH-SA-001-AC-007 | ready 汇报保存 summary/evidence/deliverables/unresolved，页面与 report.json 一致 | api + ui |
| DEV_WORKBENCH-SA-001-AC-008 | AC 缺证据时 gate INCOMPLETE、Ticket BLOCKED，页面指出缺失 AC | api + ui |
| DEV_WORKBENCH-SA-001-AC-009 | 越权操作被 guard 拒绝并阻塞，批准一次后允许并记录 Mandate | api |
| DEV_WORKBENCH-SA-001-AC-010 | 详情五页展示完整链路，中文标签，可下钻 Session | ui |
| DEV_WORKBENCH-SA-001-AC-011 | test Profile 双插件加载，出现「智能任务」入口，原工作台可用 | ui + manual |
| DEV_WORKBENCH-SA-001-AC-012 | 未选项目拒绝创建；跨项目读取/派发被拒绝 | api |
| DEV_WORKBENCH-SA-001-AC-013 | 重复 request_id 不重复副作用；并发启动只创建一个 Assignment | api |
| DEV_WORKBENCH-SA-001-AC-014 | 重启后 Assignment INTERRUPTED、Ticket BLOCKED，不自动重放 | api + manual |
| DEV_WORKBENCH-SA-001-AC-015 | Worker 无法启动正式测试；Eval 只接受 archive_complete 且 effective_pass 的运行 | api + manual |
| DEV_WORKBENCH-SA-001-AC-016 | 工作台不可用时降级只读，不崩溃、不直接读文件兜底 | api + ui |

### 6. 边界与异常

- 空项目：不显示默认项目，创建按钮禁用并说明先选项目。
- 项目被移除或根目录变化：派发前拒绝，Ticket `BLOCKED`，不静默切到其他项目。
- 资产被删除：显示关联失效，历史 Ticket 仍可查看，不阻断已结束记录。
- Session 创建失败：Assignment 失败、Ticket `BLOCKED`，可重试。
- 审批过期/被撤销：Mandate 失效，Worker 收到通知，Ticket `BLOCKED`。
- 重复提交/双击：`request_id` 幂等，冲突返回当前状态。
- Agent 不汇报：空闲检测后判缺汇报，Ticket `BLOCKED`，不判完成。
- 工作台不可用：只读降级，不读 YAML/CSV 兜底，不伪造项目。
- 宿主重启：执行中断可见，不自动恢复授权或重放。
- 存储冲突：返回 `conflict/revision`，页面刷新后重试。

### 7. 非功能

- 安全：所有高风险操作由宿主 guard、sandbox 与权限预设强制执行，不依赖提示词；授权绑定项目、Ticket 版本与 Policy 版本。
- 可用性：单个 Worker 默认并发 1，超出排队；主控不占用 Worker 槽；审批等待不误判超时。
- 可恢复：账本持久化在 storage domain，文件仅作证据副本；重启后可恢复列表与状态，不自动执行。
- 性能：列表按项目/状态索引，事件每 Ticket 上限 1000 条；页面轮询只在可见时进行。
- 兼容：独立包，不修改工作台存储、导航和页面；Workbench 缺失时降级。
- 可观测：状态变更、权限拒绝、审批、重试、恢复均写入只追加事件流。

### 8. 依赖、风险与待确认

依赖：
- DSH 0.2.1-rc.5 的 `sessionController`、`workspaceRegistry`、`permissionPresets`、`tools.guard`、`sessionPersistence`、`storageDomain`。
- 开发工作台公开查询：`workspace`、`project`、`assets`、`history`、`task`。
- 工作台角色预设 `requirement-engineer`、`development-engineer`、`dev-workbench`。

风险：
- DSH 安装版与源码类型存在版本差，需在 test Profile 做 API 冒烟。
- `workspace-write` 在无人值守下是否触发原生审批需实测；若触发，必须记录限制并调整派发策略。
- guard 只能覆盖已知工具与命令入口，无法覆盖任意二进制；正式测试验收以工作台 `TaskView` 证据为准。
- Agent 可能不调用汇报工具，Eval 与空闲检测需兜底。
- 事件量随任务增长，需要上限与滚动截断。

待确认：
- 首期是否需要在工作台需求/方案页提供“创建智能任务”按钮（当前放 P2）。
- Worker 无人值守时的原生审批策略由谁配置、是否需要独立权限预设。
- 产品文档在产品实现完成后由哪个角色归档。
