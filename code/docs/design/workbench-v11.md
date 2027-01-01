---
title: DSH Workbench V11 · 从离线原型到桌面插件的重构方案
status: draft
type: design
---
# DSH Workbench V11 重构方案
**评审稿 · 尚未实施。** 对照 `DSH-Workbench-Business-Agent-Prototype-V11-Full.html` 与 `work/workbench-ui-v11` 上基于 `5d7133a1` 的本地修改。V11 指界面目标，插件包仍有独立版本。文中“拟增”名称和交互需评审，当前行为以[导航规格](../modules/workbench-cockpit.md)、[工作台](../modules/workbench.md)、[Work](../modules/work.md)、[SuperAgent](../modules/superagent.md)和[测试引擎](../modules/test-engine.md)为准。
**首个验收点**是打开真实 Harness，选择一个已有项目，从首屏看到目标、卡点和产出，点失败项直达证据，返回原目标。先把这条路径做成可对照的桌面样板，确认后扩展到画布和 QA。不要先重写调度器，也不能只给现有列表换样式。
## 1　现状与评审边界
当前 `WorkbenchModeShell` 只有工作空间、项目推进、Agent 中心、工作台配置四个主要入口。`Cockpit.ProjectOverview` 的 `projects` 是跨项目汇总，`CurrentProjectOverview` 是验收与证据下钻。两者都缺少原型首屏的单项目组织。`ImmersiveProgress` 是列表、看板、右侧证据三栏。`Automation` 是接口和业务两个分区。上一轮新增的文件选择、交接、展开按钮可复用，不能据此认定 V11 已完成。
|设计编号|需要先变更的产品约定|保留的约束|
|---|---|---|
|D1 导航与总览|修改 `workbench-cockpit.md` 的固定标题、分区层级、跨项目默认页。V11 第一项为单项目“项目总览”，跨项目页名为“全部项目”|Harness 只注册现有插件入口。已登记的场景、不可用原因、跨项目工作、原生返回都要可达。没有有效选择时不自动选首个项目|
|D2 目标与主控|评审 `work.md` 与 `superagent.md` 的画布视图、上下文返回及决策呈现|保留 Work 分页、历史只读、作用域核验、原生会话、Host 审批及执行规则。多项目 Work 不能因 UI 选择改变归属|
|D3 专业页面与配置|在 `workbench.md` 明确主入口与专业编辑的分工、可配置 Git 范围|现有角色预设、文档版本、UI 设计、团队、扩展、变更分析与 Git 治理继续可用。原型角色切换只决定展示偏好|
|D4 测试专项|评审 `workbench.md` 的两分区导航、方案批量保存和签字规则，以及 `test-engine.md` 的步骤证据与复验契约|保留键盘操作、现有 pytest、评审启用、环境放行、独立归档与有效通过判定。离线响应文件不作为正式运行|
## 2　Client 如何重排
下文路径相对 `packages/dev-workbench/src/`。`client/` 简写 C，`client/modules/` 简写 M，`superagent/client/` 简写 S。括号内“新”表示拟新增组件。局部替换已有视图，不在插件中嵌入原型 HTML 或复制原型 localStorage。
|页面|进入后先看到什么、点哪里|改动位置和保留路径|
|---|---|---|
|外壳与导航|左上项目选择器，下方“全部项目 / 接入项目”。工作区含项目总览、待我决定、推进画布。专业工作含测试专项、版本计划、需求与问题、研发与交付、文档与资料、Git 环境。管理含 Agent 中心、初始化与配置。底部主控与返回 Harness|C 的 `index.ts` 保留 `sidebar.panellist` 和 mode 生命周期。重排 `WorkbenchModeShell.tsx`、`Workbench.tsx`、`navigation.ts`、`workbenchMode.ts`。专业菜单由 `scenarios/registry.ts` 与项目组合产生，隐藏项不可绕过授权。去掉同一位置重复的两排导航|
|项目总览|项目名、负责人、实际分支、版本与计划日期，主操作“发起目标”。左侧业务目标整行进画布，下一段待我决定按影响排序。右侧 Agent 动态、测试交付物、测试与风险。点击指标、日志、报告直达对应版本的证据|M 新 `ProjectHome`。从 `Cockpit.tsx` 提取待决行，保留 `projects` 为全部项目入口，`overview` 仍是产品生命线，新增 `project-home`。`CurrentProjectOverview.tsx` 保留为验收详情。跨项目待办必须明确标注范围，不混入单项目数字|
|接入与发起|本地目录、已有仓库或新项目，先选来源、说目标，Agent 给出扫描摘要、待确认项和建议下一步。接入完成直达原目标或测试专项，不再重复选项目|M 的 `ProjectOnboarding`、`ProjectInitPanel` 复用检查、预览、执行、恢复。`Home` 与 `WorkEntry` 合并入口。接入失败留在原步骤，初始化未登记成功不得创建生产任务|
|推进画布|无选中目标显示目标清单，选中后显示目标切换、依赖节点、执行进度、当前阻塞与下一步。可切协作画布、清单、泳道与事件、历史。点节点在中央查看预期、实际、差异、工作区、证据和决策|S 的 `ImmersiveProgress` 拆出目标选择、画布和详情。沿用 `BoardPanel` 能力、`TaskResultSummary`、`DecisionEvidence`。图用 Plan 下 Step 的 `dependsOn`，不凭编号连线。仅有旧 Ticket 时用只读适配，缺计划显示待规划|
|主控与专业会话|从任一页面带来源进入中央会话，标题标明项目和工作，左上返回原处。若当前项目没有选定 Work，先给继续已有目标或发起目标，专业咨询走原预设，不隐式建单|沿用 `workbench.mode.progress`、S 的 `immersiveWorkSession.ts`、`PreparedWorkConversation` 与 `ChatTab` 的原生会话能力。只读执行记录不挂输入框。草稿按会话隔离。不得自行造 sessionId、复制消息或替用户发送|
|需求、版本、资料、交付|一句话发起，Agent 补背景、范围、异常和可验证预期。先给可读摘要和差异，高级编辑按需展开。需求变更回到影响清单，发布前对照证据|M 的 `Requirements`、`RequirementIntakeDialog`、`RequirementVersionDialog`、`Releases`、`ProductDocs`、`Proposals`、`DevTasks`、`Changes`、`ProjectFiles`、`UiDesignAssets` 复用校验与服务。复杂表单提取到中央，保留短确认、专业手填、批量、历史与基线|
|Git 与管理|项目配置展示基线、目标分支、Agent 隔离规则与分支名预览。Git 环境管登录、仓库、代理。任务详情显示实际分支、工作区、变更、PR 和冲突|M 的 `ProjectConfig`、`ProjectGitSummary`、`GitEnvironment`、`TeamPolicy`、`AgentRecords`。先读后写，策略不可用时显示原因。Agent 中心保留跨项目运行总览、团队、扩展与执行记录|
**布局基准。** 以插件可用宽度为准。1275 像素原型侧栏约 212、顶栏 52、内容边距 40，主体左右约 2∶1，分区用细线，避免多层卡片。标题 20–24、正文 14、辅助 12–13。用宿主主题变量映射白灰底、低饱和蓝主操作、红色阻断，状态配文字和图标。深色及高对比主题保留可读性。只给展开与切换短过渡，尊重减少动效。
**窄屏。** 1015 对照原型收起侧栏，优先保留内容。768 及以下按任务逐栏切换，390 保留项目、返回、一个主动作，画布有等价顺序列表。键盘可到达每行，页签支持方向键及 Home/End。对话返回恢复焦点与滚动。骨架占位与实页同尺寸。长路径和 JSON 只在局部滚动。
**组件分拆。** 新外壳只承担工作区选择、面包屑、返回和主内容槽。各专业页向外壳提供标题与就地动作，不自绘第二套顶栏。C 与 S 的 `styles.css` 先提取主题变量和通用行、状态、证据布局，再将页面样式限定在各自组件根节点。每迁一页删除已无引用的旧选择器，禁止继续叠加全局覆盖。
**画布细节。** 按依赖拓扑分列，同层按计划顺序排，卡片显示编号、任务、下一动作、执行人、轮次。连线跟随容器重排。保留按状态分栏、异常筛选、缩放、任务与成果两个进度。聚焦节点高亮前后依赖，缺边或环路明确提示并降级列表。依赖允许并行不代表槽位已开工。
## 3　上下文与数据来源
C 的 `store.ts` 继续管理项目、过滤、草稿和加载。新增统一导航状态与返回栈（新 `workspaceNavigation.ts`），模式、路由、业务选择共用一次导航提交。旧 `home` 仍可发起工作，旧 `projects` 仍到全部项目。旧自动化页按原 tab 恢复。兼容既有深链和从 Harness 主控反向进入。
- 高优先级为用户主动打开且已核验的来源，其次是该工作区最近一次有效项目。首开无项目进入接入页，有多个且未选择时显示全部项目。无权限或已删除时说明原因，让用户重选。切换项目递增 `contextGeneration`，终止旧读取、拒收迟到结果，正在跑的任务继续归原项目。
- “当前目标”来自用户点选、来源绑定或当前项目内复核有效的记忆。显示标题和可切换清单，不把最新/首条 Work 偷设成当前目标。跨项目或无项目工作保留在工作清单，未核验关联不能打开主控。
- 每个返回点保存工作区标识、projectId、section、workId、planId、stepId、workRunId、ticketId、testRunId、caseId、scenarioStepId、artifactId/version 中适用字段，以及过滤、页签、滚动和焦点。只持久化可恢复标识，不存令牌和响应正文。切换前保护未保存编辑。刷新重新鉴权和读取，目标失效回最近有效父页。
- Work 是业务目标，Plan 是带验收标准的计划版本，Step 是执行节点，Work Run 是尝试，Ticket 是调度单，测试 taskId 对应运行进程，测试 runId 对应归档。Step 与场景内部步骤分开命名，版本测试计划的 planId 不复用 Work 计划 ID。成果以 Artifact 版本及来源证据核对。
- 首页目标行标明“已验收步骤 / 当前计划有效步骤”，按 `acceptedRunId` 核验，跳过另列。执行进度、业务验收、QA 有效通过分别计算。无计划、无数据、读取失败、依赖阻塞、未授权分开显示。待决按项目、来源类型、对象和待决版本去重，数量与列表采用同一范围。没有真实负责人或日期就显示未指定，不补演示数据。
## 4　插件 Host、Harness 与 Python 分工
**先复用，再补缺口。** 不改 Electron、原生会话、身份系统、全局槽位或 Harness 核心。由现有 `host/index.ts` 的 `TestWorkbench` 暴露 Typert Remote，`shared/api.ts` 定义传输类型，`client/api.ts` 统一适配。工作域写操作仍走 `work/service.ts`。跨域只通过 `shared/ports.ts`、`shared/registry.ts` 的内部端口取受限投影，不查询对方底表，不允许浏览器决定权限。
|接口组|现在能用|拟增或调整，名称为设计草案|
|---|---|---|
|H1 首页|`workspace`、`project`、`releases`、`listWorkPage`、`cockpit`、`overview`、`historyPage` 已有。跨项目摘要不等于单项目待办，列表第一页也不能作为总数|先做 Client 适配验证布局。正式首屏用拟增 `projectHome({projectId,cursor?,limit?})` 单项目有界读模型。`host/project-home.ts` 汇合授权 Work、待决、活动、产出索引、风险与版本，每区返回数据、范围、来源时间及可重试错误。仅传引用和摘要，不逐行拉详情、原始日志或大文件|
|H2 画布与主控|`getWork`、`listWorkPlans`、`listWorkSteps`、`listWorkRunsPage`、`listWorkTicketLinks`、`getWorkCompletionGate`、`listWorkArtifacts` 与 `getWorkArtifact`|首版沿用既有调用按选中 Work 懒加载。新增只读映射函数统一节点的前置、下一处理人、等待原因、证据引用和允许操作。旧计划适配器保持只读。只有测到跨域重复查询后才增明细 Remote。历史 Run 连同归档分页读取|
|H3 Agent 与写操作|`inspectProjectInit` → `prepareProjectInit` → `executeProjectInit` → `getProjectInitStatus`。`createWork`、`transitionWorkPlan`、`startWorkAgentRun`、`startWorkTestRun`、`acceptWorkStep` 和成果决策已分开|复用已有主控绑定与工具。`superagent/host/service.ts`、`dispatch.ts`、`eval.ts`、`policy.ts` 管调度与门禁。提议以结构化草案呈现，缺明确字段再补草案解析。模型输出不直接改状态。所有命令在 Host 重读对象版本和权限，失效返回新差异，超时先查原请求|
|H4 Git 设置|`projectGitStatus`、`gitEnvCheck`、`pushBranch`、`createPr`、`prStatus`、`prMerge` 与 SuperAgent 的隔离和 Git 执行路径各有边界|先展示生效策略与来源。若现有策略缺项目级字段，拟增 `projectBranchPolicy` 读写与预览。存储归原项目策略，校验基线、受保护分支、命名冲突、隔离租约、写入范围。`superagent/host/isolation.ts`、`git.ts`、`policy.ts` 在新任务执行前再判。禁止用 UI 开关绕过仓库规则或放宽授权，存量分支不重命名|
|H5 方案批量落库|`automation`、`importOpenApi` 预览/确认、`saveAutomation` 单资产写入，`runtime/dev_workbench/automation.py` 已有解析、引用校验、写锁、revision|拟增 `previewAutomationPlan` / `applyAutomationPlan`。输入项目、基线 revision、定义/用例/场景草案，预览返回增改、冲突、缺证据和摘要指纹。确认校验指纹、expectedRevision、幂等键与人工权限。Python 在同一锁内整体验证、暂存、记录恢复点并发布，崩溃可恢复，读端不可见半套资产。无法保证时禁止批量提交，保留单项编辑|
|H6 执行与取证|`collect` → `preview` → `start`，`task`、`logs`、`stop`、`artifact`、`historyPage`。现有 RunRequest 可按用例、nodeid、上轮失败选取|拟增 `testTrace` 分页读步骤、`previewStepReplay` / `startStepReplay` 单步诊断。`host/tasks.ts` 和 `host/environment-gate.ts` 复用运行互斥、环境与取消，Python 在 `runtime/core/runner/` 和 `testrunner/evidence.py` 补充步骤索引及执行证据。诊断与正式测试分开记账|
|H7 缺陷、交接与签字|`createDefect`、`updateDefect`、`submitWorkArtifact`、`startWorkArtifactReview`、`decideWorkArtifact`、`appendWorkRunEvidence`|用现有来源关系串联原失败、返工 Work、修复版本和新归档。拟增 `qaReview` 命令验证签字主体、复验范围、归档和修复绑定，写版本化报告审核记录。优先落既有成果决策，若无法证明独立身份，只显示“待独立复核”，不得以切换角色充当签字|
**新增接口的共同要求。** 核验调用方、工作区、项目、场景和对象归属。`host/call-session.ts`、`host/tools.ts` 分开维护 Remote 与 Agent 可调用工具。拒绝把审批、签字、发布默认开放给 Agent。查询可取消，事件只失效相关缓存，页面不可见停止刷新。写入对照预期版本，重试沿用幂等键，不因切页重发。旧插件缺能力时显式降级，不造模拟成功。
**失败交接示例。** 以 `{projectId,workId?,testRunId,caseId,nodeid,scenarioStepId?,attempt,environmentRevision,assetRevision,evidenceRef}` 定位现场。Host 从不可变归档解析脱敏请求、响应、预期、实际、清理结果和来源摘要。只交引用与必要差异，屏蔽令牌、Cookie、凭据和敏感字段。禁止传任意文件路径、自由执行命令或依赖 `cases[2]` 这类易漂移序号。
**首页字段归属。** H1 的目标来自项目授权范围内的 Work 和当前 Plan，待决合并资产待办与有权处理的人工决策。Agent 动态从已绑定 Ticket、实际执行批次与排队状态投影。交付物由成果版本关联报告、日志或测试归档，例如点压测指标到该轮分位数与环境，点复现日志到相应缺陷的失败请求。风险按明确测试范围和时间显示。单个分区超时不拖垮全页，未知不折算成零。
**拟议的 Agent 草案。** 复用现有场景入口、能力目录和工作流，不把“让 Agent 做”实现为固定提示词按钮。草案携带来源引用及 revision、目标、验收样例、依赖、需要用户判断的问题、拟执行动作与风险。Client 展示可逐项纠正的差异。Host 只接受白名单结构并重新校验来源。模型未连接时可手工继续或稍后恢复，无依据的断言标为待确认。只读咨询不建 Ticket。
## 5　人和 Agent 怎样配合
**业务路径。** 以报销审批为例。人说“超过 5000 元由财务复核”，Agent 读当前需求和任务、提示重复、给出 4999/5000/5001 的预期与拆解。只追问不能由资料判断的问题。确认目标后沿用同一个 Work 和主控，核准计划与授权后才派工。读写、测试、验收、发布分开授权，输入一句话不等于授权全部过程。
1. 开发中改成“含 5000 元”。主控展示旧新差异、受影响页面、用例、在途执行和需重验项。走 `requirementVersionCreateDraft`、`requirementVersionCompare`、评审、激活预检与人工生效。旧 active 正文冻结。新计划接替旧计划，未确认前不影响原基线，已启动任务的暂停或取消走原流程。
2. 5000 元仍直通时，失败节点显示“预期进入财务复核 / 实际直接通过”。人从当前节点交接，Agent 携原证据修复并提交新尝试。旧结果只读，受影响步骤未重新验证前不能以旧通过解除阻断。
3. 测试通过但人发现审批记录没有显示复核人，可在同一成果写原因并拒收。`decideWorkArtifact` 针对原版本，新增修复版本，回原验收项看差异。若属于新增范围走需求变更。人工认可后分别执行必要的成果审核、步骤验收和 Work 完成校验。`canComplete` 只说明允许完成，不代表已完成或已发布。
**状态优先级。** 安全或授权阻断先说明如何恢复，其次突出需要人判断的失败、决策、验收，再显示 Agent 正在做什么。缺证据显示“补取证据”，排队显示等待槽位。Agent 完成、归档完整、测试有效通过、QA 确认、业务验收和正式发布各有来源，不能互相代替。
## 6　独立 QA 从零接手
以 `scenarios/definitions/testing.ts` 的入口与可见性为准。现有六个 section 继续兼容路由，`automation` 内分定义、用例和场景，执行中的历史独立呈现为报告。套件管理需要补视图及配置授权，不能只改页签名字。测试工程师可独立发起专项，无需先编造一条业务需求或开发 Ticket。没有环境时可设计，禁止真实发送。
|V11 工作区|Client 改动与主操作|Host / Runtime 的边界|
|---|---|---|
|测试用例、接口定义|M 的 `Cases`、`Automation` 拆出专项开始页、覆盖矩阵、导入预览。选择 OpenAPI、让 Agent 从获准资料起草或手动录入。一次核对依赖、正负例、环境、断言和清理|H5 草案先预览，无资料只提示缺口。保存与评审分开。无用例不可提交回归。限制文件类型、大小及外部引用，保留已有定义冲突|
|接口用例|左集合，中间方法和路径、参数、路径变量、请求头、正文、认证与环境、断言，下方响应、预期与实际、发送快照、历史。切换请求保留各自草稿|映射 `_query/_path/_headers/_json` 和 `assertionsJson`。认证走受控环境，不能把 auth 当普通请求头落库。JSON 高级编辑往返不得丢字段。现有编译器不支持的正文类型只读提示。正式发送必须是已保存、已评审、已启用的准确范围|
|业务场景|新场景编辑器与时间轴，逐步展示提取变量、依赖、耗时、请求响应、断言、跳过和清理。失败定位原步骤，单击回方案|沿用 `steps/cleanupSteps/extractsJson` 与 `compile_case` 校验。H6 采集脱敏快照，缺失时标明未采集。旧归档只展示真实字段，不补造请求|
|环境与数据、自动化套件、测试执行|M 的 `EnvironmentManager`、`EnvironmentTables`、`ExecutionItems`、`Execution`。Agent 推荐范围和风险，用户确认实际环境、套件、数据与副作用，运行中可停|默认复用已配置套件、收集和预览。脚本、数据与凭据按各自主权限处理。环境异常人工放行保留原因且不计有效通过。历史与当前进程不混用|
|缺陷与复验、质量分析、测试报告|M 的 `Defects`、`Analysis`、`Reports`、`Artifacts`。从失败直达 Agent、修复、复验、QA 审核与导出。报告可跳回两个现场|H7 仅建议合并同一原因的接口和场景失败，由人核对。按稳定标识去重，保留全部证据。功能覆盖、接口用例、场景、场景步骤分别计数，测试报告与业务交付分离|
**复验约束。** 复验前比对服务版本、环境、用例与变量快照。上游提取值有效且无危险副作用才允许诊断原步骤。过期、数据已消费或有写入风险时，解释原因，确认后重建隔离前置或整链重跑，清理失败单列。任何一次测试均有新归档，关联原 run。单步成功只证明局部修复，完整回归与独立 QA 决策不可省略。
**可复现样例。** 以 V11 快递柜样例从空项目导入乱序契约，预览 3 个接口、6 条用例、1 个三步场景。按入柜、查询、取件传递 parcelId。查询 HTTP 200 但 state 为 LOST，预期 STORED。对照样例首轮 6 通过、2 失败、1 跳过，保留两个现场；修复后单步诊断，再整链 9 项通过仍待 QA。这里的 9 是 6 条用例加 3 个步骤。真实验收用可控服务并对照归档，不能用导入响应代替服务实测。
## 7　实施顺序与停止条件
|阶段|负责范围与依赖|本阶段通过条件|
|---|---|---|
|M0 对齐基准|产品、设计、QA 先确认 D1–D4 的规格差异与角色边界。按当前原型留存各页状态与可见入口清单，登记新旧路由映射|每个已有操作有去处。单项目首屏、完整画布、主控和 QA 取证均有参考图、状态与可比较的测试数据。现行规格变更先于对应实现|
|M1 真实桌面样板|Client 先拆壳与路由，Host 配合 H1。仅在同一入口内设置可回退的预览开关，旧布局共用服务|接入或选择项目 → 项目总览 → 目标 / 失败证据 → 返回。真实宿主同宽对照通过再铺开，不能用当前的跨项目表格代替|
|M2 业务闭环|依赖 M1。Client 做画布、中央主控、版本差异与验收。Host 做 H2/H3 的关联、权限和并发校验|用报销项目经历中途改需求、失败、拒收、修复和再次验收。刷新重进不重复建单，证据和归档无覆盖|
|M3 测试专项|依赖 M1 的上下文及 M2 的主控交接。按 H5 批量准备、H6 取证与复验、H7 审核逐段交付|测试工程师独立从空资产跑快递柜路径。未完成时保留原专业工具，已知不支持的动作不可展示为成功|
|M4 专业模块与发布核对|依赖 M1，Git 与资料可和 M2/M3 分开推进。先读后写 H4。完成专业页迁移、兼容验证和文档收口|专业入口清单逐项无损，旧数据可读、无越权、回退演练通过。只有指定安装目标后才部署，人工完成视觉与业务验收再切默认|
**兼容与回退。** 先发布增量可选契约和能力探测，再切新视图。首轮不重写 Work、Ticket、历史报告或会话存储。新增证据用带 schema 版本的附属索引引用原始归档。不可逆写入或变更存储格式前单独评审迁移、备份与恢复。新旧 Client 不同时执行命令。发现跨项目串写、误发消息、证据覆盖、错误放行或旧入口失效立即停用新写路径，保留现场并切回原视图。不能用回退删除已生成的数据。
## 8　如何验收
- **视觉与可达性。** 同一测试项目、同一页面状态、相同可用宽度分别采集离线参考与真实 Harness。1275、1015、768、390 检查导航、首屏优先级、内容列、主操作、空态、加载、长标题、不可用状态、键盘和返回。宿主标题栏、真实身份、原生输入与权限提示列入允许差异。其余偏差逐项记录，人工确认前不能称还原。
- **连贯性。** 从首页一击打开目标或证据，一次返回恢复标记项。启动后不得再次填写已知项目、用例、环境、失败内容或计划编号。打开历史、切换项目、刷新、晚回包、并发更新、取消、失去权限均要验证；错误不能转成空数据。
- **Host 与运行。** 独立验证跨项目拒绝、旧版本写入冲突、重复提交、并发写中断恢复、运行取消、证据脱敏、旧包降级、独立签字失败与保护分支阻断。新旧场景组合均走现有检查。验证真实用户授予的操作，禁止伪造运行或人为推进状态。
- **发布证据。** `code/` 内执行 `pnpm verify`，涉及 Python 执行 `pnpm verify:full`，另做目标宿主启动与包内容核对。保存真实桌面对照、业务与 QA 两条走查、失败重试及恢复记录。分别记录“代码检查、插件安装、视觉验收、真实业务验收”结果，任何一项不能替代另一项。
