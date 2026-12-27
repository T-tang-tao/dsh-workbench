---
title: 研发场景包静态架构审计
type: design
status: draft
updated: 2026-12-08
issues: 170
---

# SCENE-001 场景包化首轮静态审计（工作稿）

状态：待完整审计、评审；不作为已确认的业务规格。
Issue：#170；版本集成分支：release/scenario-packages；审计基线：d276b2e6bb16b6e46f5014954770ebbfc1b664e2（现有插件版本 0.1.6）。

## 目标与约束

仅 DSH Workbench 软件研发产品。保留单一 dsh-dev-workbench 插件与现有 DSH/Cordis/Typert 运行方式，复用 DSH Session、Preset、工具、Skills、存储、Host 生命周期。不是新运行框架，不涉及 AI Trading OS，不设独立公共 Core 仓库。首期推荐构建时内置场景装配，而非任意第三方动态代码加载或场景商店。用户打开场景即进入专属 UI 和相关业务入口，可组合启用多个场景。启用/隐藏是产品配置，不等于权限。

## 证据范围

已获取完整 Git tree（1152 路径，未截断）；阅读 code/AGENTS.md、code/docs/architecture.md 和关键源码的入口片段。以下路径相对 code/packages/dev-workbench/。未逐文件阅读整个仓库，未运行构建、测试或 DSH；以下发现仅为静态首轮结果。

| 证据路径/符号 | 观察 | 改造方向/待核实 |
| --- | --- | --- |
| src/client/navigation.ts: DomainId, SectionId, workspaceGroups, projectSections, domainList, sectionIcons | 全局业务导航、固定联合类型、分组和图标集中声明；已有 legacy alias | 将业务页面声明归属场景，保持全局 shell 域及旧链接解析；完整审计 alias、hidden、排序及 project/env 约束 |
| src/client/Workbench.tsx: sections, refreshableSections, assetPollingSections | 集中导入业务组件、固定组件映射与刷新/轮询策略 | 场景贡献 page descriptor，包含加载/刷新策略；保留共享 ErrorBoundary、project context、shell，禁止重复请求 |
| src/client/index.ts: apply, navigate, WorkbenchStore | DSH UI slot、Remote mount、共享 store、路由与 SuperAgent 交接 | 保留唯一 host UI 装配入口；导航依赖注册描述，不另建宿主 |
| src/client/store.ts: WorkbenchState, initialSections, WorkbenchStore | Domain/Section 与状态绑定、项目记忆、共享资产读模型 | 公共 store 保留共享状态，场景专属状态按需隔离；先查所有消费点与持久化兼容 |
| src/client/entryCards.ts: ENTRY_CARDS, entryCardContext | 工作入口集中声明 preset、kind、stages、expected、objective | 场景提供入口卡定义，继续走原有 Work / handoff |
| src/client/stages.ts: STAGE_TARGETS, stageProgress, gateSummary | 研发生命线跨场景映射与资产门禁 | 跨场景生命周期仍由公共业务服务投影，不在多个场景各建状态机 |
| src/client/agent.ts: AgentPreset, AgentContext, HandoffRequest | 专业会话及主控 handoff 依赖项目和阶段，现行客户端 preset union 有限 | 场景引用现行能力 ID，保留 handoff 约束；审计全量调用和角色校验 |
| src/host/index.ts | 聚合众多业务 API、UiDesignService、RuntimeManager、项目、反馈、Git、Work、SuperAgent | 先厘清业务 handler ownership；保持 Remote namespace 与生成 API 兼容，渐进提取，不机械拆文件 |
| src/host/tools.ts: descriptors | 工具集中描述，含资产、环境、测试和代码变更能力 | 场景声明已有能力引用，查工具注册与授权矩阵；不得将 UI 隐藏当作授权 |
| src/shared/registry.ts: InternalRegistry | 已有 provide/set/require/has 与单插件实例内部注册 | 复用现有服务端口机制；场景元数据注册与服务注册职责分离，避免第二份服务容器 |
| src/shared/ports.ts: WorkbenchPort, ContextCenterPort, QualityPort | typed ports、只读投影；QualityPort 仍为占位 | 复用已实现 port，不假设占位接口可执行或取代 Eval |
| src/superagent/host/index.ts: Config, Superagent | 原生 DSH 依赖、Worker 宿主调度与权限配置 | 公共编排、审批与 Eval 仍是跨场景权威，后续核对完整流程 |
| cordis.patch.yml | 现有 DSH 原生 preset、插件工具、persona/Prompt Pack、skills 声明 | 不重新注册同一 preset；核对实际完整角色列表、skills 授权与打包引用 |
| package.json: files, exports, peerDependencies | 单插件、已有 prompt-packs、agent-presets、skills、skills-ui、runtime 等打包入口 | 首期场景随当前插件构建与安装；只在需要时扩展资源清单 |
| code/docs/design/workbench-engine-boundary.md | 现有三层逻辑边界，明确不新增第二份模板数据库、状态机或运行期插件机制 | 场景装配应遵守该方向；如有冲突通过 ADR 评审，不直接覆盖权威规格 |

## 页面归属初稿（不是已确认契约）

| 归属 | 现有 Section ID / 入口 | 公共依赖 |
| --- | --- | --- |
| 公共 shell | home, cockpit, work-center, projects, project-works, overview, assets, files, git-env, config | 项目、Work、Context、资产查询、配置、原生 DSH |
| Agent 中心 | agent-center, policy, capabilities, records；SuperAgent 原生侧栏 | Ticket/Assignment/Session/Report/Eval、角色、授权及运行记录 |
| 需求 | requirements, feedback, docs（产品文档归属待确认） | 项目资产、版本审批、专业 handoff |
| UI 设计 | ui-design-assets | 既有 ui-design domain、设计基线、Work 引用 |
| 开发 | proposals, tasks | Work、Git/Worktree、Context、开发计划确认 |
| 测试 | cases, automation, environments, execution（含 Reports）, analysis, defects | 现有 Python runtime、环境授权、资产与报告 |
| 审核 | changes | 独立 Reviewer、Commit/资产版本绑定；非重复审批状态 |
| 发布 | releases | Git、版本计划、门禁、人工授权 |
| 待明确 | ProductReview、ProductCuration、ProjectInit、其他 dialogs/entry cards 与业务模块内二级入口 | 需逐一确认访问路径、依赖、写入权威与禁用行为 |

现有导航中的 hidden 页面依旧需要保留兼容性，不能因为不展示即删除。公共 docs/files 与场景特有资产视图的归属应按所有权和用户操作目标决定，不按文件夹机械拆分。场景是业务能力的组织单元，不等于每个页面一个插件。

## 建议首个纵向试点

需求场景：从场景入口 -> Requirements/Feedback UI -> Agent 专业交接 -> 既有 Host 权限与资产写入 -> 评审/版本/反馈关联 -> 共享项目资产投影。以现有行为为基线，不更改数据格式。先在构建时注册单个内置场景；新增或禁用该场景时无需修改中央业务页面映射，旧链接有明确兼容策略。禁用不删除数据、不绕过授权、进行中任务能安全继续或明确阻断；不默认热卸载。

## 待完成审计与风险（必须完成后才关闭 #170）

- 全量盘点页面（含二级入口）、所有 Preset/Prompt/Skills/Tool ID 及调用关系，逐项标记场景归属、共享例外与证据 locator。
- 查项目资产 CRUD、Remote schema、Python runtime、Work/Context、SuperAgent workflow/Policy/Mandate/Eval 的调用链，确认唯一写入来源与权限门禁。
- 对导航 alias、持久化、权限、启用状态、运行任务、构建资源、安装升级回滚逐项建立基线和兼容测试矩阵。
- 阅读现行模块规格及 Prompt Architecture；与现有规则冲突须先报告。根据证据修订场景粒度、依赖、公共边界和任务拆分。
- 按 code/AGENTS.md 执行；需真实 test Profile 验收的步骤另行获得授权。当前没有执行 pnpm verify / verify:full，也没有真实 UI/Agent 验证。

## 版本任务图

- #170 SCENE-001 审计 -> #171 SCENE-002 契约。
- #172 SCENE-003 注册生命周期 -> #173 SCENE-004 UI 装配、#174 SCENE-005 Agent/能力绑定。
- #175 SCENE-006 需求纵向试点通过后，#176 SCENE-007 UI 设计、#177 SCENE-008 开发、#178 SCENE-009 测试；随后 #179 SCENE-010 审核/发布。
- #180 SCENE-011 跨场景协作、#181 SCENE-012 场景管理；#182 SCENE-013 版本验收。

每项基于最新 release/scenario-packages 开任务分支，同机并行使用独立 worktree，PR base 为 release/scenario-packages，不直接合入 dev/master。任务完成证据及合并状态在对应 Issue 跟踪。最终版本完成回归、独立 Review 与授权的真实验收后再提出版本 PR。

## 进度

首轮静态入口审计完成并提交工作稿，尚未满足全量审计验收。未修改业务源码、未运行测试。建议评审本工作稿后继续补齐审计矩阵，不提前进入场景运行机制实现。

## 第二轮静态审计：能力目录、工作流及权限（2026-12-08）

证据仍为同一业务代码基线；此次读取 manifest、完整 skill catalog、agents.ts、workflow-route.ts、call-session.ts、navigation.ts、entryCards.ts，以及 Work/Context/UI/Dispatch/Isolation/Policy/Eval 的关键源码片段。未执行测试。

### Agent 角色和 Preset 的所有权

| 角色（AGENT_SEEDS） | Preset | 建议归属 |
| --- | --- | --- |
| agent-orchestrator | workbench-orchestrator | 公共主控，不可分配为普通 Worker |
| agent-product | requirement-engineer | 需求；供跨场景分析调用 |
| agent-architect | development-engineer | 开发方案 |
| agent-developer | development-engineer | 开发、交付 |
| agent-tester | dev-workbench | 测试；不自行启动正式测试 |
| agent-requirement-reviewer | requirement-reviewer | 需求独立审核 |
| agent-code-reviewer | code-reviewer | 代码与集成独立审核 |
| agent-uiux | uiux-design-engineer | UI 设计 |
| 无对应 AGENT_SEEDS 角色 | project-init | 公共项目初始化专业会话 |

证据：src/superagent/host/agents.ts 的 AGENT_SEEDS、STAGE_AGENT、REVIEWER_AGENT、REVIEWER_PRESET、pickAgentForStep；prompt-packs/manifest.yaml 的八项 agent.preset.*。角色 ID 和 Preset ID 是不同概念：架构/开发复用同一 Preset，project-init 不属于八个种子角色。审核选人固定校验目标角色与 Preset，不能被场景任意覆盖。普通 pickAgent 存在 enabled[0] 兜底；SCENE-005 必须验证场景禁用不能意外改变角色可分配性或触发不适合的 fallback。首期仅影响业务入口，不直接改全局角色 enabled。

### Prompt 和 Skills

prompt-packs/manifest.yaml：pack worker，version 5，budget 16000。八个 agent.preset.*；agent.orchestrator.role；core.worker.role-safety、core.worker.dispatch-safety；task.reviewer.dispatch、task.worker.dispatch；workflow.reviewer.plan.{requirement,code,integration}；workflow.worker.stage.{analysis,requirements,design,development,testing,delivery}。共享核心安全、装配、预算、任务 dispatch 和 reviewer 约束保留原权威来源；场景仅声明引用，不复制正文、哈希或版本注册。完整 fragment 依赖及消费点仍需核对。

prompt-packs/skill-catalog.json（schemaVersion 1）列出 15 个 Skill：
- UI 专用：skill.ui-design-brief、skill.ui-impact-triage、skill.ui-product-ux、skill.ui-prototype；仅 uiux-design-engineer。
- 共享：skill.assertion-check、skill.env-check、skill.error-retry、skill.log-analysis、skill.product-doc-writing、skill.report-template、skill.requirement-writing、skill.role-definition、skill.test-design、skill.test-workflow、skill.traceability；当前均声明 dev-workbench、development-engineer、requirement-engineer、uiux-design-engineer 四个 Preset。

场景归属建议：UI 专用归 UI；requirement-writing/product-doc-writing 需求优先；test-design/test-workflow/assertion-check 测试优先；其余跨场景共享。归属不是权限变更；保留当前 catalog 的版本和 SHA256 检查，禁止重新定义同一 Skill。逐一核对运行时实际装配与 DSH patch 后再调整可见性。

### 六个工作入口与现有路由

| EntryCard ID | Preset / kind | stages | 建议归属 |
| --- | --- | --- | --- |
| requirement-design | requirement-engineer / requirement | analysis, requirements | 需求 |
| test-design | requirement-engineer / test-design | analysis, testing | 测试，保留现有角色绑定 |
| change-analysis | dev-workbench / change | analysis | 审核/开发共同使用 |
| automation-dev | dev-workbench / automation | analysis, development, testing | 测试/开发 |
| test-execution | dev-workbench / test-run | analysis, testing | 测试 |
| full-feature | dev-workbench / feature | analysis, requirements, design, development, testing, delivery | 公共跨场景工作入口 |

证据：src/client/entryCards.ts ENTRY_CARDS、entryCardContext；src/superagent/host/workflow-route.ts template、resolveWorkflowRoute、assertUpgradedWorkflow。既有 quick-fix（bug/defect）、feature、full-project、specialized 路由继续保留。specialized 包括 technical-audit、analysis、change、research、document、refactor、config、test-design、test-run、automation、ui-design。高风险 quick-fix/feature 升级完整流程，并校验需求、开发、交付独立审核。场景不能覆盖此规则；UI 设计声明 design 时路由仍可能补 analysis，不可在 UI 声称实际只有 design。场景关闭不应改变已有 Ticket/Plan 语义。

### 权限与资产证据矩阵

| 证据 | 核查结果 | 不变量 / 待验证 |
| --- | --- | --- |
| src/host/call-session.ts assertAgentRemoteCall、callerSessionOf | Remote principal、可信工具桥、Host 内部调用分流；Agent 直连 Remote 被拒 | 禁止新场景 API 绕开此入口；仍需逐 Remote 方法核对调用覆盖 |
| src/superagent/host/policy.ts PolicyEngine.check、mandateAllows | 硬拒绝、审核 allowlist、角色额外限制及 Policy/Mandate | 权限必须由 Host 决定，不能把 manifest 或 Prompt 当授权 |
| src/superagent/host/dispatch.ts Dispatcher.dispatch | 检查 Ticket 依赖；审核/审计只读 ceiling；会话登记 | 不让场景直接派发 Worker 绕开依赖与权限 |
| src/superagent/host/eval.ts CHECK_CONTRACTS、evaluate | 检查报告、assignment、验收证据、交付物、审批、Session、Policy 版本及正式测试 | 场景只引用门禁；不得自行标记完成 |
| src/superagent/host/isolation.ts ExecutionIsolationManager.acquire | 路径约束、租约、测试数据/报告/工作区、端口隔离 | 复用隔离服务；尚未核实全部释放/故障恢复路径 |
| src/work/service.ts WorkService、evaluateCompletionGate | Work/Plan/Step/Run/Artifact 及版本化审批、CAS 写入 | 不能为每个场景建平行 Work 账本 |
| src/ui-design/service.ts UiDesignService.assertProject、recordImpact | 检查 Work 项目关联与可访问性；Artifact revision | UI 设计仍使用既有 Work/Artifact 关系；handoff freshness 存在 unverified 分支，不能宣称完整 |
| src/context/project-context-service.ts ProjectContextService.read | 检查项目访问与请求新鲜度 | 跨场景通过原有授权读取 |
| src/context/context-manifest-service.ts buildContextManifest | 稳定引用、revision、checksum、freshness、permissionDecision | 不复制源资产正文，不将 unknown 视为 fresh |

### 工具目录初步归属（非授权清单）

依据 src/host/tools.ts descriptors，工具前缀 dsh_dev_ 省略。以下为已扫描文件中出现的名称（含工具引用），不代表全部已实际注册或角色可调用。

- 公共项目/上下文/文件：list_project_files、begin_file_upload、upload_file_chunk、finish_file_upload、cancel_file_upload、read_file_chunk、delete_project_file、inspect_project_init、prepare_project_init、preview_project、remove_project、get_cockpit、get_overview、get_workspace、get_project、get_assets、list_documents、read_document、list_tasks、refresh_assets、audit_project、get_task、get_artifact。
- 需求及反馈：get_product_docs_baseline、get_feedback、create_feedback、update_feedback、issues_settings、set_issues_settings、sync_issues、get_feedback_workflow、update_feedback_workflow、module_create、requirement_create、create_requirement_draft、requirement_update、restore_requirement_version_as_draft、entity_patch、write_preview、requirement_version_get、compare_requirement_versions、list_requirement_versions、approve_requirement_version、preflight_requirement_activation、activate_requirement_version、validate_entity（通用 entity 工具归属需核查）。
- 开发/审核/Git：get_code_impact、configure_repository、analyze_changes、save_impact_suggestions、get_repository_credential_status、get_proposals、create_proposal、update_proposal、revise_proposal。
- 测试：list_environments、read_environment、write_environment、get_automation、save_automation、import_openapi、review_functional_cases、list_test_engines、check_environment、create_defect、update_defect_status、collect_cases、preview_run、start_run、stop_run、list_runs、page_runs、get_logs。
- 发布：save_version_plan、save_release_plan、set_release_status（两种 plan 的实际数据区别待查）。
- SuperAgent 工具前缀 dsh_superagent_：draft、submit、read、agents、report、review、deliverable、git、decide、ticket（来自 tools.ts 已读取片段）。统一由主控和 Policy 体系管理，不因场景引用直接开放。

后续需要扫描真实注册器、preset tool filters、所有 Remote 端点和 UI 调用方，补齐工具 → 角色 → 方法 → 资产 → 门禁矩阵。特别是正式测试、版本状态、需求审批、Git 和凭据写入应做负向授权测试。此目录并非 ACL。

### 新增风险及验收建议

1. 旧路由：navigation.ts 有 domainAliases、sectionAliases、groupAliases、legacyPanels，另有 needsProject/needsEnvironment；新增场景不应迫使所有旧链接变化。测试覆盖每个旧 alias、隐藏页与项目/环境门禁。
2. 场景开关与权限分离：首期只关闭业务入口，不热注销 DSH Preset/共享服务，不中断进行中任务。直接 Remote/工具访问仍按既有授权判定；若需禁止新任务，应由 Host 显式拒绝并有兼容策略。
3. 角色绑定：禁止用场景配置改写独立 Reviewer 规则；测试共享 development-engineer 与需求/测试入口现有绑定。
4. 打包：验证实际 tgz 包含 manifest、引用资源及生成客户端/Host API；不要手改 lib。
5. 现有数据：场景声明只保存 ID、版本、可用性及必要配置；现有项目资产和 Work/Run/Artifact/SuperAgent 数据不迁移、不复制、不删除。迁移如确有必要另行设计。

本轮补齐角色、技能、入口、路由、工具及主要权限证据的初步清单，但未达到 #170 完整验收。待核实：全量 Remote/工具注册与角色授权调用关系、二级 UI/旧路由完整覆盖、模块规格对照、实际运行基线和独立审核。

## 第三轮：端点覆盖扫描及规格对照

基线全文件文本扫描：host/index.ts 的 174 个 @Remote 声明全部在 host/tools.ts 的 descriptors（76）或 AGENT_EXCLUDED（98）中，两个集合无未对应项。173 个端点的 assertAgentRemoteCall 调用显式传入 this.ctx；listWorkRunsPage 未传入，可能遗漏真实 Remote principal 校验。须补齐并测试，不将静态差异直接表述为已证实可利用漏洞。SuperAgent Remote 另有 assertHumanRemote 与统一调用包装。实际注册器遍历 Typert 生成方法，验证描述符和服务方法存在；toolsOnly preset 复用现有服务，AGENT_EXCLUDED 不代表任意人类访问已授权。Work、UI Design、Git 凭据与人工审批相关端点不得因场景引用而开放给 Agent。

对照 workbench-engine-boundary、prompt-architecture、work、superagent、workbench、ui-design-studio、test-engine 规格：保持单插件、原生会话、统一授权与状态权威；场景仅组织入口、角色/资源引用和已有业务能力。场景化的新增行为由 SCENE-002 契约定义，既有业务规格不被替换。

开发治理发现：当前 origin/dev 的 versions.yml 为空，项目负责人已明确授权 release/scenario-packages 和单人连续推进，但权威清单尚未登记。该版本分支上保留授权与追踪记录，不擅自改动 dev；其余执行者仍应遵循仓库治理规则，最终版本合并前补齐登记或经负责人明确例外。现有已建任务分支不重命名。

剩余验证：未逐一跟踪每个端点内部业务函数及所有二级 UI 调用，未执行真实 Profile、verify 或独立第二执行者审核；故 #170 的原始全量验收仍未全部满足。安全修复与后续契约可以作为可审查增量交付，运行验收保留至 #182。

## Remote 全量静态归属核验

见 [场景 Remote 归属及静态边界清单](scenario-remote-inventory.md)。在 `768c4f62eacb9c0549381a212f0fe787168d0be7` 上核验所有 174 个 Workbench Remote 的主要业务归属、工具描述/排除互斥及 invocation guard，未发现遗漏。验证链加入独立静态检查命令；此证据不能替代方法语义、生成 codec、业务链路或运行时权限回归。

## 客户端全文件归属补充

见 [场景客户端归属与扩展契约](scenario-client-inventory.md)。普通客户端、Agent Center、SuperAgent 客户端及场景组合根纳入 AST 直接调用清单；新增未分类的普通客户端源码导致 check:scenarios 失败。不等价于逐方法语义、权限与真实运行审计。


## 2026-12-25 最新 dev 增量审计

参见 [逐方法与跨层证据增量审计](../archive/design/scenario-method-audit-2026-12-25.md) 与 [229 个 Remote 源码矩阵](../archive/design/scenario-method-inventory.md)。冻结产品源码 35553309，分开记录静态、工程与 TT 隔离实机证据；独立审计及未验证业务边界仍开放，不将本增量视为 #170/#171 关闭证明。

## 间接调用复查

在 code 目录执行 `node tools/check-scenario-boundaries.mjs --methods`。按声明类追踪显式 this 调用，列出每个已识别目的地的一条最短路径及调用行号。隔离初始化、调度和工厂内部回调，避免把启动时的恢复逻辑分配给所有入口。检查 SuperAgent 共用 run 包装器内的人类身份门禁是否先于回调。路径包含前置检查，不能据此断言读写成功或每个分支均可达。

基线 `6d997067` 的 177 个 Workbench 与 52 个 SuperAgent Remote 均有可定位目的地。与 `runtime/dev_workbench/cli.py` 的 operation 参数对照，84 个不同的字面量操作均在 95 个候选内。其余 11 个按入口拆分。

| 操作 | 入口及边界 |
| --- | --- |
| report-fingerprint、scoped-functional-case-draft、scoped-requirement-index-draft、scoped-product-doc-draft、scoped-test-asset | src/host/index.ts 的工作控制端口，来源指纹读取与限定范围的资产操作分开，读写模式取决于实际 action。 |
| ui-design-index | src/host/index.ts 的 promotion 工厂注入 indexUiBaseline，只有实际晋升流程才可写入，查询设计列表不触发。 |
| health、run | src/host/runtime/provisioner.ts 的环境探测与 src/host/command.ts 的命令组装。preview 仅构造命令，正式执行仍依赖运行管理器。 |
| product-docs、ledger-normalize、join-release-requirement | Python CLI 独立操作，未发现对应 TypeScript 字面量调用。归一化按路径默认只预览，不能据命令存在推断前端有写入入口。 |

保存场景配置经 assertCompositionScope 核实工作区与项目，项目级保存经 projectOperation 核对登记，默认 mode=false 不触发正式运行忙碌拦截，实际写入为 compositions.write；读取走 compositions.read。两者均额外拒绝 Agent 会话。refresh 则只对指定项目缓存失效。跨类服务内部、动态回调、二级页面和真实业务授权须分别核对。

## CLI 分发验证（#170）

[分发测试](../../tests/python/test_cli_boundaries.py) 将 parser 的 95 个操作与独立预期逐项比对。28 个专用入口检查委派目标，其中 overview 和 cockpit 同时核对快照。其余 67 个操作包含 28 个快照、34 个项目租约、5 个条件分支。条件分支覆盖 check 探测、OpenAPI 确认导入、限定测试资产与功能用例草稿写入，以及需求版本的 6 个写动作。ledger-normalize 指定文件时独立核对预览及显式写入分流。

在 `code/` 运行 `python -m pytest tests/python/test_cli_boundaries.py -q`。44 个租约用例各核对一次重新查验后使用新项目上下文、一次登记消失后拒绝委派并退出租约。真实 parser 和 dispatch 配合模拟上下文、租约、快照及业务处理器，仅证明分发顺序与目标。专用入口内部锁、真实进程竞争、业务授权与外部写入另验。

## 逐方法业务边界

在 `code/` 执行 `node tools/check-scenario-boundaries.mjs --methods`。每条 Remote 的签名、首层守卫、委派路径与引用旁列出[业务作用、数据权威及反向检查](../../tools/scenario-operation-contracts.mjs)。按 Host 和公开方法名联合匹配，两个 workspace 或 artifact 不共用判据。操作组描述共同职责，实际读写结合方法参数和目标判断。反向检查是验收条件，不能作为测试通过证据。新增、重复、过期条目均使 `check:scenarios` 失败。

## 直接调用的身份边界回归

在 code 目录执行 `pnpm exec vitest run remote-principal.test.ts remote-boundary.test.ts`。新增的 `tests/host/remote-principal.test.ts` 从两个类的 Remote 装饰器解析公开别名与实际方法名，逐个调用真实方法。基线 bd586451 共 177 个工作台方法和 52 个 SuperAgent 方法。每个方法测试已登记的模拟 Agent 和缺失会话标识的 Agent，均须在业务分派前返回身份拒绝；参数错误不算通过。覆盖范围随装饰器声明更新。

测试用模拟 Peer、就绪状态与身份查询，不启动真实服务。它不证明网络层身份绑定、人工入口可用性、工具桥的项目级权限或业务写入结果。相关正向路径仍由各模块测试和场景验收覆盖。
