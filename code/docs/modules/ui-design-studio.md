---
title: UI 设计工作台规格
type: module-spec
created: 2026-11-23
updated: 2026-11-23
status: draft
audience: 维护者与 AI coding agents
---

# UI 设计工作台规格

本文件是 UI 设计工作台的现行工程与产品行为规格。需求正文与验收标准见 `workspace/docs/功能模块/UI设计工作台/README.md` 与 `requirements.yaml`（`DEV_WORKBENCH-REQ-017..025`）；产品当前状态见同目录 `产品文档.md`。冲突时以本规格与需求台账的 AC 为准，文档地图见 [文档地图](../README.md)。

本规格只定义 P1 可交付的 Work 内设计能力，以及 P2 的预览、项目索引与验收边界。它不定义第二个主控、第二套 Work/Ticket 状态机，也不复制外部需求包的 16 个 Skill 与 9 个 Artifact 类型。

## 1. 定位与边界

- **一个主控**：SuperAgent 继续负责 Ticket、Assignment、Session、Eval、Review、Policy 与 Worker 调度；UI 设计是 Work 的一个专业环节。
- **一个 Work 域**：设计版本、评审、基线与交接复用 Work Artifact / Decision / Promotion；不新建 `ui_designs` 数据库作为源文件副本。
- **一个插件**：能力仍在 `dsh-dev-workbench` 内，不新增 `dsh-ui-design-studio` 插件，不新增公开 Remote namespace。
- **三类落点**：原型源码、Manifest 与 Mock 在项目根 `.dsh-workbench/ui-prototypes/`；正式设计说明与项目索引在项目资产目录；临时构建缓存、日志与截图中间产物在 `tmp/<task-id>/`。`workspace/` 不放源码、缓存与构建产物。
- **不接管生产**：UI Worker 只写隔离原型目录；正式 React 页面、真实 API 与数据库由开发 Worker 实现。

## 2. 角色与权限

| 主体 | 可以 | 不可以 |
|---|---|---|
| 项目用户 / 业务负责人 | 查看设计、评论、提交评审、批准/驳回基线 | 绕过项目 ACL；让 Agent 代批 |
| SuperAgent 主控 | 判定 UI 影响、创建/派发 `ui-design` Ticket、汇总 Report | 替人批准基线；改写 Work 状态 |
| UI/UX Worker（`agent-uiux`） | 读项目上下文、写隔离原型目录、产出简报/UX/原型/Mock/交接材料、提交 Report | 写生产源码、写真实 API/数据库、Git push/merge/deploy、自批 |
| 开发 Worker | 读取已批准基线与 Handoff、实现正式页面 | 修改基线、跳过 stale 检查 |
| 测试 / Reviewer | 只读审查、运行 UI 验收、提交 Review 证据 | 自动改设计；把未运行项报成通过 |

人工批准权限是独立门禁：Worker 只能提交 Artifact 与评审请求，不能把自己产物标记为 `accepted` 或 `baseline`。任何审批动作写 Work Decision，记录主体、时间、理由与 revision。

## 3. UI 影响判定

判定是 Work 级结构化记录，不是提示词结论：

1. 输入：Work 目标、来源需求 revision、产品文档相关章节、已有页面/基线、用户约束。
2. 输出：`none | minor | major | new | unknown`、理由、涉及页面、共享组件/token 影响、缺失上下文、来源 revision。
3. `unknown` 不得降级为 `none`；缺少来源或页面上下文时列缺失项并停止设计执行。
4. `none` 不创建 `ui-design` Ticket 或 UI Step，但判定 Artifact 保留。
5. `major`/`new` 必须有可运行原型、人工评审与已批准 Work 基线；`minor` 可基于当前基线做局部修订，但仍要版本与证据。
6. 用户调整等级时追加新 Artifact 版本并写原因，不覆盖旧版本。

判定结果保存为 Work Artifact：`type=analysis`，`metadata.uiKind=impact`，`metadata.level`，正文在 `.dsh-workbench/ui-prototypes/<designId>/impact.json`，Artifact 存 locator + checksum + `sourceRefs`。

## 4. Work 映射与 Artifact 子类型

不扩展 `artifactTypeSchema`。现有类型是粗粒度分类，设计语义放 `metadata.uiKind`，避免动共享枚举、Promotion 映射与 Eval 交付物契约。

| `uiKind` | Artifact type | 典型 locator | 必要 metadata |
|---|---|---|---|
| `impact` | `analysis` | `project://.dsh-workbench/ui-prototypes/<designId>/impact.json` | `level`, `screenIds`, `reason` |
| `brief` | `document` | 同目录 `brief.md` | `designId`, `designVersion` |
| `ux_spec` | `document` | 同目录 `ux-spec.md` | `designId`, `designVersion` |
| `design_system` | `document` | 同目录 `design-system.md` | `sourceCommit`, `status` |
| `prototype` | `code_change` | 同目录 `v<version>/` | `designId`, `designVersion`, `manifestChecksum` |
| `mock_scenarios` | `dataset` | 同目录 `mocks/` | `scenarioIds` |
| `handoff` | `document` | 同目录 `handoff.md` | `baselineArtifactId`, `baselineVersion` |
| `baseline` | `document` | 同目录 `baseline.json` | `designId`, `designVersion`, `manifestChecksum` |
| `qa_report` | `document` | 同目录 `qa-report.md` | `baselineArtifactId`, `implementationCommit` |

约束：

- `metadata` 只放标量（字符串、数字、布尔）；列表与结构化内容放 Manifest 或正文文件，Artifact 只存 locator 与 checksum。
- 一个 Artifact 的一个 version 只对应一个 `uiKind`；同一版本不混放 brief 与 prototype。
- Artifact locator 必须是安全 URI 或项目内相对路径；拒绝绝对路径、`..`、符号链接逃逸与未注册 scheme。
- 旧 Work 记录不因新增 `uiKind` 失效；缺失 metadata 时按普通 Artifact 读取，不伪造设计语义。

## 5. 设计简报与 UX 规格

Design Brief 是设计任务的输入契约，必须包含：

- 目标用户、用户任务、背景与问题；
- 范围、非目标、涉及页面与流程；
- 来源需求 ID 与 revision、相关 AC、产品文档章节；
- 平台/视口、现有设计系统约束、技术栈；
- 可达状态（normal/empty/loading/error/permission/offline/conflict 或业务状态）；
- 验收标准、风险、未决问题、责任人。

UX Spec 在 Brief 之上回答界面如何工作：对象、动作、作用范围、后果、可逆性、权限、控件选择理由、状态恢复、表单校验、键盘与辅助技术替代、页面入口/返回/中断续接。关键业务规则缺失时写入 `unresolved`，不推断补全。

Brief 与 UX Spec 追加版本，不覆盖已批准内容；正文默认 ≤8,000 字符，超出拆章节或引用来源文档。

Work Artifact 的版本约束：已 `accepted` 的原型 Artifact 不可追加版本（Work 域锁定 accepted/submitted/under_review/archived/superseded）。登记后继设计版本时创建**新的原型 Artifact**，保留旧 accepted 基线；不得把新版本覆盖到已批准 Artifact 上。

## 6. 设计系统快照

提取顺序：项目 `design.md`/`design-system.md`/brand guide → CSS custom properties/theme/token 文件 → React 组件与样式约定 → 已批准设计基线。结果分四态：

- `observed`：从代码或文档读到的当前事实；
- `candidate`：Worker 提出的新 token/组件候选；
- `approved`：用户 Decision 批准的项目规范；
- `deprecated`：保留历史但不参与默认上下文。

规则：

- 扫描结果只能标 `observed`，不能自动变 `approved`。
- 文档值、代码值与来源 locator 同时出现在 Drift 报告，不覆盖任一方。
- 未批准 token/组件进入原型时，登记返回 `UI_DESIGN_TOKEN_UNAPPROVED`，不得成为基线。
- 共享 token/公共组件变更按 `major` 处理，列出受影响页面与场景。
- 扫描限制文件数、总大小与超时；不执行项目脚本、不安装依赖；非 React 项目按实际技术栈降级。

## 7. 原型存储与 Manifest

### 7.1 目录

默认存储根：`<projectRoot>/.dsh-workbench/ui-prototypes/`。首次创建前 UI 必须明确告知并取得用户确认；本仓库 `.gitignore` 忽略该目录，其他项目由用户自行决定是否忽略。可选 Git 模式（项目策略开启、逐次授权）把版本提交到专用分支 `dsh-ui/<designId>`，不提交主分支。

```text
<store>/<designId>/
├── impact.json
├── brief.md
├── ux-spec.md
├── design-system.md
├── v<version>/
│   ├── manifest.yaml
│   ├── src/
│   ├── screens/<screenId>.yaml
│   ├── mocks/scenarios/*.json
│   ├── evidence/README.md
│   └── handoff.md
└── baseline.json
```

版本目录不可变；新版本创建 `v<version+1>`，不覆盖旧目录。构建缓存与临时日志写 `.dsh-workbench/cache/` 或 `tmp/<task-id>/`，不进入版本目录。

### 7.2 Manifest

`manifest.yaml` 至少包含：

- `schemaVersion`、`designId`、`workId`、`projectId`、`version`、`previousVersion?`；
- `prototypePath`、`prototypeCommit?`、`manifestChecksum`；
- `screens[]`（`screenId`、`name`、`route`、`moduleId?`、`purpose`、`entryConditions[]`、`primaryActions[]`、`reachableStates[]`、`mockScenarioRefs[]`、`viewports[]`、`sourceComponentRefs[]`、`stableNodeIds[]`、`acceptanceRefs[]`）；
- `mockScenarios[]`（`scenarioId`、`category`、`fixtureRefs[]`、`sourceSchemaRefs[]`、`dataSource`）；
- `viewports[]`、`sourceRefs[]`（需求/产品文档/设计系统/commit）、`toolchain`、`entryRoute`、`createdAt`、`createdBy`。

校验：

- `screenId` 在同一 Manifest 内唯一；`data-dsh-ui-id` 在同一 Manifest 内唯一。
- 路径 canonicalization + realpath + 项目根约束；拒绝 `..`、绝对路径、符号链接逃逸。
- 引用文件必须存在且 checksum 可重算；缺项返回 `UI_DESIGN_MANIFEST_INVALID`。
- 原型引用生产 API、真实主机或密钥时返回 `UI_DESIGN_PRODUCTION_REF`。

### 7.3 工具链

优先复用项目现有 React/TypeScript 工具链与锁文件；不默认引入 Next.js、Tailwind、CSS-in-JS 或新 UI Kit。原型需要独立工具链时，必须经用户批准并记录在 `toolchain`。依赖未安装时返回 `PREVIEW_DEPENDENCY_MISSING`，原型可作为静态产物登记，但不得显示为可运行。

## 8. Mock 场景

- 所有 UI 数据经 `PrototypeDataAdapter`（或项目等价适配层）读取；组件不得直接 import fixture 或请求真实业务 API。
- 场景至少覆盖 `normal` 与适用的 `empty`、`loading`、`error`、`permission`；可扩展 `single`、`long-content`、`large-collection`、`offline`、`conflict`、`partial-data`、`custom`。
- 每个场景记录数据来源：`schema-derived`、`constraint-derived`、`synthetic`、`redacted`；无依据时写 `unknown`，不伪造最大值。
- 未匹配请求默认失败并记录；不允许 fallback 到真实后端；不通过改 fixture 掩盖功能缺陷。
- fixture 不得含密码、Cookie、Token、API Key 或生产个人信息。

## 9. 评审与 Work 基线

- 提交评审必须绑定 `artifactId`、`artifactVersion`、`artifactRevision` 与 Work revision；任一变化则 Decision 失效。
- 只有具备批准权限的人可以决定；Worker、Agent 自述与生成成功不能成为批准依据。自批返回 `UI_DESIGN_SELF_APPROVAL`。
- 已批准版本成为唯一有效 Work 基线；后续修改创建 successor Artifact/version，旧基线 `superseded` 且只读。
- 驳回写理由；被驳回版本不被覆盖。
- 评审与批准复用 Work `submitWorkArtifact` / `decideWorkArtifact`；P1 不新增审批 API。
- Work 完成门禁：存在 `uiKind=impact` 且 `level ∈ {major,new}` 的 Artifact，但没有 `status=accepted` 的 `uiKind=baseline` Artifact 时，返回 `ui-baseline-required`。没有 impact 记录的 Work 不受影响。

## 10. 预览能力与静态降级

P1 的能力矩阵：

| 能力 | 可用时 | 不可用时 |
|---|---|---|
| 静态截图/产物 | 展示绑定版本、页面、视口、场景的截图与下载 | 显示 `unverified`，不显示通过 |
| 受控实时预览 | P0 通过后启用：租约、端口、健康检查、停止清理、CSP、消息校验 | 显示 `PREVIEW_CAPABILITY_UNAVAILABLE` 与替代动作 |
| 浏览器验证 | P2：真实浏览器测量、截图、键盘与 overflow 证据 | 返回 `blocked`，不静态推断冒充 |

实时预览的安全前提（P0 必须逐项验证）：

- 不使用 Host Cookie/Token；同 host 不同端口不构成 Cookie 隔离，必须用独立 host（如 `<sid>.preview.localhost` 或经验证的 loopback 地址）或非 Cookie 认证。
- 命令只来自项目注册模板；不接受模型拼接的 shell/命令参数。
- 预览页面 CSP 限制 `connect-src`/`img-src`/`frame-src`；服务端 deny 不能替代浏览器侧约束。
- `postMessage` 校验 `event.source`、精确 origin、nonce、schema、type 与大小；禁止 `*`。
- 停止/取消/TTL/Host 重启后释放进程组、端口与临时目录；失败显示 `cleanup_pending` 与诊断。
- 无法确认隔离与清理时，实时预览标 `blocked`，不得以“仅内部使用”放行。

## 11. 开发交接与基线新鲜度

Handoff 至少包含：来源需求与 AC、批准的 Artifact ID/version/revision、Manifest checksum、prototype commit（如有）、Design System ref、屏幕/路由、组件与 token、交互与状态矩阵、Mock 场景、响应式矩阵、关键截图、禁止偏离项、未决问题与验证要求。

- 生成前必须存在已接受基线；缺少返回 `UI_HANDOFF_BASELINE_REQUIRED`。
- 来源需求 revision、设计系统 revision 或基线 revision 与交接记录不一致时，标 `stale` 并列出变化来源；stale 不自动失效旧交接，但开发不得静默按旧版实现。
- 开发 Worker 读取 Handoff 作为设计输入，技术实现仍按项目工程规则；无法实现时提交设计变更请求，不修改基线。
- Handoff 是 Work Artifact（`uiKind=handoff`），正文在 store，Artifact 存 locator/checksum。

## 12. 视觉微调（P2）

- 原型元素使用 `data-dsh-ui-id` 稳定标识；同一 Manifest 内唯一，并与 Screen Spec 节点清单对应。
- 选择模式与交互模式显式切换；选择后显示节点、页面、组件、source mapping 与置信度；无法映射时退化为区域批注，不调用 React Fiber 私有结构。
- Edit Plan 包含目标、允许修改的节点/文件、受保护范围、预期差异与验证矩阵。
- Scope Lock 至少包含 `targetScreenIds`、`allowedNodeIds`、`protectedNodeIds`、`allowed/protectedFileGlobs`、`allowTokenChanges`、`allowSharedComponentChanges`、`allowRouteChanges`、`allowMockChanges`、`viewportScenarioMatrix`。
- 超出范围返回 `SCOPE_EXPANSION_REQUIRED`；共享 token/组件变更按 `major` 单独批准。
- 接受修改创建 successor 版本；撤销通过新版本/基线指针回退，不删除历史。
- P3 当前先实现「Edit Plan 记录」：`createUiVisualEdit` 校验稳定节点存在于已登记 Manifest、目标不得落在保护范围，生成 `uiKind=visual_edit` 的 analysis Artifact；不修改原型文件、不生成 successor 版本，界面必须标注“已记录微调请求（未执行文件修改）”。真正的 DOM 选择、文件 Patch 与 successor 版本仍待实时预览能力。
- 对比锁定 commit、route、viewport、theme、scenario、浏览器、字体/资源就绪与动画完成条件；像素 diff 不等于设计质量判断。

## 13. UI 验收与项目设计资产（P2）

- 验收绑定基线 Artifact/version/revision、实现 commit、环境、route、viewport、theme、scenario 与浏览器版本。
- 已批准设计资产投影、QA 结果与晋升状态必须对应相同项目和基线 Artifact/version；同一 Work 的其他项目与旧设计版本不能继承验收结论。交接与 QA 可指定已批准 designVersion，省略时沿用项目内最新批准基线；Manifest 与已登记 checksum 不符时拒绝生成交接或记录 QA，不得替代来源需求新鲜度检查。 已批准设计的当前完整性按所有登记文件的 SHA-256 复核（仅排除批准后生成的 handoff.md）；变更或无法读取时保留历史人工批准但标记待复审，拒绝交接、QA、项目晋升与 major/new Work 完成；来源筛选不采用不可信 Manifest。
- 差异分类：`expected`、`implementation-regression`、`design-baseline-change-required`、`environment-noise`、`inconclusive`；每项附证据。
- 无浏览器/无法采集返回 `blocked`/`unverified`，不计入通过；审美、信息优先级与产品适合性标人工 Review。
- P2 已实现 `recordUiQa`：生成 `uiKind=qa_report` 的 document Artifact；没有真实浏览器证据时 `browser=unavailable`，结果固定 `blocked`；有 `implementation-regression`、`design-baseline-change-required` 或 blocker 时 `fail`；只有 environment-noise/inconclusive 时 `unverified`；全部通过且浏览器已执行才是 `pass`。
- 项目索引只存索引字段（`designId`、`artifactId`、`version`、`revision`、`workId`、`requirementRefs`、`prototypeRef`、`approvedDecisionId`、`status`、`updatedAt`），不复制正文。
- P2 已实现项目空间「方案与开发 · 设计资产」只读投影：从已接受的 `uiKind=prototype` Work Artifact 聚合，不复制正文；同时实现 `ui_baseline` Promotion，把批准基线写入 `assets.ui_design` 指向的 `index.yaml`（默认 `docs/ui-design`，本仓库为 `docs/功能模块/UI设计工作台/设计资产`）。索引只存 `designId/version/manifestChecksum/workId/artifactId/artifactVersion/artifactRevision/decisionId/screenIds/requirementRefs/sourceRef/status/revision/updatedAt`，不复制设计正文。
- 晋升使用 `ui_baseline` Promotion target（P2）；幂等键去重；失败时 Artifact 不显示为项目基线，Work Step 不标记成功。
- 项目索引路径由 `assets.ui_design` 配置解析，默认 `docs/ui-design`；本仓库 dogfood 指向 `docs/功能模块/UI设计工作台/设计资产`，不新建 `workspace/docs/ui-design` 旁路。

## 14. 执行与数据流

```text
Work（有 source origin）
  → SuperAgent 创建 kind=ui-design 的 Ticket（plan step stage=design, agentId=agent-uiux, origin 与 Work 相同）
  → WorkDetail 列出关联 Ticket
  → 启动 Run → UI Worker 在 .dsh-workbench 写 prototype/manifest/mock/screenshots，并上传截图
  → Report ready（deliverables 非空；artifacts 含 kind=proposal）
  → 用户在 Work「UI 设计」区登记版本（P1 人工确认；P2 由 report bridge 自动登记）
  → Host 校验 Manifest/路径/checksum → Work Artifact
  → submitWorkArtifact / decideWorkArtifact → Work 基线
  → generateUiHandoff → 开发 Worker 读取
```

- Ticket `kind` 是自由字符串；只需在 `stagesFor` 增加 `ui-design → ['design']`，不新增 `StageName`。
- 计划步骤必须显式 `agentId: 'agent-uiux'`；`STAGE_AGENT.design` 仍指架构 Agent，避免影响普通设计阶段。
- Work ↔ Ticket 关联复用 shared-origin 规则；Work 没有 `origin.sourceType/sourceId` 时无法自动关联，界面显示原因，不伪造。
- UI Worker 通过 SuperAgent 执行隔离运行。目标仓库工作树不干净时，Worktree 创建失败，Ticket/Assignment 标 `blocked`；不得回退到共享写工作树，也不得把 Worker 未运行显示成原型生成成功。完成 Worker 实跑需要干净仓库或独立的干净 Worktree 项目。
- Worker 的「项目根」在执行隔离中是当前执行工作区（Worktree）根；`ui-prototype` 技能要求产物只写该根下的 `.dsh-workbench/...`，禁止写主仓库绝对路径或会话外路径；来源需求/产品文档从 `dsh_dev_get_workspace` 的 `workspaceRoot` 读取，不要求未提交资产出现在 Worktree。
- P1 人工登记避免改 SuperAgent Report schema；P2 的 report bridge 使用同一校验路径，幂等键为 `reportId + designVersion`。

## 15. 公共 API（`testWorkbench`）

| 方法 | 作用 | 关键约束 |
|---|---|---|
| `recordUiImpact(request)` | 写入/追加 impact Artifact | 需要 Work 访问权限；版本追加 |
| `listUiDesigns(workId)` | 从 Work Artifact 投影设计摘要 | 只读；按 uiKind 聚合 |
| `listUiDesignVersions(workId, designId)` | 列出版本 | 不含正文；按 version 降序 |
| `getUiDesignVersion(workId, designId, version)` | 读取 Manifest、屏幕、场景与证据摘要 | 大小上限；不返回密钥 |
| `registerUiDesignVersion(request)` | 校验并登记版本 | 幂等；路径/checksum/越界校验 |
| `readUiDesignFile(request)` | 受控读取 store 文本/小文件 | 大小与路径限制；ACL |
| `generateUiHandoff(request)` | 从基线生成交接 Artifact | 必须有已接受基线 |
| `getUiDesignCapabilities()` | 返回 preview/browser/store 真实状态 | 不可用返回 blocked，不缓存冒充 |

评审、批准、晋升复用 Work API；P2 的 `ui_baseline` 只新增 Promotion target 与执行器，不新增第二套 Decision。

## 16. 失败码与恢复

| 错误码 | 触发 | 恢复 |
|---|---|---|
| `UI_DESIGN_NOT_FOUND` | Work/设计不存在 | 刷新 Work 或重新登记 |
| `UI_DESIGN_PERMISSION_DENIED` | 项目 ACL 拒绝 | 申请项目权限 |
| `UI_DESIGN_MANIFEST_INVALID` | Manifest 缺项/路径越界/checksum 不符 | 修正 Manifest 后重试 |
| `UI_DESIGN_PRODUCTION_REF` | 原型引用生产 API/密钥 | 改为 Mock Adapter |
| `UI_DESIGN_TOKEN_UNAPPROVED` | 使用未批准 token | 复用已批准 token 或发起变更 |
| `UI_DESIGN_REVISION_CONFLICT` | Work/Artifact revision 冲突 | 重新读取后重试，不覆盖 |
| `UI_DESIGN_SELF_APPROVAL` | Worker/Agent 自批 | 转人工批准 |
| `UI_DESIGN_BASELINE_REQUIRED` | 无已接受基线 | 先完成评审与批准 |
| `UI_DESIGN_HANDOFF_STALE` | 来源/设计系统/基线 revision 变化 | 重新生成交接 |
| `UI_DESIGN_SCOPE_EXPANSION_REQUIRED` | 修改超出 Scope Lock | 请求批准或缩小改动 |
| `PREVIEW_CAPABILITY_UNAVAILABLE` | 无安全预览能力 | 使用静态截图/产物 |
| `PREVIEW_COMMAND_REJECTED` | 未注册命令/参数注入 | 使用命令模板 |
| `PREVIEW_DEPENDENCY_MISSING` | 依赖未安装/不允许 | 安装经批准依赖或静态交付 |
| `PREVIEW_BUILD_FAILED` | 原型构建失败 | 查看脱敏日志后重试 |
| `PREVIEW_CLEANUP_PENDING` | 进程/端口未确认释放 | 诊断并重试清理，阻止叠加实例 |
| `UI_BASELINE_PROMOTION_FAILED` | 项目索引写入失败 | 同幂等键重试；Artifact 不显示 baseline |

所有错误返回安全可读原因、下一步和关联 ID；不暴露密钥、内部堆栈或敏感绝对路径。

## 17. 验证与测试

- 单元：impact 判定、Manifest/Screen/Mock schema、checksum、路径穿越、subtype 映射、门禁、Handoff stale。
- Host 集成：登记幂等、CAS/revision 冲突、ACL、评审精确绑定、ProMotion（P2）、fail-closed。
- Client：区块空/加载/失败/无权限、版本列表、静态截图、键盘焦点、无导航改动、主题 token。
- 端到端：需求 → Work → `ui-design` Ticket → Worker → 登记 → 评审 → 基线 → Handoff → 门禁；test Profile 真实走查。
- 安全：路径/符号链接、生产 API 引用、secrets、postMessage（P2）、Cookie/同站（P2）、进程清理（P2）。
- 无浏览器/无预览时结果为 `blocked`/`unverified`；不得以静态检查替代实测。

命令以 `code/package.json` 为准：`pnpm verify`、`pnpm verify:full`、`node tools/check-package.mjs`；需求与产品文档另跑 `audit`、`product-docs`、`lint-requirements`、`lint-product-docs` 与 `check-docs`。

## 18. 非目标与待确认

非目标：

- 不做 Figma 全量编辑器、自由拖拽像素画布、多人实时协作。
- 不做第二套 Work/Ticket/Run/Approval/Decision 状态机。
- 不自动批准、自动 commit/push/merge/deploy。
- 不把第三方 Skill 全量复制或执行安装器。
- 不为“工作台内预览”绕过 Host 鉴权与安全边界。

待确认：

- P1 静态截图 + 产物下载是否满足首个可用形态（Q-06）。
- 原型默认不自动 commit 是否符合预期；Git 分支模式是否在 P1 启用（Q-07）。
- 项目设计资产视图在项目空间的归属分区（Q-09）。
