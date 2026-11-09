---
title: SuperAgent 架构与操作体验走读及优化建议
type: analysis-report
created: 2026-11-08
updated: 2026-11-08
status: implemented
scope: analysis-design-and-implementation
baseline: ac2e244
---

# SuperAgent 架构与操作体验走读及优化建议

> 本文根据当前工作流、模块规格、源码走读及内存复现整理，供优化范围评审使用。第一轮（F1–F3，操作可信度）已按 §10 实施并完成代码级与页面级验证；第二轮（F4–F6，看板表达与统计口径）已按 §11 实施；第三轮收尾把重试派生卡并入原节点并复核聚焦，见 §12。模式选择、验收流程等结构性建议仍为分析结论，未纳入本轮实施。

## 1. 核心结论

现有“用户与项目主控对话，主控组织专业 Agent，Host 管理执行与状态，看板呈现进度”的方向可以保留。当前更需要修正的是操作结果、状态口径和图形表达的一致性，再提升视觉层级。

本轮建议分两轮考虑：

1. **先修正操作可信度**：节点联动、主控会话跳转、暂停恢复、异步切换和失败后按钮恢复。这些问题会导致看不到相关记录、进入错误会话、动作无法执行或显示旧项目数据。
2. **再优化看板表达**：分清项目、任务和执行记录三个层次；让图中的阶段、角色、审核和返工对应真实数据；加强主控汇报中的决策依据，并按“清晰舒展、图形突出”调整界面。

目前没有证据要求增加一层独立路由 Agent，也不需要为 UI 优化另建业务资产存储。首期全局默认单 Worker 的约束应继续被准确表达。

## 2. 分析范围与证据口径

| 项目 | 本轮范围 |
| --- | --- |
| 检查日期 | 2026-11-08 |
| 代码基线 | HEAD 为 `ac2e244`；以检查时的工作树为实际观察对象 |
| 主要模块 | SuperAgent 看板、图形投影、客户端 Store、Host 编排、Workbench 主控交接 |
| 权威规格 | `code/docs/modules/superagent.md`；跨包与资产边界参考文档地图及仓库规则 |
| 验证方式 | 静态走读、加载实际 TypeScript 模块的只读内存复现、SuperAgent 现有单测 |
| 页面验收 | 分析基线口径：本节记录检查时状态，未完成真实页面验收，不推断当前安装包与源码一致；第三轮收尾的最终页面验收见 §13.2 |
| 本次交付 | 分析报告及工程索引，不含源码、业务规格或业务台账变更 |

工作树存在其他任务的未提交修改，包含 Workbench 的 `agent.ts`、`AgentTask.tsx` 及写入协议相关文件。因此，下文相关观察反映检查时工作树，不能全部归因于上述提交。未覆盖或回退这些既有修改。

证据分为三类：**已复现**指实际代码在内存输入下出现对应结果；**静态确认**指可从调用链或字段定义确认；**待验证风险**指存在代码路径依据，但未完成页面复现。优先级是本报告的建议排序，不是已登记的缺陷等级。

## 3. 当前协作架构与用户路径

### 3.1 角色分工

```mermaid
flowchart LR
    U["用户"] <-->|目标、澄清、汇总| O["项目主控 Agent"]
    O -->|调用任务工具；创建与启动受确认和 Policy 约束| H["Host 编排"]
    H -->|角色匹配、排队、派发| W["专业 Worker"]
    W -->|Report / Review| H
    H -->|执行汇报通知| O
    H -->|任务状态、证据、事件| B["可视化看板"]
    U -->|启动、审批、验收| H
    W -->|按权限读写| A["Workbench 项目资产"]
```

| 角色或对象 | 职责 | 界面应说明的事实 |
| --- | --- | --- |
| 用户 | 提供目标、确认范围，在适用门禁下批准与验收 | 当前是否需要自己操作，操作后发生什么 |
| 主控 Agent | 理解意图、澄清目标、判断直接回答或续接任务、解释执行结果 | 对话进行到了哪一步，是否已建单或开始执行 |
| Host | 确定性角色匹配、调度、权限校验、Eval、状态流转 | 为何排队、为何阻塞、下一步允许做什么 |
| 专业 Worker | 执行对应阶段，提交产物与 Report / Review | 谁在执行、执行哪一步、提交了什么 |
| 看板 | 展示任务与执行事实，提供导航和受控操作 | 图形、统计、任务、事件应指向同一对象 |
| Workbench 资产 | 保存需求、方案、用例、报告等业务事实 | 产物来自哪条资产，审核与归档是否完成 |

“路由”已经由两种职责共同承担：主控判断用户意图和推进路径，Host 选择专业角色与具体执行步骤。建议先完善这两者的可见性，再判断是否需要新增架构层。

### 3.2 应保留的工作流边界

- **咨询分析**：进入对应专业会话，允许直接回答，不强制建 Ticket。
- **推进任务**：主控先检查已有需求、资产和任务，判断续接、拆分或建单；创建、启动与确认遵循用户指令和项目 Policy。
- **执行阶段**：按任务 kind 加载前置上下文；缺失或过期时先补充；Host 派发 Worker，并基于 Report 执行评估和状态决策。
- **审核交付**：Worker 汇报完成不等于 Eval 通过，Eval 通过也不自动等于人工验收或业务资产已进入基线。

规格 `code/docs/modules/superagent.md:57` 定义首期全局 `maxConcurrentWorkers = 1`。看板可展示多个阶段和角色，但“运行中”应有明确统计口径，不能直接让多个图形节点等同于多个并发 Worker。

主控交接中的“任务卡”存在规则与实现文案冲突，详见 F5；本报告不自行裁定或改写相关规则。

## 4. 代码走读发现

### F1. 节点聚焦与任务、通讯记录使用不同身份字段

**性质：已复现；建议优先级：P1。**

图形节点 ID 形如 `stage-development`，协作任务的 `ownerId` 则是 `orchestrator` 或 `agent-developer`。任务列表直接比较两者；通讯记录又将节点 ID 与 Session ID、actor 或正文比较。

代码依据：

- `code/packages/superagent/src/client/fleet/fleetForest.ts:266-299`：工作项的归属字段。
- `code/packages/superagent/src/client/fleet/PulseTasks.tsx:30-39`：按 `ownerId === selectedNodeId` 筛选。
- `code/packages/superagent/src/client/fleet/PulseEvents.tsx:41-46`：按会话、actor 或正文判断关联。

在构造的开发执行场景中，选中 `stage-development`，实际工作项归属为 `orchestrator`、`agent-developer`、`agent-code-reviewer`，筛选后可见工作项和报告均为 **0**。用户可能把“关联失败”误认为“该节点没有记录”。

**建议**：建立节点与 Ticket、阶段、Assignment、Agent、Session 的显式映射；各面板共用同一聚焦上下文。阶段聚焦应覆盖该阶段的执行与审核记录；切换任务或项目时校验并清理失效焦点。不要依赖正文包含某个 ID 来判断业务关联。

### F2. 会话入口、恢复动作与按钮状态存在不一致

**性质：静态确认、接口路径已复现，另含待验证风险；建议优先级：P1。**

**打开主控却可能进入 Worker 会话。** `code/packages/superagent/src/client/BoardPanel.tsx:91-96` 优先选择运行节点会话，再选择任意节点会话，最后才回退主控会话；同文件 `:175` 的按钮却标为“打开主控会话”。执行中点击该入口可能偏离用户预期。

**暂停后的“恢复任务”调用了继续接口。** 调用链为：

1. `code/packages/superagent/src/host/context.ts:166` 将 PAUSED 映射为 `kind: 'continue'`、文案“恢复任务”。
2. `code/packages/superagent/src/client/BoardPanel.tsx:116-121` 把动作交给 Store。
3. `code/packages/superagent/src/client/store.ts:388-394` 将 continue 分发给 `continueTicket`。
4. `code/packages/superagent/src/host/service.ts:823-827` 的继续接口只接受 READY；`:875` 起已有独立恢复接口。

只读内存复现得到：按钮为“恢复任务”，所选接口为 `continueTicket`，返回错误 **`Ticket 当前状态 PAUSED，不能继续`**。

**失败后可能持续显示“处理中”。** `code/packages/superagent/src/client/fleet/AgentGraph.tsx:120-127` 依赖 `task.updatedAt` 复位 acting；`store.ts:388-409` 的失败分支只更新错误。当失败未带来任务时间戳变化时，存在按钮无法复位的风险。此项尚未在真实页面复现。

**建议**：区分“回到主控”和“查看执行会话”；由统一动作契约明确文案、前置状态、处理接口和确认要求；让异步动作可等待，并在结束路径复位 pending。失败应在动作附近说明原因并允许重试。

### F3. 异步旧响应会覆盖用户最新选择

**性质：已复现；建议优先级：P1。**

`code/packages/superagent/src/client/store.ts:257-264` 在详情请求结束后无条件更新选中任务。用户先点旧任务、再点新任务，如果旧请求后返回，会把选择切回旧任务。

同文件 `:136-174` 在切项目时立即变更项目选择，但全局 refreshing 标记可能跳过新项目刷新；旧项目响应又缺少项目或请求版本校验。

内存复现结果：

| 场景 | 用户最后意图 | 实际结果 |
| --- | --- | --- |
| 任务详情请求乱序返回 | 选中新任务 `new` | 最终选中旧任务 `old` |
| A 项目刷新未完成时切到 B | 查看 `project-b` | 项目选择为 B，看板仍显示 A；仅请求过 A 的看板 |

**建议**：以项目 ID、任务 ID 和请求代次核验响应，只提交仍匹配当前上下文的结果。新项目请求不能因旧项目 refreshing 而被丢弃；失败时显示明确错误或回退状态，避免标题与内容属于不同项目。切换期间阻止对旧详情执行跨上下文动作。

### F4. 阶段投影、角色名称和 Agent 统计容易造成误读

**性质：静态确认并已复现投影结果；建议优先级：P2。**

`code/packages/superagent/src/host/workflow.ts:83-130` 将 Ticket 状态赋给主控节点，每阶段只取最后一次 Assignment，并把阶段固定角色名称与该 Assignment 的 Agent、Session 拼在一起。执行、审核、返工因此可能被折叠成一个阶段节点。

`code/packages/superagent/src/client/fleet/PulseHeader.tsx:7-24` 以有记录节点数显示“Agent 数”，并把 active 状态节点数显示为“运行中”。`fleetForest.ts:103-160` 还会生成未开始阶段和派生重试节点，这些图形元素也不等于独立成员或历史 Assignment。

复现场景中只有 **1 个运行中的 Worker Session**，投影却有 **2 个 active 节点**；开发阶段节点同时出现“开发”角色标签与“代码审核员”Agent，关联会话为审核会话。这说明统计口径和对象命名需要拆开，不能仅靠调整颜色解决。

**建议**：保留阶段概览，展开后展示真实执行、审核、返工记录，并绑定独立 Assignment / Session。分别定义阶段进度、参与 Agent、运行 Worker、全局槽位和项目排队数。若展示全部运行会话，应明确命名，避免与 Worker 并发数混用；重试派生节点不直接计为新增成员。

### F5. 主控交接文案与规格、任务意图存在冲突

**性质：静态确认；建议优先级：P2；行为口径待确认。**

`code/packages/dev-workbench/src/client/modules/AgentTask.tsx:7-17,55` 仍承诺“生成任务卡”；`code/docs/modules/superagent.md:368-370,636` 则明确对话不再显示任务卡，草稿以普通正文输出。根目录及资产规则中也保留“先任务卡后建单”的表述。

检查时工作树中的 `code/packages/dev-workbench/src/client/agent.ts:137-162` 已明确不生成对话任务卡，但仍给不同 task 意图追加统一的需求草稿流程。对于“继续推进已有需求”，前文要求判断方案、开发、用例或评审，后文又要求输出需求草稿，存在再次绕回写需求的引导风险。该文件已有其他任务修改，本文只记录现状。

**建议**：先统一规则与规格的适用口径，再同步弹窗、提示词和回执。分别表达“进入主控分析”“已输出草稿”“已建 Ticket”“执行已启动”，并按新需求、既有需求推进、方案审阅、用例设计区分交接约束。不因这次优化恢复已被规格移除的对话卡片，也不把所有任务强制转成新需求。

### F6. 主控收到执行摘要，仍需补查决策依据

**性质：静态确认；属于体验与协议优化建议；建议优先级：P2。**

`code/packages/superagent/src/host/service.ts:1213-1260` 在评估与状态处理后转发报告；`:1744-1750` 的 relay 正文主要为 Ticket 标识与 Report summary，未直接携带完整 Eval、门禁、阻塞和人工下一步事实。主控可再查台账，但仅据 Worker 摘要解释结果时，容易把“已提交”讲成“已通过”。

**建议**：由 Host 在通知中提供 Ticket、阶段、Assignment、状态版本、Eval 结论、门禁原因和允许的人类动作，附产物引用；主控据此生成自然语言解释。Host 台账继续作为状态依据，主控文案不承担状态裁决。通知应能与具体报告和版本关联，避免旧汇报被当成当前状态。

## 5. 看板与操作体验优化方向

### 5.1 按项目、当前任务、执行记录组织信息

| 层次 | 优先回答 | 建议展示 | 常用操作 |
| --- | --- | --- | --- |
| 项目 | 当前有哪些任务，哪些需要我处理 | 运行、排队、待审核、阻塞任务及筛选；全局槽位另作说明 | 切项目、筛任务、回到项目主控 |
| 当前任务 | 目标是什么，到了哪一步，在等谁 | 任务目标、阶段、执行者、阻塞原因、下一步动作 | 继续、恢复、补上下文、审批、验收 |
| 执行记录 | 谁做了什么，证据在哪里 | Assignment、Session、Report、Review、返工历史、产物与事件 | 查看会话、查看产物、定位失败记录 |

默认页面突出当前任务和协作图。详细事件、原始消息及历史尝试按需展开，减少同一信息在摘要、图卡、任务列表和通讯区重复出现。

主控入口保持稳定可达；Worker 入口提供观察执行的路径，并显示返回主控的位置。用户不需要为了知道下一步，依次翻遍多个 Worker 会话。

### 5.2 让图形表达真实协作关系

主控作为沟通中心；阶段展示推进位置；阶段内部按真实执行、审核、返工记录展开。区分已导入上下文、未开始计划和实际执行记录，连线必须有可解释的依赖或交接含义。

选择节点后，任务、通讯、产物应同步聚焦，并显示当前筛选对象及清除入口。任务切换后不残留上一任务的筛选。空态区分“尚无执行记录”“筛选后无结果”和“数据加载失败”。

阶段进度按阶段口径计算，运行人数按实际会话或槽位口径计算。不要用重试节点数量扩大团队规模，也不要把主控的任务状态直接解释成执行槽位占用。

### 5.3 让下一步操作可解释

当前任务应集中回答：**正在做什么、为什么停在这里、等待谁、用户可以做什么**。同一动作在顶部、图卡和详情区采用相同名称、状态条件与错误反馈。

| 情况 | 界面应表达的内容 |
| --- | --- |
| 排队 | 哪个资源限制导致等待，何时具备调度条件；没有依据时不显示预计时长 |
| 上下文不足或过期 | 缺失的资产或版本、补充入口、补充后可继续的动作 |
| 审核未通过 | 审核结论、对应产物与问题、返工入口 |
| 权限或 Policy 门禁 | 等待的批准项、批准后的执行范围 |
| 动作失败 | 具体失败原因、状态是否变化、可否重试 |
| 等待验收 | 已提交的产物、已执行的验证、尚未验证的范围 |

### 5.4 视觉方向：清晰舒展、图形突出

沿用当前宿主主题和组件体系，以局部调整建立层级，不先更换整套视觉风格。

- **文字**：可先以正文约 13px、辅助信息约 12px 验证阅读效果，关键状态与任务标题使用更高层级；最终尺寸以宿主缩放和实际页面验收为准。
- **空间**：减少嵌套边框及重复摘要，把主要面积留给任务目标、当前动作和协作图；保留清楚的分组与间距。
- **颜色**：使用宿主主题 token；状态同时配文字或图标，不能只靠颜色区分。阻塞、待人工处理与普通运行状态应可区分。
- **布局**：宽屏保留任务导航、图形主区和按需详情；窄宽度先收起次要信息，避免把主图区挤成多列窄卡片。
- **反馈**：选中、悬停、处理中、失败和不可用状态一致；键盘焦点清楚，按钮名称与实际行为一致。

这些是候选视觉参数，尚无页面截图、尺寸对比或可用性验收结论。

## 6. 建议顺序与影响边界

| 轮次 | 建议内容 | 涉及位置 | 进入下一步的判据 |
| --- | --- | --- | --- |
| 第一轮：操作一致性 | F1 身份映射、F2 主控导航与恢复动作、F3 过期响应防护、按钮失败复位 | SuperAgent 客户端投影、Store、动作契约及 Host nextAction | 关键状态与乱序场景具备回归用例，并完成 test Profile 页面验证 |
| 第二轮：信息与视觉表达 | F4 图形与统计、F5 交接口径、F6 汇报事实、三层信息结构与视觉调整 | SuperAgent 看板、Host 投影与 relay、Workbench 交接入口 | 规格冲突已确认，图形和统计有明确定义，主控到验收的完整路径可走通 |

优先做局部修正，再判断是否需要更大范围布局调整。直接美化现有密集看板，无法解决错误跳转、旧响应和统计混用；全面重建调度架构则超出当前证据支持的范围。

以上为评审候选，不是已批准开发计划。后续若实施，应关联既有需求或登记适用反馈，确认行为规格和范围后再改代码；业务资产依旧走 Workbench 流程，不新增另一套业务真相源。

## 7. 后续验收场景建议

下表为候选验收场景，尚未写入正式功能用例或运行记录。

| 编号 | 场景与操作 | 可观察判据 |
| --- | --- | --- |
| V01 | 给定开发阶段含执行与审核记录，当选择该阶段节点 | 任务、报告和事件按显式关联展示；不因阶段 ID 与 Agent ID 不同而全部消失 |
| V02 | 给定存在运行中的 Worker，当点击“回到主控” | 打开当前项目主控会话；点击“查看执行会话”才进入对应 Worker |
| V03 | 给定 Ticket 为 PAUSED，当点击“恢复任务” | 调用恢复接口；不再返回“PAUSED，不能继续”；后续状态符合恢复接口与调度规则 |
| V04 | 给定动作接口失败且任务时间戳不变，当请求结束 | 按钮退出处理中，显示错误，可再次操作；Ticket 不被伪造为成功状态 |
| V05 | 给定先选 A 后选 B、A 请求更晚返回 | 最终选择和详情均为 B，A 的过期响应不覆盖当前页面 |
| V06 | 给定 A 项目刷新中切到 B，当旧响应返回 | 只展示 B 的有效数据；B 请求不被丢弃；不会对 A 的旧详情误执行动作 |
| V07 | 给定全局单 Worker 且只有一个执行 Session 运行 | Worker 运行数为 1；主控与阶段节点不重复计入该口径 |
| V08 | 给定开发完成并进入代码审核 | 阶段仍可标为开发，当前执行角色明确为代码审核；两类记录可以分别定位 |
| V09 | 给定已有需求并选择继续推进 | 交接保留来源需求和当前阶段；不会无条件要求重新生成一份新需求草稿 |
| V10 | 给定 Report 已提交但 Eval 或门禁未通过 | 主控汇报和看板一致展示未通过原因，不将 Worker 摘要解释为已验收 |
| V11 | 给定切任务、清除筛选及无记录场景 | 不残留旧节点焦点，空态区分无记录、筛选无结果与加载失败 |
| V12 | 给定窄宽度、宿主主题切换和键盘操作 | 主要动作、状态和图形标签可读可达，无文字遮挡或只靠颜色传意 |

## 8. 已执行验证与限制

### 8.1 本轮前序代码分析已执行

在 `code/` 下执行：

```text
pnpm exec vitest run packages/superagent/tests --reporter=dot
```

该次结果为 **31 个测试文件通过、206 条测试通过，耗时 131.73 秒**。这是本轮前序走读时的实际结果，不是文档落盘后重新跑出的结果，也不代表完整 `pnpm verify` 或集成 UI 已通过。

使用实际 TypeScript 模块的内存加载验证了节点身份联动、PAUSED 动作分发、任务选择乱序、项目刷新切换及节点统计投影。复现未写入业务台账，也未新增正式回归测试文件；上述已复现项仍需在修复时补充针对性测试。

### 8.2 文档交付检查

- 新增分析报告，并在工程实施索引中登记，未改需求正文、产品文档、用例 CSV 或机器台账。
- 报告中的代码依据采用仓库相对路径与行号文本，不在资产工作区加入绝对路径或指向工作区外的相对链接。
- 文档预算与归档机检 `node tools/check-docs.mjs` 已执行，结果为 **0 errors、0 warnings**；活文档统计为 `code/docs` 6 文件 / 2265 行、`workspace/docs` 34 文件 / 5386 行。
- 需求八段、产品文档 12 章、权限三表、来源需求与功能用例列规则不适用于新增分析报告；对应既有资产未修改。本次不把其他项目路径的 product-docs / audit 当作该报告的验证。

### 8.3 尚未完成的验证

未完成真实看板页面验收、完整 Agent 闭环执行、完整 `pnpm verify`、打包安装和部署。未验证当前运行实例是否加载检查时工作树的构建。因此，本文不作“线上已复现”“问题已修复”或“可视化优化已通过验收”的结论。

## 9. 实施前需确认的事项

1. **交接规则**：统一根规则、工程与资产规则中的“任务卡”和 SuperAgent 规格中的“对话正文草稿”；同时确认主控写入边界与 Worker 落库责任。
2. **统计定义**：确认页面需要分别显示哪些人数、会话数、槽位和队列指标，再固定投影和字段契约。
3. **导航与选择**：固定“回到主控”和“查看执行”的行为，以及项目切换、任务切换与节点聚焦的清理规则。
4. **交付范围**：确认第一轮修正范围后，再细化第二轮图形布局与视觉参数；需要开发时按仓库流程另行形成可执行计划。

本文保留分析时发现的规格差异，未据此改写任何稳定业务资产，也未宣称建议已获评审通过。

## 10. 第一轮实施记录（2026-11-08）

范围：F1、F2、F3（操作可信度）。F4、F5、F6 属于第二轮看板表达与统计口径，本轮未改。

### 10.1 代码改动

| 文件 | 改动 | 对应问题 |
|---|---|---|
| `code/packages/superagent/src/shared/api.ts` | `NextActionKind` 增加 `resume` | F2 |
| `code/packages/superagent/src/host/context.ts` | `nextActionFor` 的 `PAUSED` 分支由 `continue` 改为 `resume`（文案仍为「恢复任务」） | F2 |
| `code/packages/superagent/src/client/store.ts` | 增加项目代次 / 任务选择代次 / 在途刷新令牌；`board`、`workflow`、`detail`、上下文响应只在代次与项目仍匹配时落地；`action`/`retry` 返回失败文案；失败只更新仍被选中的任务 | F3、F2 |
| `code/packages/superagent/src/client/BoardPanel.tsx` | 拆分「回到主控会话」（仅 `orchestratorSessionId`）与「查看执行会话」（运行节点会话，不回退主控）；`act()` 支持 `resume` 并返回错误文案；动作条失败时就地显示原因与重试、退出处理中；切任务 / 切项目清空聚焦 | F2、F1 |
| `code/packages/superagent/src/client/fleet/AgentGraph.tsx` | 卡片 CTA 等待 Promise，失败显示 `.sa-node-error` 并退出「处理中」 | F2 |
| `code/packages/superagent/src/client/fleet/focus.ts`（新增） | 唯一聚焦模型 `FleetFocus` 与 `buildFleetFocus` / `focusMatchesWorkItem` / `focusMatchesEvent` / `focusSummary` | F1 |
| `code/packages/superagent/src/client/fleet/fleetForest.ts` | `FleetProps.focus`；`FleetEventItem.refs`（Assignment / Session / Agent / 阶段结构化引用）并逐类填充 | F1 |
| `code/packages/superagent/src/client/fleet/PulseTasks.tsx`、`PulseEvents.tsx`、`PulseHeader.tsx` | 改用聚焦匹配函数；抬头显示「聚焦：<整个任务/阶段/成员> · 清除聚焦」；删除 `ownerId === selectedNodeId` 与正文包含 ID 的旧判断 | F1 |
| `code/packages/superagent/src/client/styles.css` | 新增 `.sa-next-error`、`.sa-node-error`（复用 `--sa-bad`） | F2 |
| `code/docs/modules/superagent.md` | 同步 NextAction 枚举与 PAUSED 映射、两类会话入口、请求代次规则、聚焦模型、事件 `refs`、失败提示与复位 | 规格 |

### 10.2 回归用例

- `code/packages/superagent/tests/focus.test.ts`（新增 7 条）：阶段聚焦覆盖该阶段执行 + 审核 Assignment；`stage-development#retry` 归基准节点；主控聚焦为 Ticket 级；消息 / 汇报 / 审核按 `refs` 命中且跨阶段不命中；正文出现节点 ID 但无 `refs` 的行不命中；协作任务卡按 Agent 身份聚焦。
- `code/packages/superagent/tests/storeStaleResponses.test.ts`（新增 4 条）：先选 A 后选 B 且 A 更晚返回时详情保持 B；切项目时在途的旧项目看板不覆盖新项目；动作失败返回 Host 文案并写 `error`；`PAUSED` 恢复只调用 `resumeTicket`。
- `code/packages/superagent/tests/context.test.ts`（新增 1 条）：`PAUSED` 映射为 `{ kind: 'resume', label: '恢复任务' }`。

### 10.3 实际执行的验证

- `cd code && pnpm verify`：通过（exit code 0）。其中 vitest 82 个测试文件 / 764 条测试通过；typecheck、build、`check-client`、`check-theme-tokens`、`check-docs` 均通过；活文档统计 `code/docs` 6 文件 / 2270 行、`workspace/docs` 34 文件 / 5386 行，0 errors、0 warnings。
- 打包与安装：`pnpm pack:plugin` + `node tools/check-package.mjs`（两个包均 0 errors）后安装到 `test` Profile，`lib/host.js`、`lib/client.js`、`lib/client.css` 与源码构建 SHA256 全部一致；实例 `dsh --profile test --port 3094` 重启后页面可访问。
- 页面实证（`http://127.0.0.1:3094/`，任务 SA-20261106-001）：
  - 点协作图阶段节点「产品 · 需求 · 执行中」：摘要条显示「已聚焦：需求阶段」，协作任务由全部 3 项收窄为 2 项（含「需求审核 Agent」执行中项），通讯记录显示 49 条该阶段记录（分派、重试、汇报、审核）。修复前同一操作会把两块筛成 0。
  - 点「查看执行会话」打开的是 Worker 会话（标题为 Ticket 标题），点「回到主控会话」打开的是「开发工作台主控 Agent」，两类入口不再混用。
  - 聚焦后切换任务：聚焦 pill 消失，协作任务恢复 4/4 项，旧节点焦点不再残留。

### 10.4 未覆盖与限制

- F2 中 `PAUSED → 恢复` 只有单测与类型层面证据：当前实例没有处于 `PAUSED` 的任务，未在页面上真实点击恢复按钮；`continueTicket` 与 `resumeTicket` 的接口契约已按代码确认。
- F2 中「动作失败后按钮退出处理中」只有代码与单测覆盖，未在页面制造一次真实失败请求。
- 安装日志出现 `superagent: realtime channel unavailable { error: 'typert gateway: forwarded Remote event source is already registered' }`；看板依靠 2 秒轮询正常工作。该告警在本轮改动前未调查，不属于 F1–F3 的修改面，留在第二轮排查事件源重复注册。
- 第二轮 F4（图形统计与重试派生节点）、F5（任务卡口径）、F6（Host 通知内容）尚未实施，页面仍可见「Agent 数」把导入 / 重试节点计入、同一次执行出现两个 active 节点等现象。

## 11. 第二轮实施记录（2026-11-08）

### 11.1 口径确认与实现决策

- **F5 交接口径（本轮统一）**：任务通道只承诺「打开该项目主控会话并先分析」，不承诺对话内任务卡；建单与启动执行都要用户确认；继续推进既有需求时默认只给结论、依据与建议动作，只有结论确实是修改需求时才输出待确认的需求草稿。依据是 `code/docs/modules/superagent.md` 已规定对话不显示任务卡、草稿以普通正文输出，而 `AgentTask.tsx` 仍写「生成任务卡」、`agent.ts` 对所有 task 意图无条件追加需求草稿流程，两者冲突。选择「保持无卡片 + 收窄草稿条件」，不恢复已被移除的对话卡片，也不把所有任务强制转成新需求。
- **F4 统计口径**：阶段进度 `stagesPassed/stagesTotal`；参与 Agent = 该 Ticket 下状态不是 `PENDING` 的 Assignment 的 `agentId` 去重数；运行 Worker = 状态 `RUNNING`/`DISPATCHING` 的 Assignment 数（按 Assignment，不按图节点数）；工作项 = Ticket + `plan[]`；消息 = `detail.messages.length`。全局 Worker 数、`maxWorkers` 与项目排队数仍只由看板健康摘要（`board.health`）表达，摘要条不重复。重试派生节点不额外计入参与 Agent 与运行 Worker。
- **F4 图形表达**：阶段节点只表示阶段概览，`agentId`/`agentName` 取主执行 Assignment（最近一次角色缺省或 `execute`），`activeRoleLabel` 取该阶段最近一次 Assignment 的角色，`attempts[]` 完整列出该阶段执行 / 审核 / 测试 / 交付记录并绑定 Assignment 与 Session；主控节点状态取主控会话真实状态（`RUNNING`/`IDLE`），不再复制 Ticket 状态。理由：不新增业务真相源，执行、审核、返工都仍以 Assignment / Session 为准，只是投影方式变化。
- **F6 通知事实**：`relay` 正文从「Ticket 标识 + 摘要」扩展为判定事实（阶段、状态与 revision、Assignment 与角色/第 N 次、Eval 结论、阻塞原因、汇报摘要、产物、未解决项、允许的人工动作、状态版本），deliver meta 带 `assignmentId`，让主控能区分旧汇报与当前状态。

### 11.2 代码改动

| 位置 | 改动 | 对应 |
| --- | --- | --- |
| `code/packages/superagent/src/shared/api.ts` | 新增 `WorkflowAttempt`、`WorkflowStats`；`WorkflowNode` 增加 `attempts?` 与 `activeRoleLabel?`；`TaskWorkflow` 增加必填 `stats` | F4 |
| `code/packages/superagent/src/host/workflow.ts` | 主控节点按主控会话给 `RUNNING`/`IDLE`；阶段节点按主执行 Assignment 取 Agent，`activeRoleLabel` 与 `attempts[]` 列全阶段记录；输出 `stats` | F4 |
| `code/packages/superagent/src/host/service.ts` | `relay(ticket, report, evalRecord, assignment)` 输出判定事实与人工下一步；deliver meta 增 `assignmentId` | F6 |
| `code/packages/superagent/src/client/fleet/PulseHeader.tsx` | 摘要条改为「阶段 / 参与 Agent / 运行 Worker / 工作项 / 消息」五项，数据取 `stats` | F4 |
| `code/packages/superagent/src/client/fleet/AgentGraph.tsx` | 卡片 CTA 等待 Promise，失败就地显示 `.sa-node-error` 并退出「处理中」；卡面显示「当前：<角色> · <Agent>」与「记录：执行 … · 审核 …」 | F2、F4 |
| `code/packages/superagent/src/client/labels.ts` | `NODE_STATUS_LABEL` 增加 `IDLE: '待命'` | F4 |
| `code/packages/dev-workbench/src/client/modules/AgentTask.tsx` | 弹窗副标题改为「先给分析结论、不自动建单、不默认重写需求」；chip 改为「主控分析」/「继续推进需求」；页脚说明「对话里不出现任务卡，建单与启动执行都要你确认」 | F5 |
| `code/packages/dev-workbench/src/client/agent.ts` | task 分支按「继续推进既有需求 / 新需求」拆分：前者只有确需改需求才给草稿，两者都追加「建单与启动执行都要等我确认」；移除无条件的需求草稿要求 | F5 |
| `code/packages/dev-workbench/src/client/modules/Requirements.tsx`、`ProjectWork.tsx` | 「交给主控推进」title 与工作入口提示同步为「打开主控先分析，确认后才建单」 | F5 |
| `code/docs/modules/superagent.md` | 摘要条五项与统计边界；阶段节点与真实记录分离；relay 通知必须带判定事实 | F4、F6 |
| `code/docs/modules/workbench.md`、`AGENTS.md`、`workspace/AGENTS.md` | 「交给主控推进」、Issue 转需求与主控任务路由统一为「先分析结论、确认后建单、对话不出现任务卡」 | F5 |
| `code/packages/superagent/src/client/BoardPanel.tsx` | `PolicyDialog.onSave` 适配并行任务引入的 `PolicySaveResult`，失败时显示宿主返回的原因 | 类型对齐 |

### 11.3 回归用例

- `code/packages/superagent/tests/workflow.test.ts`（新增 3 条）：主控节点不复用 Ticket 状态（`IN_PROGRESS → IDLE`，有主控会话时 `RUNNING`）；同一阶段分别列出执行与审核（`roleLabel:'开发'`、`agentName:'开发者'`、`activeRoleLabel:'审核'`、`attempts` 顺序与当前会话取审核会话）；统计口径（`PENDING` 不计参与、`runningWorkers=1`、`stagesPassed 2/6`、重试派生节点不增加节点数）。
- `code/packages/superagent/tests/loop.test.ts`（新增 1 条）：汇报转主控的 relay 文本含 `[Ticket SA-LOOP]`、`Eval：INCOMPLETE`、`Assignment：asg-legacy（审核 · 第 1 次）`、`需要你处理：`、`状态版本：revision`、`汇报摘要：…`。

### 11.4 实际执行的验证

- `cd code && pnpm verify`：通过（exit code 0）。vitest 84 个测试文件 / 782 条测试通过；typecheck、build、`check-client`、`check-theme-tokens`、`check-docs` 均通过；活文档 `code/docs` 6 文件 / 2271 行、`workspace/docs` 34 文件 / 5386 行，0 errors、0 warnings。注：该结果覆盖当前工作树的合并状态，其中 `store.ts` / `shared/api.ts` 的政策保存契约改动来自并行的另一项任务。
- 打包与安装：`DSH_TASK_ID=sa-round2 pnpm pack:plugin` + `node tools/check-package.mjs`（两包 0 errors）；安装到 `test` Profile 后 `superagent/lib/host.js`、`superagent/lib/client.js`、`dev-workbench/lib/client.js` 与源码构建 SHA256 一致；`dsh --profile test --port 3094` 重启后页面可访问。
- 页面实证（任务「需求落库：SuperAgent 会话默认完全权限与单张降级」）：
  - 摘要条显示「阶段 1/2 · 参与 Agent 2 · 运行 Worker 0 · 工作项 3 · 消息 28」；同一看板上有两个显示「执行中」的图节点，但 `运行 Worker` 为 0，说明统计已按 Assignment 口径而不是图节点数。
  - 主控节点标签为「主代理 · 待命」（`IDLE`），不再把 Ticket 的阻塞状态复制到主控节点。
  - 重试派生节点「产品 · 重试 · 需求 · 执行中」卡面显示「当前：审核 · 需求审核 Agent」「记录：执行 产品/需求 Agent · 审核 需求审核 Agent · 审核 需求审核 Agent」，执行与审核记录可分别定位（V08 的卡面部分）。
- F5 文案在安装包内核对：`dev-workbench/lib/client.js` 含新文案（「对话里不出现任务卡，建单与启动执行都要你确认」「主控分析」「继续推进需求」「只有结论确实是修改需求时才给出需求草稿」「打开主控先分析该需求的下一步」），旧文案（「提交后会打开主控并生成任务卡」「需求任务卡」）已不存在。

### 11.5 未覆盖与限制

- F6 只有单元测试证据：relay 文本由 `loop.test.ts` 断言，未在真实汇报流程里观察主控会话实际收到的消息与看板展示是否一致（V10 未做端到端页面验证）。
- F5 的交接弹窗未在页面打开（未在工作任务页定位到入口），文案与提示词以安装包 bundle 字符串和源码核对为准，未做页面级截图验收。
- 工作树同时存在并行任务的未提交改动（政策保存 `PolicySaveResult`、dev-workbench 其他文件）；本轮 verify 覆盖合并树，并为 `PolicyDialog` 做了一处类型适配，避免把并行任务的半成品留在红灯状态。
- 页面上「产品 · 需求 · 执行中」与「产品 · 重试 · 需求 · 执行中」曾同时出现；本轮只把它们从成员与 Worker 统计中排除，派生卡本身已在第三轮并入原节点（见 §12）。
- 安装日志仍有 `superagent: realtime channel unavailable { error: 'typert gateway: forwarded Remote event source is already registered' }`，看板依靠 2 秒轮询正常工作，未在本轮排查。

## 12. 第三轮收尾（2026-11-08）

### 12.1 决策

重试是同一节点再次执行，不派生第二张成员卡：`retry` 只作为该节点的记录（`retryLabels`），图面用「重试 ×N」徽标承载，`title` 列出每次重试文案；协作任务、Agent 团队、时间线泳道都只按真实节点归属。理由有两条：派生卡没有独立的 Assignment / Session 身份（它只是 `from === to` 的重试边），并列会让人误以为是第二个 Agent；同一阶段出现两张「执行中」卡与「运行 Worker 0」直接矛盾。统计口径不变，本就不把重试计为新增成员。

### 12.2 代码改动

| 位置 | 改动 |
| --- | --- |
| `code/packages/superagent/src/client/fleet/fleetForest.ts` | `FleetNode.retryOf` 改为 `retryLabels: string[]`；删除 `${nodeId}#retry` 克隆节点生成；时间线泳道不再按 `retryOf` 过滤 |
| `code/packages/superagent/src/client/fleet/AgentGraph.tsx` | 卡面重试徽标改为「重试 ×N」并带 `title`；删除已无对应关系的 `fleet-edge-retry` 连线样式 |
| `code/packages/superagent/src/client/fleet/AgentTeam.tsx` | 成员卡同样改为「重试 ×N」徽标 |
| `code/packages/superagent/src/host/workflow.ts`、`src/shared/api.ts` | 注释改为「重试是同一节点再执行，不新增成员」 |
| `code/docs/modules/superagent.md` | 摘要条、卡面徽标、focus 三处口径同步（不再有 `#retry` 派生卡，旧焦点仍归基准节点） |
| `code/packages/superagent/tests/focus.test.ts` | 新增「重试不派生第二张成员卡，只在原节点记录重试次数」 |

### 12.3 验证

- `pnpm exec vitest run packages/superagent/tests`：35 文件 / 244 条通过。
- `cd code && pnpm verify`：exit 0；84 文件 / 790 条通过；build、`check-client`、`check-theme-tokens`、`check-docs` 全绿（`code/docs` 6 文件 / 2271 行，0 errors）。
- 打包安装：`DSH_TASK_ID=sa-round3 pnpm pack:plugin` + `check-package.mjs`（0 errors）；`host.js` / `client.js` / dev-workbench `client.js` 与源码构建 SHA256 一致；`test` Profile 3094 重启。
- 页面实证：图中只剩三张卡（「主代理 · 待命」「产品/分析 · 分析 · 历史导入」「产品 · 需求 · 执行中」），「产品 · 重试 · 需求 · 执行中」派生卡消失；需求卡显示「重试 ×1」徽标（`title="重试 3"`）；Agent 团队 3 名成员，无重试克隆成员；摘要条仍是「阶段 1/2 · 参与 Agent 2 · 运行 Worker 0 · 工作项 3 · 消息 28」；聚焦需求节点后 pill 为「已聚焦：需求阶段 ✕」，协作任务 `2/3 项`、通讯记录 `49 条记录`，聚焦筛选未回归。

### 12.4 未覆盖与限制

- F6 的端到端验证（真实汇报 → 主控收到 relay 文本 → 看板一致展示）仍未做；F5 交接弹窗仍未在页面打开。
- realtime 告警仍在，看板依靠轮询。
- 工作树同时含并行任务的未提交改动，本轮 verify 覆盖合并树。

## 13. 团队运行设置收尾（2026-11-08）

### 13.1 入口根因与修复

任务侧栏在窄屏隐藏，原先把“团队运行设置”放在侧栏底部，导致 620px 以下入口随侧栏一起消失。现在 `BoardPanel` 页头增加常驻 `⚙ 运行设置` 按钮，侧栏原入口保留；两者使用相同可访问名称“打开团队运行设置”。对应回归测试加入 `board.test.ts`，避免再次只修视觉不复现入口可达性。

### 13.2 最终页面验收

- 320 / 520 宽度：抽屉全宽；960 / 1280 宽度：抽屉 720px。
- 四个宽度均满足：页头入口可见、body 无横向溢出、设置控件越界数为 0、四组设置存在、底部取消/保存按钮在视口内。
- 修改表单后显示“有未保存修改”；关闭时弹出确认；确认关闭后未保存项目策略。
- 设置摘要显示真实全局 Worker、队列、同项目写入串行和 worktree 未启用；成员与模型区明确列出四项“未接入”，不制造可用假开关。

### 13.3 边界

本轮只补齐运行设置可信交互与入口可达性，没有接入角色模型、主控模型继承、自动推送、自动合并或项目级并发。realtime 告警仍存在，页面依赖轮询；工作树仍含并行任务未提交修改，未执行提交或推送。
