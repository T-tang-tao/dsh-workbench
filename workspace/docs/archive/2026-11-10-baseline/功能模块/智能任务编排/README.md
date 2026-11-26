---
title: 智能任务编排
type: module-spec
created: 2026-11-03
updated: 2026-11-09
status: draft
---

# 智能任务编排
模块 ID：`智能任务编排`（顶层模块，无子模块）。状态：SA-003 已启用为基线（active），SA-001、SA-002 与 SA-004 仍为 draft。需求台账见 [requirements.yaml](../requirements.yaml)，模块索引与文档分工见 [功能模块 README](../README.md)，工程规格见 [superagent.md](../../../../../../code/docs/modules/superagent.md)。
本模块负责把 SuperAgent 的任务编排机制引入开发工作台：主控 Agent 理解目标，Ticket 管理任务，Assignment 管理分配，Session 管理执行，Eval 管理验收，Policy/Mandate 管理边界。它是开发工作台的伴生插件 `dsh-workbench-superagent`，项目、需求、方案、测试和证据仍以开发工作台为权威。当前产品行为见 [产品文档](产品文档.md)。
## 需求索引

本模块登记 8 条需求：`DEV_WORKBENCH-SA-001`、`DEV_WORKBENCH-SA-002`、`DEV_WORKBENCH-SA-003`、`DEV_WORKBENCH-SA-004`、`DEV_WORKBENCH-SA-007`、`DEV_WORKBENCH-SA-008`、`DEV_WORKBENCH-SA-009`、`DEV_WORKBENCH-REQ-012`（本模块历史条目用 SA-xxx，本条起按全局序号生成）；标题、风险、状态与优先级以 [requirements.yaml](../requirements.yaml) 为准，本页不复述台账字段值。

## 功能用例索引

功能用例见 [功能用例.csv](功能用例.csv)，覆盖建单、执行、重试、Eval、权限、恢复和项目隔离；正式执行仍由工程师在工作台手动发起，不在本文件另立一套运行记录。当前首期执行边界为单 Worker、阶段串行；Worker 槽位满时任务排队，消息投递与派发副作用进入持久队列并退避重试。实现细节以工程规格为准。
## DEV_WORKBENCH-SA-001 SuperAgent 智能任务编排
### 1. 背景与问题
开发工作台已有需求、方案、测试、证据和 Agent 执行记录，但任务形态仍是「一次性 Agent 对话」：用户把目标交给 Agent，会话结束即结束，没有 Ticket 级生命周期、没有独立于会话的分配与执行记录，也无法在失败后继续同一个业务任务。现有「开发任务」是只读派生视图，明确不建第二套状态机，不能承担重试、多 Agent 协作和验收。
受影响的人：产品负责人（无法确认研发目标是否真正完成）、研发工程师（失败后只能重新开对话，上下文和证据丢失）、测试工程师（无法把验收标准与执行证据对应）、项目负责人（看不到任务阻塞原因和完整执行链路）。不做会怎样：研发目标停留在聊天记录里，失败即重建任务，证据散落，验收只能靠 Agent 自述，高风险操作没有宿主级边界。
### 2. 目标与非目标
目标：提供统一任务入口（主控 Agent 对话、页面创建、Remote API，来源记录可追溯）；Ticket 生命周期独立于 DSH Session，失败重试在同一 Ticket 下追加 Assignment/Session；Agent 作为执行资源注册与匹配，一个 Agent 可处理多个 Ticket；复用宿主原生 Session、Agent 消息、工具 guard、权限预设和 storage domain，不自建运行时；Eval 按验收标准与证据判定，关键阶段由人确认；Policy/Mandate 由宿主机制强制执行；页面可下钻 Ticket → Assignment → Session，查看报告、交付物、审批与事件。
非目标：不做并行多 Agent 自组织、动态 Agent 生成、Agent Teams 编排；不做定时任务、外部事件触发、跨工作区调度、工作流市场；不自动合并、部署，不自动启动正式测试，不自动写回需求/方案台账（Git push/merge 必须逐次审批，不属于自动合并）；不做同步执行，首期 `mode` 固定异步；不替代工作台的项目、需求、方案、测试与证据页面。
### 3. 用户与场景
角色：产品负责人（提交研发目标，查看阶段与验收结论，确认关键阶段）、研发工程师（在主控会话拆解任务，打开 Worker 会话接管执行，失败后重试）、测试工程师（查看测试阶段证据，确认正式运行归档完整且有效通过）、项目负责人（查看任务阻塞原因、待审批项与完整执行链路）。
触发条件：用户提交研发目标；页面创建任务；Remote API 提交任务。主流程：选择工作台项目 → 打开主控会话 → 描述目标 → 主控建 Ticket → 选择 Agent → 创建 Assignment → 启动原生 Session → Worker 执行并汇报 → Eval → 人工决策 → 下一阶段或完成。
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
AC-001..AC-016 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-001`（验证层次 ui 与 api）；本节不复制 AC 文案。
### 6. 边界与异常
空项目不显示默认项目，创建按钮禁用并说明先选项目；项目被移除或根目录变化在派发前拒绝，Ticket `BLOCKED`，不静默切到其他项目；资产被删除显示关联失效，历史 Ticket 仍可查看；Session 创建失败时 Assignment 失败、Ticket `BLOCKED` 可重试；审批过期或被撤销时 Mandate 失效、Worker 收到通知、Ticket `BLOCKED`；重复提交或双击按 `request_id` 幂等，冲突返回当前状态；Agent 不汇报在空闲检测后判缺汇报、Ticket `BLOCKED`，不判完成；工作台不可用只读降级，不读 YAML/CSV 兜底，不伪造项目；宿主重启时执行中断可见，不自动恢复授权或重放；存储冲突返回 `conflict/revision`，页面刷新后重试。
### 7. 非功能
安全：所有高风险操作由宿主 guard、sandbox 与权限预设强制执行，不依赖提示词；授权绑定项目、Ticket 版本与 Policy 版本。可用性：单个 Worker 默认并发 1，超出排队；主控不占用 Worker 槽；审批等待不误判超时。可恢复：账本持久化在 storage domain，文件仅作证据副本；重启后可恢复列表与状态，不自动执行。性能：列表按项目/状态索引，事件每 Ticket 上限 1000 条；页面轮询只在可见时进行。兼容：独立包，不修改工作台存储、导航和页面；Workbench 缺失时降级。可观测：状态变更、权限拒绝、审批、重试、恢复均写入只追加事件流。
### 8. 依赖、风险与待确认
依赖：DSH 0.2.1-rc.5 的 `sessionController`、`workspaceRegistry`、`permissionPresets`、`tools.guard`、`sessionPersistence`、`storageDomain`；开发工作台公开查询 `workspace`、`project`、`assets`、`history`、`task`；工作台角色预设 `requirement-engineer`、`development-engineer`、`dev-workbench`。
风险：DSH 安装版与源码类型存在版本差，需在 test Profile 做 API 冒烟；`workspace-write` 在无人值守下是否触发原生审批需实测，若触发必须记录限制并调整派发策略；guard 只能覆盖已知工具与命令入口，无法覆盖任意二进制，正式测试验收以工作台 `TaskView` 证据为准；Agent 可能不调用汇报工具，Eval 与空闲检测需兜底；事件量随任务增长，需要上限与滚动截断。
待确认：首期是否需要在工作台需求/方案页提供「创建智能任务」按钮（当前放 P2）；Worker 无人值守时的原生审批策略由谁配置、是否需要独立权限预设；产品文档在产品实现完成后由哪个角色归档。
## DEV_WORKBENCH-SA-002 多任务组织模型与并发单位
### 1. 背景与问题
用户以「管理所有对话」的预期打开主控 Agent，当两个研发目标同时推进时误以为主控只能同时跑一个对话，进而怀疑是否需要「主控再分配一个主控 Agent」、分配出来的该叫什么。混淆点是把会话当成工作单元：主控会话按项目哈希确定性生成、每项目一个、重复打开复用，两个项目本就是两个主控会话；真正决定「多任务能否同时跑」的是并发单位与全局 Worker 执行槽，而不是新增一层主控。本轮澄清组织模型、命名与并发单位，形成可评审基线。
### 2. 目标与非目标
目标：确立扁平单层组织模型「一主控 + 多并行任务」，主控是唯一对话入口与调度台，定位为任务总控；明确并发单位是 Ticket，不是会话、不是 Agent 层级，多张 Ticket 可并列，各自独立 Assignment / Session；固化主控 Agent（任务总控）、Ticket、Worker、并发单位、组织模型在术语表的唯一定义；显式排除「子主控 / 二级主控」层级，说明首期全局单 Worker 槽是范围决定而非架构上限。
非目标：不新增子主控或二级主控 Agent 层级，不重命名既有稳定术语与界面文案；本轮不把全局并发槽位由 1 放开到 N，不改 `maxConcurrentWorkers`、不改派发代码，并发实现属后续轮次；不改动 `DEV_WORKBENCH-SA-001` 正文与验收标准。
### 3. 用户与场景
场景 A：产品负责人同时推进两个需求，打开主控会话描述多个目标，主控把它们拆成多张并列 Ticket，用户可在任务导航间切换，主控仍是唯一协调入口。场景 B：用户从导航或原生侧栏重复打开同一项目主控会话，复用同一会话，不产生第二个主控。场景 C：用户在两个项目各打开一个主控会话，两会话各自存在，但 Worker 执行槽是插件级全局计数。场景 D：首期已有 Worker 运行时再派发多个 READY 任务，超出全局槽位的任务排队等待，不被折叠、不判完成。
### 4. 行为规则
- R1：主控会话按项目哈希确定性生成并复用，每项目一个，是唯一对话与调度入口。
- R2：主控定位任务总控，只读、不占用 Worker 槽、不派生子主控，负责理解目标、建单、拆分、跟踪与汇总。
- R3：Ticket 是并发单位；同一项目可并列多张 Ticket，各自带独立 Assignment / Session / Guard / Mandate，`parentTicketId` 与 `dependsOn` 表达拆分与依赖。
- R4：用户从主控进入多任务时，是把目标拆成多张 Ticket 交给各自 Worker 会话，而非再派生一个主控。
- R5：Worker 执行槽为插件级全局计数，与主控会话数量、项目数量无关；首期为 1，超出槽位的 READY 任务写 `queuedAt` 排队、按升序出队。
- R6：并发槽位放开属后续实现轮次，本轮只固化组织模型、命名与并发单位，不改变项目隔离、审批与拒绝路径边界。
### 5. 验收标准
AC-001..AC-004 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-002`（验证层次 ui 与 api）；本节不复制 AC 文案。
### 6. 边界与异常
并发触发多个 READY 任务且全局 Worker 槽已满时，超出任务保持 READY 并写 `queuedAt` 排队、按升序出队，不被拒绝、不折叠、不判完成，也不产生第二个主控会话。两个项目各有各的主控会话，但无法跨越插件级全局 Worker 槽并行；跨项目伪造 `project_id` 仍按既有项目隔离规则拒绝。主控被当作执行资源请求派发时，按 `agent-orchestrator` 不可分配规则处理，不占用 Worker 槽。重复打开主控会话属复用而非新建，不产生重复 Ticket、Assignment 或事件。
### 7. 非功能
主控会话 ID 由项目哈希确定性生成，重复打开幂等，不新增存储写入。Ticket 仍是独立生命周期，Session 结束不代表 Ticket 完成；排队任务按 `queuedAt` 升序出队，顺序稳定。术语在 [GLOSSARY.md](../../../../GLOSSARY.md) 有唯一定义；规格、需求、产品文档三处命名一致，不引入第二套任务状态机。
### 8. 依赖、风险与待确认
依赖：规格 [superagent.md](../../../../../../code/docs/modules/superagent.md) §2.6、[workbench.md](../../../../../../code/docs/modules/workbench.md)「独立 SuperAgent 编排边界」、[superagent-rd.md](../../../../../../code/docs/archive/superagent-rd.md) §2 关键取舍；既有 `DEV_WORKBENCH-SA-001` 的 Ticket / Assignment / Session / Guard / Mandate 隔离机制与全局 Worker 槽定义。
风险：若把会话误当并发单位，会诱导出「主控派生子主控」的层级设计，与扁平模型冲突；全局 Worker 槽为 1 限制多任务同时执行，需与「组织模型支持多任务并列」区分表述，避免被读作本轮已实现并发。
待确认：全局 Worker 槽由 1 放开到 N 的实现范围、项目间配额与验收标准（见产品文档 Q-04），属后续实现轮次；「任务总控」是否进入界面文案，本轮只作为角色定位，既有界面文案保持原样。
## DEV_WORKBENCH-SA-003 澄清式需求交互
### 1. 背景与问题
主控识别到需求后先在对话内出一张可编辑任务卡，再在输入框上方常驻第二张；交接后卡片收为「已交给 Agent · SA-xxx」一直挂在对话里。卡片改的是任务字段而不是需求正文，用户容易把它当成需求确认；缺少澄清环节，理解偏差要等落库后才暴露。受影响的人：产品负责人（分不清任务草稿与需求草稿）、研发工程师（偏差在实现期才发现）、测试工程师（按错的验收标准写用例）。不做会怎样：任务字段与需求正文两套口径并存，返工成本落在实现与测试阶段。
### 2. 目标与非目标
目标：取消任务卡与常驻状态卡；改成「提问澄清 → 对话内输出需求草稿全文 → 用户回复通过 → 才写需求资产 → 按标准流程入库」的单一链路。非目标：不改 Ticket 生命周期、Assignment/Session/Eval、审批与项目隔离；不改智能任务列表与详情页；不改工作台「写需求」弹窗的字段与提交逻辑；不自动推进需求状态；不引入结构化问卷组件或第二套表单。
### 3. 用户与场景
场景 A：用户说「需求流程要改一下，别老弹卡」，主控先问不超过 4 条（改哪些页面、确认方式、落库范围、旧行为怎么处理），答完后在对话输出需求草稿全文，用户回「通过」后落库再建单。场景 B：用户答一半就催「先写着」，主控补问未知项，仍不落库。场景 C：用户要求改某条 AC，主控不落库、按意见重出草稿。场景 D：用户只问现状数量，主控直接回答，不提问、不出稿、不写文件。
### 4. 行为规则
- **R1** 识别到研发需求先提问澄清，不输出可编辑任务卡，不在输入框上方出现草稿区域。
- **R2** 一轮提问不超过 4 条，同一轮输出的问题总数不超过 4 条。
- **R3** 需求草稿以对话正文输出，至少含标题、模块、优先级、风险、八段正文要点、验收标准与来源。
- **R4** 只有用户明确回复通过，才写台账、模块 README、产品文档与功能用例四项资产。
- **R5** 未通过时四项资产内容与哈希不变，重出的草稿不产生重复 `requirement_id`。
- **R6** 交接建单后对话不留「已交给 Agent」卡与底部回执区，任务状态只在智能任务列表与详情展示。
- **R7** 非需求类对话不触发澄清序列、不出草稿、不写资产。
- **R8** 落库需求仍为 `status: draft`，Agent 不得改为 `active`，不得声称已评审。
### 5. 验收标准
AC-001..AC-008 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-003`（验证层次 ui 与 api）；本节不复制 AC 文案。
### 6. 边界与异常
提问后用户中断会话：不落库，下次进入主控会话重新提问；草稿输出后用户长时间不回复：草稿不持久化、不显示为待办；确认阶段提出结构性修改（改模块或改需求编号）：按新草稿重走确认，旧草稿作废且不落库；资产写入失败或被占用：不产生半落库状态，报告失败文件与原因；机检不过：不回滚已写文件，但明确报告错误项，等用户决定修复或撤销。
### 7. 非功能
交互：提问与草稿都在对话流内，不新增浮层、抽屉或弹窗；可访问性：删除卡片后不留空容器与空 `aria-label` 节点；性能：提问与草稿输出不新增网络请求与存储写入，落库才写文件；一致性：四项资产按台账 → README → 产品文档 → 用例顺序同批写入，任一步失败即报告；兼容：`dsh_superagent_draft` 旧调用路径不报错，客户端按纯文本处理而不是渲染卡片。
### 8. 依赖、风险与待确认
依赖：`code/packages/superagent/src/client/TaskDraftDock.tsx`、`TaskDraftCard.tsx`、`host/tools.ts` 的 `dsh_superagent_draft` 描述、`host/prompts.ts` 主控提示词；工作台 `requirementTasks.ts` 的模块维护交接；规格 [superagent.md](../../../../../../code/docs/modules/superagent.md) 与产品文档第 6、9 章。风险：删除卡片会让交接缺少可视化落点，需确认任务列表能被发现；`dsh_superagent_draft` 若被其他流程复用，改动需同步回归；对话内长文草稿可能扫读不全，需要标题与 AC 分条。已定：`dsh_superagent_draft` 保留名称，只返回结构化草稿文本、不再渲染卡片（PROP-20261106-001）；历史草稿卡按不渲染处理，仅在智能任务列表可见。
## DEV_WORKBENCH-SA-004 插件界面跟随 DSH 宿主主题（零悬空令牌）
### 1. 背景与问题
两套客户端样式仍停留在宿主旧令牌体系。宿主改用 `body` 与 `body[data-ds-dark-theme]` 两套 `--dsw-*` 令牌表达主题（本机 asar 定义 416 个 `--dsw-*`，`--dsh-*` 定义数为 0），插件样式却有 33 处引用 `--dsh-*`、36 处浅色硬编码，自身令牌块还缺 3 个变量定义：`.sa-hub` 只定义 14 个变量却引用 17 个（`--sa-muted`、`--sa-panel`、`--sa-sec` 共 12 处引用无定义），`.twb` 另有 `--twb-primary`、`--twb-tone-amber` 两个未定义变量。后果：深色主题下协作画布（`.sa-graph` 第 1019 行硬编码 `#f8fafc`）、节点卡、状态胶囊、横幅、阶段条与项目策略弹层全是白底或近白底，浅色文字落在白底上不可读。受影响的人：深色主题下的研发工程师与产品负责人（读不到状态、弹层刺眼）、插件维护者（无法判断一个令牌是否有效）。不做会怎样：深色主题下界面不可用，新增控件继续复制死令牌，清理面越拖越大。
### 2. 目标与非目标
目标：两套插件 CSS 的颜色、边框、阴影与字体全部由宿主 `--dsw-*` 令牌驱动，宿主切换浅色与深色即时生效且无需刷新；`.sa-hub` 与 `.twb` 令牌块自洽（引用全部有定义）；宿主引用只用真实存在的令牌名；全仓 0 处 `var(--dsh-*)`；语义状态改由底色、边框与圆点表达，正文对比度不低于 4.5:1；构建与 test Profile 一致，令牌约束进 `pnpm verify`。非目标：不改宿主主题实现，不做插件自带暗色开关，不引入 `prefers-color-scheme` 分支；不改交互与 DOM 结构，不手改 `lib/`；不覆盖报表 iframe 内部 HTML 的白底；本轮不安装 desktop Profile（2026-11-06 用户决定挂起），不做 git commit 与部署。
### 3. 用户与场景
角色：深色主题下的研发工程师（看协作画布与任务详情）、产品负责人（靠状态胶囊与横幅判断阶段与阻塞）、插件维护者（新增样式时确认令牌有效）。场景 A：桌面端切深色后打开协作画布，画布深底浅点、节点与胶囊深底浅字。场景 B：打开「项目策略」弹层与任务详情弹层，深底浅字、无白色穿透。场景 C：切回浅色，画布与弹层立即恢复浅底深点、深色文字，不刷新页面。场景 D：维护者新增一条样式，引用了未定义令牌时 `pnpm verify` 直接失败并指出行号。
### 4. 行为规则
- **R1** 插件 CSS 的每个颜色、边框、阴影与字体取自 `--sa-*` / `--twb-*` 令牌；令牌值只引用宿主 `--dsw-*` 或与其做 `color-mix`。
- **R2** `.sa-hub` 定义 `.sa-*` 的全部引用，`.twb` 定义 `.twb-*` 的全部引用，不得存在只引用未定义的变量。
- **R3** 宿主令牌名必须存在于宿主定义集合，禁止使用只被引用未定义的别名（`--dsw-alias-fill-l1`、`-fill-l2`、`-fill-tertiary`、`-fill-tsp-secondary`、`-bg-layer-4`）。
- **R4** 全仓禁止 `--dsh-*` 前缀。
- **R5** 画布底色与点阵同源：底色取 `--sa-bg`，点阵取 `color-mix` 的 `--sa-line`，`.sa-graph` 规则内不出现十六进制背景。
- **R6** `.sa-modal` 与 `.sa-modal.sa-policy` 采用与 `.sa-req-form` 同一组令牌，并写成 `--sa-*` 到 `--dsw-*` 的双层 fallback，保证弹层将来 portal 到 `body` 外层仍可解析。
- **R7** 语义状态底色只用 `state-*-tertiary`；`error` 无该令牌时用 `color-mix` 由 `error-primary` 与 `--sa-bg` 生成 tint，或退到中性层加状态边框；正文只用 `label-*` 令牌。
- **R8** 正文与背景对比度不低于 4.5:1（浅色与深色分别成立），非文本（边框、圆点）不低于 3:1。
- **R9** 主题切换不得依赖刷新或 JS 内联，不得把主题值编译成 CSS 常量。
- **R10** 构建与安装：`pnpm verify`、`pnpm pack:plugin` 与 `check-package` 全绿，装 test Profile 后 `lib/client.css` 哈希与源码一致；desktop 只读比对、不写入。
- **R11** 新增 `code/tools/check-theme-tokens.mjs` 并接入 `pnpm verify`，检查 `--dsh-*` 计数、悬空 `--sa-*` / `--twb-*` 与宿主令牌名合法性，任一非 0 即失败。
### 5. 验收标准
AC-001..AC-006 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-004`；本节不复制 AC 文案。
### 6. 边界与异常
插件在非宿主页面渲染、拿不到 `--dsw-*` 时由 fallback 兜底，fallback 取宿主浅色值，不得产生不可读文本；弹层将来改为 portal 到 `body` 外层时，R6 的双层 fallback 仍可解析；定义 `--sa-panel` 后须与 `--sa-layer` 保持可见层级差，避免同级同色；`error` 的 `color-mix` 比例若使对比度跌破 4.5:1，退回中性层加状态边框；宿主升级改名时由 R11 的检查提前暴露，不靠人工发现；desktop Profile 在重新安装前仍显示旧样式（当前 `lib/client.css` 落后源码 11980 字节），汇报须显式说明，避免被误判为修复无效；报表 iframe 内部 HTML 的白底不在本条范围。
### 7. 非功能
性能：纯 CSS 自定义属性继承，无运行时监听与 `MutationObserver`，切换主题只触发样式重算。兼容：只覆盖宿主浅色与深色两套，不跟随系统偏好（宿主主题由用户偏好决定，可能与系统不一致）。可维护：令牌在令牌块内单点定义，新增控件只允许引用令牌。可验证：`check-theme-tokens` 机检、双主题截图与两处 profile 哈希构成可复核证据。
### 8. 依赖、风险与待确认
依赖：本机宿主 `app.asar` 的 `--dsw-*` 定义集（2026-11-06 版本，416 个）；`code/package.json` 的 verify 链路；test Profile（3094）。范围跨包：本条同时覆盖 `code/packages/dev-workbench/src/client/styles.css` 的 `.twb` 令牌块与 iframe 元素底色，与 superagent 样式同属一条主题链路，用例与实现一并回归。风险：4.5:1 门槛已量化排除「状态色当正文」（浅色下 `state-*-primary` 落在 `state-*-tertiary` 上仅 2.09、2.58、3.68、3.60），语义只能靠底色、边框与圆点，视觉变化需评审接受；一次替换覆盖 1450 行与 1205 行 CSS 且无视觉回归测试，回归面广；desktop 落后不修，桌面端重启前仍是旧样式。待确认：宿主令牌清单的校验来源（内联白名单加版本注释，还是运行时读 asar）由方案评审与架构决定；报表 iframe 内部白底是否另立需求由用户决定；语义色退出正文的视觉变化是否接受由用户与产品决定；desktop 安装口令由用户下达。

## DEV_WORKBENCH-SA-007 SuperAgent 会话默认完全权限与单张降级
### 1. 背景与问题
默认档位为 workspace-write（`code/packages/superagent/src/host/config.ts` 的 `permissionCeiling`），并且每条命令各生成一张审批单：审批 operation 用完整命令串做键（`code/packages/superagent/src/host/policy.ts` 里拼接 operation 的那处），命令一多，人工点击次数与命令数同阶。用户把审批策略改为不询问后，需要审批的操作被自动拒绝，Worker 只看到「策略拒绝」，任务静默停住，页面显示仍在执行。danger-full-access 档同时被宿主开关 `allowDangerFullAccess: false`（同一份 `config.ts` 的 `allowDangerFullAccess` 默认值）挡住，选了也用不上。受影响的人：开自动执行的产品负责人（每步都要点，一改策略就卡）、研发工程师（不知道被拒还是没跑）、插件维护者（同一类拒绝没有统一出口）。不做会怎样：要么每条命令点一次，要么关掉审批后任务无声阻塞。
### 2. 目标与非目标
目标：新单默认完全权限、单张可降级、项目级默认值可配、四条红线恒定硬拒且错误可见、非红线命令不再逐条审批。非目标：不做命令白名单编辑器；不放开红线；不改 Worker 阶段写策略（另见权限需求）；不做按命令前缀的细粒度规则引擎。
### 3. 用户与场景
角色：开自动执行的产品负责人（新单直接跑完整单）、审慎的研发工程师（对高风险任务把单张降到 workspace-write）、切项目的项目负责人（沿用该项目默认档）。场景 A：新建单 → 直接执行，普通命令不再弹审批。场景 B：把一张单降级后重试，写盘已生效但仓库外写入被拒。场景 C：项目开关关闭时新建单，页面提示档位回退原因。场景 D：执行中命中 git push，命令被硬拒并写明原因，不进入等待审批。
### 4. 行为规则
- **R1** 项目配置新增 `defaultPermission`（read-only / workspace-write / danger-full-access），dsh-workbench 取 danger-full-access。
- **R2** 新建 Ticket 时把项目默认值写入 `policy.permissionCeiling`，Worker 会话沿用同一值。
- **R3** 单张 Ticket 可在详情页降级，立即写入策略并记 `policy.changed` 事件；已在运行的会话不热改档，需重试后生效。
- **R4** `allowDangerFullAccess` 由全局常量改为项目级开关；关闭时 full 自动回退 workspace-write，并在页面与事件里写明原因。
- **R5** 四条红线恒定硬拒：git push/merge/rebase/tag、start_run/stop_run、部署或 publish、删除盘根与 `rm -rf /`；命中即返回明确错误，不排队、不建审批单、不把 Ticket 置为等待审批。红线只覆盖命令通道（shell 与 command 工具）；经 `dsh_superagent_git` 的 push/merge 不按红线处理，改为每次人工审批。
- **R6** 非红线命令按规则键聚合审批：同一命令族在一张 Ticket 内只需批准一次（见 R9）；`allowedCommands` 非空时视为白名单，命中即直接放行并记事件；策略为不询问且未获授权时按 R7 返回可操作错误，不静默挂起。
- **R7** 审批策略为不询问时，仍需审批的操作（未授权命令族的普通命令、经 `dsh_superagent_git` 的 push/merge、网络访问）必须返回可操作错误、写明操作类型，并把 Ticket 置为 BLOCKED 带原因，不得静默挂起。
- **R8** 策略变更、降级、回退与放行写入审计事件，页面可查。
- **R9** 审批授权按规则键匹配：授权键由完整命令串改为命令族键（如 `command:python`、`command:git-read`、`command:pnpm`），批准一次后同族命令不再逐条弹审批；经 `dsh_superagent_git` 的 push/merge 不适用规则键，仍逐次授权（命令通道的 push/merge 按 R5 直接硬拒）。
### 5. 验收标准
AC-001..AC-009 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-007`；本节不复述 AC 文案。
### 6. 边界与异常
项目默认值变更不影响存量 Ticket；已在运行的会话保留启动时快照，降级或回退在下次派发生效；红线命中不产生 pending 审批，避免「等一个永远不会被点的确认」；项目开关关闭时新建单不报错而是回退并在页面提示；存储重置或宿主重启后策略按项目配置重建。
### 7. 非功能
权限判定不引入可感知延迟；不新增依赖；事件写入不阻塞主流程；档位与开关的取值集合固定，不随命令文本变化。
### 8. 依赖、风险与待确认
依赖宿主把 `allowDangerFullAccess` 暴露为项目级配置并允许写盘；依赖既有 ApprovalDesk 与 mandate 机制继续承担 push/merge 的逐次审批。风险：默认全权放大误操作影响面，靠四条红线与单张降级收口；红线若漏项会让不可逆操作直接执行。待确认：红线清单是否随项目扩展；存量 Ticket 是否迁移默认档（本轮不迁移）。本需求取代 `DEV_WORKBENCH-SA-001` AC-009 中「每条命令一次审批」的粒度约定（含其 BLOCKED 与待审批分支），其余人工闸门不变。

## DEV_WORKBENCH-SA-008 每 Ticket 独立 worktree，测试通过后合并回基线
### 1. 背景与问题
所有 Ticket 共用主工作树：`code/packages/superagent/src/host/git.ts` 的 `ensureTaskBranch` 在主树里切分支，遇到工作树脏或已处于别的 `sa/` 分支直接抛错，`sa/*` 互斥。后果是无法并行、开发半成品留在主仓、失败只能人工 `git checkout` 收拾，也无法对单张 Ticket 做原子回退。受影响的人：需要并行推进多个任务的产品负责人、在开发中被打断的工程师、负责合并与回退的维护者。
### 2. 目标与非目标
目标：每张 Ticket 一个独立 worktree 与分支，方案、开发、测试在隔离区完成；测试通过且人工确认才合并；失败可一键收尾、已合并可回退。非目标：不做远端 CI；不做 PR 自动化；不改测试执行引擎；不处理 submodule。
### 3. 用户与场景
角色：看板上的产品负责人（看得到分支与 diff，决定要不要合）、Worker（所有阶段只读写自己 Ticket 的 worktree）、维护者（合并是一条 `--no-ff` 提交，回退是一条 `revert`）。场景 A：需求通过 → 自动建 worktree，开发照常进行。场景 B：测试 PASSED → 停在待合并，master 不动。场景 C：合并冲突超过阈值 → 停下并列出文件。场景 D：开发失败 → 删 worktree 与分支，主仓无残留。
### 4. 行为规则
- **R1** Ticket 的需求阶段转 PASSED 时，在仓库父目录 `.worktrees/<ticketId>` 创建 worktree，从基线切出 `sa/<ticketId>` 分支，记录 `worktree.created` 事件。
- **R2** 方案、开发、测试三个阶段都在该 worktree 内执行；需求、方案、用例等文档资产与代码同分支，回退才能原子。
- **R3** 每个阶段结束时把本阶段改动提交到 `sa/<ticketId>`，提交信息为 `<stage>: <ticketId> <摘要>`。
- **R4** 测试阶段 PASSED 且人工在页面点「合并」后才允许合并；合并前先 rebase 到基线，冲突文件超过 3 个即停止；合入使用 `--no-ff`。
- **R5** 合并后删除 worktree 与本地分支，保留 merge 提交；未合并的失败或取消，同样删除 worktree 与本地分支。
- **R6** 已合并的缺陷用 `revert -m 1` 生成回退提交，不改写历史。
- **R7** 一张 Ticket 一个 worktree、互不共享；合并动作串行执行，同一时刻只有一个合并。
- **R8** 任务详情展示 worktree 路径、分支名、相对基线的 diff 统计与合并状态（未合并 / 冲突 / 已合并 / 已回退）。
- **R9** 基线不干净、路径被占用或磁盘不足时，Ticket 置 BLOCKED 并写明原因，不允许静默退回主仓直接开发。
### 5. 验收标准
AC-001..AC-007 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-008`；本节不复述 AC 文案。
### 6. 边界与异常
基线有未提交改动时拒绝建 worktree；路径超 Windows 260 字符时改用仓库外短路径；worktree 目录已存在时复用而非重建；首次在该 worktree 内需单独安装依赖，复用包管理器缓存；多个分支同时修改同一份需求台账会产生文本冲突，靠 rebase、冲突阈值 3 与合并串行缓解。
### 7. 非功能
建 worktree、合并与收尾全部写事件可审计；worktree 与分支状态可在页面查询；不引入新的运行时依赖；隔离区不随仓库备份，清理后可重建。
### 8. 依赖、风险与待确认
依赖 `DEV_WORKBENCH-SA-007` 的权限改造（合并与 push 按规则审批，不被逐条命令审批卡住）；依赖受管 Git 工具从主工作树扩展到指定 worktree。风险：多分支改同一份 `requirements.yaml` 冲突频发；每 worktree 一份依赖占用磁盘。待确认：本期 Worker 并发是否保持 1；每个 worktree 独立安装依赖还是复用主仓 `node_modules`；「合并」是否列为恒定红线只有人能点。

## DEV_WORKBENCH-SA-009 需求草稿通过即建单，并把 Ticket 回写台账
### 1. 背景与问题
用户对需求草稿回复「通过」后，主控只写入四份需求资产，不创建 Ticket；要等用户再说一句「开」才会建单。这段间隙里台账已有条目，但右侧工作流看板没有任何节点，用户会误以为「没创建好」。同时 `changes` 记录只有一句文字来源，没有可查询的 `ticket_id`，需求与 Ticket 的对应关系只能人肉追溯；存储重置出现撞号后（`SA-20261106-001` 复用）对应关系直接断开。
### 2. 目标与非目标
目标：把「落库」与「建单」合并成同一动作；建单成功后把 `ticketId` 回写到需求台账与模块 README；未建单的需求在页面上不显示为已完成。非目标：不自动开始执行（建单不等于开工）；不改需求正文的评审与 `active` 推进规则；不为历史已落库需求补建 Ticket。
### 3. 用户与场景
角色：产品负责人（一句「通过」即得到可跟踪任务）、研发工程师（打开需求就能看到对应 Ticket 与阶段）、维护者（排查「需求为什么没执行」时先看 `ticket_id` 是否存在）。场景 A：通过后立即建单，看板出现节点。场景 B：建单失败，资产保留并在回复里给出重试方式。场景 C：重复回复「通过」，不重复建单。
### 4. 行为规则
- **R1** 用户回复「通过」时，同一动作内依次完成：写入四份需求资产 → 创建 Ticket（`kind=requirement`，`origin` 指向该需求，阶段从方案起）→ 回写 `ticketId`。
- **R2** 回写位置：`requirements.yaml` 的 `changes` 追加一条 `action=linked`、`ticket_id=<id>` 的记录；模块 README 对应需求章节末尾追加一行「已建单：`<ticketId>`」。
- **R3** 建单失败不回滚已写入的需求资产，但回复中必须写明失败原因与重试方式，不得静默当作成功。
- **R4** 需求清单显示三种状态：`draft·未建单`、`draft·已建单（ticketId）`、`active`。
- **R5** 未建单的需求不得出现在「已完成 / 已交付」视图。
- **R6** 用户回复「不通过 / 再改」时四个文件零改动，也不建单。
- **R7** 幂等：重复「通过」时以 `changes` 里的 `ticket_id` 判断，已建单就不再建第二张。
### 5. 验收标准
AC-001..AC-006 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-SA-009`；本节不复述 AC 文案。
### 6. 边界与异常
资产写入成功但建单失败（SuperAgent 未启用、槽位满、存储异常）；重复「通过」；人工手改 `ticket_id`；建单后又要求大改时走新需求还是续接原单，另行约定。
### 7. 非功能
落库到建单完成在 5 秒内；建单与回写都写事件可审计；不引入新的运行时依赖。
### 8. 依赖、风险与待确认
依赖 SuperAgent 可创建 Ticket；依赖主控具备写台账能力（当前受 `code/packages/superagent/src/host/policy.ts` 的默认权限档限制，需随 SA-007 的权限改造一起放开）。风险：把「建单」误当「开工」，所以建单后仍停在待启动态。待确认：建单后是否停在待开始（建议是）；新建单阶段是否从方案开始（建议是）；历史已落库需求是否补建单（建议否）。
已建单：`SA-20261106-004`（阶段从方案起，停在待启动）。
## DEV_WORKBENCH-REQ-012 打通任务主线：SuperAgent Ticket 与工作台各域共享同一条任务线
### 1. 背景与问题
现在依赖是单向的：`code/packages/superagent/src/host/context.ts` 引入 `WorkbenchAsset`，并按 `origin.id` 在 requirements/proposals 里找行；但工作台宿主 84 个 `@Remote` 里没有任何 Ticket 相关端点（`tasks`/`task` 是测试运行任务）。Ticket 只存了单向 `origin`（`code/packages/superagent/src/shared/api.ts` 的 `TaskOrigin`：kind/id/title/moduleId/revision/updatedAt/summary），资产侧没有可查询的反向字段——`requirements.yaml` 里 7 处「Ticket SA-...」全在 `changes` 的 summary/source 自由文本里。驾驶舱 `_todos`（`code/packages/dev-workbench/runtime/dev_workbench/cockpit.py`）只遍历 feedback/defects/proposals/functionalCases 四张台账，同文件的 `SOURCE_LABELS` 也只有 4 个来源，Ticket 不在其中。Ticket 的 6 个阶段（`code/packages/superagent/src/shared/api.ts` 的 `StageName`）与工作台 4 个域（需求/方案/测试/交付）之间也没有映射表。受影响的人：产品负责人（看不到任务是否在跑）、研发与测试（在 SuperAgent 和处理页面各记一遍状态）、项目负责人（阻塞原因只在一个系统里可见）。
### 2. 目标与非目标
目标：让一个 Ticket 从建单到交付在各处是同一条线——驾驶舱能看到它、需求/方案/测试/交付页面能处理它、处理完能回写 Ticket 的阶段与状态，不需要人在两套系统里各记一遍。
非目标：不新建第二套任务台账（Ticket 仍是唯一任务权威）；不在资产 YAML 里双写 Ticket 状态（台账只留可查询的引用，状态以 Ticket 为准）。
### 3. 用户与场景
角色：产品负责人（在需求详情看到关联 Ticket 与阶段）、研发工程师（从域页面直接打开对应任务，不再回 SuperAgent 找）、测试工程师（用例清零后测试阶段自动留证据）、项目负责人（驾驶舱一处看到所有未结束 Ticket 与阻塞原因）。场景 A：需求详情展开「关联任务」。场景 B：驾驶舱「我的工作」出现来源「SuperAgent」条目。场景 C：人工把需求推进为 active，Ticket 的 requirements 阶段自动 passed。场景 D：SuperAgent 未安装，页面显示「不可用」，其余操作照常。
### 4. 行为规则
- **R1** 每条 Ticket 的 `origin` 是唯一关联键；工作台侧只按 `origin.kind`/`origin.id` 反查，不按标题或时间模糊匹配。
- **R2** 需求/方案详情页必须有「关联任务」区，至少显示 Ticket ID、当前阶段、状态、负责人，并提供打开 SuperAgent 面板该任务的入口。
- **R3** 驾驶舱「我的工作」把未结束 Ticket 作为独立来源「SuperAgent」列出，条目显示阶段与阻塞原因；Ticket 结束后条目消失。
- **R4** 阶段回写只由工作台侧的确定事件触发（需求 draft→active、功能用例待评审清零、验收人在页面确认后推进 `delivery` 等），evidence 行含操作人、时间与资产 revision；同一事件重复触发不产生第二次写入；不得由 Agent 自述触发。验收判定必须人工：未在页面点确认前阶段不推进，自动回写不得代替确认。
- **R5** 同一词表只有一处定义，其余消费：来源词表以驾驶舱的 `SOURCE_LABELS` 为唯一定义，阶段与状态词表以 `code/packages/superagent/src/client/labels.ts` 的 `STAGE_LABEL`、`STATUS_LABEL` 为唯一定义，Python 侧不复制中文标签；跨语言只校验接口返回的键集合与枚举一致，不比对字面量。为什么不逐字比对：跨语言的字面一致只能靠人肉核对，改一次文案就必漂；把定义收到一处，漂移在结构上不可能发生。
- **R6** SuperAgent 未安装或 Ticket 服务不可用时，关联任务区显示「不可用」，页面其余功能不报错、不阻塞需求/方案/测试操作。
- **R7** 不写第二套任务台账：工作台侧不新增 Ticket 状态字段，反向索引只存 `origin` 到资产的映射，可从 Ticket 侧重建。
- **R8** 与 `DEV_WORKBENCH-SA-009` 分工：SA-009 管建单时把 `ticketId` 回写台账，本条管反向查询与阶段联动；两处都不得让资产成为 Ticket 状态的第二真相源。
### 5. 验收标准
AC-001..AC-007 见 [requirements.yaml](../requirements.yaml) 的 `DEV_WORKBENCH-REQ-012`；本条为草稿，AC 文案以台账为准，本节不复述。
### 6. 边界与异常
Ticket 已删除或源资产已删：关联任务区显示关联失效，不隐藏历史；Ticket 服务超时：显示「不可用」并保留重试入口，不写占位状态；同一资产被多张 Ticket 引用：全部列出并按未结束优先排序；人工手改阶段：以 Ticket 为准并在下一次读取时纠正显示；反向索引缺失：从 Ticket 侧重建，不报错。
### 7. 非功能
读取关联任务不得阻塞页面首屏（超时即降级为「不可用」）；阶段回写幂等，重复事件不产生重复 evidence 行；Ticket 不可用时驾驶舱其余待办照常渲染；不引入新的运行时依赖，不改变现有 4 个来源的行为。
### 8. 依赖、风险与待确认
依赖：SuperAgent 提供可查询的 Ticket 列表与单条详情（当前工作台宿主无此 `@Remote`，需先补接口）；工作台驾驶舱 `_todos` 增加第 5 个来源；资产侧可写 evidence 的通道；Ticket 数据不在 Python 侧台账里，须由宿主注入，工作台侧不自取。
口径（已定）：阶段推进自动、验收判定人工；自动回写只由确定事件触发，证据含操作人、时间与资产 revision，重复事件不产生第二次写入。反向索引不入库，落 `workspace/.index/ticket-links.json`，由 Ticket 侧在同一次本地存储读取中落盘，工作台侧只读、不自行拼装；索引缺失或损坏从 Ticket 侧重建；插件未安装时显示「不可用」，不是「重建失败」。阶段与域的归属以 `code/docs/modules/workbench.md` 的「阶段与域归属」为唯一出处，本页不复述；`development` 与 `delivery` 同属交付域时靠阶段徽章区分，不得拿阶段名当域标题。
落地前置（写后果）：新增第 5 个来源必须与来源枚举、排序键同一批改，否则驾驶舱整页报错；Ticket 数据须由宿主注入，工作台侧自取只能读到空列表；Ticket 是否结束一律用 `ProjectTaskCard.open` 判定，不新建谓词，否则三处对「结束」的口径会分叉。
风险：反向索引若入库会与 Ticket 状态双写，因此只存映射；阶段回写只改 Ticket 阶段与资产 revision，不改需求 status；三处一致依赖上面的唯一词表，标签若再复制一份则约束失效。
待确认：无。

## 评审表

| 需求 ID | 评审人 | 日期 | 结论 | 依据 | 遗留项 |
|---|---|---|---|---|---|
| DEV_WORKBENCH-SA-003 | 用户（会话确认） | 2026-11-06 | 通过并启用为基线（active） | 用户回复「通过」需求草稿后回复「全部做完」；`pnpm verify` 全绿（73 文件 670 用例）；test Profile 3094 端到端实测无任务卡、先提问、不通过零改动；产品文档同步 v1.3 | AC-002 的「通过后落库」分支尚未在实例内实测，见实施记录 |
