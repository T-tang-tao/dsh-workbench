---
title: 工作台主流程与阶段门重构方案
type: implementation-plan
created: 2026-10-31
status: active
tags: [workbench, workflow, navigation, requirements, stage-gate]
---

# 工作台主流程与阶段门重构方案

用户反馈（2026-10-31）：需求整理确认后要同时面对「整理产品文档」「结合需求做测试与验收」「开发」三件事，不知道先做哪个；「假定我是开发就要开发，假如不需要开发呢」；从「需求」到「产品需求」的状态怎么处理不清楚；导航里需求是否该排第二；整体流程不流畅。

本方案先给代码证据，再给三个候选与推荐结论。阶段编号 S1–S6，设计项编号 D1–D5。

## 一、结论

1. 断点不是"少一个按钮"，而是三处结构性缺失：侧栏按"管理对象"分组而不是按"工作顺序"；需求到产品需求的状态没有写入出口；没有承载"当前阶段 + 下一步"的单一位置。
2. 「需求排第二」判断正确，但只挪位置不够：现状把「产品文档」与「需求列表」并列放在项目管下，而模块 README 本身就是需求正文的另一半；同时低频的「项目配置」「Agent 执行记录」占着一级导航的黄金位置。
3. 推荐方案 A（阶段门 + 需求状态闭环 + 按流程重排导航），分三个里程碑：M1 先修状态闭环（2–4 天，立竿见影），M2 加"当前阶段 + 下一步"行动卡，M3 再重排导航与"不需要开发"分支。
4. 方案 B「只修断点」不是替代方案，而是方案 A 的 M1；方案 C「线性向导」不推荐（与现有 14 个页面重复，迁移与回归面过大）。

## 二、代码诊断（证据）

### 断点 1：需求没有"变成产品需求"的那一步

- 规格状态机（'docs/modules/workbench.md:308' 一带、'workspace/docs/功能模块/README.md:106-117'）：draft ──评审通过/有条件通过──> active；active 进基线、进分母、禁止直接改正文。
- 页面事实：'src/client/modules/Requirements.tsx:56' 需求行摘要只有优先级、覆盖率徽章、AC 计数，没有 draft/active 徽章；':61' 行内动作为「准备关联用例执行 / 方案审阅 / 发起变更|完善此需求 / 让 Agent 补齐此需求」，没有「评审并启用」。':61' 里已有 'item.status === 'active'' 三元，说明状态字段已可用，只缺动作。
- 写入通道事实：'src/host/tools.ts' 没有需求写工具（需求新建本就由 Agent 直接写文件，'docs/modules/workbench.md:328'）；'runtime/workbench/' 有 proposals.py / feedback.py / defects.py，无 requirements 写入模块。
- 半成品痕迹：'src/client/modules/Requirements.tsx:71' ACTION_LABELS 已含 'activated: 启用'、'returned: 退回草稿'，'runtime/dev_workbench/assets.py:146' CHANGE_ACTIONS 也已收录这两个 action，但全仓库没有写入方。
- 结论：工程师在 UI 上没有任何办法把 draft 需求变成基线需求——这便是"需求到产品需求状态怎么处理"没有答案的根因。

### 断点 2：「状态」一词被用在三种含义上

- 'src/client/ui.tsx:63' 通用筛选器把 statuses 渲染成 aria-label「按状态筛选」「全部状态」；'Requirements.tsx:34' 传进去的却是 'gap'（存在覆盖缺口）/ 'covered'（需求与验收标准已关联）——用户以为筛生命周期，实际筛覆盖率。
- 'src/client/projections.ts:14-23' 的 filterRequirements 对 status 只处理 gap/covered。
- runtime 合法需求状态是 5 个：'runtime/workbench/catalog.py:55' COVERAGE_STATUSES = active/pending/blocked/draft/deferred，而规格只写 draft/active 两态。状态词表在规格、代码、UI 三处各说一套。
- 注意：该筛选器被 6 个模块复用（'Cases.tsx:21'、'Automation.tsx:43'、'Defects.tsx:13'、'Feedback.tsx:48'、'Proposals.tsx:58'、'Requirements.tsx:34'），改签名会连带 'tests/client/projections.test.ts:9/18/19'。

### 断点 3：阶段不可见，完成需求后没有唯一"下一步"

- 'src/client/modules/Dashboard.tsx:107-132'（项目概览）只有统计指标、风险列表、项目内容，没有"当前阶段/下一步"；'Cockpit.tsx' 是跨项目汇总（'docs/modules/workbench.md:166/191'）。
- 'src/client/navigation.ts' 四个业务域按角色/对象划分，需求只是"项目管的一个对象"，与产品文档、问题反馈、项目资料平级；需求处理完，屏幕上同时出现五个平级入口，没有任何一处说"下一步只能做这个"——用户描述的"2 个 1"由此而来。
- 'src/client/modules/ProductDocs.tsx' 是纯只读浏览（搜索/模块树/Markdown/评估影响/梳理文档 Agent 任务），没有确定性的"文档是否覆盖当前需求"判定，因此"先整理文档还是先写需求"在界面上无法收敛。

### 断点 4：「不需要开发」没有出口

- 'src/client/modules/DevTasks.tsx' 把已采纳/实施中方案、版本测试计划、提交影响分析投影成只读视图（'docs/modules/workbench.md:187' 明确不新建台账），只有"交给 Agent 拆解开发任务"一条路，没有"本需求不涉及代码"的分支。
- 'src/client/modules/RequirementForm.tsx' 字段是模块/意图/风险/来源，没有代码影响范围，系统默认所有需求都走方案→开发任务。

### 断点 5：规格与实现不一致（需你定口径，不能猜）

- 规格与台账都写"draft 不进覆盖率分母"（'docs/modules/workbench.md:308'、'workspace/docs/功能模块/requirements.yaml:18' 与 ':1078' traceability.coverage_statuses: [active]），本项目确实只含 active；
- 但 'runtime/workbench/catalog.py:521' 默认值是 'coverage_statuses: ["active", "pending", "blocked", "draft"]'：没有声明 traceability 的项目 draft 会自动进分母，与规格相反。
- 这不是"要新做分母机制"（'catalog.py:399-411' 已有分母计算），而是默认值一行 + 一条契约测试。

## 三、三个候选方案

| | 方案 A 阶段门 | 方案 B 只修断点 | 方案 C 线性向导 |
|---|---|---|---|
| 做法 | 需求→基线→方案(可跳过)→用例→执行验收→缺陷交付一条主链；概览承载"当前阶段 + 唯一下一步"；需求状态闭环 | 不动导航，只补需求 draft/active 徽章与「评审并启用」，概览加"下一步"卡 | 一个纵向 step 页面在同一页完成所有工作 |
| 解决"2 个 1" | 是（同一时刻只有一个当前阶段） | 部分（概览提示，其他页仍迷路） | 是 |
| 解决状态流转 | 是 | 是 | 是 |
| 解决"不需要开发" | 是（需求级 code_impact + 阶段跳过） | 否 | 是 |
| 改动面 | 需求页 + 概览 + 新 stages.ts + 少量 runtime | 需求页 + 概览 | 与现有 14 页大面积重复 |
| 周期 | M1 2–4 天 / 合计 9–15 天 | 2–3 天 | 3–4 周 |
| 风险 | 导航重排会动深链与测试断言 | 低 | 高，等于推倒现有列表/执行界面 |

推荐 A，并切成三段：M1 等价于方案 B。不是"在 A 和 B 之间选"，而是"B 是 A 的第一步"。

## 四、方案 A 详细设计

### D1 阶段模型：一条可跳过的主链

阶段判定只依赖已加载的资产快照（'state.assets'）与项目信息，不落新台账，不引入第二套状态机：

| # | 阶段 | 出口条件（gate） | 不满足时的下一步 |
|---|---|---|---|
| S1 | 需求起草 | 需求数 > 0 | 「写第一条需求」→ 需求列表 |
| S2 | 需求基线 | 无 draft 需求（全部启用或退回/删除） | 「评审并启用 N 条草稿需求」→ 需求列表（筛 draft） |
| S3 | 方案与开发（可跳过） | 每条 code_impact=module 的 active 需求都有 accepted/implemented 方案 | 「为 N 条需求写方案」→ 技术方案 |
| S4 | 功能用例 | 每条 active 需求至少 1 条功能用例，待评审用例为 0 | 「补齐/评审功能用例」→ 测试用例（筛待评审） |
| S5 | 执行与验收 | 最近一次执行完成且无失败用例、证据已归档 | 「选择用例执行」→ 测试执行 |
| S6 | 缺陷与交付 | 未关闭缺陷为 0，版本测试计划无 draft | 「处理缺陷 / 定稿版本计划」→ 缺陷管理 |

- "当前阶段" = 按 S1→S6 顺序第一个 gate 不通过的阶段；已完成显示 ✓，被跳过显示「已跳过」并标注原因。
- 实现：新增 'src/client/stages.ts' 导出纯函数 'stageProgress(assets, project): { stages, current, nextAction }'，用合成快照做单测，不依赖 runtime。
- 渲染位置（M2）：**只放项目概览（Dashboard）顶部一张"当前阶段 + 下一步"行动卡**，不做页头常驻阶段条。原因：页头常驻要求所有项目页都有资产快照，而目前只有 Dashboard/Requirements/Proposals/Cases/Analysis/Defects/Feedback/DevTasks 调 loadAssets，docs/files/execution/automation/changes 不调；在 'Workbench.tsx:87' 统一触发等于每次进项目页跑完整资产投影（'docs/modules/workbench.md:334' 记两项目约一秒级），并且与 'docs/modules/workbench.md:173'「概览只单项目」的定位冲突。若后续实测发现仍迷路，再把同一份 'stageProgress' 结果渲染成页头细条（复用同一纯函数，无返工）。
- 项目选取后落地页仍为项目概览（'navigation.ts:44' 首个子页），概览即"项目工作台首页"：行动卡给唯一主按钮，统计与风险保留在下方。

### D2 需求状态闭环

- UI：需求行加生命周期徽章（草稿 / 基线），draft 行主按钮「评审并启用」，active 行保留「发起变更」。
- 筛选：**不改通用 Filters 的签名与 ViewFilter 结构**（6 个模块共用，动它会连带 projections/store 测试）。最小做法给 'ui.tsx:63' 的 Filters 加一个可选 'statusLabel'（默认「状态」），需求页传「覆盖情况」；需求页另在本页新增一个本地「生命周期（全部/草稿/基线）」下拉，只影响本页 rows。
- 启用动作负责三件规格要求的事（'workspace/docs/功能模块/README.md:106-117'）：写模块 README 评审表（评审人/日期/结论/依据/遗留项）、status 改 active、changes 追加 'activated'。退回则写 'returned'。
- 实现路径（M1 取便宜的那个）：复用现有 Agent 任务通道，在 'src/client/requirementTasks.ts' 增加 activate 模式，载荷携带评审结论；Agent 落盘后必须跑 'code/tools/lint-requirements.py' 与 audit，页面展示校验结果。不新增 Host 工具与 Python 台账模块——需求新建本就由 Agent 写文件（'docs/modules/workbench.md:328'），启用用同一通道保持一致；Host 工具（runtime/workbench/requirements.py + CLI + @Remote + tools.ts）作为 M3 可选强一致项，需要同时解决模块 README 评审表写入与 changes 追加。
- 口径显示：概览与需求页区分「需求 N 条 / 基线 M 条」，避免把总数当分母。
- 五态口径：本轮只把 draft/active 做成可操作两态；pending/blocked/deferred 沿用现有状态文本只读展示，并在规格里写明"暂不提供动作"，不静默吞掉。

### D3 导航按流程重排（M3）

| 位次 | 一级 | 子页 | 变化 |
|---|---|---|---|
| 1 | 工作驾驶舱 | — | 不变（工作区级） |
| 2 | 需求 | 需求列表 / 产品文档 | 需求提到第二位；产品文档并入需求域（它是需求正文的另一半） |
| 3 | 方案 | 技术方案 / 开发任务 | 研发管理改名；可整段标记不涉及 |
| 4 | 测试 | 功能用例 / 测试分析 / 接口与场景 / 测试执行 / 缺陷管理 | 按执行时序 |
| 5 | 交付 | 代码变更与评审 | 从研发管理拆出 |
| 6 | 项目 | 项目概览 / 项目资料 / 问题反馈 / 项目配置 | 配置从一级降级；Agent 执行记录移到页头入口 |

- 'src/client/navigation.ts' 必须同步三处：'legacyPanels'（'navigation.ts:134-144'）补旧 6 个域 key 别名（'dev-workbench-dev' 本身就是 panel key，见 ':67'），'Workbench.tsx:83' 的 showProject 硬编码域名列表，以及 'tests/client/navigation.test.ts:18/22/27-30/40' 的顺序断言；'store.test.ts:585' 的筛选恢复用例会受落地页/首个业务子页变化影响。
- 一级仍是 6 项，但把低频的 config 与 agents 移出，让四个工作域按流程排。

### D4 「不需要开发」分支（M3）

- 先做**需求级** 'code_impact: module | none'（写进 requirements.yaml 条目 + lint-requirements.py 增加取值校验 + 需求页标记），S3 的 gate 只统计 code_impact=module 的 active 需求；none 的需求直接从 S4 进入用例设计。
- 项目级开关 'workflow.development: required | skipped' 成本明显更高（TEST_PROJECT.yaml 模板、manifest 解析、'src/shared/api.ts:31' 的 ProjectView、项目配置页、'tests/python/test_projects.py'），**推迟**，需求级标记已能覆盖用户的原话场景。
- 该标记是用户明确提出的真实输入，不属于兜底分支。

### D5 页面级改动清单

| 文件 | 改动 | 里程碑 |
|---|---|---|
| 'src/client/modules/Requirements.tsx' | 状态徽章、评审并启用/退回、本地生命周期筛选、覆盖情况文案 | M1 |
| 'src/client/requirementTasks.ts' | 新增 activate 模式载荷 | M1 |
| 'src/client/ui.tsx' | Filters 可选 statusLabel（默认「状态」） | M1 |
| 'src/client/modules/Dashboard.tsx' | 顶部"当前阶段 + 下一步"行动卡；需求 N / 基线 M | M2 |
| 'src/client/stages.ts'（新） | stageProgress 纯函数 + 单测 | M2 |
| 'src/client/navigation.ts' | 域重排、子页归属、legacyPanels 别名 | M3 |
| 'src/client/Workbench.tsx' | showProject 域名列表、Agent 记录入口 | M3 |
| 'workspace/docs/功能模块/requirements.yaml' 与 'code/tools/lint-requirements.py' | code_impact 字段与校验 | M3 |
| 'runtime/workbench/catalog.py:521' | 默认 coverage_statuses 改 '["active"]' + 契约测试 | M1（口径修正） |
| 'docs/modules/workbench.md' | 新增「项目主流程与阶段门（2026-10-31）」，更新「工作领域导航」「页面及 Agent / 模块职责」 | M1 起逐段 |

## 五、里程碑与验收判据

**M1 需求状态闭环 + 分母口径（2–4 天）**
- 需求行可见草稿/基线徽章；draft 行有「评审并启用」；填结论后 Agent 落盘，徽章与变更流水同步变化。
- 筛选器分为"覆盖情况"与"生命周期"；概览显示「需求 N / 基线 M」。
- 'catalog.py:521' 默认值改为 '["active"]'，与 'docs/modules/workbench.md:308' 对齐，加一条断言默认值的契约测试。
- 验收：'pnpm verify' 全绿；test Profile 上新建一条 draft 需求并启用，audit errors=[]、lint 0 FAIL、changes 出现 activated、徽章变基线。

**M2 当前阶段与唯一下一步（3–5 天）**
- 'stages.ts' 单测覆盖 6 个阶段的自造快照；概览行动卡给出唯一主按钮与阻塞原因。
- 验收：造一个只有 draft 需求的项目，行动卡停在 S2 且主按钮跳到已筛 draft 的需求列表；资产读取 degraded 时行动卡只显示"数据不可用"，不给出错误阶段。

**M3 导航重排与开发分支（4–6 天）**
- 侧栏按 D3 表重排；旧深链 key 全部可用；需求级 code_impact 生效并驱动 S3 跳过。
- 验收：'tests/client/navigation.test.ts'、'store.test.ts'、'modules.test.ts:287/294' 全绿；真实 Web 逐页点开无空白页；9 个旧深链手工回归。

## 六、风险与不做的范围

1. 导航重排动深链与既有断言，风险集中在 M3，不与 M1 同批发布。
2. 阶段判定依赖资产读取完整性：degraded 时只显示"数据不可用"，不复用错误阶段的结论（沿用 'Dashboard.tsx:26/106' 的既有处理）。
3. 分母口径冲突（断点 5）先定口径再动代码；当前 dsh-workbench 项目自身已是 [active]，改动影响的是新接入项目。
4. 启用动作走 Agent 通道时缺少 Host 级 lint gate，缓解手段是把 lint/audit 作为任务完成判据并在页面展示结果；若后续要求强一致，再收编为 Host 工具。
5. 不做：Agent 任务收件箱（AgentRecords 已覆盖运行记录）、执行与自动化引擎改动、第二套任务状态机。

## 七、规格先行

按仓库规则先改规格再改代码：'docs/modules/workbench.md' 新增「项目主流程与阶段门（2026-10-31）」（阶段定义、gate、跳过规则、唯一下一步、五态展示口径），更新「工作领域导航（2026-10-26）」与「页面及 Agent / 模块职责」；'workspace/docs/功能模块/README.md' 的「状态流转与评审」补页面入口与落盘三件事。

## 八、需要你定的三件事

1. 采纳 A、B、C 哪一个？（建议 A，先落 M1）
2. 断点 5 的口径：默认分母含不含 draft？（建议改为不含，与规格对齐）
3. 「不需要开发」先做需求级标记够不够？（建议够，项目级开关推迟）

## 九、决策与 M1 交付记录（2026-10-31）

**用户决策**：采纳方案 A（用户回复原文「A」）。另两问用户未单独回答，按上文建议执行并已在交付说明中标注：① 默认覆盖率分母不含 draft（与规格对齐）；②「不需要开发」先做需求级，项目级开关推迟到 M3。

**M1 已交付（需求状态闭环 + 生命周期展示 + 分母口径）**

| 文件 | 交付内容 |
|---|---|
| 'src/client/agent.ts' | 'RequirementMode' 增加 'activate'；'AgentContext' 增加 'reviewConclusion' / 'reviewer' / 'reviewNotes'；'MODE_LABELS' 与 'REVIEW_CONCLUSION_LABELS'；'buildAgentPrompt' 增加结论行与 activate 铁律段（写评审表、status→active + activated、退回保持 draft + returned、不改正文与 AC、audit errors 空且 0 FAIL） |
| 'src/client/requirementTasks.ts' | 'activate' 载荷（'intent' 改为可选，因为不写正文） |
| 'src/client/ui.tsx' | 'Filters' 增加可选 'statusLabel' 与 'extra'，签名向后兼容 |
| 'src/client/modules/RequirementActivateDialog.tsx'（新） | 结论三选 + 评审人 + 依据与遗留项；非「通过」时依据必填；提交组装 activate 任务 |
| 'src/client/modules/Requirements.tsx' | 生命周期徽章（草稿/基线/待定/阻塞/暂缓）；覆盖率筛选改名「覆盖情况」；新增本地「生命周期」筛选；draft 行「评审并启用」、active 行「重新评审」 |
| 'src/client/modules/Dashboard.tsx' | 需求指标说明改为「基线 N · 待评审启用 M · 验收标准覆盖 x/y」 |
| 'runtime/workbench/catalog.py:521-524' | '_DEFAULT_GATES["coverage_statuses"]' 由四状态改为 '["active"]'（行为变化仅影响未声明 traceability 的项目） |
| 'templates/projects/_template/docs/功能模块/requirements.yaml:17' | 模板显式声明同步改为 '[active]'，否则新项目会用旧口径绕过默认值 |
| 'tests/python/test_assets.py' | 新增 'test_audit_without_declared_traceability_keeps_draft_out_of_the_denominator'（走真实 audit 入口；改回旧默认值即红） |
| 'tests/client/modules.test.ts' | +4 条：activate 载荷、退回保持 draft、需求页徽章与按钮、生命周期/覆盖情况筛选与概览口径 |
| 'docs/modules/workbench.md' | 新增「需求状态闭环与生命周期展示（2026-10-31）」；更新 :29 状态流转段与「页面及 Agent」需求列表行 |

与计划的偏差：规格节的标题从计划的「项目主流程与阶段门」拆开——M1 只写「需求状态闭环与生命周期展示」，阶段定义与 gate 留给 M2 与 M2 代码同批落规格，避免规格先声明未交付能力。

**验证证据**
- 'pnpm verify'（cwd 'code/'）→ exit 0：25 个测试文件 **262 项**通过 + build + check-client。
- 'python -X utf8 -m pytest tests/python/test_assets.py -q' → 55 passed；同轮独立全量 'python -m pytest tests/python -q' → **467 passed, 1 skipped**。
- 'pnpm pack:plugin' → 'tmp/workflow-stage-gate/artifacts/dsh-dev-workbench.tgz'；'node tools/check-package.mjs' → '237 files, 10 Skills; 0 errors'。
- 安装核对：test Profile 已安装包与源码构建 SHA256 一致——'lib/client.js' 'F96F8160C3C9ED79D6F98D064A64DBB73137799450AB7B6EEB2251D8B3979B0E'、'lib/host.js' '09FC24C50D53B57EF2D69F3B486C3E3005B86F17F3B8E74A90117B508755073D'。
- 真实 Web（3094，Playwright 驱动，pageerror 0）：无 token 'GET /' 401、带 token 303、带 Cookie 'GET /' 200 且含 'dsh-dev-workbench/client.js'；需求列表 49 行、生命周期徽章 4 基线 / 20 草稿；「按生命周期筛选」4 选项（全部/草稿（待评审启用）/基线（已启用）/其他状态）切换后行数 49→41→9；active 行按钮为「准备关联用例执行 / 方案审阅 / 发起变更 / 重新评审 / 让 Agent 补齐此需求」，draft 行为「准备关联用例执行 / 方案审阅 / 完善此需求 / 评审并启用 / 让 Agent 补齐此需求」；弹窗显示三个字段，默认「通过」可提交、选「退回草稿」后按钮禁用、填依据后恢复、取消可关闭；项目概览需求卡显示「基线 4 · 待评审启用 20 · 验收标准覆盖 4/4」。

**未做**
- 未在真实页面提交一次 activate 任务（会真实消耗模型额度并改写台账），按钮到任务的载荷由 'tests/client/modules.test.ts' 覆盖。
- M2 阶段行动卡、M3 导航重排与「不需要开发」开关均未开始；M1 只做需求级状态闭环，项目概览仍无「当前阶段 + 下一步」。

## 十、M2 交付记录（2026-10-31）

**M2 已交付（项目概览的阶段门行动卡）**

| 文件 | 交付内容 |
|---|---|
| src/client/stages.ts（新） | stageProgress(assets) 纯函数：六阶段 S1–S6、StageState 五态（done/current/pending/skipped/unknown）、唯一 action（带 page/review/lifecycle）；只读资产快照，不发请求不写文件 |
| src/client/projections.ts | 新增 lifecycleOf(status)（draft/active/other，空串按 draft）；filterRequirements 增加可选 lifecycle 维度 |
| src/client/store.ts | ViewFilter 增加可选 lifecycle（加性改动，既有字面量与缺省返回值不变） |
| src/client/modules/Requirements.tsx | 生命周期筛选从页面本地 useState 迁到 filter.lifecycle + store.setViewFilter，lifecycleOf 迁入 projections.ts |
| src/client/modules/Dashboard.tsx | 概览顶部「当前阶段与下一步」卡：一句状态、一句原因、唯一主按钮（aria-label「当前阶段下一步：…」）、六阶段进度带；startStage 先写 ViewFilter.lifecycle 再复用 drill() |
| src/client/styles.css | .twb-stage-card / .twb-stage-strip / .twb-stage-<state> / .twb-stage-note（跳过与待确认用虚线） |
| tests/client/stages.test.ts（新） | 7 条：起草 → 基线 → 方案（含 skipped 分支）→ 用例评审 → 执行 unknown；summary 缺键回退快照计数；数据不可用时无阶段无按钮 |
| tests/client/projections.test.ts | +1 条：lifecycle 与覆盖率筛选互不干扰 |
| tests/client/modules.test.ts | +3 条：概览阶段卡唯一主按钮、需求页筛选器反映 store 里的 lifecycle、degraded 只显示数据不可用 |
| docs/modules/workbench.md | 新增「项目主流程与阶段门（2026-10-31）」；上一节「生命周期不进 ViewFilter」改为真实口径 |

**与计划的偏差**
- 计划 D2 写「生命周期筛选是页面本地状态」，实施改为写 ViewFilter.lifecycle：阶段卡主按钮必须能把需求列表收到草稿桶，链接式跳转带不了页面本地状态；投影函数保持向后兼容。
- 计划 D1 的阶段卡元素（当前阶段 + 唯一下一步 + 阻塞原因 + 六段进度带）按原样落地；页头常驻方案仍不做。

**验证证据**
- pnpm verify（cwd code/）→ exit 0：26 个测试文件 **273 项**通过（M1 为 25 / 262）+ build + check-client。
- pnpm pack:plugin → tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz；node tools/check-package.mjs → 239 files, 10 Skills; 0 errors。
- 安装核对：test Profile 已安装包与源码构建 SHA256 一致——lib/client.js BC13018E36F835CC3563425E5D148CEDE3D9F1FC253D1FED5EB1D6BAC89E3CBD、lib/host.js 09FC24C50D53B57EF2D69F3B486C3E3005B86F17F3B8E74A90117B508755073D。
- 真实 Web（3094，Playwright，pageerror 0）：项目概览阶段卡显示「需求待评审进入基线」+「还有 20 条需求没有进入基线…」+ 唯一主按钮「评审并启用 20 条需求」，六阶段进度带为 done / current / pending / pending / unknown（待确认）/ unknown（待确认），aria-current=step 落在「需求基线」；点主按钮落到需求列表且生命周期筛选为 draft、20 行，改回全部 24 行、基线 4 行。
- 真实页面暴露并修掉一个只在这一层可见的缺陷：需求列表 useMemo 依赖漏 filter.lifecycle，选择器改动不重算（49→49），只有从阶段卡首次挂载时才正确；依赖改为 [items, filter] 后回归通过。SSR 快照渲染测不出这类缓存问题。


**未做**
- 未在真实页面点一次主按钮任务（会消耗模型额度），按钮到任务的链路由 modules.test.ts（筛选写入）与 stages.test.ts（action 形状）覆盖。
- M3 导航重排与「不需要开发」显式开关仍未开始。

## 十一、M3 交付记录（2026-10-31）

**M3 已交付（导航按主流程重排 + 需求级「不需要开发」）**

| 文件 | 交付内容 |
|---|---|
| src/client/navigation.ts | 域重排为 驾驶舱 → 需求 → 方案 → 测试 → 交付 → 项目，低频入口（agents / config）移出侧栏；DomainDefinition 增加 sidebar；新增 sidebarDomains / needsProject；legacyPanels 补 9 条旧面板 key 映射（'dev-workbench-dev' → plan/proposals、'dev-workbench-changes' → delivery/changes 等），'dev-workbench-requirements' 升为域 key 后从别名表移除 |
| src/client/index.ts | main 面板对全部域注册（不占位次的域靠 navigate 进入）；sidebar.panellist 只渲染 6 个侧栏域，order = -10 + index |
| src/client/Workbench.tsx | showProject 改为 needsProject(activeSection)（原先硬编码 project/testing/dev）；页头新增「Agent 执行记录」「项目配置」两个入口按钮，刷新按钮改为按 section 判定 |
| src/client/stages.ts | S3 门拆成两条：有 draft 方案 → 「技术方案待定稿」；无方案但基线需求 codeImpact !== 'none' → 「基线需求需要开发，先落技术方案」，全部标为不需要开发则 S3 记为 skipped 直接进测试 |
| src/client/agent.ts / requirementTasks.ts | RequirementMode 增加 impact：只改 code_impact、changes 追加 updated，不改正文 / AC / 状态 / 阈值 |
| src/client/modules/Requirements.tsx | code_impact: none 的需求显示「不需要开发」徽章，行内提供「标记需要开发 / 标记不需要开发」的反向切换动作 |
| tests/client/navigation.test.ts（整文件重写） | 域顺序与 key、sidebarDomains 6 项、needsProject 双向断言、legacyPanels 与域 key 不冲突 |
| tests/client/stages.test.ts / modules.test.ts / requirementTasks.test.ts / store.test.ts | 覆盖 S3 三种判定（待定稿 / 需要开发 / 全部跳过）、徽章与反向动作、impact 载荷、sections 期望值 |

**与计划的偏差**
- 计划 D3 只说「按主流程重排」，实施时把「需求 / 方案 / 测试 / 交付 / 项目」定为五个工作域，config 与 agents 保留 main 面板但不占侧栏位次——否则 6 个以上侧栏入口会把主流程挤散。
- 计划把「不需要开发」推到 M3，实施按需求级 code_impact 落地（默认 module，缺省视为需要开发），项目级开关仍不做。

**验证证据**
- pnpm verify（cwd code/）→ exit 0：27 个测试文件 **281 项**通过（M2 为 26 / 273）+ build + check-client。
- python -X utf8 tools/lint-requirements.py ..\workspace → 24 requirements / 100 ACs，**0 FAIL**，2 WARN（R5 既有）。
- pnpm pack:plugin → tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz；node tools/check-package.mjs → 243 files, 10 Skills; 0 errors。
- 安装核对：test Profile 已安装包与源码构建 SHA256 一致——lib/client.js 6AE5F8E1E70DD9BE7F34EBDFD5DE6B216FAE7E33B5CDADF95F20CE7CB9031636、lib/host.js 1178DD9AAF7A6EAE5A06826B8B21472BBEFA8A0E8627D83741478CAAC09F47A1。
- 真实 Web（3094，Playwright，pageerror 0）：侧栏依次为「工作驾驶舱 / 需求 / 方案 / 测试 / 交付 / 项目」；需求域 h1「需求列表」、页签「需求列表 / 产品文档」；方案域 h1「技术方案」、页签「技术方案 / 开发任务」；测试域 h1「测试用例」、页签「测试用例 / 测试分析 / 接口与场景 / 测试执行 / 缺陷管理」；交付域 h1「代码变更与评审」、无页签但保留当前项目选择器；项目域 h1「项目概览」、页签「项目概览 / 项目资料 / 问题反馈」。
- 项目概览阶段卡：「需求待评审进入基线」+「还有 20 条需求没有进入基线：只有评审通过并启用的需求才计入覆盖率分母。」+ 唯一主按钮「评审并启用 20 条需求」，进度带 需求起草 done / 需求基线 current / 方案与开发 pending / 功能用例 pending / 执行与验收 待确认 / 缺陷与交付 待确认。
- 点主按钮 → 需求列表，按生命周期筛选=draft、20 行、摘要徽章「草稿 / high / 待补齐」；切到「基线」→ 4 行、徽章「基线 / high / 已关联」；每行都有「标记不需要开发 DEV_WORKBENCH-REQ-001」这类反向动作。

**未做**
- activate 链路已在真实页面完整跑通后回滚（见「## 十二、真实链路补验：评审并启用端到端（2026-10-31）」）；impact 任务未在真实页面提交，载荷仍由单元测试覆盖。
- 项目级「整个项目不需要开发」开关不在 M3 范围；导航重排没有改动项目概览内的指标与风险列表。

## 十二、真实链路补验：评审并启用端到端（2026-10-31）

M1/M2/M3 唯一没有真实运行过的链路是「评审并启用」（需求 draft → active 的落盘）。本节记录一次真实端到端补验及其发现。

### 1. 前置与目标

- 目标需求：DEV_WORKBENCH-REQ-001（draft，high，模块 项目管理/需求管理，有正文与 3 条 AC）。
- 台账备份：tmp/workflow-stage-gate/scratch/backup-功能模块（整个 docs/功能模块，17 个文件）。
- 环境：test Profile，dsh --profile test --port 3094 --no-open，安装包 SHA256 与源码一致（见第十一节）。

### 2. 操作序列（真实页面）

1. 侧栏「需求」→ 生命周期筛选 draft → 展开 DEV_WORKBENCH-REQ-001 行（行内动作在 details 内，需先展开 summary）。
2. 点「评审并启用 DEV_WORKBENCH-REQ-001」→ 弹窗内 评审结论=通过、评审人=lead（工作台自测）、评审依据与遗留项=依据一段文本。
3. 点「交给 Agent 启用」→ 只打开 Agent 任务确认弹窗（不落盘）；再点该弹窗里的「交给 Agent」才真正 dispatch（requirement-engineer preset）。
4. 会话约 2 分钟完成：先跑资产审计（基线 PASS、errors 空）与需求机检（0 FAIL 2 WARN），再改台账。

### 3. 落盘结果（逐行核对）

只改动 2 个文件，其余 15 个文件 SHA 未变，无越权改写：

- workspace/docs/功能模块/requirements.yaml：DEV_WORKBENCH-REQ-001 status draft → active；changes 追加 1 条 action: activated（from draft / to active，含评审人与依据）。
- workspace/docs/功能模块/02-项目管理/需求管理/README.md：frontmatter updated → 2026-10-31；需求索引表该行 draft → active；评审表该行填成「lead（工作台自测） | 2026-10-31 | 通过 | <依据> | 无」。

即「评审表 6 列 + status + changes + 索引表」四处一致性一次到位，符合 M1 规格的落盘契约。

### 4. 发现：启用后质量门禁直接 FAIL

启用后跑 traceability 审计 + 门禁：

- 资产审计 errors 为空；需求机检 24 requirements / 100 ACs，0 FAIL 2 WARN（既有）。
- 质量门禁 FAIL：「高风险 requirement DEV_WORKBENCH-REQ-001 零覆盖」（catalog.apply_gates 读 quality-gates.yaml 的 fail_high_risk_zero_coverage=true）。
- 撤销后复验 gate_failures 回到 []，说明 FAIL 由这次启用单独引入。

根因不在启用逻辑（它忠实执行了载荷），而在流程侧缺少一道检查：**high 风险需求进入基线前没有覆盖检查**，启用按钮不读该需求的用例关联，Agent 载荷也不含覆盖判断。用户按主流程走到「评审并启用」时，会得到一次「启用成功但项目门禁红」的反馈。

### 5. 处置

- 已把自测改写撤销：从备份恢复 requirements.yaml 与 02-项目管理/需求管理/README.md，哈希核对 17 个文件全部一致，门禁复验 PASS。
- 撤销理由：这次评审记录是自测伪造的（评审人写作「lead（工作台自测）」），不应留在项目真实台账里；保留会让项目质量门禁长期 FAIL。改写前后的两个文件已另存到 tmp/workflow-stage-gate/artifacts/activated-requirements.yaml 与 activated-需求管理-README.md 作为证据。
- 该链路的验证结论仍然有效：M1 的落盘契约、弹窗字段、Agent 载荷、两文件写入范围都经真实页面确认。

### 6. 后续候选（记录于 2026-10-31；方案 1 已由 M4 落地，见第十三节）

- 方案 1（推荐，已落地）：启用弹窗做覆盖预检——若该需求没有任何关联用例，弹窗内直接提示「启用后高风险零覆盖会让质量门禁 FAIL，建议先写功能用例」，允许继续但显式记录已知晓。
- 方案 2：把「先有用例再进基线」定为硬顺序，阶段门在「需求基线」与「功能用例」之间要求用例先行；代价是流程变长，与用户「需求确认后先做产品文档/测试验收」的诉求部分冲突。
- 方案 3：不动流程，只在概览阶段卡把门禁状态改成可见项（把 gate FAIL 从后台报告提到阶段卡）。

## 十三、M4 交付记录：启用前覆盖预检（2026-10-31）

用户 m01186 原文「修复」→ 采纳第十二节候选 1（弹窗覆盖预检），否决候选 2（用例先行硬顺序，与用户「需求确认后先做产品文档 / 测试验收」的诉求冲突）。

**交付**：packages/dev-workbench 下五个文件——新增 src/client/activation.ts（纯函数 activationCoverageGate）、改 src/client/modules/RequirementActivateDialog.tsx（alert 阻塞 + 勾选放行 / note 只提示）、改 src/client/styles.css（.twb-activate-gate 及其阻塞变体）、新增 tests/client/activation.test.ts（7 条）、改 docs/modules/workbench.md（新增「启用前覆盖预检（2026-10-31）」段）。

**与计划的偏差**：候选 1 原只写「弹窗提示 + 显式记录已知晓」，实现时补了两条计划没写的边界——结论为「退回草稿」时不预检（不改状态、门禁不受影响），以及不校验验收标准级零覆盖（页面资产没有 AC 状态字段，AC 未进基线不进分母）。两条都已写进规格。

**验证**：pnpm verify 28 个测试文件 288 项通过；pack 245 files / 0 errors；真实实例 SHA256 client.js 7EF815A293031A7ECE442246D0C2B5A8DCF4AA185BAA768C3BEFE0F44180E737、host.js 未变；真实 Web 五条判据全过（medium note 只提示 / high alert 阻塞 / 填依据后仍 disabled / 勾选后 enabled / 退回不预检），pageerror 0；台账与门禁未受影响（errors []、gate failures []）。

**未做**：候选 3（门禁状态上阶段卡）仍未做；activate 与 impact 的 Agent 任务未再真跑（上一轮已验证落盘链路）。
## 十四、M5 交付记录：质量门禁状态上阶段卡（2026-10-31）

用户 m01306 原文「继续」→ 做第十二节候选 3：把质量门禁从后台报告提到阶段卡上。

**为什么选它**：候选 1（启用覆盖预检）已在 M4 落地，拦截了「零覆盖高风险需求进门」这一条路径；但门禁还会因为覆盖率阈值、warnings_as_errors 或直接改台账而失败，这时用户在阶段卡上仍看不到任何信号。候选 3 不改变任何判定，只把已有结论搬到用户正在看的地方。

**文件级交付**（project/dsh-workbench/code 下）：

| 文件 | 改动 |
| --- | --- |
| packages/dev-workbench/runtime/dev_workbench/assets.py | import apply_gates；asset_view 在 audit 之后取 gate_failures；返回 dict 增加 "qualityGates": {"failures": gate_failures} |
| packages/dev-workbench/src/shared/api.ts | 新增 QualityGateView；AssetView 增加可选 qualityGates |
| packages/dev-workbench/src/client/stages.ts | 新增 GateState / GateSummary / gateSummary(assets)：errors 或缺失 → unknown，否则按 failures 分流 pass/fail |
| packages/dev-workbench/src/client/modules/Dashboard.tsx | 阶段卡内新增 div[aria-label="质量门禁"]，PASS / FAIL（details 展开原文）/ 待确认 |
| packages/dev-workbench/src/client/styles.css | .twb-stage-gates 与 .twb-gate-pass / .twb-gate-fail / .twb-gate-unknown |
| packages/dev-workbench/tests/client/stages.test.ts | gateSummary 4 条（失败项直传、无失败项、旧快照无字段按 pass、不可读快照 unknown） |
| packages/dev-workbench/tests/client/modules.test.ts | 阶段卡测试补门禁 PASS 断言、不可读时「待确认」断言、新增 FAIL 详情用例 |
| packages/dev-workbench/tests/python/test_assets.py | test_assets_quality_gates_share_the_catalog_definition：快照 failures == catalog.apply_gates(audit(...))，并断言夹具里高风险零覆盖需求被报出 |
| code/docs/modules/workbench.md | 新增「门禁状态上阶段卡（2026-10-31）」；「页面及 Agent」单项目范围一行补门禁行 |

**与计划的偏差**：计划里写「阶段卡只出现在项目概览顶部」，实际阶段卡渲染在「工作驾驶舱」的单项目范围——项目概览子页已在 2026-10-31 并入驾驶舱。规格与实现都按驾驶舱口径表述，本节的验收也在驾驶舱上做。

**验证证据**：

- pnpm verify exit 0：28 个测试文件 294 项通过。
- pytest tests/python/test_assets.py：57 passed。
- pack + check-package：245 files、10 Skills、0 errors；安装后 SHA256 与包内一致（client B287315D…，host 未变 1178DD9A…）。
- 真实 Web：PASS 分支（class twb-gate-pass，「质量门禁 PASS」）；FAIL 分支（临时启用高风险零覆盖需求，class twb-gate-fail，「质量门禁 FAIL · 1 项」+ details 原文，阶段判定不变）；unknown 分支（启动竞态时「质量门禁：待确认」）；pageerror 0；台账已回滚，复验 gates []、机检 0 FAIL。

**遗留**：门禁行不加「去补用例」按钮（阶段卡保持唯一主按钮）；门禁趋势不落库。

## 十五、M6 交付记录：项目级「不需要开发」开关（2026-10-31）

用户在此前答辩的三个后续候选里选了第②项（原文仅「2」）：一个项目整体不需要写代码时，不必逐条需求标记。

### 与计划的偏差
计划 D5 把「项目级开关」列为推迟项（原估需动 `TEST_PROJECT.yaml` 模板、manifest 解析、`shared/api.ts`、ProjectConfig 页、`tests/python/test_projects.py`）。实际落地范围更小：
- 未改 `templates/projects/_template`（缺省值由运行时兜底为 `required`，模板不必写死）；
- 未动 `tests/python/test_projects.py`（新端点单独建了 `tests/python/test_project_settings.py`）；
- 端点走既有 `payload(operation, projectId, …)` 通道，不新增 Host 服务方法。

### 交付表
| 层 | 文件 | 要点 |
| --- | --- | --- |
| 运行时 | `runtime/dev_workbench/project_settings.py` | 读写 `project.development`，原子写，revision=清单 SHA256 |
| 运行时 | `runtime/dev_workbench/assets.py` | `_code_impact(requirement, default)`，缺省跟随项目模式 |
| 运行时 | `runtime/dev_workbench/cli.py` | `project-settings` 端点；写后返回重新解析的 project_view |
| 契约 | `src/shared/api.ts` | `ProjectSettingsWrite`、`ProjectView.development/revision` |
| 客户端 | `src/client/api.ts`、`src/host/index.ts`、`src/host/tools.ts` | `saveProjectSettings` + `dsh_dev_update_project_settings` |
| 状态 | `src/client/store.ts` | `saveProjectSettings`：revision 缺失即拒绝；成功后失效资产缓存并重读 |
| 阶段门 | `src/client/stages.ts`、`modules/Dashboard.tsx` | `stageProgress(assets, development)`；`none` 时 S3 整段 skipped 并加说明行 |
| 入口 | `modules/ProjectConfig.tsx` | 研发模式卡（select + 保存） |
| 规格 | `docs/modules/workbench.md` | 「项目级「不需要开发」（2026-10-31）」 |

### 验证
- `pnpm verify` exit 0，28 文件 298 项；`pytest tests/python`（PYTHONUTF8=1）487 passed 1 skipped。
- pack 246 files / 10 Skills / 0 errors；部署后 SHA256 与包内一致（client `93D53ACE…`、host `9A1FAAC1…`）。
- 真实 Web：配置页切换 `required`↔`none` 落盘正确、notice 正确、阶段卡出现跳过说明；验收后已回滚清单（SHA256 复原）。

### 遗留
- 没有项目级开关的变更留痕。
- 阶段门「方案与开发」在 `none` 下只显示 skipped，尚未验证「全部需求已基线 + 项目 none」时能直接落到「功能用例」的真实页面（单测已覆盖，页面未造该场景数据）。


## 十六、M8 交付记录：方案与开发任务页卡片层级与文案收口（2026-10-31）

用户反馈（m01834）：「方案的开发任务，这个 UI 这个页面有几个卡片。有那个，没有那个 I 显示不好，没有 Padding……还有一些过渡性的防御性注释在 UI 里面展示就很奇怪……UI 上的功能它还还要解释一遍，很奇怪。优化一下。」这是 §五 里程碑之外的体验收口，不改主流程判定、不动阶段门与资产口径。

### 文件级交付
| 文件 | 改动 |
| --- | --- |
| `src/client/modules/DevTasks.tsx` | 整页外层卡删除，改 `.twb-module` + `.twb-workspace-grid`；左列 `.twb-stack`（三张来源卡）；右侧 `.twb-card` = section-head + card-body + 主按钮；删除「选择要带入…」三处、「可选择要包含…未选择时包含全部可用来源。」与重复页头标题 |
| `src/client/modules/Proposals.tsx` | section-head 只留「N 条方案 · M 条待处理」；Empty 去掉「针对需求或反馈发起方案审阅。」；新建方案弹窗去掉填写说明 |
| `src/client/styles.css` | 新增 `.twb-card-body`（`padding:14px 16px`、`gap:12px`）与 `.twb-stack`（`gap:16px`） |
| `tests/client/modules.test.ts` | 方案页断言改计数 + 说明句消失；新增「开发任务页只有一层带留白的卡片」用例（卡片数 4 / 空态 1 / 三句文案不出现） |
| `docs/modules/workbench.md` | 「UI 文案与信息层级（2026-10-30）」补「卡片与版式（2026-10-31）」段 |

### 与计划的偏差
- 阶段卡、导航、需求状态在这个假想主流程之外没有变化——M8 只改版式与文案，不新增状态、不新增 Host 端点，也不需要 `server` 侧改动（Python 与 `lib/host.js` 未变）。
- 原以为「卡片没 padding」要给 `.twb-card` 加内边距，实测后否掉：加内边距会让 `.twb-object-list` 行与 section-head 的分隔线内缩错位，改为正文容器 `.twb-card-body` 承担留白。

### 验证
- `pnpm verify`（cwd `code/`）exit 0：28 files / 299 tests（M6 为 298），build + check-client 通过。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors；重装后 `lib/client.js` SHA256 `1C28D7C2545B8F24F4DC911BE924C8963170CA651767696F9F88187E4D0BA4C0`、`lib/host.js` `9A1FAAC1C620037BFCB3407D751336D95E0BE8467EB1730889115C8BF38B1207`（与包内一致）。
- 真实 Web 几何：4 张 `.twb-card`（三张来源卡 x=296 w=920 y=156/307/421、aside x=1236 w=308）；`.twb-card-body` padding 全为「14px 16px」；`.twb-stack` 相邻间距 16 / 16（改前 0）；嵌套卡计数 0；`pageerror` 0。

### 遗留
- 其他页面（需求列表、测试用例、代码变更）仍是外层卡包内层卡，未统一到 `.twb-stack`；规格已定约定，逐页收口另开任务。
- 窄屏未重新截图复核。

## 十七、M9 交付记录：全站卡片统一与通用 Card 组件（2026-10-31）

用户诉求：方案页卡片大小与内边距不一，需求页 padding 也怪；要求全站卡片风格统一，并给出通用卡片组件，避免每次开发 UI 都不一致。

### 文件级交付

| 文件 | 改动 |
| --- | --- |
| `src/client/ui.tsx` | 新增 `Card`（`title` / `icon` / `description` / `actions` / `label` / `body`），正文默认 `.twb-card-body` |
| `src/client/modules/Dashboard.tsx` | 「风险与待处理」「项目内容」改用 `Card`；空态用 `Card body={false}` |
| `src/client/styles.css` | 「卡片尺度统一（2026-10-31）」段：三条兜底内距规则、`.twb-tree-panel` 卡化、`.twb-doc-split` 内距令牌化、29 处页面带内距换令牌、`.twb-asset-section` 去掉 `margin-bottom` 并给 `.twb-module > [role="tabpanel"]` 加 `gap` |
| `tests/client/card.test.ts` | 新增 7 条：Card 结构、共用外观规则、内距令牌、无页面把 section-head 左右内距归零 |
| `tests/client/modules.test.ts` | 新增概览两张卡的结构断言 |

### 与计划的偏差
- 计划只要求 `.twb-card` 内的正文有统一留白；实测发现更普遍的病灶是 20px / 16px 两套内距与「只包一层的卡」混用，于是把页面带内距整体收敛到四个令牌，并补一条兜底规则让直接子元素自动获得卡内距。
- `.twb-asset-section` 原先自带 `margin-bottom` 与容器 `gap` 叠加，导致「交付」页卡间距 40px 而「接口与场景」页 20px；改为只由容器 `gap` 决定。
- `.twb-environment` 子卡保留 15px 内距（其标题与下方内容同为 15px，是对称设计），未强行统一到 16px。

### 验证证据
- `pnpm verify`（cwd `code/`）exit 0：29 files / 315 tests（M8 为 28/299）。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors。
- 安装包与产物一致：`lib/client.js` 3451AF15AC0D650B67D5837A0D688E57FE2BB8503C7210229562EC6BECA8EF46。
- 真实 Web：16 个页面 `low-inset=0`；接口与场景卡间距 `[20]`、交付 `[20, 20]`（修正前 `[40, 40]`）；标题 inset `15 / 17`；pageerror 0。

### 未做
- 窄屏未逐页复核。
- 仍有页面用 `.twb-card` 之外的老结构（如测试执行的多卡直排）未迁到 `Card` 组件；规格已定为新增页面统一走 `Card`，存量逐页迁移另开任务。

## 十八、M10 交付记录：折叠导航竖排叠字与全站文字重叠审计（2026-10-31）

用户诉求（m02175）：需求页左栏折叠后文字叠在一起。

### 文件级交付

| 文件 | 改动 |
| --- | --- |
| `src/client/styles.css` | 折叠态专用四条规则（面板清内距 + `overflow:hidden`、标题撑满居中、折叠态隐藏标题、标题 nowrap + 省略号） |
| `tests/client/card.test.ts` | 新增 1 条折叠态叠字回归断言（含规则顺序） |
| `docs/modules/workbench.md` | 「UI 文案与信息层级」下新增「折叠态导航条（2026-10-31）」 |

### 与计划的偏差
- 原计划在 JSX 里 `{!treeCollapsed && <span>业务模块</span>}` 让折叠态没有这段文字；实测 CSS 方案更灵活（单列窄屏时仍是同一个组件），最终 JSX 不动、全部由 CSS 承担。
- 计划里的 `@container` 条件隐藏被删除：容器查询按 `workbench-viewport` 匹配，1100 视口不触发，等于没写。

### 验证证据
- `pnpm verify` exit 0：29 files / 316 tests。
- `pnpm pack:plugin` + `check-package`：246 files / 10 Skills / 0 errors；`lib/client.js` = BFADDEDDFA3383CDF35AF3A1C39243768F7DF73579040DD201410C9910A8AE4E。
- 折叠条实测 `scrollWidth 42 == clientWidth 42`（修复前 62）、面板内可见文字 0、按钮居中在面板内；展开态三宽度无重叠。
- 全站审计：15 页 × 2 视口，`overlapHits` 全 0、`pageerrors` 空。

### 未做
- 未覆盖页面内部深层滚动位置；窄屏 <1100px 未逐页复核。
