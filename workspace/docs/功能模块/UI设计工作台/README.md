---
title: UI 设计工作台
type: module-spec
created: 2026-11-23
updated: 2026-11-23
status: draft
---

# UI 设计工作台

模块 ID `UI设计工作台`，状态 draft。本文件是需求的人读正文（八段），机器台账见 [requirements.yaml](../requirements.yaml)，模块索引见 [功能模块 README](../README.md)，当前产品行为见 [产品文档](产品文档.md)。

需求来源：用户 2026-11-23 提供的 `DSH-Workbench UI Design Studio Requirements v1.0.0`（46 份文档）与同日评审结论。外部需求包不进入仓库，只引用其版本与结论；本模块把它收敛成 Work 内可执行的设计能力，不新建第二主控，不复制 Work、Ticket、Artifact 状态机。

## 一、模块定位

UI 设计工作台解决「需求进入开发前，页面结构与交互没有被确认」的问题：把 UI 影响判定、设计简报、UX 规格、原型与 Mock、设计评审、Work 基线、开发交接和实现后验收，挂到现有 Work / SuperAgent / Artifact / Decision 体系上。它不是一个独立插件，不是 Figma 替代品，也不是第二个任务调度器。

## 二、目标用户与主流程

| 角色 | 职责 | 进入方式 |
|---|---|---|
| 项目用户 / 业务负责人 | 决定体验方向、评审并批准设计基线 | Work 详情「UI 设计」区 |
| SuperAgent 主控 | 判断 UI 影响、创建并调派 `ui-design` Ticket | 主控会话 / 工作入口 |
| UI/UX Design Engineer Worker | 产出简报、UX、设计系统快照、原型、Mock 与交接材料 | SuperAgent 派发 |
| 开发 Worker | 按已批准基线与交接实现正式页面 | 开发阶段派发 |
| 测试 / UI Reviewer | 对照基线做功能与视觉验收 | 测试阶段 / 独立评审 |

主流程：`需求或 Work → 主控判定 UI 影响 → UI Worker 生成简报/UX/设计系统快照 → 原型与 Mock（隔离目录）→ 用户登记版本并预览（P1 静态，P2 实时）→ 提交评审并批准 Work 基线 → 生成开发交接 → 开发实现 → UI 验收 → Work 完成门禁`。

## 三、子模块

| 子模块 | 职责 | 关键产物 |
|---|---|---|
| 影响判定 | 判定 none/minor/major/new/unknown 与理由 | `uiKind=impact` 的 Work Artifact |
| 设计简报与 UX | 目标、用户、范围、流程、状态、权限 | `uiKind=brief` / `ux_spec` |
| 设计系统 | 提取现有 token/组件，区分 observed/candidate/approved | `uiKind=design_system` |
| 原型与 Mock | 隔离原型目录、Manifest、Screen Spec、场景 fixture | `uiKind=prototype` / `mock_scenarios` |
| 评审与基线 | 精确版本评审、批准、不可覆盖、后继版本 | `uiKind=baseline` + Artifact Decision |
| 预览与降级 | 能力探测、静态截图、可选的受控实时预览 | 截图证据 / Preview Session（P2） |
| 开发交接 | 基线指针、屏幕、状态、Mock、禁止偏离项 | `uiKind=handoff` |
| 视觉微调（P2） | 选元素、范围锁定、Edit Plan、同条件对比 | successor 版本 |
| UI 验收与资产（P2） | 实页对照基线、差异分类、项目设计索引 | `uiKind=qa_report` / 项目索引 |

## 四、非目标

- 不做第二套 Work、Ticket、Run、Approval、Decision 状态机；UI 流程挂在现有 Work / SuperAgent 上。
- 不让 UI Worker 直接修改生产源码、真实数据库或生产 API；正式实现仍由开发 Worker 完成。
- 不把 Figma、Stitch、Storybook 设为第一版必需依赖；外部工具只作可选适配。
- 不做自动批准、自动 Git commit / push / merge / deploy，不自动把 Agent 自述当验收结论。
- 首期不做自由拖拽像素编辑器、多人实时协作画布和跨项目设计系统市场。
- 设计记忆、外部设计 Provider、跨项目资产复用列入 P3 待确认，本期不建正式需求。

## 五、需求索引

| 需求 ID | 标题 | 状态 |
|---|---|---|
| DEV_WORKBENCH-REQ-017 | UI 影响判定与设计入口 | draft |
| DEV_WORKBENCH-REQ-018 | 设计简报与 UX 规格 | draft |
| DEV_WORKBENCH-REQ-019 | 设计系统提取与复用 | draft |
| DEV_WORKBENCH-REQ-020 | 原型与 Mock 场景资产 | draft |
| DEV_WORKBENCH-REQ-021 | 设计评审与 Work 基线 | draft |
| DEV_WORKBENCH-REQ-022 | 预览能力与静态降级 | draft |
| DEV_WORKBENCH-REQ-023 | 开发交接与基线新鲜度 | draft |
| DEV_WORKBENCH-REQ-024 | 视觉微调与范围锁定 | draft（P2） |
| DEV_WORKBENCH-REQ-025 | UI 验收与项目设计资产 | draft（P2） |

## DEV_WORKBENCH-REQ-017 UI 影响判定与设计入口

### 1. 背景与问题

Work 当前只有标题、目标、状态和项目关联，没有「这件事是否涉及用户可见界面」的结构化判断。开发 Agent 只能在实现阶段临场猜页面结构；用户也没有一个固定入口知道这个 Work 是否需要先做设计。缺少判定记录时，后续无法解释为什么某个 Work 跳过了设计，也无法在需求变化后重新评估。

### 2. 目标与非目标

目标：对每个进入执行的 Work 给出 `none/minor/major/new/unknown` 五级判定，记录理由、涉及页面、来源 revision 和判定人，并把结果作为 Work Artifact 保存。非目标：不靠关键词自动把 Work 判成 none，不替代产品负责人对范围的最终判断，不为 none 的 Work 创建空设计任务。

### 3. 用户与场景

项目用户看到一个涉及新页面的 Work，想确认开发前是否需要先出设计；主控在拆解任务时需要知道是否要调派 UI Worker；开发 Worker 需要知道当前 Work 有没有已批准的设计基线。次要场景：需求从后端字段新增变为涉及设置页表单，需要把原判定从 none 升级为 major。

### 4. 行为规则

- 判定结果只能是 `none`、`minor`、`major`、`new`、`unknown` 之一，并必须带 `reason` 与 `sourceRevisionRefs`。
- `unknown` 不得被当作 `none`；缺少需求、产品文档或页面上下文时，先列缺失项，不进入设计执行。
- `none` 不创建 `ui-design` Ticket 或 UI 设计 Step，但必须在 Work 中保留判定 Artifact 与理由。
- `major` 与 `new` 必须产生可运行原型、评审记录和已批准基线后才能通过 Work 完成门禁。
- 用户可以调整判定等级；调整必须追加新版本并写明原因，不覆盖旧版本。
- 判定结果保存为 `uiKind=impact` 的 Work Artifact，正文可放在设计工作区，Artifact 只保存 locator、checksum 与来源引用。
### 5. 验收标准

- DEV_WORKBENCH-REQ-017-AC-001：给定一个 Work 的来源需求包含页面、按钮或表单变化，当执行影响判定时，则返回五级之一并写出理由、涉及页面和来源 revision，保存为 `uiKind=impact` 的 Artifact。
- DEV_WORKBENCH-REQ-017-AC-002：给定需求上下文缺失或互相冲突，当执行影响判定时，则等级为 `unknown` 且缺失项列表非空，不得返回 `none`。
- DEV_WORKBENCH-REQ-017-AC-003：给定判定结果为 `none`，当计划被接受时，则不创建 `ui-design` Ticket 或 UI 设计 Step，判定 Artifact 与理由仍可查询。
- DEV_WORKBENCH-REQ-017-AC-004：给定用户把 `minor` 调整为 `major`，当保存判定时，则新增一个 impact Artifact 版本并记录调整原因，旧版本保持只读。
### 6. 边界与异常

来源需求被删除或不可访问时，判定返回 `unknown` 并给出不可读来源；判定 Artifact 写入失败时，Work 保持原状态并可重试，不显示为已判定；同一 Work 存在多个来源且结论冲突时，列出冲突来源，不自动择一覆盖。
### 7. 非功能

判定过程为本地只读计算，不发起网络请求；单次判定在 1 秒内完成；判定结果按 Work revision 记录，可在审计中还原判定人与时间。

### 8. 依赖、风险与待确认

依赖 Work Artifact API、项目上下文读取与来源需求 revision；风险是把「修改 CSS」误判为 minor 而漏掉共享组件影响，规则要求检查共享 token 与公共组件后再定级。待确认：无来源 Work 是否允许人工指定影响等级，见 Q-01。

## DEV_WORKBENCH-REQ-018 设计简报与 UX 规格

### 1. 背景与问题

设计任务如果没有统一的输入，UI Worker 会从聊天和零散文件里自行补全产品规则，导致页面结构与业务规则不一致。现有产品文档描述行为，但不描述本次设计的目标、范围、状态与约束；开发交接也缺少可引用的设计输入。

### 2. 目标与非目标

目标：为每个 `major`/`new` 设计任务生成可评审的 Design Brief 与 UX Spec，绑定来源需求 revision、页面范围、状态矩阵和未决问题。非目标：不复制需求正文，不替代产品文档，不在 Brief 里新增未经确认的产品范围、流程或权限。

### 3. 用户与场景

项目用户在设计前阅读 Brief 确认范围；UI Worker 以 Brief 与 UX Spec 作为原型输入；开发 Worker 在交接时读取同一份 Brief 的来源与状态。场景包括：新页面、已有页面的结构改造、只做局部视觉修正的 minor 任务。

### 4. 行为规则

- Brief 至少包含：目标用户、用户任务、背景、范围与非目标、涉及页面、来源需求与 AC、平台/视口、现有设计系统约束、可达状态、约束、风险、未决问题。
- 每个来源引用必须带 requirement ID 与 revision；来源 revision 变化时，新 Brief 追加版本，不原地覆盖。
- UX Spec 必须描述每个核心页面的入口、主要动作、成功/失败/取消/恢复、权限与可访问性替代操作。
- 关键产品规则缺失时写入 `unresolved[]`，Brief 保持 draft，不自行补全。
- Brief 与 UX Spec 保存为 `uiKind=brief` / `uiKind=ux_spec` 的 Artifact，正文放项目资产或设计工作区，不复制进 Work 聚合。
### 5. 验收标准

- DEV_WORKBENCH-REQ-018-AC-001：给定一个 `major` 或 `new` 的设计任务，当 Brief 生成时，则包含目标用户、用户任务、范围与非目标、涉及页面、来源需求 revision、状态覆盖与未决问题，缺一项不得标记为可评审。
- DEV_WORKBENCH-REQ-018-AC-002：给定来源需求 revision 已变化，当重新生成 Brief 时，则新增 Brief 版本并更新来源 revision，旧版本仍可查询。
- DEV_WORKBENCH-REQ-018-AC-003：给定 UX Spec 覆盖核心页面，当提交评审时，则每个页面都有入口、主要动作、成功/失败/取消/恢复与权限说明。
- DEV_WORKBENCH-REQ-018-AC-004：给定关键产品规则缺失，当生成 Brief 时，则该规则进入 `unresolved[]`，Brief 保持 draft 且不出现推断出的业务规则。
### 6. 边界与异常

来源需求不可读、产品文档章节缺失或来源 revision 冲突时，Brief 标记 `blocked` 并列出缺口；页面数量超过上限时分页生成，不一次加载全部源码；用户取消设计任务时保留已生成 Brief 与版本，不删除证据。
### 7. 非功能

Brief 正文默认 ≤ 8,000 字符，超出时拆章节或引用来源文档；生成过程不修改需求与产品文档；所有来源引用可在 Work 中追溯。

### 8. 依赖、风险与待确认

依赖需求台账、产品文档与模块 README 的 active 内容；风险是 Brief 变成需求副本导致漂移，规则要求只引用 ID 与摘要。待确认：minor 任务是否必须生成 Brief，见 Q-02。

## DEV_WORKBENCH-REQ-019 设计系统提取与复用

### 1. 背景与问题

项目已有 token、组件和页面模式，但设计任务常从零开始，生成一套与现有页面冲突的配色和组件；代码中的实际值与设计文档也可能不一致。没有提取快照时，Agent 无法说明「现有系统是什么」，评审也无法判断新设计是否越界。

### 2. 目标与非目标

目标：从项目源码与文档中提取设计系统快照，区分 `observed`、`candidate`、`approved`、`deprecated`，报告文档与实现的 Drift，并要求新设计优先复用现有 token 与组件。非目标：不把代码扫描结果自动升级为项目规范，不覆盖已批准的设计系统，不新增第二套主题。

### 3. 用户与场景

UI Worker 在设计前读取 token 与组件清单；项目用户查看 Snapshot 与 Drift 报告；评审人判断新设计是否使用未批准 token。场景包括：React 项目已有 CSS 变量、无设计文档的项目、文档与代码不一致的项目。

### 4. 行为规则

- 提取结果只标记 `observed`；用户确认后才可变为 `candidate` 或 `approved`。
- Drift 报告必须同时列出文档值、代码值与来源 locator，不自动选择一方覆盖另一方。
- 新设计使用未批准的 token 或组件时，校验返回 `UI_DESIGN_TOKEN_UNAPPROVED`，不进入已批准基线。
- 共享 token 或公共组件变更必须列出受影响页面，并按 `major` 处理。
- Snapshot 保存为 `uiKind=design_system` 的 Artifact，正文在项目资产或设计工作区，Artifact 只存引用与 checksum。
### 5. 验收标准

- DEV_WORKBENCH-REQ-019-AC-001：给定项目存在 CSS 变量与公共组件，当执行提取时，则 Snapshot 列出 token/组件、来源 locator 与 `observed` 状态，不标记为 `approved`。
- DEV_WORKBENCH-REQ-019-AC-002：给定设计文档与实现 CSS 的值不一致，当生成 Snapshot 时，则 Drift 报告同时列出来源与两个值，且不覆盖任一方。
- DEV_WORKBENCH-REQ-019-AC-003：给定原型使用未批准 token，当登记设计版本时，则返回 `UI_DESIGN_TOKEN_UNAPPROVED` 并拒绝成为基线。
- DEV_WORKBENCH-REQ-019-AC-004：给定用户批准某个候选 token，当 Snapshot 更新时，则该项状态变为 `approved` 并记录 Decision 引用，旧版本保留。
### 6. 边界与异常

项目没有设计文档时只输出 `observed` 与缺口；扫描超时或文件数超过上限时返回部分结果并标记 `truncated`；非 React 项目按项目实际技术栈降级，不把 `.twb-*` 约定套到其他项目。
### 7. 非功能

扫描限制文件数与总大小，单次提取有超时上限；不执行项目脚本、不安装依赖；Snapshot 读取失败时显示失败态，不显示为空系统。

### 8. 依赖、风险与待确认

依赖项目源码读取、文档读取与 token 文件解析；风险是提取结果过期，需记录 source commit 并提示重新提取。待确认：无设计系统项目是否允许生成候选系统，见 Q-03。

## DEV_WORKBENCH-REQ-020 原型与 Mock 场景资产

### 1. 背景与问题

原型常以截图、聊天附件或临时 HTML 散落，无法复现，也没有版本；Mock 数据写死在代码里，空态、错误态、权限态没有验证。开发拿到截图后仍要猜交互和数据结构。

### 2. 目标与非目标

目标：用隔离的原型目录承载 React/TypeScript 原型、Manifest、Screen Spec 与 Mock 场景，按版本快照保存并计算 checksum；原型只读 Mock，不访问生产 API。非目标：不替换生产前端，不生成自由布局编辑器，不把截图当交互原型。

### 3. 用户与场景

UI Worker 生成原型与场景；项目用户切换场景、查看页面；开发 Worker 读取已批准版本；测试 Worker 用场景复现空态与错误态。场景包括：新页面、已有页面复刻、长内容与权限受限页面。

### 4. 行为规则

- 原型目录必须位于项目根 `.dsh-workbench/ui-prototypes/<designId>/<version>/`（首次创建需用户确认），不得写入 `workspace/` 或生产源码目录。
- 每个版本必须有 `manifest.yaml`，包含 designId、workId、projectId、version、prototypePath、screens、mockScenarios、viewports、sourceRefs、toolchain 与 checksum。
- 组件不得直接请求真实业务 API；数据统一经 PrototypeDataAdapter 或等价适配层，未匹配请求默认失败。
- 至少覆盖适用的 `normal`、`empty`、`loading`、`error`、`permission` 场景，并记录数据来源（schema-derived / constraint-derived / synthetic / redacted）。
- Manifest 出现 `..`、绝对路径、符号链接逃逸、生产 API 地址或密钥时，登记直接拒绝。
- 已登记版本不可原地覆盖；修改生成后继版本。
### 5. 验收标准

- DEV_WORKBENCH-REQ-020-AC-001：给定一个设计版本，当登记时，则 Manifest 包含 designId、workId、projectId、version、checksum、screens、mockScenarios、viewports 与 sourceRefs，缺项返回 `UI_DESIGN_MANIFEST_INVALID`。
- DEV_WORKBENCH-REQ-020-AC-002：给定 Manifest 指向 `../`、绝对路径或 store 外路径，当登记时，则拒绝写入并返回 `UI_DESIGN_MANIFEST_INVALID`，store 外无任何文件变化。
- DEV_WORKBENCH-REQ-020-AC-003：给定一个原型版本，当读取 Mock 场景时，则至少有 `normal` 与适用的 `empty/loading/error/permission`，每个场景有来源标记，fixture 不含密钥或生产个人信息。
- DEV_WORKBENCH-REQ-020-AC-004：给定原型引用生产 API 地址或密钥，当登记时，则返回 `UI_DESIGN_PRODUCTION_REF` 并拒绝登记。
- DEV_WORKBENCH-REQ-020-AC-005：给定已登记版本，当再次读取时，则 checksum 重算与登记值一致，版本内容未被修改。
### 6. 边界与异常

无构建工具链时标记 `toolchain-unsupported` 并给出可见说明；依赖缺失时原型仍可作为静态产物登记，但不得显示为可运行；截图缺失时标记 `unverified`；超大文件按上限拒绝并给出大小。
### 7. 非功能

单版本文件总量与单文件大小有上限；登记在 5 秒内完成或返回明确错误；不执行未经批准的命令；不把原型依赖安装到生产工程。

### 8. 依赖、风险与待确认

依赖原型 store、文件上传与项目源码读取；风险是原型与生产组件双份实现导致漂移，交接必须标注哪些组件是原型专用。待确认：非 React 项目的原型格式，见 Q-04。

## DEV_WORKBENCH-REQ-021 设计评审与 Work 基线

### 1. 背景与问题

设计评审常停留在聊天里，无法回答「哪个版本被批准」；开发拿到的是最新文件而不是已确认版本。缺少精确绑定和不可覆盖规则时，后续修改会覆盖已批准内容，验收也没有对照基准。

### 2. 目标与非目标

目标：以 Work Artifact 的精确版本为对象提交评审，由人批准为 Work 基线；基线不可覆盖，修改生成后继版本；Work 完成门禁能识别 major/new 无基线。非目标：不自动批准，不让 Worker 自批，不建立第二套审批状态机。

### 3. 用户与场景

项目用户提交评审并批准；Reviewer 独立审查；开发 Worker 读取已批准基线；测试 Worker 对照基线验收。场景包括：首次批准、驳回后修改、已批准后发现基线错误、并发评审冲突。

### 4. 行为规则

- 评审必须绑定 `artifactId`、`artifactVersion`、`artifactRevision` 与 Work revision；任一变化则 Decision 失效。
- 只有具备批准权限的人可以决定；UI Worker、开发 Worker 与 Agent 自述不能成为批准依据。
- 已批准版本成为唯一有效 Work 基线；任何修改创建 successor Artifact/version，旧基线保持只读并标 `superseded`。
- 驳回必须记录理由；新版本不得覆盖被驳回版本。
- major/new 且没有已接受基线的 Work，完成门禁返回 `ui-baseline-required`；minor/none 不触发该阻塞。
### 5. 验收标准

- DEV_WORKBENCH-REQ-021-AC-001：给定一个已提交评审的精确版本，当有权限的人批准时，则 Decision 绑定 artifactId、version、revision 与 Work revision，该版本成为 Work 基线。
- DEV_WORKBENCH-REQ-021-AC-002：给定 UI Worker 或 Agent 自行提交批准，当尝试决定时，则拒绝并返回 `UI_DESIGN_SELF_APPROVAL`，基线不变。
- DEV_WORKBENCH-REQ-021-AC-003：给定已批准基线，当提出修改时，则创建 successor Artifact/version，旧基线内容与 Decision 保持只读。
- DEV_WORKBENCH-REQ-021-AC-004：给定 major/new Work 没有已接受基线，当运行完成门禁时，则返回 `ui-baseline-required`；给定 minor/none，则不返回该阻塞。
- DEV_WORKBENCH-REQ-021-AC-005：给定两个评审同时基于同一 revision，当后一个提交时，则返回 `UI_DESIGN_REVISION_CONFLICT`，不覆盖前一个 Decision。
### 6. 边界与异常

Decision 目标版本被替代或删除时标记失效，不复用旧 Decision；批准人权限被撤销时拒绝决策；Work 已取消或完成时不允许新增基线；ProMotion 失败时 Artifact 不得显示为项目基线。
### 7. 非功能

每次评审与决策写入 Work 历史，记录主体、时间、理由与 revision；决策查询在 1 秒内返回；不把 Decision 状态伪装成 Run 状态。

### 8. 依赖、风险与待确认

依赖 Work Artifact / Decision、项目 ACL 与完成门禁；风险是用户把「已提交评审」误读为「已批准」，界面必须分开显示。待确认：批准权限是否只限项目 owner，见 Q-05。

## DEV_WORKBENCH-REQ-022 预览能力与静态降级

### 1. 背景与问题

设计评审需要看到真实页面，但预览依赖本机子进程、端口、浏览器与安全隔离；环境不满足时，界面容易显示空白或伪造成功。没有能力探测与降级路径时，用户无法判断「没看到」是原型问题还是环境问题。

### 2. 目标与非目标

目标：探测预览与浏览器能力，能力可用时提供绑定精确版本的受控预览，不可用时提供静态截图与产物下载，并明确标记 `blocked`/`unverified`。非目标：不为预览绕过 Host 鉴权，不注入 Host Cookie，不在环境不安全时假装实时预览。

### 3. 用户与场景

项目用户在 Work「UI 设计」区打开预览；UI Worker 启动原型并截图；测试 Worker 在没有浏览器的环境中读取静态证据；远程 Host 用户需要知道预览为何不可用。

### 4. 行为规则

- 打开设计区先读取能力状态；无浏览器或无安全预览能力时显示原因、替代动作与 `blocked`，不显示绿色通过。
- 静态模式只展示绑定 version/screen/viewport/scenario 的截图与可下载产物；缺截图标 `unverified`。
- 实时预览必须绑定 designId/version/commit，使用租约与受控命令模板，停止后释放进程、端口与临时目录。
- 预览不得获得 Host Cookie、Host token 或生产写权限；消息通信校验 origin、nonce、schema 与类型。
- 清理失败显示 `cleanup_pending` 与诊断，不显示 stopped；端口冲突不杀其他进程。
### 5. 验收标准

- DEV_WORKBENCH-REQ-022-AC-001：给定当前环境没有浏览器或安全预览能力，当打开 UI 设计区时，则显示 `preview unavailable`、原因与静态截图/下载入口，不出现通过状态。
- DEV_WORKBENCH-REQ-022-AC-002：给定静态截图证据，当展示时，则每张截图绑定 version、screen、viewport 与 scenario；缺截图时显示 `unverified`。
- DEV_WORKBENCH-REQ-022-AC-003：给定实时预览已启用，当停止预览时，则进程、端口与临时目录释放可确认；失败时显示 `cleanup_pending` 与诊断 ID。
- DEV_WORKBENCH-REQ-022-AC-004：给定预览请求包含未注册命令或任意 shell 参数，当启动时，则拒绝并返回 `PREVIEW_COMMAND_REJECTED`。
### 6. 边界与异常

构建失败、端口占用、健康检查超时、Host 重启、租约过期与远程 Host 不可达均返回稳定错误码；截图包含真实个人信息时拒绝作为证据并提示脱敏。
### 7. 非功能

静态模式首屏不等待预览；实时预览目标 10 秒内可交互或明确报错；能力状态在页面可见时刷新，不使用缓存冒充可用。

### 8. 依赖、风险与待确认

依赖受管子进程、端口租约、浏览器能力与 CSP；最大风险是 Cookie/同站隔离不成立，P0 必须用真实浏览器验证后再开启实时预览。待确认：P1 是否接受静态截图作为首个可用形态，见 Q-06。

## DEV_WORKBENCH-REQ-023 开发交接与基线新鲜度

### 1. 背景与问题

开发 Worker 拿到聊天记录、截图或最新文件，无法确认自己实现的是哪个已批准版本；基线变化后旧交接仍然有效，导致实现偏离。缺少 stale 判定时，验收无法区分设计变更与开发偏差。

### 2. 目标与非目标

目标：从已批准基线生成结构化交接，包含版本、commit/checksum、屏幕、状态、Mock、token、AC 与禁止偏离项；来源或设计系统变化时标记 stale。非目标：不代替开发计划，不把交接当可执行代码，不让开发 Worker 自行修改基线。

### 3. 用户与场景

开发 Worker 在实现前读取交接；项目用户查看交接是否过期；测试 Worker 用同一交接做验收。场景包括：基线不变、需求 revision 变化、设计系统 token 变化、部分屏幕未实现。

### 4. 行为规则

- 交接必须引用精确 Artifact ID/version/revision、Manifest checksum、prototype commit（如有）与来源需求 revision。
- 交接列出屏幕/路由、可达状态、Mock 场景、组件与 token、响应式矩阵、验证要求与禁止偏离项。
- 来源需求、设计系统或基线 revision 与交接记录不一致时，交接标 `stale` 并列出变化来源。
- 开发 Worker 不得在未记录变更的情况下修改已批准视觉；无法实现时提交设计变更请求。
- 交接保存为 `uiKind=handoff` 的 Artifact，正文可放设计工作区，Artifact 存 locator 与 checksum。
### 5. 验收标准

- DEV_WORKBENCH-REQ-023-AC-001：给定一个已批准基线，当生成交接时，则包含 Artifact/version/revision、Manifest checksum、屏幕/路由、状态、Mock、token、AC、禁止偏离项与证据引用。
- DEV_WORKBENCH-REQ-023-AC-002：给定来源需求 revision 或设计系统 revision 在交接后变化，当读取交接时，则状态为 `stale` 并列出变化来源。
- DEV_WORKBENCH-REQ-023-AC-003：给定开发 Worker 启动实现，当读取交接时，则只能声明实现已批准版本；交接为 stale 时必须先请求更新，不得静默按旧版实现。
### 6. 边界与异常

基线不存在时拒绝生成交接；部分屏幕缺少设计时在交接中标 `unresolved`，不伪造页面；交接生成失败保留原基线并显示可重试错误。
### 7. 非功能

交接生成不复制完整需求正文，只引用 ID 与摘要；单个交接 ≤ 512 KiB；生成与读取有稳定错误码（`UI_HANDOFF_BASELINE_REQUIRED`、`UI_HANDOFF_STALE`）。

### 8. 依赖、风险与待确认

依赖 Work Artifact、Context Manifest 与开发 Worker 的上下文加载；风险是交接与实现双份维护导致漂移，需在开发完成后用 UI QA 对照。待确认：stale 时是否自动暂停开发 Run，见 Q-07。

## DEV_WORKBENCH-REQ-024 视觉微调与范围锁定

### 1. 背景与问题

用户看到页面后常只说「这里再紧凑一点」，Agent 容易全页重写或改动公共 token；浏览器里的临时样式修改无法保存为可审阅版本，反复沟通成本高。

### 2. 目标与非目标

目标：通过稳定节点 ID 选择元素，把自然语言要求转为受范围约束的 Edit Plan，只修改授权区域，生成后继版本与同条件前后对比。非目标：不做自由拖拽像素编辑，不依赖 React Fiber 私有结构，不把 DOM 临时修改当最终资产。

### 3. 用户与场景

项目用户点选统计卡片要求只改高度；UI Worker 输出 Edit Plan 并说明影响面；评审人查看 diff 与截图后决定接受或撤销。场景包括：映射成功的元素、无法映射的元素、共享 token 变动请求。

### 4. 行为规则

- 原型元素使用 `data-dsh-ui-id` 作为稳定标识；同一 Manifest 内唯一，并与 Screen Spec 的节点清单对应。
- 选中后 Inspector 显示页面、组件、source mapping 与置信度；无法映射时退化为区域批注并明确说明。
- Edit Plan 必须列出目标、允许修改的节点/文件、受保护范围、预期差异与验证矩阵。
- 改动超出 Scope Lock 时返回 `SCOPE_EXPANSION_REQUIRED`，列出影响面等待批准，禁止静默扩大。
- 接受修改时创建 successor 版本；撤销不删除历史，通过新版本或基线指针回退。
- 修改共享 token 或公共组件必须按 `major` 展示影响面并单独批准。
### 5. 验收标准

- DEV_WORKBENCH-REQ-024-AC-001：给定元素带 `data-dsh-ui-id`，当用户在选择模式点击时，则 Inspector 显示准确节点 ID、页面与 source mapping（或明确 `unmapped`）。
- DEV_WORKBENCH-REQ-024-AC-002：给定用户只授权修改一个节点，当尝试改动其他节点或全局 token 时，则返回 `SCOPE_EXPANSION_REQUIRED`，原型保持不变。
- DEV_WORKBENCH-REQ-024-AC-003：给定一次被接受的微调，当保存时，则创建 successor 版本并保存同 route/viewport/theme/scenario 的前后截图，旧基线不变。
- DEV_WORKBENCH-REQ-024-AC-004：给定无法映射 source 的元素，当选择时，则退化为区域批注并说明无法定位，不伪造组件信息。
### 6. 边界与异常

选择模式与交互模式必须显式切换，避免点按钮只选中不触发；共享 token 变更失败时保留原版本；撤销后新的修改仍从当前有效版本生成后继，不复活已删除内容。
### 7. 非功能

选择层不改变预览页面的键盘与点击行为；对比锁定浏览器、字体与动画完成条件；选择与 Inspector 支持键盘焦点与 ESC 退出。

### 8. 依赖、风险与待确认

依赖原型节点标注、源文件映射与截图对比；风险是映射不完整导致改错组件，规则要求无法映射时退化而不是猜测。待确认：是否允许直接编辑区域批注生成 Patch，见 Q-08。

## DEV_WORKBENCH-REQ-025 UI 验收与项目设计资产

### 1. 背景与问题

实现完成后，没有稳定对照已批准基线；设计变更与开发偏差混在一起，截图散落在报告里；项目级设计资产没有索引，换人或换版本后找不到当前基线。

### 2. 目标与非目标

目标：对实际运行页面按基线采集证据，分类实现偏差、设计变更、环境噪声与未验证；把已批准基线晋升为项目设计资产索引。非目标：不以像素 diff 代替审美判断，不把未验证项计为通过，不建立与 Work Artifact 平行的第二套正文。

### 3. 用户与场景

测试/Reviewer 运行 UI 验收并查看差异；项目用户浏览项目设计资产；开发 Worker 依据差异修复；项目移除或权限撤销后资产不可见。

### 4. 行为规则

- UI 验收必须绑定基线 Artifact/version/revision、实现 commit、目标环境、route、viewport、theme、scenario 与浏览器版本。
- 差异分类为 `expected`、`implementation-regression`、`design-baseline-change-required`、`environment-noise`、`inconclusive`，每项必须有证据。
- 无浏览器或无法采集时返回 `blocked`/`unverified`，不计入通过；审美与信息优先级标人工 Review。
- 项目设计索引只存 `designId`、`artifactId`、`version`、`revision`、`workId`、`requirementRefs`、`prototypeRef`、`approvedDecisionId`、`status`、`updatedAt`，不复制正文。
- 晋升必须幂等；失败时 Artifact 不显示为项目基线，Work Step 不得标记成功。
- ACL 撤销后不通过历史缓存展示受保护内容。
### 5. 验收标准

- DEV_WORKBENCH-REQ-025-AC-001：给定一个已实现页面与已批准基线，当执行 UI 验收时，则按 screen/viewport/scenario 采集证据，并把差异分类为五类之一且附证据。
- DEV_WORKBENCH-REQ-025-AC-002：给定没有浏览器或无法访问目标环境，当执行 UI 验收时，则返回 `blocked`/`unverified`，不出现 `pass`。
- DEV_WORKBENCH-REQ-025-AC-003：给定已批准基线，当晋升项目设计资产时，则使用幂等键写入索引；重复请求不新增第二条。
- DEV_WORKBENCH-REQ-025-AC-004：给定晋升失败，当读取 Work 与项目资产时，则 Artifact 不显示为项目基线，Work Step 不标记成功，重试使用同一幂等键。
### 6. 边界与异常

设计基线已变化时标记 `design-baseline-change-required`，不判为实现缺陷；环境噪声标 `inconclusive`；跨项目读取、符号链接与路径逃逸一律拒绝。
### 7. 非功能

验收报告含执行时间、环境、浏览器、viewport、scenario 与证据 checksum；索引读取在 1 秒内返回；不把截图写入 `workspace/` 资产正文。

### 8. 依赖、风险与待确认

依赖浏览器能力、视觉对比、项目资产写入与 ACL；风险是自动化差异误报导致返工，需锁定环境并保留人工复核。待确认：项目设计资产放在项目空间哪个分区，见 Q-09。

## 评审表

| 需求 ID | 评审人 | 日期 | 结论 | 依据 | 遗留项 |
|---|---|---|---|---|---|
| DEV_WORKBENCH-REQ-017..025 | 待确认 | — | 待评审 | 用户 2026-11-23 提供的 UI Design Studio 需求包 v1.0.0 与同日评审结论 | P0 事实核对完成后逐条确认；P1 需求优先 |
