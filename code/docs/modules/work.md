---
title: Work 工作模型与执行闭环规格
type: module-spec
created: 2026-11-22
updated: 2026-11-23
status: active
audience: 维护者与 AI coding agents
---

# Work 工作模型与执行闭环

本文定义统一 Work、项目关联、计划、执行记录和成果验收的当前行为。SuperAgent 的 Ticket 仍是 Agent 编排域，Workbench 的项目资产及测试运行仍由各自专业域持有；Work 提供跨入口的工作身份与关联，不取代这些领域的权威状态。字段和持久化契约见[Work 数据模型](../work-data-model.md)，界面导航见[驾驶舱规格](workbench-cockpit.md)，实现证据见[实施记录](../implementation-progress.md)。

## 1. Work 与 Project

- Work 表示一个可追踪目标，拥有自身 ID、状态、优先级、负责人、来源、修订号与追加式状态历史；它不是 Ticket、Agent Session、Host Task 或 Python Run 的别名。
- 工作中心是跨项目的 Work 列表和详情入口；项目「关联工作」页按 ProjectLink 查询同一批 Work，不复制任务记录。Work 可从工作中心创建，也可从需求、缺陷、方案或测试报告等专业资产续接，并保存来源类型、项目、资产 ID 和来源 revision。详情按仍关联且可见的源项目快照核对需求、方案和缺陷修订，差异提示来源已过期；未记录修订、缺失、重号和不可读均标明未核实，不回写来源。工作中心列表提供关键词、Work 状态、优先级与「显示已归档」过滤；项目侧关联列表受项目读取权限校验，并不显示已归档 Work。
- 关联具有 `primary`、`context`、`affected`、`source`、`delivery` 类型，至多一个 `primary`。每个 Project 同一 Work 至多关联一次。创建来源自项目资产的 Work 时记录来源项目与资产引用，并建立来源关联；工作首页只选择项目上下文（`sourceType: project`、无资产引用）时同样把该项目记为来源关联，避免页面显示未关联。
- 建立、调整或移除关联时校验调用主体对目标项目的相应访问动作、项目仍登记、Work revision 符合预期；关系变化与 Work revision 原子更新，追加写入审计事件。移除主项目时按服务规则重选主关联或移除主标识，不静默丢历史。
- 场景来源按已登记的场景 ID 或 `场景 ID:卡片 ID` 解析。带分隔符时要求卡片存在且归属该场景。无效历史引用保留原值，主控按普通 Work 恢复，不追加场景指引。新组合预览对无效引用返回 `invalid-entry`。
- 场景入口创建 Work 使用现有 Host 幂等键。一次提交未收到明确成功回执时，同一浏览器页会话中的刷新／重试复用原键（按工作区、项目、场景版本、完整规范化请求区分；会话存储仅保留哈希和随机键，不保存目标正文）；不同请求及明确成功后的独立新建使用新键。浏览器存储不可用时退化为当前组件内重试，不声称跨刷新幂等；不替代 Host 权限校验，不启动 Agent。
- 项目关联可见性按当前主体重新检查。历史引用不授予当前访问权；无权限或项目不再登记时不得用旧快照恢复内容访问。

- 项目推进列表使用已有的项目授权 Work 分页查询（标题/编号搜索、游标继续加载），不以首批 100 条替代完整列表。搜索、分页与读取失败不隐式切换当前 Work 或主控对话；项目切换清除旧列表和选中状态，历史选中须在当前项目授权范围内精确读取。持有项目链接但不归属该项目的 Work 不进入推进列表。

- 推进页保留原 Agent 协作图与团队列表的同一节点选择；图卡内部的详情按钮保留原生键盘动作，任务详情对话框使用统一焦点限制与关闭后焦点恢复。节点详情先显示预期、实际结果及对应证据，不自动打开执行会话。

- 无关联 Ticket 的 Work 仍按自身生命周期区分：完成、取消或失败进入历史；非草稿的原生 Work 不显示为未派工草稿。终态仅查看历史结果，不授予新的主控权限。

- 推进页以 Work 状态与关联执行单状态分别标记；执行单读取失败的非终态归为状态未知，不显示为进行中。详情或执行单读取失败可原位重试当前工作，核验前不打开或重新授权主控/执行会话。

## 2. Work 生命周期

状态为 `draft`、`ready`、`in_progress`、`waiting_human`、`blocked`、`completed`、`canceled`、`failed`。合法转移由 Work 服务校验并记录原因、操作者、时间与 revision：

- `draft → ready | canceled`
- `ready → in_progress | canceled`
- `in_progress → waiting_human | blocked | completed | canceled | failed`
- `waiting_human → in_progress | blocked | canceled`
- `blocked → in_progress | canceled`
- `failed → ready`
- `completed` 与 `canceled` 为终态。

Work 计划、步骤状态操作使用桌面内确认表单，必须填写原因、明确目标状态、保留修订号；替代有活跃步骤的计划，另需显式选择继续活动执行或记录停止并重规划意图。取消或失败不改写状态，失败保留输入。状态变化不是执行系统的副作用投影。Ticket/Session/Task/Run 完成不能直接把 Work 标为 completed；客户端也不能提交“可完成”布尔值代替服务端门禁。

### 2.1 归档与删除

- 归档是可恢复的可见性事实，不是 Work 状态：Work 保存 `archivedAt`、`archivedBy` 与可选 `archiveReason`，不改变 `status`、状态历史、计划、执行或成果。归档操作记录操作者与时间并递增 Work revision。
- 默认工作列表、项目「关联工作」和首页工作列表不返回已归档 Work；工作中心通过「显示已归档」或在列表请求中传 `includeArchived: true` 查看。归档 Work 仍可按 ID 读取，用于恢复和查看历史。
- 归档要求 Work 不处于 `in_progress`、`waiting_human`，且没有 `queued`、`starting`、`running` 的 Run；否则拒绝并提示先结束或取消。恢复只清除归档字段并递增 revision，不改变状态。
- 归档期间 Work 只读：状态流转、元数据修改、项目关联、Plan/Step、Run 与 Artifact/Decision/Promotion 的写入一律拒绝（`WORK_ARCHIVED`），只允许恢复或删除。
- 永久删除是物理移除 Work 聚合，不可恢复。仅当 Work 没有 Plan、Step、Plan Decision、Run、Artifact、Artifact Decision 或 Promotion，且状态不处于 `in_progress`、`waiting_human`、`blocked` 时允许；否则返回 `WORK_DELETE_BLOCKED` 并提示改用归档。删除使用 `expectedRevision`；目标已不存在时幂等返回 `deleted: false`。
- 删除前页面必须二次确认并说明证据范围与不可恢复后果；删除成功后列表、详情、项目关联和首页工作列表立即不再显示该 Work。
- 工作中心归档、恢复和删除回执只更新其实际目标；请求过程中切换 Work 不会覆盖或关闭当前详情。成功后按当前筛选刷新列表，较旧的同一 Work 读取回执不得覆盖较新的修订。Host 的 revision、归档和删除门禁不变。

### 2.2 主控绑定与任务单关联

- Work 可持久保存可选的主控绑定 `mainControl`（会话 ID、工作区根、项目锚点、绑定时间与主体）。绑定不是状态变更：不追加状态历史、不改变 `status`，也不要求 Work 先进入 `ready` 或 `in_progress`；旧行没有该字段时按未绑定读取。
- Work 可为无项目、单项目或多项目。Work 主控会话以 `sa-work-<workId>` 确定性生成；工作区根优先取主关联/首个可访问关联项目的根，无项目时取工作台工作区根。重复打开复用同一个会话，绑定已存在且会话/工作区/项目锚点一致时不递增 revision。
- Work 主控创建 Ticket 时，由服务按调用方会话自动写入 `{kind:'work', id, title}` 关联；Work 有可访问项目关联时，Ticket 的 `projectId` 必须是关联项目之一，否则拒绝建单。无项目 Work 不因建单自动新增项目关联，主控必须先让用户显式选择项目。
- Work 详情展示关联 Ticket 的 `status`、`stage`、`waitingOn` 与 `open`；它们是 SuperAgent 的只读投影，不驱动 Work 状态，也不得用 Ticket 成功代替 Work 完成门禁。Work 列表与首页显示「已交给主控」是绑定事实，不是 Work 状态。
- 旧 Ticket 没有 `work` 链接时保持原状：不按标题、目标文本或同项目推断关联；只有显式 work 链接、直接 Ticket 来源或共享来源资产才建立投影。

## 3. Plan 与 Step

- 一个 Work 可有多个版本化 Plan；Plan 保存目标快照、非目标、验收条件、状态、修订号及变更历史。未接受且没有执行历史的 Plan 可在 revision CAS 下原地修改；已接受/激活或已有执行历史的 Plan 修改必须创建后继版本并保留旧版。终态 Plan 不可改写。
- Plan 的接受与变更审批绑定精确的 Work、Plan ID、Plan 版本、revision 和策略版本；不同决策类型不可互换。含活动 Step 的重规划须明确活动 Run 继续或停止后重规划。
- Step 是 Plan 内的可调度单元，声明目标、顺序、DAG 依赖、能力需求、输入、预期成果、验收条件、重试策略、超时、授权配置及可选上下文策略。依赖必须同属一个 Plan、引用存在且无环；仅当依赖已成功或经显式授权跳过才满足。
- Step 成功必须由显式验收操作绑定同一 Step 的最新成功 Run，并记录验收人、时间和理由。Agent 自述、Session 成功或旧 Run 成功都不能直接置为 succeeded。
- 历史 Ticket.plan/stages 可通过只读适配投影到 Work 视图；兼容投影不是 Work Plan 的可写真相源，也不把旧 Ticket 状态迁移为 Work 状态。

## 4. Run 与上下文

- Run 是一次真实执行尝试，已绑定会话的 Run 刷新时若会话缺失、分派不符或已切换会话，保留原绑定和证据；若已切换但原会话仍可核实失败、超时、中断或取消，仅补齐尚未终结 Run 的原会话终态、时间和错误，不以新会话或原会话成功推断工作成功。报告与审核只关联匹配的分派及会话，同一分派有多次会话时不追加仅有分派标识的 Eval。Run 保留原执行系统的 Ticket、Assignment、Session、Task 或 Python run ID；重试创建新的 Run，并以 `retryOfRunId`、attempt 和理由串接历史。状态包括 queued、starting、running 与 succeeded、failed、timed_out、canceled、interrupted、rejected 等终态。
- Agent、Workbench Task 与 Python 测试等适配器只把原系统状态和证据投影到 Work Run，不夺取原系统的生命周期写入权。SuperAgent Run 已绑定 Assignment 后，只匹配同一 Ticket 下这次 Assignment；快照缺项不从活动或最近一次执行补状态和证据。取消应委托原执行系统并等待其确认；无法证明进程已清理不得伪报取消。重启恢复不自动重放执行或授权。
- 关键执行绑定 Context Manifest，记录来源标识、locator、revision、checksum、访问决定、新鲜度、纳入原因及 Step 上下文策略。清单不复制权威资产正文。测试请求按当前已登记且允许访问的同一项目执行用例目录解析精确 caseId，唯一且已实现的自动化用例不必重复登记功能用例；无执行目录匹配时仍兼容同项目唯一功能用例，歧义、未实现自动化用例、跨项目或找不到来源均继续阻断。必需上下文缺失、拒绝或权限未知时阻断；过期内容依策略阻断或要求绑定该清单的明确人工确认。确认后仍需复核当前项目访问及 Work/Plan/Step revision。
- Work 绑定测试 Run 在创建运行记录前解析托管 Python Runtime（高级解释器覆盖仍按原有规则处理），Runtime 未就绪时不得创建 Run 或 Task。测试 Run 的执行进程成功不等于测试通过；有效通过需保留 Python Runtime 的完整归档与有效通过结论及测试结果证据。

## 5. Artifact、Decision 与项目资产

- Artifact 是 Work 的可追踪成果元数据及版本引用；正文保留在源 locator，不复制成第二份权威内容。内容版本追加、顺序连续并保留旧 locator/checksum/sourceRefs；非链接成果需 SHA-256，链接只接受 HTTPS，路径/协议须通过安全校验。已提交、审核中、接受、归档或被替代的版本不可被原位覆盖。
- Artifact 生命周期由 generated、submitted、under_review、accepted、rejected、archived、superseded 等状态表达。评审 Decision 精确绑定 Artifact ID、版本、revision 和策略版本；提交、开始评审、批准/拒绝执行幂等与 revision 校验。
- 正式资产晋升必须先建立批准的 Promotion Decision，再调用现有目标领域服务。当前适配范围为 document Artifact → Requirement Version Draft、analysis → Proposal、test_report → Defect、code_change → UI Design Baseline；需求仍须走原有人工审批与启用流程。Promotion 保存目标资产 ID、revision/version、来源 Work/Artifact/版本和结果，失败可用同一幂等请求安全重试。未支持的类型不得显示为已晋升。
- 只有目标领域服务成功后，替代成果才可把旧 Artifact 标记 superseded；失败或处理中保留原状态。Work 与 Artifact/Decision/Promotion 的跨域操作采用持久记录、幂等和补偿，不宣称跨领域事务原子性。

## 6. Work 完成门禁

服务端重算完成资格，客户端不能提交布尔值绕过。最新 Plan 必须为 `completed`，至少包含一个 Step，且有绑定该 Plan 版本与 revision、未过期的已批准接受 Decision；Plan 不得有待处理 Decision。每个 Step 必须 `succeeded`，或由非系统主体带理由显式 `skipped`；succeeded Step 必须绑定同一 Step 的最新成功 Run。测试 Run 必须有完整归档、`effectivePass=true` 和 test_result EvidenceRef；声明预期成果的 Step 必须具备足量 output/report/review/test-result evidence 且对应 Artifact 已 accepted；Agent Run 需保留 report/eval/review 证据；其他执行器 Run 需保留至少一个证据引用。Work 不得有 pending Artifact Decision 或未成功 Promotion，并且当前状态需允许转为 completed。任何条件不满足时返回具体 blocker。 工作详情对进行中的 Work 读取此服务端门禁，显示当前修订对应的缺项及可重新检查入口；读取失败、未知、修订不匹配或任一阻塞时不允许提交完成。仅门禁明确允许时可填写原因并确认「完成工作任务」，提交后服务端再次按同一修订校验；失败保留原因与原状态，不自动重试或改写执行证据。

## 7. 边界

- Work 与 SuperAgent Ticket 保持独立聚合和存储；旧 Ticket 仅作只读兼容关联。Work 完成不自动关闭缺陷、启用需求或改变项目阶段。
- Project Context 读取服从当前项目注册与访问校验；历史 Context Manifest 仅作为当时执行证据，不作为当前授权凭证。
- SuperAgent 的 Capability Catalog 是只读能力目录，汇总可用 Agent、Workbench Tool 与 Python Test Engine 的描述、输入输出 schema、范围、权限、可用性和健康信息；它不证明执行成功，也不授予权限。
- SuperAgent Run Center 只读汇总 Ticket、Assignment、Session、报告、事件和隔离资源，展示诊断与可用动作；隔离租约按执行意图阻止同一项目的冲突写运行，Git 项目优先使用独立 Worktree，非 Git 项目使用隔离副本，测试数据、报告目录与端口按租约隔离。失败清理需保留诊断，不伪装资源已释放。
- `migrationCheck` 是只读演练：按项目生成确定性源/目标快照、dry-run 差异与影子读对账；不写目标域、不切换真相源、不代表迁移已执行。任何真实迁移须另行明确范围、备份、恢复和批准。

### Work 执行历史中的测试步骤验收

仅当前活跃 Plan 的可验收 Step、最新成功测试 Run（完整归档、effectivePass=true、test_result EvidenceRef）可显式发起步骤验收。历史只读、旧尝试、失败、未归档、不可验收状态及依赖未完成不得出现验收操作。操作绑定所见 Work/Plan/Step 修订与 Run ID，需要用户填写原因；取消不写入，失败保留原因，不自动重试或更新 CAS；成功回传 Work 以刷新计划和完成门禁。服务端仍独立校验所有条件，不把执行成功自动当成验收成功。

### 直接发起 Work 测试

进行中的 Work 的当前活跃计划中尚未执行的就绪步骤可显式选择已关联项目、测试环境及已登记且唯一实现的自动化用例，发起原生 Work 测试 Run；此入口按完整用例执行（含其全部参数实例），不伪装成实例级选择，不使用默认全量测试或独立 Task。选择和错误留在原页面，环境预检不通过即阻断；传入所见 Work 修订、准确 Step/项目/环境/caseId 及稳定幂等键，不自动重试或绕过授权；响应可能是准备、拒绝或需确认，不等同于通过。成功创建的 Run 回读至 Work 执行历史；后续尝试必须遵守原有重试治理。

工作台浮动状态提示不得拦截其下方表单、按钮或输入的指针事件；关闭按钮仍可独立点击、键盘聚焦，状态提示自动消失与读屏语义保持不变。

Work 执行历史的 Run 状态卡与状态时间线统一使用执行命名空间：执行成功是蓝色执行结果，不代替绿色的实际测试有效通过/工作验收；未知值显示中性未知，排队与失败分离。
