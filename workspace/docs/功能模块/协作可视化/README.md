---
title: 协作可视化
type: module-spec
created: 2026-11-16
updated: 2026-11-16
status: draft
---

# 协作可视化

模块 ID `协作可视化`，状态 draft。本文件是需求的人读正文（八段），机器台账见 [requirements.yaml](../requirements.yaml)，模块索引见 [功能模块 README](../README.md)，当前产品行为见 [产品文档](产品文档.md)。

2026-11-16 审核修订：按 [审核意见](../../reports/需求审核-协作可视化-2026-11-16.md) 修正 B1/B2 两处枚举与投影失实、M1~M4 四处口径问题；口径决策（Ticket 级验收覆盖、驾驶舱同周期拉取任务快照、客户端 role 展示推导、未来/过去阶段区分）由 dev-workbench 修订、用户指示「修订后开始开发」确认。草稿原件留存 `tmp/ui-design/artifacts/需求草稿-协作可视化.md`。

## 一、模块定位

协作可视化回答「人在任意一屏能不能判断 Agent 将做什么、正在做什么、已经做了什么」：SuperAgent 看板中栏的九个区块、驾驶舱的待决与正在跑两块、以及跨页面的常驻提示条，共同构成人对 Agent 工作的唯一观察面。本模块只管这三处的信息组织与可观测性，不管 Ticket 状态机怎么流转、不管 Worker 怎么调度、不管业务资产怎么落盘。

## 二、目标用户与主流程

角色：项目 owner（判断要不要介入）、执行工程师（确认 Agent 正在改哪一部分）、验收人（确认上一轮产出与结论）、测试工程师（确认用例与缺陷的待办来源）。

主流程：`打开驾驶舱 → 看见等我决定 → 点去处理落到看板 → 读叙事条三时态 → 展开取证视图 → 给出验收或补充上下文`。三个断点需要本模块补齐：驾驶舱的待决来源不含 Ticket、看板中栏没有三时态的单一凝视点、取证视图里最需要人注意的审批事件筛不出来。

## 三、子模块

| 子模块 | 职责 | 关键产物 |
|---|---|---|
| 叙事条 | 在看板中栏顶部用三行回答将做、在做、已做 | `TaskWorkflow` 上的纯投影，无新增接口 |
| 意图轨道 | 把计划步骤内嵌进阶段轨道，让未来阶段可见 | `PlanStep` 的拓扑序投影与依赖点亮 |
| 阶段交付卡 | 把已完成阶段的产出与审核结论聚合成一张卡 | 阶段节点 `artifacts`/`metrics`/`attempts` 与审核记录聚合 |
| 待决汇聚 | 跨页面合并 Ticket 与资产的待决事项并提示超时 | 驾驶舱待办来源扩展与常驻提示条 |
| 事件可辨 | 让审批事件在事件流里可筛、可辨色 | 事件类型扩展、筛选枚举与状态色映射 |
| 泳道时间轴 | 让协作泳道的横轴表达时间而不是序号，并在触屏可读 | 泳道定位口径与点内容展开方式 |

## 四、非目标

- 不做按 seq 回放整个编队视图的时间机器：需要稳定的账本快照投影，本期不立项。
- 不做管理者视角与工程师视角的双密度切换：需要先有叙事条作为共享底座。
- 不改 Ticket 状态机、不改 `nextAction` 语义、不改宿主 2 秒轮询这一取数方式。
- 不为 Agent 动作新增「为什么」展开（当时的 `instruction` 与 `context`）：留作待确认项。
- 不新增后端接口与持久化数据：全部为已加载快照的客户端投影。

## 五、需求索引

| 需求 ID | 标题 | 状态 |
|---|---|---|
| DEV_WORKBENCH-REQ-003 | 任务三时态叙事条 | draft |
| DEV_WORKBENCH-REQ-004 | 计划前瞻可见与阶段意图轨道 | draft |
| DEV_WORKBENCH-REQ-005 | 阶段交付卡 | draft |
| DEV_WORKBENCH-REQ-006 | 待决事项跨页汇聚与超时提示 | draft |
| DEV_WORKBENCH-REQ-007 | 审批事件在事件流中可筛可辨 | draft |
| DEV_WORKBENCH-REQ-008 | 协作泳道时间轴定位与触屏可读 | draft（已废弃 2026-11-17，待人工推进） |

## DEV_WORKBENCH-REQ-003 任务三时态叙事条

### 1. 背景与问题

SuperAgent 看板中栏自上而下排列九个区块：任务头、阶段轨道、摘要条、Agent 协作图、任务动作、成员卡、协作任务、上下文条、通讯记录。回答「这个任务将做什么、正在做什么、已经做了什么」要分别读三处：`labels.ts` 的 `statusPhrase` 在任务头给出当前状态句，`nextAction` 的按钮与 `advanceHint` 在任务动作区给出下一步，产出与验收结论要点开「完整记录」进 `TicketModal.tsx` 才看得到。三时态被空间分离，任务头辅助信息行多项并列、视觉权重相同，注意力没有优先级。

### 2. 目标与非目标

目标是在看板中栏顶部提供一个常驻叙事条，用三行分别回答将做、在做、已做，每行可点进对应取证视图。将做取 `ticket.plan` 中 `status` 为 `PENDING` 的前三步并附 `agentId` 与 `role`；在做取 `currentActorLabel`、`lastEvent.message` 与一个每秒走字的已耗时；已做取最近一个 `PASSED` 阶段名、Ticket 级验收覆盖与 Ticket 级决策结论。非目标：不新增后端接口，不改 `nextAction` 语义，不替换现有九个区块，不引入新的持久化数据。

### 3. 用户与场景

角色：项目 owner 判断任务是否需要介入，执行工程师确认 Agent 正在改哪一部分，验收人确认上一轮产出与结论。场景一：打开看板，视线落在中栏第一屏，三行读完即可决定等待、补充上下文还是验收。场景二：点已做行落到该阶段的交付明细。场景三：在做行的已耗时每秒递增，据此判断是否停滞。

### 4. 行为规则

叙事条固定三行，顺序为将做、在做、已做，行标签逐字为「将做」「在做」「已做」。将做行取 `ticket.plan` 中 `status` 为 `PENDING` 的步骤，按 `dependsOn` 拓扑序取前三条，每条渲染为「步骤标题（执行角色 · Agent 名）」，条目之间用「→」连接；`plan` 为空数组时整行渲染「主控尚未排出计划」。在做行的已耗时基于阶段节点 `metrics.durationMs` 与本地时钟每秒递增并取整到秒；状态文案变更后至少停留 800 毫秒才允许被下一次文案替换。已做行取 `ticket.stages` 中最近一个 `status` 为 `PASSED` 的阶段名，覆盖比取 `ticket.acceptance` 中 `status` 为 `met` 的条数与总条数之比，结论取 `ticket.latestDecision` 的词表文案；验收覆盖与决策均为 Ticket 级口径，行内显式标注「Ticket 级」，不归属到单个阶段；不存在 `PASSED` 阶段时整行渲染「尚无已完成阶段」。三行均为可点区域，点击后分别落到完整计划、执行会话与阶段交付明细。

### 5. 验收标准

- DEV_WORKBENCH-REQ-003-AC-001：给定一个 `plan` 含五条步骤、其中两条 `status` 为 `PASSED`、三条为 `PENDING` 的 Ticket，当打开看板中栏时，则叙事条将做行按拓扑序显示三条 `PENDING` 步骤的标题与执行角色。
- DEV_WORKBENCH-REQ-003-AC-002：给定一个 `plan` 为空数组的 Ticket，当打开看板中栏时，则将做行显示「主控尚未排出计划」且步骤条目数为 0。
- DEV_WORKBENCH-REQ-003-AC-003：给定一个 `stages` 中不存在 `PASSED` 阶段的 Ticket，当打开看板时，则已做行显示「尚无已完成阶段」。
- DEV_WORKBENCH-REQ-003-AC-004：给定在做行的状态文案在 400 毫秒内连续变化两次，当渲染时，则第一条文案显示满 800 毫秒后才被替换。
- DEV_WORKBENCH-REQ-003-AC-005：给定存在 `PASSED` 阶段且 Ticket 级 `acceptance` 有五条、其中 `met` 三条，当打开看板时，则已做行显示最近 `PASSED` 阶段名、覆盖比「3/5」与 Ticket 级决策结论，并显式标注覆盖为 Ticket 级口径。

### 6. 边界与异常

`plan` 中存在 `dependsOn` 指向不存在步骤 ID 时，该步骤按拓扑序末尾处理，不整行失败。`metrics.durationMs` 缺失或为 0 时已耗时显示「—」且不走字。`lastEvent` 缺失时在做行只显示 `currentActorLabel` 与已耗时，不显示占位文本。`acceptance` 为空数组时已做行的覆盖比显示「0/0」，不显示百分比。宿主在 2 秒轮询间隔内未返回新快照时，走字的已耗时继续按本地时钟递增且不回退。叙事条任一行的取数抛错时该行降级为「暂不可用」，其余两行照常渲染。

### 7. 非功能

叙事条渲染不额外发起网络请求，全部取自已加载的 `TaskWorkflow`（含其 `ticket` 与 `nodes`）。走字定时器为单个 1 秒间隔，页面不可见时暂停。三行取数的时间复杂度为 O(plan + stages + acceptance)，200 条步骤的计划在 16 毫秒内完成投影。减少动态效果模式（`prefers-reduced-motion: reduce`）下走字仍以文本更新呈现，不加动画。

### 8. 依赖、风险与待确认

依赖 `TaskWorkflow` 的 `ticket.plan`、`ticket.stages`、`ticket.acceptance`、`ticket.latestDecision`、`nodes[].artifacts`、`nodes[].metrics`、顶层 `lastEvent` 字段稳定；依赖宿主 2 秒轮询作为快照来源，宿主不转发插件事件这一约束不变。口径决策（2026-11-16 审核修订）：验收覆盖与决策为 Ticket 级，阶段级归属需要后端扩展，本期不做。风险一：`plan` 由主控生成，步骤标题长度不受控，前三条拼接后可能超出一行宽度，需要确定截断口径。风险二：800 毫秒节流与 2 秒轮询叠加会让文案滞后一拍。待确认项见产品文档第 12 章 Q-01、Q-02，责任人：项目 owner。

## DEV_WORKBENCH-REQ-004 计划前瞻可见与阶段意图轨道

### 1. 背景与问题

`api.ts` 的 `PlanStep` 含 `id`、`title`、`stage`、`agentId`、`instruction`、`role`、`reviewTarget`、`status`、`dependsOn` 九个字段，是主控排出的完整意图声明。它唯一的渲染点是 `TicketModal.tsx` 的 `PlanSteps`，位置在「完整记录」按钮之后，并且该函数先按 `step.stage === ticket.stage` 过滤，只在过滤结果为空时才回落到全量。结果是未来阶段的步骤被过滤掉，用户在任何界面都读不到「接下来还有哪些步骤、分别由谁执行、谁审核」。阶段轨道的六个格子只表达位置，不表达每个阶段内部要发生什么。

### 2. 目标与非目标

目标是让计划在主视图可见：阶段轨道的每个格子内嵌该阶段的计划步骤，未来阶段的步骤以未开始态显示而不被过滤；`PlanSteps` 不再按当前阶段裁剪。步骤的 `role` 用形状区分，`status` 用填充区分，`dependsOn` 用格内连线表达，未满足依赖的步骤显示阻塞态。非目标：不改 `PlanStep` 数据结构，不允许在轨道上编辑计划，不做跨 Ticket 的计划合并视图，不改 host 的计划归一化逻辑。

### 3. 用户与场景

角色：项目 owner 在启动前确认主控排出的路径是否符合预期，验收人确认审核步骤是否排在执行步骤之后，执行工程师确认自己这一步的前置是否已满足。场景一：Ticket 停在 `requirements` 阶段，用户展开阶段轨道，看到 `design`、`development`、`testing`、`delivery` 四个阶段的步骤以未开始态排列。场景二：某步骤的 `dependsOn` 指向的步骤为 `FAILED`，该步骤显示阻塞态。场景三：点击步骤展开 `instruction` 原文。

### 4. 行为规则

阶段轨道的每个阶段格内渲染该阶段的全部 `PlanStep`，按 `dependsOn` 拓扑序排列。`role` 用四种形状区分：`execute` 圆形、`review` 菱形、`test` 三角形、`deliver` 方形，形状含义与 `labels.ts` 的 `PLAN_ROLE_LABEL` 一致。`status` 用填充区分：`PASSED` 实心、`RUNNING` 呼吸态、`PENDING` 空心、`FAILED` 与 `CANCELLED` 用坏色、`SKIPPED` 半透明。`dependsOn` 未全部 `PASSED` 的步骤加阻塞标记。`PlanSteps` 移除按 `ticket.stage` 的过滤；未来阶段（阶段序在当前阶段之后）的步骤以未开始态渲染，过去阶段的步骤保留真实 `status` 填充；非当前阶段步骤不响应点击展开以外的动作。点击步骤展开 `instruction` 与 `reviewTarget`，再次点击收起。`role` 缺失时客户端按 `stage` 做展示推导：`testing` 阶段推 `test`、`delivery` 阶段推 `deliver`、其余推 `execute`；该推导仅用于渲染，不回写数据，且与 host 缺省（`normalizePlan` 一律 `execute`）不同，界面不声称两者一致。

### 5. 验收标准

- DEV_WORKBENCH-REQ-004-AC-001：给定一个六阶段 Ticket 当前 `stage` 为 `requirements`、`plan` 含 12 条步骤分布于四个阶段，当展开阶段轨道时，则 12 条步骤全部可见，其中未来阶段的步骤为未开始态、过去阶段已 `PASSED` 的步骤保留实心填充。
- DEV_WORKBENCH-REQ-004-AC-002：给定一条步骤的 `dependsOn` 含一个 `status` 为 `FAILED` 的前置步骤，当渲染轨道时，则该步骤带阻塞标记。
- DEV_WORKBENCH-REQ-004-AC-003：给定一条 `role` 为 `review` 的步骤，当渲染时，则其形状为菱形且与 `role` 为 `execute` 的圆形步骤可区分。
- DEV_WORKBENCH-REQ-004-AC-004：给定 `plan` 为空数组，当展开阶段轨道时，则六个阶段格显示「本阶段无计划步骤」且不报错。

### 6. 边界与异常

`dependsOn` 含环时按出现顺序渲染并在环上第一条步骤标注依赖异常，不做无限递归。`status` 为未识别值时按 `PENDING` 渲染并保留原值到 `title` 属性。`reviewTarget` 缺失时按 `requirements` 阶段推 `requirement`、其余推 `code`，与 host 的 `activeReviewTarget` 口径一致。单阶段步骤数超过 12 条时分页显示，每页 12 条。

### 7. 非功能

轨道渲染不额外发起网络请求。12 条步骤乘以 6 个阶段的满配轨道在 16 毫秒内完成布局。呼吸态动画在 `prefers-reduced-motion: reduce` 下退化为静态填充色。步骤形状除颜色外必须有形状差异，色觉障碍用户可区分四种 `role`。

### 8. 依赖、风险与待确认

依赖 `PlanStep` 的 `dependsOn` 由主控如实填写；主控不写依赖时轨道退化为线性排列，阻塞标记永远不出现。依赖 `PLAN_ROLE_LABEL` 与 `REVIEW_TARGET_LABEL` 两份词表与 host 枚举同步。口径决策（2026-11-16 审核修订）：role 展示推导为客户端行为，host 缺省仍是一律 `execute`，两者差异已在行为规则写明。风险：阶段格内嵌步骤会让轨道高度增长约三倍，窄面板下需要横向滚动或折叠。待确认项见产品文档第 12 章 Q-03，责任人：项目 owner。

## DEV_WORKBENCH-REQ-005 阶段交付卡

### 1. 背景与问题

「已经做了什么」当前只有两种形态：`PulseEvents.tsx` 的事件流水（`#seq` 加时间加类型加文本，上限 200 条）与 `TicketModal.tsx` 里的分散字段。阶段节点的 `artifacts`、`metrics`、`attempts`，Ticket 级的 `acceptance`、`latestDecision`，以及审核记录的 `coverage` 都已存在，但主视图没有任何一处把它们聚合成「这一阶段交付了什么」。用户要回答上一轮产出与结论，必须点开完整记录并在模态内翻找。

### 2. 目标与非目标

目标是为每个 `status` 为 `PASSED` 的阶段生成一张交付卡，聚合执行者与审核者、耗时、轮次、消息数与工具调用数、产出条目、Ticket 级验收覆盖三态计数、该阶段最近审核结论。卡片默认折叠为一行，展开显示全部字段，产出条目可直接点开对应资产。非目标：不做跨阶段的成果对比，不做交付卡的历史版本，不改 `review.coverage` 的三态口径，不把 Ticket 级验收覆盖伪造成阶段级归属。

### 3. 用户与场景

角色：验收人核对上一阶段产出与验收标准，项目 owner 判断返工次数是否异常，测试工程师从交付卡跳到用例资产。场景一：`requirements` 阶段 `PASSED` 后，交付卡显示产出两条、Ticket 级验收覆盖 3/5、该阶段审核结论为需修复及原因。场景二：点产出条目落到需求详情页。场景三：卡片折叠为一行后仍显示阶段名、覆盖比与结论。

### 4. 行为规则

每个 `PASSED` 阶段一张卡，按阶段顺序排列。卡头显示阶段名、执行者 `agentName` 与 `role`、审核者、`durationMs` 格式化值、`attempt` 轮次、`metrics.messages` 与 `metrics.toolCalls`，执行者与审核者取该阶段节点 `attempts`。卡身显示阶段节点 `artifacts` 条目（可点，落到对应资产详情）、该阶段最近一条审核记录的结论与摘要原文（结论取 `ReviewResult`，`NEEDS_FIX` 显示「需修复」）、汇总审核存在时显示其 `coverage` 的 `covered` 计数与总数之比。验收覆盖取 `ticket.acceptance` 的三态计数（`met`/`unmet`/`pending`），为 Ticket 级口径，卡内显式标注「Ticket 级」，不归属到单个阶段。折叠态为一行，含阶段名、Ticket 级覆盖比、该阶段最近审核结论三项。展开与折叠状态在看板内保持，切换 Ticket 后重置。

### 5. 验收标准

- DEV_WORKBENCH-REQ-005-AC-001：给定一个含两个 `PASSED` 阶段的 Ticket，当打开看板时，则渲染两张交付卡且按阶段顺序排列。
- DEV_WORKBENCH-REQ-005-AC-002：给定 Ticket 级 `acceptance` 有五条、其中 `met` 三条、`unmet` 一条、`pending` 一条，当渲染交付卡时，则覆盖比显示「3/5」、三态计数分别为 3、1、1，且标注为 Ticket 级口径。
- DEV_WORKBENCH-REQ-005-AC-003：给定一个阶段最近一条审核结论为 `NEEDS_FIX`，当渲染交付卡时，则卡头结论显示「需修复」并展开显示摘要原文。
- DEV_WORKBENCH-REQ-005-AC-004：给定折叠态的交付卡，当点击卡头时，则展开显示 `artifacts` 与 `acceptance` 全部条目。
- DEV_WORKBENCH-REQ-005-AC-005：给定 `acceptance` 为空数组，当渲染交付卡时，则覆盖比显示「0/0」且卡身给出「未填写验收标准」提示。

### 6. 边界与异常

`artifacts` 为空数组时卡身显示「本阶段无产出条目」，不隐藏卡身。该阶段无审核记录时结论显示「无审核结论」。汇总审核不存在时不显示 coverage 行，不用 Ticket 级覆盖冒充审核覆盖。`durationMs` 缺失时耗时显示「—」。阶段 `PASSED` 但 `attempts` 为空时执行者显示「未记录」。审核记录取自已加载的 `TicketDetailView.reviews`，不为此新增请求。

### 7. 非功能

交付卡取数不额外发起网络请求，全部取自已加载的 `TaskWorkflow` 与 `TicketDetailView`。单个 Ticket 六个阶段全部 `PASSED` 时六张卡的渲染在 32 毫秒内完成。折叠态一行高度不超过 32 像素。产出条目点击后的资产跳转复用现有资产详情路由，不新开窗口。

### 8. 依赖、风险与待确认

依赖 `artifacts` 的 `TicketLink` 能解析到资产详情路由；跨模块资产（需求、方案、用例、缺陷）的路由口径需与现有资产页一致。口径决策（2026-11-16 审核修订）：验收覆盖为 Ticket 级并显式标注；阶段结论取 `ReviewView.result`（含 `NEEDS_FIX`），不取 `TicketView.latestDecision`（其枚举为 `Decision`，无 `NEEDS_FIX`）。风险：`attempts` 含执行、审核、返工多行，卡头只显示两个角色会丢信息。待确认项见产品文档第 12 章 Q-04，责任人：项目 owner。

## DEV_WORKBENCH-REQ-006 待决事项跨页汇聚与超时提示

### 1. 背景与问题

`Cockpit.tsx` 的 `TODO_SECTION` 只映射 `feedback`、`defect`、`proposal`、`cases` 四种来源，不含 Ticket。`api.ts` 的 `WaitingOn` 有七个取值，其中 `start`、`approval`、`review`、`human` 四个表示在等人，`TaskWorkflow` 另有 `pendingApprovals` 计数。这两组信号只出现在 SuperAgent 看板的任务头辅助信息行里。结果是 Agent 完成阶段等待验收、或有多项待审批时，驾驶舱的「等我决定」不会列出，用户每天第一眼看的页面看不见最需要他的事。同时没有任何一处表达「这条决策已经等了多久」。

### 2. 目标与非目标

目标是把 Ticket 的待决信号并入驾驶舱「等我决定」，让「去处理」直接落到该 Ticket 的看板视图；在驾驶舱与跨页面常驻提示条上显示每条待决事项的已等待时长，超过阈值时标记为超时。非目标：不改 `WaitingOn` 枚举，不改审批与验收的权限口径，不做待决事项的批量处理，不做超时后的自动升级动作，不新增后端接口。

### 3. 用户与场景

角色：项目 owner 每天打开驾驶舱判断今天要处理什么，验收人从待决条目直接进入看板给出结论。场景一：一个 Ticket 的 `waitingOn` 为 `review`，驾驶舱「等我决定」列出它，点「去处理」切到对应项目并打开该 Ticket 的看板。场景二：一条待决已等待 30 小时，条目显示已等待时长并带超时标记。场景三：用户停在需求页时，常驻提示条显示待决计数，点击回到驾驶舱。

### 4. 行为规则

驾驶舱待办来源在现有四类之外增加 `ticket` 一类，纳入条件为 `waitingOn` 属于 `start`、`approval`、`review`、`human` 四值之一，或 `pendingApprovals` 大于 0。`waitingOn` 为 `worker`、`queue`、`none` 的 Ticket 不纳入。纳入条目显示 Ticket 标题、项目名、`WAITING_ON_LABEL` 文案、`pendingApprovals` 计数与已等待时长。数据通道：驾驶舱每次刷新时同步拉取一次任务快照（superagent 的 workflow 查询），与驾驶舱汇总同周期；常驻提示条读同一份快照，不单独轮询。已等待时长按当前时间减 `updatedAt` 计算（近似口径：任何更新都会重置计时，界面标注「按最近更新时间」），取整到分钟；超过 24 小时加超时标记，标记文案含已等待小时数。「去处理」先切项目再打开该 Ticket 的看板视图；项目不可访问时禁用按钮并给出原因。常驻提示条在有任意待决事项时显示计数，点击落到驾驶舱。

### 5. 验收标准

- DEV_WORKBENCH-REQ-006-AC-001：给定一个 `waitingOn` 为 `review` 的 Ticket，当打开驾驶舱时，则「等我决定」列出该 Ticket 且来源标签为「任务」，点「去处理」后当前项目切到该 Ticket 所属项目并打开其看板视图。
- DEV_WORKBENCH-REQ-006-AC-002：给定一个 `waitingOn` 为 `worker` 的 Ticket，当打开驾驶舱时，则「等我决定」不包含该 Ticket。
- DEV_WORKBENCH-REQ-006-AC-003：给定一个 `updatedAt` 距当前时间 30 小时的待决 Ticket，当渲染条目时，则显示已等待「30 小时」（按最近更新时间计）并带超时标记。
- DEV_WORKBENCH-REQ-006-AC-004：给定一个所属项目已被移除的待决 Ticket，当渲染条目时，则「去处理」按钮为禁用态且给出项目不可访问的原因文案。

### 6. 边界与异常

同一 Ticket 同时满足 `waitingOn` 为 `review` 与 `pendingApprovals` 大于 0 时只生成一条待决，不重复计数。`updatedAt` 缺失或晚于当前时间时已等待时长显示「—」且不加超时标记。跨工作区的 Ticket 不纳入当前驾驶舱。任务快照拉取失败时待决区显示失败态与重试按钮，不静默显示 0 条。角色筛选为「交付」时 Ticket 类待决照常显示，不因现有四类来源为空而整区隐藏。超时阈值 24 小时为常量，集中定义一处。

### 7. 非功能

待决汇聚在驾驶舱刷新时同步拉取一次任务快照，与驾驶舱汇总同周期，不为每条 Ticket 单独请求。纳入判定在客户端对快照做过滤，200 个 Ticket 在 16 毫秒内完成。常驻提示条的计数随驾驶舱同一次刷新更新，不单独轮询。已等待时长每分钟重算一次，页面不可见时暂停。

### 8. 依赖、风险与待确认

依赖驾驶舱与 SuperAgent 看板共用同一份工作区上下文；两者工作区不一致时纳入判定会漏项。依赖 `WAITING_ON_LABEL` 词表与 host 的 `WaitingOn` 枚举同步。口径决策（2026-11-16 审核修订）：数据通道为驾驶舱同周期拉取任务快照；等待时长用 `updatedAt` 近似并显式标注，进入等待态的精确时刻需要后端字段，本期不做。风险一：Ticket 待决与资产待办混排后，用户可能分不清哪条来自 Agent、哪条来自台账，需要来源标签足够显眼。风险二：24 小时阈值对 P0 任务过长。待确认项见产品文档第 12 章 Q-05、Q-06，责任人：项目 owner。

## DEV_WORKBENCH-REQ-007 审批事件在事件流中可筛可辨

### 1. 背景与问题

`PulseEvents.tsx` 的文件头注释写明它把消息、汇报、委派、审批汇到同一条可筛选流，但 `fleetForest.ts` 的 `FleetEventKind` 只有 `message`、`report`、`delegation` 三值，`buildFleetEvents` 把审批行投影为 `delegation`、审核行投影为 `report`；`KIND_FILTERS` 只有全部、消息、汇报、委派四项，没有审批。行内状态色按 kind 判定，审批行随委派落到 active 色，与普通委派无差别。泳道点枚举 `FleetTimelineItem['kind']` 虽含 `approval`（`GLYPH` 定义「!」），但与事件流枚举是两套。结果是最需要人注意的事件类型既筛不出来，颜色也与普通委派无差别。

### 2. 目标与非目标

目标是让审批事件在事件流里可单独筛选、计数正确、颜色与普通消息及委派可区分。为此扩展 `FleetEventKind` 增加 `approval`，并把 `buildFleetEvents` 中审批行从 `delegation` 改归 `approval`。非目标：不改审批的业务流程，不在事件流里提供审批动作入口（审批仍在任务动作区完成），不改泳道点枚举。

### 3. 用户与场景

角色：验收人回看一个 Ticket 历史上出现过几次审批、分别是什么结论；项目 owner 排查任务卡住是否与审批有关。场景一：点「审批」筛选项，事件流只显示审批行。场景二：审批行的状态点为警示色，在全部视图里一眼可辨。场景三：筛选条上的计数与实际行数一致。

### 4. 行为规则

`FleetEventKind` 增加 `approval`；`buildFleetEvents` 把审批行投影为 `kind: 'approval'`，不再归入 `delegation`。`KIND_FILTERS` 在委派之后增加一项，标签为「审批」，键为 `approval`，计数等于当前事件流中 `kind` 为 `approval` 的行数。选中该筛选项后事件流只显示 `approval` 行，其余行不渲染。`approval` 行的状态色为 `warn`，与 `labels.ts` 的 `statusClass` 中 `WARN_STATUS` 的口径一致。计数为 0 时筛选项照常显示并置为不可选状态。事件流上限 200 条的口径不变，审批行与普通行共用同一上限。

### 5. 验收标准

- DEV_WORKBENCH-REQ-007-AC-001：给定一个事件流含 3 条 `approval` 行与 20 条其他行，当渲染筛选条时，则出现「审批 3」筛选项且计数为 3。
- DEV_WORKBENCH-REQ-007-AC-002：给定选中「审批」筛选项，当事件流渲染时，则只显示 3 条 `approval` 行且页脚显示「已筛选 3/23」。
- DEV_WORKBENCH-REQ-007-AC-003：给定一条 `approval` 行，当渲染状态点时，则其色类为 `warn` 而不是 `muted`。
- DEV_WORKBENCH-REQ-007-AC-004：给定一个不含任何 `approval` 行的事件流，当渲染筛选条时，则「审批」项计数为 0 且为不可选状态。

### 6. 边界与异常

事件流总数达到 200 条上限时，审批计数按已加载的行计算，页脚同时显示「记录上限 200 条」，不把截断后的计数当成全量。审批行改归 `approval` 后，「委派」筛选的计数相应减少，不含审批行。审批行同时命中聚焦筛选与类型筛选时取交集。审批行的 `actor` 与 `sessionId` 均缺失时展开区不渲染参与者段，不报错。搜索词与类型筛选同时生效时按与逻辑收窄。

### 7. 非功能

筛选项增加不改变事件流的取数成本，投影映射调整为一次遍历内的分支变更。计数在一次投影内完成，不额外遍历。警示色沿用现有 `warn` 色变量，不新增色值，保证与其他面板的警示色一致。

### 8. 依赖、风险与待确认

依赖 `buildFleetEvents` 的审批来源记录（`TicketDetailView.approvals`）如实提供；来源缺失时审批计数为 0 属正常。依赖 `statusClass` 的 `WARN_STATUS` 词表不被改动。口径决策（2026-11-16 审核修订）：原非目标「不改 FleetEventKind 枚举」与筛选目标互斥，已删除；枚举扩展与投影改归为本需求行为规则的一部分。风险：审批行改警示色后，若一个 Ticket 审批频繁，事件流会显得整体偏警示。待确认项见产品文档第 12 章 Q-07，责任人：项目 owner。

## DEV_WORKBENCH-REQ-008 协作泳道时间轴定位与触屏可读（已废弃 2026-11-17）

> **已废弃**：用户 2026-11-17 决定移除「跨 Agent 协作泳道」，本节保留历史，不再实施，AC 不再作为验收依据；需求状态仍由人推进。

### 1. 背景与问题

`PulseTimeline.tsx` 的 `pointOf` 按 `index * POINT_PITCH` 定位，横轴是事件序号等距而不是时间等距，相隔一秒与相隔三小时的两个点在泳道上间距相同，泳道图丢失了它唯一的时间价值。每个点的内容只写在 `title` 属性里，触屏设备没有悬浮，点在触屏上不可读。泳道区默认折叠（`BoardPanel.tsx` 的 `timelineOpen` 初值为 `false`），折叠口径是全局写死的，与任务的 Agent 数量和阶段数无关。

### 2. 目标与非目标

目标是让泳道横轴按时间比例定位，让点的内容在触屏上通过点击可读，让泳道区的默认展开态由任务的 `stats.participantAgents` 与 `stats.stagesTotal` 决定。非目标：不改泳道的数据来源，不做跨 Ticket 的泳道合并，不引入横向缩放的交互组件。

### 3. 用户与场景

角色：项目 owner 判断哪些 Agent 在同一时段并行、哪些时段整条泳道无动静；执行工程师在触屏设备上点开一个点看它的内容。场景一：两条泳道在同一时间段密集出点，用户据此判断并行度。场景二：一段 40 分钟的空白在横轴上按比例呈现为明显的间隙。场景三：触屏上点一个点，展开显示时间、类型与正文。

### 4. 行为规则

点的横向位置按 `(item.at - 泳道最早时间) / (最晚时间 - 最早时间) * 轨道宽度` 计算，最早与最晚时间取全部可见泳道的事件时间范围，不按单条泳道各自归一。全部事件时间相同时退化为等距排列。点的最小间距为 4 像素，重叠时按时间先后叠加并保留可点区域。点击点在点下方展开一个浮层，显示 `clock(item.at)`、类型标签与 `item.text` 全文，再次点击或点击浮层外收起；`title` 属性保留供桌面端悬浮。泳道区默认展开条件为 `stats.participantAgents` 大于 1 或 `stats.stagesTotal` 大于 2，其余默认折叠。`quiet` 泳道沿用现有过滤口径（可见泳道数大于 8 时隐藏 quiet 泳道），默认展开态不新增「安静泳道」占位文本。

### 5. 验收标准

- DEV_WORKBENCH-REQ-008-AC-001：给定一条泳道含两个事件、时间相差 1 秒，另一条泳道含两个事件、时间相差 1 小时，当渲染泳道时，则后者的两点横向间距大于前者的两点间距且比值与时间比值一致。
- DEV_WORKBENCH-REQ-008-AC-002：给定全部可见事件时间戳相同，当渲染时，则点按等距排列且不报错。
- DEV_WORKBENCH-REQ-008-AC-003：给定在触屏环境（`hover:none`）点击一个点，当渲染时，则点下方展开浮层并显示时间、类型与正文全文。
- DEV_WORKBENCH-REQ-008-AC-004：给定一个 `stats.participantAgents` 为 3 的 Ticket，当首次打开看板时，则泳道区为展开态。
- DEV_WORKBENCH-REQ-008-AC-005：给定一个 `stats.participantAgents` 为 1 且 `stats.stagesTotal` 为 2 的 Ticket，当首次打开看板时，则泳道区为折叠态。

### 6. 边界与异常

单条泳道只有 1 个事件时该点定位在轨道起点。事件时间戳缺失或无法解析时该点不参与时间范围计算并按等距回落渲染，同时在 `title` 中标注时间缺失。可见泳道为 0 条时显示「没有匹配的泳道」。轨道宽度小于事件数乘以最小间距时启用横向滚动，不压缩最小间距。浮层展开时切换筛选或聚焦，浮层随点一并卸载。

### 7. 非功能

时间比例定位在一次投影内完成，200 个点的泳道在 16 毫秒内完成布局。浮层不引入额外网络请求。横向滚动区域支持键盘左右键移动焦点。点的可点区域不小于 24 乘 24 像素，满足触屏点击目标尺寸。

### 8. 依赖、风险与待确认

依赖 `FleetTimelineItem` 的 `at` 字段为可解析的时间戳；`fleetForest.ts` 的投影若给出本地化字符串而非 ISO 时间，比例定位会退化为等距。依赖 `stats.participantAgents` 与 `stats.stagesTotal` 的口径与 host 一致。口径决策（2026-11-16 审核修订）：quiet 泳道过滤沿用「泳道数大于 8」的现有条件，不改为无条件隐藏。风险：时间比例定位会让密集时段的点重叠成一团，需要靠最小间距与浮层缓解。待确认项见产品文档第 12 章 Q-08，责任人：项目 owner。

## 评审表

| 需求 ID | 评审人 | 日期 | 结论 | 依据 | 遗留项 |
|---|---|---|---|---|---|
| DEV_WORKBENCH-REQ-003 | 待定 | — | 待评审 | — | — |
| DEV_WORKBENCH-REQ-004 | 待定 | — | 待评审 | — | — |
| DEV_WORKBENCH-REQ-005 | 待定 | — | 待评审 | — | — |
| DEV_WORKBENCH-REQ-006 | 待定 | — | 待评审 | — | — |
| DEV_WORKBENCH-REQ-007 | 待定 | — | 待评审 | — | — |
| DEV_WORKBENCH-REQ-008 | 待定 | — | 待评审 | — | — |
