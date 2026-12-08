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