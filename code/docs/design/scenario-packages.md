---
title: 研发场景包架构契约
type: design
status: draft
updated: 2026-12-09
issues: 171, 193
---

# 研发场景包架构契约（SCENE-002）

## 目标与决策

DSH Workbench 保持单一 dsh-dev-workbench 插件，DeepSeek Harness 提供原生运行底座。场景是可选择的业务 UI 和能力组合，不是新的运行进程、数据库、权限系统或 Agent 框架。仅软件研发产品；不涉及 AI Trading OS。

比较：A 集中页面映射（当前，新增场景修改多个中央列表）；B 单插件内类型化静态场景贡献（采用，兼容现有打包、可静态测试）；C 独立运行期安装/卸载插件（暂缓，生命周期、信任、兼容和依赖成本未证明）。首期 B 不加载外部代码，不重做 DSH 注册机制。

## 结构与接口

建议 src/scenarios/ 内分离纯数据契约与客户端贡献。每个内置场景持有稳定 id、版本、显示名称、描述、顺序、页面入口、角色/能力/工作流引用；页面 id 保持旧值。共享 shell 拥有项目、Work、Agent 中心、设置、Git 公共入口与跨场景生命周期；不依赖专业页面组件。客户端贡献通过静态 import 装配，声明 section、render、refreshable、assetPolling 等行为，不引入 React 到 Host 共享契约。先允许现有 navigation 类型与旧链接映射作为迁移兼容层，最终由贡献生成业务映射。场景包新增时只在显式组合根注册一次，不需逐处添加中央页面映射。

| ID | 页面归属（现有 section ID） | 角色引用 |
| --- | --- | --- |
| requirements | requirements, feedback, docs | agent-product, agent-requirement-reviewer |
| ui-design | ui-design-assets | agent-uiux |
| development | proposals, tasks | agent-architect, agent-developer |
| testing | cases, automation, environments, execution, analysis, defects | agent-tester |
| review | changes | agent-code-reviewer |
| release | releases | agent-developer, agent-code-reviewer |

项目资料 files 与公共 assets 保持共享；需求审核与代码审核分别保留原规则；跨场景入口 full-feature 仍走 Work/SuperAgent。场景版本独立于插件发布版本，但首期随同一插件发布；版本为正整数，变更契约须提升版本，不要求独立发布。

## 注册、状态与兼容

- registry 校验重复场景 ID、重复页面归属、空页面、未知依赖、自依赖/循环、非法版本及入口不属于场景；解析失败有诊断且安全失败。场景之间默认无硬安装依赖；业务前置资产由现有服务检查。
- 默认全部启用；选择一个场景或全部场景只改变视图，不影响正在运行的任务。用户显式禁用是业务入口可见性配置，不是 ACL；首期不注销 DSH preset 或服务、不删除资产、不阻止已有任务完成。
- 旧项目无新字段即保持原行为；未知/已移除场景配置保留诊断并安全回退；持久化只保存 UI 偏好及版本化的启用状态，按工作区隔离，不保存正文/凭据。禁止让空配置误解为全部禁用；合法空启用集合展示管理入口。
- 保留旧 section/domain/group/panel alias、默认项目、环境约束、路由链接和导航排序；若禁用场景的历史链接被访问，明确提示并可重新启用或返回公共入口，不能悄悄路由到无关页面。
- 禁用/切换不改变 Host 授权、Work/Ticket/Run/Artifact 状态、Agent.enabled 或 Reviewer 选人。现有进行中任务、独立审核、权限审批均照常运作。

## 能力与数据权威

场景引用现有 Agent ID、preset ID、Skill ID、Prompt fragment ID、工作流 kind、工具 ID，不复制正文、hash、schema 或权限声明。多场景可引用同一能力；引用校验失败应可诊断，不能授权。保留 cordis.patch.yml、Prompt manifest、skill catalog、AGENT_SEEDS、workflow-route、PolicyEngine、Eval、Remote 与工具注册现有权威；仅逐步提取业务贡献。Agent 不得通过新 UI/Remote 绕过已有工具策略。修复审计所见 listWorkRunsPage 缺失 this.ctx，并验证同类端点。

项目资产由既有 Workbench/Python 服务持有；Work/Artifact、UI design、Ticket/Assignment/Session/Eval 各有权威服务。跨场景交换稳定 ID、revision、checksum、locator、权限决定与 evidence，不复制资产正文、不新建状态机。共享端口使用现有 shared/ports 与 InternalRegistry，不新增服务容器。场景未启用不影响已有引用读取或历史记录。

## 实施与验收

#172 registry + 配置状态及负向测试；#173 导航贡献及场景入口；#174 能力引用契约；#175 需求纵向试点（入口→页面→专业会话/主控→原资产服务→反馈及版本审核）；试点通过再迁移 #176–179；#180/181 跨场景、管理；#182 全量回归、包检查、真实 test Profile、冻结版本候选。不得以新增目录或纯隐藏页面宣称全部场景化完成。

单元测试：唯一 ID、依赖错误、入口/页面归属、共享能力、禁用/恢复、旧 alias、默认配置、合法空配置、未知配置。集成测试：原权限负向用例、场景切换时任务持续、资产引用和旧路由、打包资源、跨场景流程。真实测试：需求→设计→开发→测试→审核→交付，以及独立场景与组合场景。执行 pnpm verify、verify:full、包检查；未运行项不计通过。回滚通过版本分支 revert，保留旧资产和配置读取兼容，不删除用户数据。

本文为设计契约，尚未证明运行实现。参见 [静态审计](scenario-packages-audit.md)、[既有引擎边界](workbench-engine-boundary.md)及对应模块规格。

## 场景工作入口与主控接线

六个场景声明工作目标提示、期望产物及执行约束。聚焦场景使用自身标题、页面页签及工作入口；创建走现有 WorkCreateRequest，origin.kind=scenario、entry=稳定场景 ID、sourceType=project、sourceId=当前项目。Host 按现有 Project 关联授权检查；创建后打开同一 Work，不直接建 Ticket 或执行 Agent。重试沿用 WorkCreateIntent。主控端口从 Work origin 取得场景 ID，提示词由已登记场景定义解析，而不是把客户端声明当成授权。未知场景按旧 Work 行为降级。场景角色与任务类型仅为计划参考；technical-audit 仍须用户通过原入口确认，不允许主控自行发起。UI 设计基线通过原 Work ID 回到同一任务。上述改动尚未运行完整构建及真实 DSH 测试。

## 配置与专业入口兼容

项目可显式设置场景启用集合或继承工作区默认。专业入口卡归属场景定义，共享完整研发卡保持公共；Work origin.entry 兼容 sceneId 与 sceneId:entryId。主控从登记的入口卡解析建议阶段，用户输入的目标与环境不作为执行授权。未启用的场景只影响入口可见性，不改变已有 Work 的来源或运行。验证链在编译前执行 Remote 静态归属及 guard 检查，见 [Remote 清单](scenario-remote-inventory.md)。

## 显式跨场景续接

需求、方案、缺陷、测试报告沿用 project_asset origin/sourceRef/sourceRevision，可选下一业务场景；其 entry 为 scenario:<id>，旧通用续接 entry 保持不变。按来源类型和项目可见配置过滤目标建议，Host 再按已登记目标与来源类型解释上下文。源项目必须仍在 Work 关联项目内；目标场景不授予执行、发布或读取权限。不同目标的续接请求使用独立幂等键，避免覆盖原 Work。UI 设计基线继续引用原 Work/Artifact，而非扩展现有 Work sourceRef 枚举或复制基线。测试任务入口必须选择当前项目已登记的环境，环境配置页内也能选择，正式运行仍受既有门禁约束。

## 导航装配与隐藏页恢复

客户端组合根使用通用 composeScenarioPages 校验场景注册、贡献唯一性及页面完整性；新场景只新增定义与贡献注册，不在 Workbench 增加业务页面映射。导航组和图标引用必须来自现有 shell 支持的集合，场景页不得与公共页或旧 section alias 重名；渲染贡献必须提供真实函数、布尔刷新及轮询声明，装配后冻结快照。聚焦、禁用和历史链接恢复由同一纯函数推导；隐藏页仍保留明确恢复入口，点击高亮的回退分区应实际进入公共页而非只滚动。无场景启用时公共页仍可用。既有测试覆盖旧路由与排序，新测试使用独立注册器模拟扩展及错误输入。


## 场景配置升级与回退兼容

有效配置中的 requested ID 集合与当前版本可显示的 enabled 集合分开。旧版本不认识的场景 ID 仍保留在持久化集合中，继续显示诊断，普通开关或历史页面恢复不会丢失它们，也不会启用未知场景。项目首次覆盖继承配置时保留未知 ID，但不改写工作区默认。用户明确恢复全部或恢复继承时允许替换原配置。仍使用 schemaVersion 1，无资产迁移，无权限变更。


## 既有页面的 Agent 交接契约

开发场景拥有 proposal-review 与 development-task 两个 clientHandoffs 引用，原 proposalTask / devTask 直接读取同一声明（requirement-engineer、既有 client Prompt catalog ID）。Host Prompt manifest 与 browser Prompt catalog 分开校验；只引用、不复制正文。保留需求工程师的只读派生与人工确认边界，不因开发场景改用写代码角色，不改变 SuperAgent 派发或 ACL。场景能力面板显示实际交接引用。

## 设计基线的项目与版本追溯

项目设计资产仅投影具有该项目 metadata 的已批准原型；Work 同时关联多个项目不代表设计资产可跨项目读取。QA 必须对应相同项目、设计 ID/版本、基线 Artifact ID 与 Artifact version 来源引用；不同基线各用独立 QA Artifact，旧版记录不污染新版。晋升状态绑定项目和 Artifact version。交接与 QA 请求允许指定已批准 designVersion；旧调用省略时仍选当前项目最新已批准版本。设计交接核对 manifest 的 Work、项目及已登记 checksum，保留原 Artifact 来源引用。manifest 校验不等价于完整来源需求新鲜度检查，仍保留 unverified。现有持久化 Work schema 不变。

## 用户验收整改目标契约（SCENE-014–023；拟实施，非当前行为）

本节是对上述首期契约的下一阶段设计增量；在实现、验收并吸收进模块规格之前，既有行为仍以上文及现行模块规格为准。用户授权直接推进设计与开发，不等于已通过真实产品验收。选定 B：项目场景组合组织业务能力，Host 解析预期团队与流程，原 SuperAgent 执行；否决纯 UI 过滤作为最终方案及每场景独立引擎。仅本研发插件，#168 另立范围。以 #193–202 为任务和证据索引。

### 配置、预览与快照

| 对象（拟议） | 语义与权威 |
| --- | --- |
| UiPreferences | 客户端视图过滤、当前场景、折叠等；不参与授权或派发。兼容原 localStorage 键，禁止将旧偏好静默解释为业务配置。 |
| ProjectComposition | Host 工作区默认及项目覆盖，schemaVersion、稳定作用域、单调 revision、requestedIds；项目 null 继承，[] 显式无专业场景；缺省旧项目保留原行为。解析返回有效 IDs、各场景版本及诊断，未知 ID 保留但不启用。 |
| CompositionPreview | 只读输入项目 ID、任务目标/kind、入口 ID、来源 ID/版本、风险、显式阶段与计划约束；输出配置/registry 版本、适用与扩展场景、角色归因、阶段和步骤 DAG、能力引用、门禁、前置缺口、预期交付物；不创建 Work/Ticket、不预留槽。 |
| CompositionSnapshot | 新 Ticket 绑定显式目标项目的有效组合、解析契约版本和来源；引用已确认 Plan/Policy 版本，不复制资产正文。Work 保留 origin，关联多个项目时不得用主项目组合代替建单项目。Assignment/Session/Run 仍是实际执行证据。 |

配置读取/写入与预览需在 Host 明确校验调用身份、项目访问和写权限；写入 expectedRevision CAS，冲突返回当前 revision 并要求刷新/确认，不能静默覆盖。工作区修改仅影响继承项目；失效时不回退到其他项目，断线保留上次成功只读投影并标明 stale。客户端以唯一服务读取，不另存一份业务配置。跨设备一致性依同一 Host 持久化权威；不同 Host 的同步不在本版本承诺。保存前展示差异和影响，不能自动扩展项目组合或授予工具。持久化适配复用既有项目配置/存储；数据位置、codec、迁移与回滚须由 #195 核对现有存储后定稿。未知或损坏配置不得导致安全门禁放宽。

### 解析与执行接线

1. 读取目标项目有效组合与登记场景、入口及任务 kind；场景 ID、StageName、执行角色和业务资产写入范围分别建模；同一场景可包含多个执行阶段，多个场景可复用 Worker/Reviewer 与底层工具，不因共享角色改变任务归属。根据已有 route/defaultPlan、来源资产、风险、策略与条件分支计算任务计划，而非拼接六个静态流程。预览与 createTicket 采用同一解析函数和校验口径；客户端只投影。
   专业入口声明默认业务任务类型，入口卡提供更具体的任务类型和建议阶段。未提供计划阶段时以入口卡为初始路由，显式阶段与高风险升级仍由 Host 校验。任务类型与入口不符时要求重新选择。发布计划使用 `release-plan` 专用分析路由，发布操作仍走原审批；产品缺陷修复归开发场景，测试缺陷记录只作为来源。
2. 角色以 Agent registry 的稳定 ID 合并，记录每一场景、步骤、能力的引用及原因（主责/共享/条件/强制门禁）。分析阶段允许专业角色匹配；固定 Reviewer ID/preset 规则不变。需要的角色未启用、不可派发或能力缺失时给明确阻塞/替代确认，组合感知路径不能无依据回退至 enabled[0]；旧未迁移任务保留兼容行为。
3. 测试场景拥有自己的分析、测试设计、自动化开发、独立审核、执行与结果分析流程；automation 的 development 阶段开发的是测试资产而非产品功能，使用测试开发角色及测试 preset/Skills/上下文，不自动引入产品开发或审核业务场景。共享 Reviewer 参与不等于启用审核场景。来源需求、接口等仅是输入引用，不自动成为业务场景。只有明确需要修改其他场景所拥有的业务资产时，才按步骤声明跨场景工作并重新确认；Host 按工作对象确定能力与权限边界，不能以阶段名替代。UI/UX 依据现有影响判定条件加入，基线须原门禁批准；开发/交付按原策略补需求、代码、集成审核。高风险路由不能因未启用页面而删减；技术审计仍只允许原用户确认入口。跨场景扩展不自动改组合，缺口必须可见。专业 consult 仍不是 Ticket；公共 Work 无项目时不猜项目。
4. 计划确认绑定精确配置版本、来源和计划版本；创建 Work 不启动 Agent；建单/启动继续走原确认与幂等。草稿配置变化提示重新预览/确认；已排队、执行、重试、恢复任务保持身份及已执行快照，不隐式重排。若必须因风险/当前策略/资源失效变更计划，走既有确认/阻塞机制并保留历史、原因、事件。startTicket 现有按当前策略补审核及 Guard/Mandate/Reviewer、Eval、Worker 槽、写租约不变。
5. 旧任务无快照显示历史未记录，禁止用当前组合重建历史事实。场景能力声明、Host 已登记/健康、任务实际授权、实际会话加载/调用、交付证据分层；实际参与者只来自 Assignment/Session/attempts，遥测缺失显示未知。工具参数与凭据不得进入追溯面板或新增日志；使用现有事件、记录、资产引用，限定作用域和分页。

场景建单从当前项目的 Host 组合配置读取版本。Work 会话沿用已保存的场景入口与来源，直接用户建单可指定入口。只读预览与建单共用计划准备和审核补齐逻辑。扩展或跨场景步骤须由直接用户提交当前预览的确认摘要；它绑定项目、来源、计划、验收与配置。首次派发前校验配置版本，已派发任务保留原快照。场景步骤仅派发给计划指定的可用 Agent，共享独立审核仍依当前策略补齐。旧任务不补造快照。

尚未派发的场景任务允许在详情页查看新配置与同一 Ticket 的计划并重新确认。预览只读，确认核对 Ticket 修订、组合配置和计划摘要，保持 Ticket ID、来源、风险、依赖及已有审核规则，撤销旧排队请求。已有关联 Assignment 的任务不改写快照。新建 Work 场景 Ticket 在首次派发和重新确认时核对已保存 Work 的入口、项目与来源关联。

来源校验绕过客户端缓存，按所属项目读取需求、方案或缺陷的台账版本，并保存来源行指纹。测试报告按归档身份对运行清单、结果和环境检查计算指纹，允许读取不完整归档的指纹且不附带证据正文。首次派发与计划重新确认会拒绝已变更的来源，要求从最新资产重新发起。没有来源指纹的历史未派发任务须重新确认；已派发任务保留原证据记录。

独立 SuperAgent 的「新建场景任务」由用户选择场景、任务类型、可选来源及验收标准。预览显示 Host 解析的步骤与所需场景，可逐步声明跨场景范围。修改表单后必须重新预览；确认绑定来源指纹和计划，由 Host 重算后建单，仍需另行启动。来源只作为引用，原需求会话和专用只读审计沿用既有入口。

Work 主控的草稿工具使用同一 Host 预览，按已绑定会话校验 Work 身份，只返回阶段、场景、角色和诊断。新场景 Ticket 持久保存计划摘要，首次派发将摘要、步骤和实际 Agent/Preset 绑定到 Assignment 和 Session，原分派重试沿用其执行引用。Work Run 只在分派已开始且两条执行引用一致时追加派发证据；旧记录缺字段时保持未知。

测试开发步骤使用现有测试工程师 preset，运行会话为只读。仅当前测试开发 Assignment 可经 `dsh_superagent_test_asset` 读取或保存本项目 `assets.cases` 中的 pytest 脚本及 `data.directory` 中的文本数据，写入由 Host 固定项目和工作区，以读取到的文件摘要执行 CAS。目录必须由项目清单明确声明且位于资产目录内，异常路径不得回退至项目根。环境配置文件、普通文件写入、命令、Git 与正式测试工具保持禁止。工具回复和事件提供写入版本，是否执行测试由实际运行证据记录。

场景扩展草稿保留在当前 Host（30 分钟）。关联 Work 提供人工建单入口，展示目标、验收条件和步骤。确认重新核验 Work 版本、项目、来源及组合摘要；限人工调用，同一草稿重复确认返回原任务单。任务遵循原派发门禁。

测试自动化执行步骤之后保留固定独立 Reviewer，审核范围来自同一 Ticket 已保存的测试脚本和数据。Host 在写入前登记文件，在写入成功后记实际修订。审核者只能读取本步骤绑定的文件；Host 在提交审核和判定放行时重新读取文件修订，核对审核引用的资产清单摘要。缺失、未确认或已变化的修订不能放行。纯测试资产审核不要求产品 Git Commit；同时包含产品开发的审核也要匹配当前 Git HEAD。任务详情仅显示修订证据，文件路径用于专用受控读取。

审核场景的独立入口默认安排分析阶段的固定代码 Reviewer。授权仅覆盖本次审核分派的 Git status、log、diff；提交审核继续核对仓库当前完整 Commit，原审核与 Eval 流程保留。变更分析卡仍提供影响分析，技术审计继续使用专用人工范围确认入口。

### 信息架构与交互

保留工作空间、Agent 中心、配置三个宿主入口及独立 SuperAgent 会话。工作空间以工作目标、项目及业务产物为核心，按组合显示发起入口；项目资产继续原位置编辑。Agent 中心默认跨项目运行总览；选定项目后场景与团队、项目执行、能力与规则共享项目作用域。场景组合管理位于场景与团队，项目配置进入同一组件/服务；区分工作区默认、项目覆盖、仅筛选视图三类操作。项目卡支持组合全图、单场景、条件节点、关联工具与产物下钻，右侧详情显示原因、可用性、依赖与配置版本。任务卡显示真实流程、参与者、阻塞/审批、产物证据，点击打开同一 Drawer；完成/取消默认历史折叠，失败与阻塞仍可见。全局 Agent 目录不按项目隐藏资源，项目预期团队与实际任务团队不混同；共享 Worker 数只计一次。旧路由及链接不删除，隐藏场景提示恢复或回公共页。所有专业页面统一宿主主题 token、列表/表单/页头/卡片/抽屉/焦点；含加载、空、异常、权限、窄屏及长内容，不用占位运行数据。截图矩阵引用 #194，原型和实际结果分别标记。

### 影响矩阵与写入边界

| 领域与已有证据（相对 src） | 改造/保留与写方 | 验证归属 |
| --- | --- | --- |
| scenarios/preferences.ts、registry.ts、definitions、entry-card.ts | #195 配置存储/接口；#196 定义与解析；原 registry 稳定 ID、unknown 保留；共同 schema 先冻结 | 64 组合、缺省/空/未知、继承、CAS、权限与版本 |
| host/index.ts、shared/ports.ts、Host Remote/codec | #195 配置端口、#199 Work 接线；同一 Host 权威，调用者校验；不得跨 scope | 旧客户端、跨项目、多项目、断线与冲突 |
| scenarios/work-launch.ts、work/model.ts、work/service.ts | #199 来源与快照、幂等/归档/多项目保持；#198 仅入口 UI | 新/旧 Work、重复创建、跨场景来源 |
| superagent/host/workflow-route.ts、agents.ts | #196 组合解析与角色匹配；风险、固定 Reviewer、专用任务保持 | 专项、UI 条件、角色缺失、高风险、64 子集 |
| superagent/host/service.ts、schema.ts、prompts.ts、dispatcher | #199 预览/建单/派发/重试/恢复与快照；现有计划/执行数据权威 | 实际建单、快照、重规划、重试、恢复与审批 |
| superagent/host/policy.ts、Guard/Mandate、Eval、Review | #199 仅接线与回归；权限/独立审核保持 | 角色硬拒绝、正式测试门禁、发布负向 |
| Worker 槽、队列、执行租约、Git/Worktree | 保留现有调度与隔离；#199 回归，不实现 #168 | 并发、冲突、停机与恢复，不多算 Worker |
| client/Workbench.tsx、navigation.ts、Home、ProjectConfig、场景入口 | #198 组合消费与可理解的场景入口；旧 section alias 保留 | 项目切换、深链、全部隐藏、专业入口、续接 |
| client/modules/agentCenter、TeamPolicy、superagent/client/agentCenter.ts | #197 三层团队与统一投影；复用 Pod/Drawer、真实 attempts | 跨项目、组合图、历史、异常、角色条件、请求缓存 |
| CapabilityCenter、ScenarioCapabilityPanel、Prompt Pack/Skills、运行事件 | #200 证据与安全遥测；已有目录权威、不复制 schema/日志 | 可用/授权/加载/调用区分、未知、脱敏与追溯 |
| UI 设计、需求、文档、方案、测试、审核、发布、Work 资产、Git 与 SuperAgent 页面 | #194 真实页面/状态原型和共享组件规范；#201 剩余页面；#197/#198 负责其页面，跨文件写入先交接 | 所有 route/弹窗/状态截图矩阵，真实业务操作与无障碍 |
| 安装包、旧数据、配置回退与测试 Runtime | #202 整体集成，#195/#199 迁移；保留数据/授权 | 精确 SHA 全验证、安装/升级/回退、真实 Profile、A01–A12 |
| 性能/错误/历史 | 各写方沿用服务缓存、按 scope/版本去重，禁止伪造历史及吞错 | 重复请求、项目切换、失败隔离、日志容量及分页 |

每个任务须补齐逐接口、逐页面、逐状态的实际调用链及文件所有权；现有静态 inventory 是覆盖输入，不证明语义或视觉验收。共享 schema、UI token、公共组件先定契约与唯一写方，不允许并行覆盖。正式模块规格在实现前按已确认行为差异更新，收尾吸收本节有效规则。

### 新增版本验收

除 A01–A12，要求 64 个场景子集纯解析（不等同 64 次真实 E2E）；代表性独立、组合、全流程、高风险及缺失依赖；双客户端 CAS 与项目隔离；执行中配置变化、排队、重试、恢复；旧配置/旧任务/未知 ID/降级；工具与 Reviewer 权限负向；真实执行记录及交付物来源；全页面截图和视觉回归。完整验证、独立审核、包哈希、真实 test Profile 及用户签收绑定冻结候选 SHA。只有 #182/#202 对应门禁证据齐备才可提交版本→dev，不自动发布。本设计不是实现、测试或验收通过的声明。
