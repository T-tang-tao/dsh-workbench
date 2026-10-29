---
title: 开发工作台实施记录
type: implementation-ledger
created: 2026-10-21
updated: 2026-10-29
status: active
---

# 实施记录

计划：用户批准的“DSH 测试工作台：接口组织、命令行执行”。规格见 [功能规格](modules/workbench.md)。

| 任务 | 产物与依赖 | 状态 |
| --- | --- | --- |
| Python | 内置通用内核、CLI、collect/run、JSON 查询及测试 | 历史验证记录见下方；不据此推断当前 HEAD 测试通过，具体数量仅适用于对应日期 |
| Host | 独立构建工作区、Typert、共享服务、缓存及执行管理 | 历史验证记录见各条带日期的独立记录，不代表当前 HEAD 已重新验证 |
| Client/资源 | 七个业务模块、Config Forms、Preset/Skills、原生 Agent 交接 | 已实现并安装 test Profile 3094 |
| 受管文档 Agent 闭环 | 模板/提示词版本化、任务配置冻结、文档生成/审查状态机、驾驶舱待办 | **未实现/待评审**：REQ-007..010 均为 draft；当前源码仅有只读产品文档与普通 Agent 会话交接，不包含该闭环 |
| 集成验收 | 动态原型、打包、根检查、真实执行、Web 验收证据 | 页面与只读 Agent 已验；完整 Agent 闭环 runtime-unverified，根检查限制见下文 |

**历史操作说明（2026-10-21）**：当时的工作目录无 `.git`；按当时的用户要求在新工程目录实施，未初始化 Git、未提交或推送，原 `D:\\valut\\test` 只读。此条仅记录当时的操作边界，不约束当前 `project/dev-workbench/` 已纳入主仓库后的版本控制与协作方式。

**当前安装边界**：开发工作台插件安装到由内置 Web 模板创建的专用 `test` Profile（端口 3094）；不部署 `desktop`。后续安装、更新、卸载命令见项目 README。

| 共享边界 | 生产者/消费者 | 决定 |
| --- | --- | --- |
| CLI JSON | Python → Host | stdout 仅 JSON，日志 stderr，run 支持 --json 且最终返回运行身份和证据 |
| RunRequest | 共享 DTO → Host/Client | 统一 selection all/selected/rerun-failed |
| Remote | Host → Client | 官方 Typert 0.2.1-rc.2，真实 packages/ 构建布局 |
| 运行资产 | 配置 → Python | workspace 绝对传入，内核和模板根显式区分 |

## 历史验证摘要（不代表当前 HEAD 的重新验证）

> 以下结果来自早期实施阶段的记录，不能据此推断当前 HEAD 仍全部通过；以各条带日期的验证记录为准。本次 2026-10-29 文档治理没有重新执行软件测试。

- 参数化执行使用 nodeid 身份，保留 case ID 元数据、case_digest 和 instance_digest；专项回归覆盖全量、多实例、精确 nodeid、失败重跑和重复执行身份拒绝。
- `python -m pytest tests/python -q`：141 passed，9 条依赖弃用警告。
- 动态原型 `dsh-dev validate artifacts/prototype/tstwb` 通过离线检查；不据此认定在线激活。
- 根仓库 `pnpm verify` 已通过构建、类型检查、149 项测试、四个示例 validate 和 generated roundtrip；最终 prechange 因当前目录没有 `.git` 失败。未初始化 Git、未改检查脚本。插件独立内容检查通过，根仓库 verify 不能记为整体通过。
- Web 端口 3093 与本地探活服务 18764 用于隔离验收；未完成的运行场景继续保留未验证。

## 测试专用 Profile 迁移（2026-10-21）

- 从内置 Web 模板新建 `test` Profile，端口 3094；仅安装测试工作台，不复制交易插件。工作区与 Python 解释器沿用原验收配置，测试工程师设为默认模式。
- 浏览器真实收集 7 项，精确执行 `testcases/test_demo.py::test_native_one`：1 passed / 6 deselected，退出码 0、归档完整、有效通过。run ID：`run-2026-10-21T10-59-32-633Z-ed545435`。
- 发现并修复 Preset Skills 路径表达式引用未定义的 createRequire；改用 process.getBuiltinModule，并增加包检查。新包为 `artifacts/dsh-dev-workbench-3dd08d18b2e0.tgz`。
- 真实测试工程师会话读取包内 test-workflow Skill，并成功调用 dsh_dev_get_workspace，返回 demo 项目及 test Profile 内 runtime 路径。证据：Agent 截图、实际调用轨迹。此项仅是安装与只读工具验收，不替代完整 Agent 执行场景。
- 已从 web Profile 卸载 dsh-dev-workbench，删除对应配置覆盖并重启端口 3093。其余 bundle 与依赖保持，pnpm 移入 .ignored 的 8 个原有交易模块已恢复。浏览器确认测试入口消失，行情等原有入口保留：Web 截图。
- Web 原有 @dsh-trade/os 的 instrumentSearchQuerySchema 导出错误仍存在，不能据此声称其他业务能力全部正常；test 实例无该错误。Desktop 未改动。
- 独立 pnpm verify 通过：类型检查、25 项测试、构建及 Host/Client 语法检查通过。内容检查 21 文档、31 相对链接、3 JS 通过；打包检查 124 文件、9 Skills（含实际 Skills 路径表达式求值）通过。根 prechange 仍因本目录没有 .git 无法执行，不初始化 Git。

## UI 优化与实际验收（2026-10-21）

- 页面按环境与范围、用例选择、执行配置、运行现场分区；增加四项概览、环境地址与探活状态、精确身份展开、多选部分状态、参数摘要、命令复制、执行禁用原因、日志跟随和报告下载引导。设置增加字段帮助、未保存提示与还原。
- 修复构建产物的样式未注入：在同步 Client apply 中通过 Cordis effect 注册样式并清理，新增真实 ModuleLoader 构建产物的样式生命周期检查。修复状态类名大小写和暗色主按钮对比；标题与数字取消负字距。
- 真实 test Profile 收集 7 项，验证全选、清空、精确多选、参数化实例身份展开、命令复制和 HTML 选项。组合运行 `test_native_one` 与 `test_parameterized[second]` 得到 2 passed / 5 deselected，退出码 0，完整归档且有效通过。run ID：`run-2026-10-21T13-56-05-621Z-08714b53`；HTML 下载引导及 result.json 原始内容可读取。
- 环境探活通过；切换 alternate 后清除旧收集、选择和探活结论。历史标签 Home/End 切换、设置未保存提示及还原实测通过，未修改原设置。
- 1440、880、540 宽度实测：宽屏两列，窄屏单列；页面无横向溢出，窄屏表格在自身容器滚动。深色通过浏览器媒体模拟检查并恢复，未修改用户主题偏好。
- 独立审查发现失败重跑继承当前关键词/优先级的问题，已清空这些筛选并使用独立默认输出目录，保留用户报告选项；实际失败/恢复重跑证据见 UI 验收记录。
- 最终独立 `pnpm verify` 通过：类型检查、25 项测试、构建、Host/Client 语法、ModuleLoader 激活及样式清理检查通过。动态原型 validate、打包检查（124 文件、9 Skills）、内容检查（21 文档、32 链接、4 JS）通过。
- 本轮根 `pnpm verify` 被独立工程的 Vitest 3 装饰器测试误收集阻塞，不能记为通过；单独脚手架范围 `pnpm exec vitest run src` 为 135 passed。根 prechange 仍因无 .git 失败。日志见 artifacts/ui；未改根测试配置或初始化 Git。
- 最终 UI 包 `artifacts/dsh-dev-workbench-6e2126f53f02.tgz` 仅更新 test Profile 并重启；安装后的 client.js SHA256 与源码构建一致。Web/Desktop 未改。完整 Agent 正向、错误恢复、无需工具场景仍保持 runtime-unverified，此次 UI 验收不替代这些场景。

## 测试工程师模块化、性能与在线验收（2026-10-22）

本轮实施完成，真实验收限于下列已执行场景。源码、外部资产和历史报告保留；最终包 `artifacts/dsh-dev-workbench-3178bf31dbd6.tgz` 仅安装到 test Profile 3094，重启后安装的 Client 与源码构建 SHA256 一致。Web 和 Desktop 未修改。

### 模块与职责

- 原生侧栏提供驾驶舱、需求管理、用例中心、测试执行、缺陷回归、报告证据、环境配置七个入口。驾驶舱定位待办；需求关联验收标准与精确 case ID；功能设计保留 CSV 原步骤与期望；自动化资产和实际 pytest 执行项分别呈现；缺陷可准备精确回归范围；报告分别展示任务状态、证据完整性和质量结论。
- Python 提供独立的 assets/history-page CLI 和只读资产投影；静态查询不再导入 pytest，历史按页核验，打开证据只定位目标归档。YAML 文件 `meta.module` 仅用于模块展示继承，不改变执行用例 payload 或摘要。
- Host 的 TestWorkbench 服务供页面 Remote 和 Agent Tools 共用，按配置和输入文件指纹缓存成功查询、合并并发请求；失败不缓存。配置、文件变化、显式刷新与正式运行终态使相关缓存失效。正式执行仍独立重新收集，按 nodeid 核验精确目标，不依赖缓存或 run.yaml。
- Client 使用共享状态层和独立业务模块，跨页面保留快照及筛选草稿；工作区、项目或环境切换后拒绝旧响应，已收集范围与尚未应用的筛选分别展示。通过原生会话服务向 Agent 交接目标、稳定 ID、来源与预期产物；接受任务不等于任务完成。
- 基础 JSON 读取失败撤销旧的有效通过结论，辅助报告读取失败单独提示。任务只有正常完成且退出码为 0 才可能有效通过；取消、中断或失败任务不被独立归档的通过结论覆盖。损坏 manifest 允许精确目录名进行只读证据查看，正式失败重跑仍严格核验身份。

### 性能结果与测量边界

| 测量位置 | 结果 | 边界 |
| --- | --- | --- |
| 独立 Python 静态 project 查询 | 中位数由 479ms 降至 216ms | 每次独立 Python 子进程，demo 工作区；不是浏览器耗时 |
| Source Host 的 collect 与真实 Python 子进程 | 首次 3146ms，后续 14/14/16ms，子进程共启动 1 次 | 包含指纹与缓存，不含已安装实例的 Remote IPC |
| 已安装页面的 collection 显示 | 冷收集 3.29s，后续命中显示 0.00s | 页面精度为百分之一秒，不表示端到端零延迟；冷收集仍执行真实 pytest |

### 真实在线验收

- 七个导航入口可用；功能设计展开显示原始 CSV 步骤与期望。验收 fixture 新增一条 YAML 资产及对应实现后，需求关联精确映射到 case ID，实际收集为 8 项；缺陷可准备关联回归项。上述增补仅在验收工作区，未修改原业务资产。
- 环境显式探活成功，切换环境清除旧选择、收集和探活结论。alternate 环境单条执行通过：`run-2026-10-21T15-57-17-110Z-098b9c9b`。
- 真实 Agent 会话 `session-89d62cc8-6030-4e55-9a34-512846d78967` 调用 `dsh_dev_get_assets` 与两次 `dsh_dev_collect_cases`，第二次返回 `cacheHit: true`。该会话发生在 fixture 增补前，实际为 7 个执行项、0 条 YAML 自动化资产；不得与之后的 8 项快照混记。此项只验证原生任务交接、共享资产和 collection 工具，未验证 Agent 写资产、启动测试或错误恢复的完整闭环。
- 精确选择两个执行项并生成 HTML：`run-2026-10-21T15-48-10-860Z-917bb401`，2 passed。通过需求关联选择单条 case：`run-2026-10-21T16-06-36-310Z-8a741b08`，1 passed。
- 真实停止长运行 `run-2026-10-21T15-52-20-586Z-6b7deae8`，取消后子进程 PID 46368 已消失，任务保持未通过。实例重启后检查历史，未自动重跑。
- 运行中关闭插件开关，验证 dispose 清理进程树：`run-2026-10-21T16-32-42-933Z-c66fde67` 的子进程 PID 32200 消失，Host PID 55748 仍监听 3094，七个入口撤下。恢复插件后七入口可用，原任务为已取消、归档不完整、有效通过否，未自动重跑。这是停用/恢复验收，不等同于卸载包；合成 long.flag 已移除，历史归档保留。
- 最终包执行失败样例 `run-2026-10-21T16-22-38-718Z-f558270a`；恢复控制 flag 后从历史准备失败重跑，产生独立运行 `run-2026-10-21T16-25-35-012Z-de37e9a9`，单条通过，原失败归档保留。
- 将目标 manifest 的 identity 临时置为数组进行故障注入，页面撤销任务的旧通过结论并显示当前证据核验错误；随后按保存的原字节恢复并校验一致。未以损坏证据生成通过结论。
- 1440、880、540 宽度均无页面横向溢出；深色模式已检查并恢复，未改变用户主题偏好。

### 验证与未验证范围

- Python 回归 182 passed，9 条既有依赖弃用警告；插件独立 `pnpm verify` 通过类型检查、80 项 TS 测试、构建、Host/Client 语法及 ModuleLoader 样式生命周期检查。
- 动态原型 `dsh-dev validate` 通过；打包检查 159 文件、9 Skills 通过。最终内容检查为 22 文档、36 相对链接、4 JS 通过。
- 根 `pnpm verify` 仍因跨工程误收集独立工程的 Vitest 装饰器测试而失败；限定根 `src` 范围为 135 passed。根 prechange 受当前目录没有 `.git` 限制，不能声称根验证整体通过；未修改根检查配置或初始化 Git。
- 本轮结果见 结构化验收记录；截图、性能数据、实际 Agent 轨迹及验证日志位于 模块验收证据目录。完整 Agent 正向、错误恢复、无需工具及资产写入/执行闭环仍为 `runtime-unverified`；已通过的只读 Agent 与页面场景不替代这些验收。

## 开发工作台定位与需求写作能力（2026-10-23）

本轮按用户确认的四项决策执行：只改显示名；需求入口留在「项目管理 · 需求追踪」页；Agent 直接写 `requirements.yaml` 与模块 README，只增或只改 draft；评审以文件记录。包名、preset id、资产项目 id 与前缀保持原值。后续又按用户要求把模块 ID 与目录改为中文（见下方「模块命名改中文」）。

### 第 1 期：资产侧（已完成，刷新即见）

- 资产工作区新增 `AGENTS.md`：明确本文件优先于仓库脚手架 `AGENTS.md`，并写入八条写需求铁律（唯一真相源、稳定 ID、只增不改、必须留来源、状态流转、写前先查、必须审计、澄清优先）。
- 项目 `dev-workbench` 的 `TEST_PROJECT.yaml` 仅改 `project.name` 为「开发工作台（自测）」；`source.remote` 修正为本仓库远端 `https://github.com/T-tang-tao/dsh-dev-workbench.git`（分支 `master`），本地路径不变。
- `requirements.yaml`：新增模块 `requirement` 与 6 条 draft 需求（台账唯一真相源、八段结构、AC 可观测、评审与变更留痕、需求页唤起 Agent、质量门可执行），共 23 条 AC；已有 4 条 GATEWAY 需求逐字保留且仍为 active。`traceability.coverage_statuses` 改为 `[active]`，覆盖率分母只含已评审基线。
- 新增 `docs/功能模块/README.md`（模块索引 + 写作规范 + 质量门 R1–R9 + Agent 交接契约）、`docs/功能模块/02-需求编写/README.md`（6 条需求完整八段正文与评审表）、`docs/功能模块/01-网关/README.md`（4 条存量需求按八段补齐并单列质量门遗留）、`docs/PROJECT.md`、`docs/GLOSSARY.md`、项目级 `AGENTS.md` 与 `testcases/AGENTS.md`。
- 新增 `tools/lint-requirements.py`：R1–R9 机检，FAIL 级失败使退出码为 1；已 active 的历史需求只在 R5 上降级为 WARN，避免规则上线即让存量基线失败，缺口在网关 README 单列并要求补 AC 后再改状态。

### 实测结果

- `audit --project dev-workbench`：`errors=[]`，需求 10、AC 23、用例 5、分母 4、覆盖 100%；WARN 全部来自 6 条 draft 需求的零覆盖提示。
- `assets`：`requirements=10`、`modules=2`、`errors=0`；4 条 GATEWAY 需求的 `caseIds` 仍指向原 5 条 pytest 用例。
- `check`：与改前一致（WARN：环境未探活；notes：`source.repo` 未配置但已登记 `source.remote`）。
- `lint-requirements.py`：0 FAIL、2 WARN（两条历史 high 风险需求 AC 数量不足，已登记为遗留项）。
- 文档校验：7 篇 Markdown、15 条相对链接、frontmatter 全部通过。

### 第 2 期：产品侧（已构建通过，未部署）

- 新增第 10 个 skill `skills/requirement-writing/SKILL.md`：开工前检查、双文件落盘分工、八段正文、AC 句型与四象限、状态流转与评审、完成定义。
- `cordis.patch.yml` 新增 `preset-requirement-engineer`（新行 id，避免被 profile 覆盖行遮蔽）：人设为需求分析师，工具集与测试预设对齐，skills 同源；原有 `preset-dev-workbench` 未改动。
- `src/client/agent.ts`：`AgentContext` 增加 `preset / mode / moduleId / existingRequirementIds`；`buildAgentPrompt` 按预设分流——需求任务携带写作模式、已有 ID、禁止改 active、先澄清再动笔、完成定义，测试任务保持原有执行契约；`dispatchAgentTask` 用 `context.preset ?? 'dev-workbench'` 创建会话。
- 新增 `src/client/requirementTasks.ts` 集中需求交接载荷（新建 / 完善 / 评审三种模式），页面与单测共用同一份定义。
- `Requirements.tsx` 页头「写需求」、行内「完善此需求」/「发起评审」；`AgentTask.tsx` 按角色显示标题与上下文（模块、模式）；`ui.tsx` 注明 `onAgent` 可携带交接字段。
- 显示名改为「开发工作台 / DEV WORKBENCH」：`Workbench.tsx`、`Settings.tsx`、`index.ts` 设置分区、`locale/zh.json`、`locale/en.json`；包名、preset id、项目 id、前缀未改。
- `tools/check-package.mjs` 断言改为 10 个 Skills 且必须包含 `requirement-writing`，并断言需求预设已声明。
- 新增回归：`tests/client/agent.test.ts` 增加需求预设分流与会话创建 3 项；`tests/client/modules.test.ts` 增加需求页交接载荷与 draft 需求渲染 2 项。

### 第 2 期实测

- `pnpm verify`：类型检查通过，16 文件 146 项 Host/Client 测试通过，Host/Client 构建与 ModuleLoader 激活/样式清理检查通过。
- `pnpm pack:plugin`：`artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` 输出 `package: 190 files, 10 Skills; 0 errors`。

### 部署（2026-10-23，已执行）

- 停旧实例（PID 26940）→ `dsh plugin --profile test remove dsh-dev-workbench` → `add artifacts/dsh-dev-workbench.tgz` → 以 `dsh --profile test --port 3094 --no-open` 重启。
- 安装后 `lib/host.js`、`lib/client.js`、`lib/client.css`、`runtime/DEV_WORKBENCH/cli.py`、`cordis.patch.yml` 与源码构建逐一 SHA256 一致；安装包含 10 个 skills（含 `requirement-writing`）。
- `dsh --profile test --dump-config` 中出现 `preset-requirement-engineer` / `requirement-engineer` / 需求分析师，`default: dev-workbench` 保持不变。
- 重启后实测：`GET /`（无 token）401、`GET /api` 401、未知路由 404；带启动日志 token 得到 303 + `Cache-Control: no-store` 并下发会话 cookie；客户端 bundle 含「DEV WORKBENCH」「开发工作台」「写需求」「完善此需求」「发起评审」「requirement-engineer」「requirement-writing」「需求分析师」。
- 访问 token 随重启轮换，最新完整地址只出现在实例启动日志中，不写入本文件。
- Windows 上 `dsh` 启动器实际路径为 `%LOCALAPPDATA%\Programs\the coding assistant\...`（历史文档里的 `DeepSeek Harness` 路径已失效），下次重启以 `(Get-Command dsh).Source` 解析。

### 模块命名改中文（2026-10-23）

- 模块 ID 与模块目录统一为中文：`gateway` → `网关`，`requirement` → `需求编写`。目录保持 `01-网关`、`02-需求编写`，去掉数字前缀后与模块 ID 一致。
- 同步引用点：`requirements.yaml` 的 `modules` 与 10 条需求的 `module_id`、两个模块 README 首段、`01-网关/功能用例.csv` 的「所属模块」列（6 行）、`testcases/gateway/data/gateway.yaml` 的 `meta.module`。
- 约束落到四处：工作区 `AGENTS.md` 第 7 条、项目 `AGENTS.md` 第 1 条、`docs/功能模块/README.md` 新增「模块命名约束」段、`skills/requirement-writing/SKILL.md`；预设人设与需求任务 prompt 同步；模板 `templates/projects/_template` 的 `requirements.yaml`、`testcases/sample/data/health_right_01.yaml`、`AGENTS.md`、`testcases/README.md` 改为 `示例模块`。
- 需求机检新增 R10：模块 ID 必须含中文（否则 WARN），模块目录去数字前缀后必须等于模块 ID（否则 FAIL）。用构造用例验证过 FAIL 与 WARN 两条路径。
- 实测：`audit` `errors=[]`；`assets.modules` 为 `网关(4)`、`需求编写(0)`；6 条功能用例模块均为 `网关`；`lint-requirements.py` 0 FAIL、2 WARN（历史 high 风险 AC 不足）。

### 写需求录入与变更留痕（2026-10-23 第 3 期）

按批准方案实现三段式：**页面收确定性事实 → Agent 追问 ≤5 问 → 落盘并留痕**。

**录入（批 1）**

- 新增 `src/client/modules/RequirementForm.tsx`：只要求「目标模块」（下拉取自 `AssetView.modules`，含零需求模块，可切「新建模块」并强制中文名）与「一句话意图」（≥10 字）；风险级别、来源依据可留空；自动附可选模块、已存在 ID、疑似重复项。
- `requirementTasks.ts` 重写为 `requirementTask(input)` 覆盖 create/refine/review 三模式，并导出纯函数 `matchDuplicateRequirements`（中文二元组 + 英文词切分，阈值 2，最多 3 条）。
- `agent.ts`：`AgentContext` 增加 `intent / moduleIsNew / risk / moduleOptions / duplicateCandidates`；需求 prompt 插入「用户意图（原始表述，不得改写）」「目标模块（新建模块需更新 modules、索引表与目录）」「可选模块」「疑似重复」等事实块，并写明「第一轮只把草稿输出到对话」「changes 必须追加」；测试预设 prompt 不再带 `测试环境`，不再混入需求契约。
- `Requirements.tsx`：模块导航改用 `assets.modules`（零需求模块可点），行内按钮按状态分流（draft「完善此需求」/ active「发起变更」并声明冻结），空状态加「写需求」，底部新增「最近变更」时间线，行内显示「更新于」。
- `AgentTask.tsx` 上下文条增加意图摘要（40 字）与「疑似重复 N 条」；`styles.css` 新增 `.twb-req-*` 系列。

**留痕（批 2）**

- `requirements.yaml` 顶层新增 `changes:` 事实流水，并补 10 条初始 `created` 记录（4 条 GATEWAY 记 2026-10-22 实测，6 条 REQ 记 2026-10-23 用户确认）。
- `runtime/DEV_WORKBENCH/assets.py` 新增 `_requirement_changes`（校验 + 投影为 camelCase，YAML 未加引号的日期经 `_scalar` 归一为字符串）；`AssetView` 增加 `changes`，`RequirementRow` 增加由 changes 聚合出的 `updatedAt`；格式问题只进 warnings，不影响 errors。
- `tools/lint-requirements.py` 新增 R11：`changes` 必须是数组、date 匹配 `YYYY-MM-DD`、requirement_id 已登记、action 在枚举内、summary 非空，全部按 WARN 处理。
- 约定落到：工作区 `AGENTS.md`、`docs/功能模块/README.md`（新增「变更记录约定」节 + R11 表格行）、`skills/requirement-writing/SKILL.md`、预设人设、模板 `requirements.yaml`（`changes: []`）。

**方法注入（批 3）**

- `requirement-writing` skill 新增：§0 交互顺序（先草稿后落盘、追问上限与固定顺序）、§2.5 EARS 五类句式与选用顺序、「逐条 AC 自检八项」、「转 active 前的 Definition of Ready 十项」、「变更流水」格式、「反模式九条」。
- `docs/功能模块/README.md` 同步 AC 八检、EARS、执行流程（含「第一轮只出草稿」）与 Agent 交接契约（录入两项必填 + 自动附带项 + 意图原文不得改写）。

**测试**

- 新增 `tests/client/requirementTasks.test.ts`（9 项）：重复提示命中/不命中/过短、三模式载荷、新建模块标记、来源锚点、意图长度常量。
- `tests/client/modules.test.ts`：更新 handoff 断言，新增 active 冻结、零需求模块进导航、变更时间线 3 项。
- `tests/client/agent.test.ts`：新增意图原文、模块选项、疑似重复、风险、新建模块、changes 与草稿优先断言的 1 项。
- `tests/python/test_assets.py`：新增变更流水投影、容错（非法日期/未知需求/非对象条目只告警）、无 changes 时为空列表 3 项。
- R11 负向用构造用例验证：非数组、非法日期+未知需求、非法 action、缺 summary 四类均 WARN 且退出码 0。

### 未做

- 未提交 Git；`reports/`、`testcases/`、`test_data/env-selftest.yaml` 未改动。
- 未在真实浏览器里点击「写需求」走完一次 Agent 会话（需要人工在页面上触发并确认 token 成本）。
- 未做自动刷新（提交后仍需手动「刷新资产」）、未做只读评审预设、未做 `upsert_requirement` Host 工具（理由见批准方案「不做项」）。
- 本轮改动已于 2026-10-23 部署：停旧实例 → `dsh plugin --profile test remove/add` → 重启，实测 `GET /` 401、`GET /api` 401、未知路由 404、带 token 303 + `no-store`；安装产物与源码构建 SHA256 一致（host.js / client.js / client.css / cli.py / assets.py / cordis.patch.yml / SKILL.md），10 个 skills；`dump-config` 含 `preset-requirement-engineer` 与「中文业务名」「changes 追加一条记录」；客户端 bundle 含「开发工作台」「一句话意图」「最近变更」「疑似重复」「新建模块」「发起变更」「更新于」。

### 部署踩坑（2026-10-23）

- 第一次重启报 `EADDRINUSE 127.0.0.1:3094`：先前会话里遗留的一个 `Start-Process dsh.cmd --profile test --port 3094` 仍在跑（PID 52652），它占住端口并让新实例的 webserver 必须失败退出。
- `Start-Process -FilePath dsh.cmd` 会经 `cmd.exe` 再拉起子进程；只杀监听进程不够，`cmd.exe` 父进程也会残留。停实例要同时结束监听 PID 与其 `cmd.exe` 父进程，或直接用 `(Get-Command dsh).Source` 解析启动器后再管进程链。
- 重启命令改用带时间戳的独立日志文件（`tmp/tw-start-HHmmss.stdout.log`），避免与旧实例日志混淆，token 从该文件首行读取。

## 项目追踪、自动化测试与代码影响分析（2026-10-22）

本节为最新交付，之前各节保留当时版本与验收结果。实现见[批准方案的实施清单](superpowers/plans/2026-10-22-project-automation-impact.md)，证据见结构化验收记录。

- 原生侧栏扩展为九个模块：驾驶舱、项目管理、用例中心、自动化测试、代码变更、测试执行、缺陷管理、报告证据、环境配置。驾驶舱多项目汇总；其他页面共享单项目上下文，各项目筛选独立保存，切换清除旧执行选择与响应。
- 需求与验收标准、功能用例、自动化资产按稳定 ID 关联。缺少 AC 覆盖、缺少资产、待执行及真实执行结果分别显示。驾驶舱统计外部资产，待评审按未完成评审的功能用例计，计划仅计未归档，缺陷同时给出总数与未关闭数。
- 自动化测试内容区以接口测试/业务测试导航切换。手工或 OpenAPI 接口定义供单接口 CASE 和业务步骤共同引用；编辑支持请求覆盖、响应提取、变量引用和断言。OpenAPI 重导入先预览，手工维护接口或关联冲突时禁止直接应用。请求/响应 schema 与必填参数参与执行校验。
- pytest Provider 在收集前解析 API 引用，原生 Python pytest 用例继续使用现有执行服务。稳定 CASE/nodeid、case_digest、instance_digest、步骤与证据写入报告。缺陷引用 API CASE 或业务场景时可准备精确回归，包括自定义资产路径；未将可视化资产混入旧用例原始 payload/摘要。
- 代码变更模块配置远端 URL/分支、路径映射和可选每日扫描；默认 09:00，仅 Host 激活期间触发，停止期间的新提交在启动后合并补扫。bare 缓存只 fetch/读取，不 checkout 或执行仓库代码；成功持久化分析与计划后才推进 Host 游标。无效引用、历史异常与资产错误阻止误导性计划。
- 令牌以工作区、项目和规范化远端 URL 绑定，保存在 Windows Credential Manager；实际分析在锁内重检绑定，变更 URL 清空旧凭据引用与游标。配置、日志、分析、报告和 Agent 提示不保存明文令牌。系统凭据库写入失败不回退明文。
- 分析生成计划草稿，工程师确认审阅后才开放脚本更新任务与执行准备；任务预览明确携带资产身份和人工运行边界。扫描、计划审阅、执行准备均不自动启动正式测试。

### 本轮真实页面验收

- 专用 fixture 包含 demo 与 billing 两个项目。汇总为功能用例 5、待评审 3、API 3、接口 CASE 3、业务场景 1、未归档计划 1、缺陷 3/未关闭 2，与各项目外部资产一致。各项目明细下钻、需求链展开、项目筛选恢复及旧响应隔离已验。
- 业务场景编辑器显示两个 API 选择步骤、`health_ok` 提取和后续 `X-Previous` 引用，页面保存成功。OpenAPI 冲突预览显示新增 0/更新 1/移除 0，手工维护接口冲突使确认按钮禁用，原接口保持。
- 从缺陷准备接口 CASE 精确回归，手动开始 `run-2026-10-22T07-40-42-538Z-b5b8b673`：1 passed / 9 deselected，exit 0、归档完整、有效通过，nodeid `automation/api-cases.yaml::demo_api_health_01`。
- 合成计划经工程师审阅后准备场景执行，再手动开始 `run-2026-10-22T07-46-59-367Z-7f6f9f84`：1 passed / 9 deselected，exit 0、归档完整、有效通过。nodeid `automation/scenarios.yaml::demo_flow_health_01` 保留，两个步骤成功，第二步请求头实际为 `X-Previous: ok-True`，证明第一步响应提取用于后续请求。Agent 任务只预览，未发送脚本修改任务。
- 1920、880、540 宽度均无页面横向溢出，表格在容器内滚动；浅色与稳定暗色对比正常。主题和尺寸模拟已恢复，未修改用户偏好。驾驶舱、需求追踪、计划任务预览、场景报告均保留。
- Windows Credential Manager 实际执行独立合成凭据的写入/读取/删除，清理后确认不存在；未接触用户凭据。结果见 凭据库验收。
- 最终审查修复计划版本标签被忽略的问题，新增 6 项回归。更新包安装后真实页面保存 `UI-acceptance-v1`，外部计划持久化该值并回到草稿、清空审阅时间，脚本更新和准备执行禁用；重新审阅后才恢复操作。刷新后标签仍保留，版本编辑证据可查。上述两次 pytest 运行发生在前一包 `1a1e9fbb0a57`，最终包仅增加计划标签持久化校验，执行代码未变。

### 最终验证与安装

- Python：251 passed，9 条依赖弃用警告；完整日志。插件独立 `pnpm verify`：类型检查、89 项 Host/Client 测试（12 文件）、构建、语法、ModuleLoader 激活和样式清理检查通过。
- 动态原型 `dsh-dev validate artifacts/prototype/tstwb --json` 通过；包检查 168 文件/9 Skills/0 错误。插件内容检查通过 frontmatter、相对链接及 JS 语法。
- 根脚手架限定 `src` 的 135 项测试/23 文件、四个示例 validate、五类生成回环通过。根完整 verify 的构建/类型检查通过，215 项测试通过但 3 个套件因 Vitest 跨工程误收集失败；根 prechange 因无 `.git` 失败。未初始化 Git 或修改根测试配置，根检查记录保留。
- 最终单包 `artifacts/dsh-dev-workbench-7e5296f62798.tgz`，SHA256 `7e5296f62798d582d9f18a6e087febfa0656470fc0ff52797ea5c9f8de26eac0`。只更新 test Profile 并重启 3094，安装的 Client 与 catalog.py 哈希分别匹配源码构建；Web/Desktop 未修改，不增加应用登录。

真实私有远端认证、完整 Agent 脚本修改及随后执行循环仍为 `runtime-unverified`。远端分析自动化回归使用临时 Git remote；页面分析/计划使用显式标注的合成 fixture，不能混记为真实远端证据。每日触发和重启补扫已由 Host 回归验证，未等待真实跨日。此次安装将 test Profile 指向专用验收工作区，原配置已备份于 `artifacts/project-flow-ui/profile-before.yml`，用户资产保留。

## 内容区颜色与项目管理（2026-10-22）

本轮按[实施清单](superpowers/plans/2026-10-22-project-lifecycle-colors.md)完成，证据见验收记录。

- 九模块统一使用带文字、浅底和细边框的语义标签：蓝色关联/实现/审阅/运行，紫色 Agent 建议，琥珀色待处理/覆盖缺口，红色失败/阻断/风险，绿色真实通过/探活成功，灰色未核验/跳过/归档。HTTP 方法和驾驶舱数字按类型显示颜色，正文与卡片背景保持中性。移除内容底部“快照与连接信息”整个折叠区域。
- 顶部新增新建项目、接入已有项目；更多操作提供仅取消登记的移除。空项目生成标准空资产、环境模板及 pytest 目录，不混入示例数据。接入先预览身份、路径和扫描配置；重复 ID/路径、非空覆盖及无效清单明确拒绝。
- CLI、Host Remote 和 Agent Tools 共用生命周期操作。工作区清单使用跨进程锁、修订检查和原子写入；预览指纹在登记前复核。项目操作租约覆盖保存、分析、收集、执行及探活，阻止移除竞争；纯读取仍可用。移除后停止扫描并清理对应缓存、草稿、执行和旧响应，保留项目文件、凭据及扫描游标。
- 专用 test Profile 实测从空清单创建 orders-ui，七项指标从零开始；移除最后一个项目后创建/接入入口仍可用，原目录 10 个文件逐一 SHA256 比对一致。接入原目录后自动切换，名称、ID、路径及未启用扫描预览正确。浅色/暗色与 880/540px 验收通过，主题和尺寸模拟已恢复。最终恢复原多项目工作区，隔离项目与证据保留。
- 最终完整 Python 回归为 293 passed、9 条既有依赖弃用警告；Host/Client 107 项/14 文件、类型检查、构建、Host/Client 语法及 ModuleLoader 样式生命周期检查通过。动态原型 validate 及包检查（173 文件/9 Skills）通过。根完整 verify/prechange 的既有误收集及缺少 .git 限制仍保留，未修改根检查配置。
- 最终包 `dsh-dev-workbench-522c6334f919.tgz`，SHA256 `522c6334f9190885588a788de7924907aa8ab5daa5ca444cb25292bc1a36ba6b`。仅更新 test Profile，实际运行在 3094/PID 59848；安装 173 文件与归档逐字节一致，关键源码构建哈希一致。Web/Desktop 未修改，无提交、推送或清理用户文件。（该迭代包已在后续收尾清理中移除。）

## 项目导航、文件管理与环境管理（2026-10-22）

本轮按[实施清单](superpowers/plans/2026-10-22-navigation-files-environments.md)完成。源码、外部资产与历史报告原位保留；目录没有 Git 元数据，未初始化仓库、未提交或推送。

### 导航与布局

- 顶部导航统一承载项目切换：项目管理为“项目 → 需求管理 → 文件管理”，自动化测试为“项目 → 当前环境 → 接口测试 → 业务测试 → 环境管理”，用例中心与测试执行带环境下拉，代码变更、缺陷管理、报告证据只有项目，驾驶舱保留多项目汇总。
- 左侧不再提供“环境配置”入口，旧入口按兼容路径直接打开自动化测试的环境管理抽屉；内容区“连接测试工作区”与连接按钮已删除，工作区目录与 Python 解释器保留在 DSH 设置 → 测试工作台。
- 内容区左右留白实测为桌面 16px、窄屏 12px、手机 8px，取消 1440px 居中宽度限制；1920/880/540/420 视口均无页面横向溢出，浅色与暗色均可读。

### 项目资料

- 资料保存在当前项目 `documents/uploads/`，支持多文件上传、上传前修改待传文件名、搜索、文本预览、下载与确认删除，单文件上限 20 MiB、分块 2 MiB、SHA256 与偏移校验，同名拒绝覆盖；已保存文件不支持页面内改名。
- 实测发现的真实缺陷：文件选择的 `onChange` 在 `setQueue` 更新函数中惰性读取 `event.target.files`，而下一行立即清空输入框，React 延后执行更新时文件已为空，队列永不出现。已改为清空前同步捕获文件，并补充防回归用例。
- 上传失败或取消时若清理连接中断，工作台保留来源工作区、项目与上传 ID，显示“重试清理”，不再错误宣称临时文件已清理；清理请求可在正式运行期间执行，但仍拒绝跨项目、跨工作区调用。
- 实测上传 `requirements.txt` 与 `matrix.csv` 成功写入项目目录，预览显示原文，重复同名上传被拒绝并提示先重命名。
- 移除项目仅取消工作区登记：移除后清单不再包含该项目，下拉切回 `demo`，项目 12 个文件（含两份上传资料）逐一 SHA256 比对一致。

### 项目环境

- 环境真相源为项目 `test_data/env-<ID>.yaml`。抽屉提供新建、复制、编辑、设为默认与删除；默认环境需先切换才能删除，项目至少保留一个环境。
- 四个配置区为变量（字符串/数字/布尔）、HTTP（协议、主机、端口、基础路径、超时、请求头、探活）、数据库（SQLite、MySQL、PostgreSQL、达梦）与完整 YAML。
- 实测在 `env-test.yaml` 写入 MySQL `db.host/db.port/db.user/db.password/db.database`，保存后 `db.port` 为数字 3307、密码按用户要求原样明文保存、`http.base_url` 的 `${TEST_API_BASE_URL}` 占位符与未知字段保留。
- 实测新建 `staging`、设为默认后 `TEST_PROJECT.yaml` 的 `default_env` 变为 `staging`，随后删除原默认 `test` 成功，`env-test.yaml` 移除而 `env-staging.yaml` 保留。
- 保存不触发探活或执行；静态检查与显式探活分开呈现。

### 验证与交付

- 插件独立 `pnpm verify` 通过：类型检查、16 个测试文件 137 项 Host/Client 测试、构建、Host/Client 语法及 ModuleLoader 样式生命周期检查。
- Python 回归 346 passed，9 条既有依赖弃用警告。
- 动态原型 `dsh-dev validate` 通过；打包检查 187 文件、9 Skills、0 错误；内容检查 25 文档、56 相对链接、4 JS、0 错误。
- 根脚手架限定 `src` 为 23 文件 135 项测试通过；根完整 `pnpm verify` 仍因跨工程误收集独立工程装饰器测试失败，根 prechange 仍因当前目录没有 `.git` 失败，两项限制原样保留，未修改根检查配置。
- 最终包 `artifacts/dsh-dev-workbench-a4b53a29ab4e.tgz`，SHA256 `a4b53a29ab4e4e5f49d5d448cf8fcf1de4e1fdf313ac9f16e9c1d374827cea0e`。仅更新专用 test Profile 并重启 3094；安装后的 `client.js`、`host.js`、`client.css`、`cli.py` 与源码构建逐一 SHA256 一致。Web/Desktop 未修改，不增加应用登录。
- `dsh plugin add` 对同版本包会报告“Already up to date”，安装步骤改为先 remove 再 add，否则新构建不会生效。
- 本轮验收使用专用工作区 `artifacts/project-flow-ui/workspace`；合成的验收资料与项目 `nav-env-ui` 已按移除流程取消登记，资料文件按设计保留。真实远端 Git 认证与完整 Agent 脚本修改闭环仍为 `runtime-unverified`。

### 收尾与清理（2026-10-22）

- 临时产物已清理：仓库根 `tmp/`（约 43 MB 抽查副本）、根与工程 `.pytest_cache/`、工程内全部 `__pycache__/`、`packages/dev-workbench/runtime/build/`、工程 `.playwright-cli/`、`artifacts/` 下 41 个中间日志与 `restore-scratch/`，以及系统 TEMP 中遗留的 `dev-workbench-tester-*`。两轮验收截图、`acceptance.json`、改动前基线与最终交付包保留。
- 历史迭代包（13 个 `dsh-dev-workbench-<hash>.tgz`）合并为唯一交付包 `artifacts/dsh-dev-workbench.tgz`，本轮同源副本另存 `artifacts/dsh-dev-workbench-a4b53a29ab4e.tgz`；两者 SHA256 均为 `a4b53a29ab4e4e5f49d5d448cf8fcf1de4e1fdf313ac9f16e9c1d374827cea0e`。
- 新增工程 `project/dev-workbench/.gitignore`，对齐 `project/ai-trading-os/.gitignore`，排除 `node_modules/`、`lib/`、`dist/`、缓存与 `*.tgz`，避免把依赖与构建产物推入仓库；根 `.gitignore` 已覆盖 `node_modules/`、`*.log`、`tmp/`、`dist/`。
- 收尾中一次过宽的 token 脱敏正则误改了随包源码 `runtime/core/utils/auth.py` 的 `pre_cached_token` 一行。已按构建归档原文逐字节恢复；重建包的 SHA256 与误改前完全一致（`a4b53a29...`），可确认源码已无损还原，本地构建副本按源码重建。
- 日志中形如 `http://127.0.0.1:<port>/?token=...` 的地址统一替换为 `token=REDACTED`，并以严格正则确认零残留。
- 清理后复验：插件 `pnpm verify` 16 文件 137 项通过、Python 346 passed、打包检查 187 文件/9 Skills/0 错误、`dsh-dev validate` 通过、根 `vitest run src` 23 文件 135 项通过、内容检查 25 文档/56 相对链接/4 JS/0 错误。
- test Profile 已安装的 `client.js`、`host.js`、`client.css`、`cli.py` 与最终包逐一 SHA256 一致。为释放被占用的 stdout 日志，3094 实例已停止，可用 `dsh --profile test --port 3094 --no-open` 重启。
- `F:\AgentWork\dsh-test` 没有 `.git` 且没有远端，本轮未初始化仓库、未提交、未推送；推送目标仍需确认，因此收尾结论保持“未推送”。

## order-center 全流程验收（2026-10-23）

上下文截断后恢复。原 order-center 项目目录、SUT 服务及 task-4/5/6 交付物均已丢失，本轮从项目骨架重建到真实执行完成全流程。

### 环境重建

- 新建 SUT 服务 `artifacts/order-center-sut/server.py`，监听 http://127.0.0.1:18771，含已知缺陷：POST /api/orders amount=0 返回 201 而非 400。
- 新建 `projects/order-center/` 项目骨架（TEST_PROJECT.yaml、env-local.yaml、quality-gates.yaml 等），prefix=ORDER_CENTER，注册到 DEV_WORKSPACE.yaml。
- test Profile 3094 已重启，Phase 2（需求编写能力）已部署并运行。

### 交付物（全部实测通过）

| 任务 | 产物 | 状态 |
| --- | --- | --- |
| task-4 PM | docs/功能模块/requirements.yaml（5 需求 / 5 AC，可机器断言） | ✓ audit 识别 5 req + 5 ac |
| task-5 测试设计 | docs/功能模块/01-订单/功能用例.csv（8 条）+ test_data/functional-reviews.json（8 条已评审） | ✓ CSV 解析通过 |
| task-6 自动化 | testcases/order/data/orders.yaml（6 DSL）+ test_orders.py + conftest.py + automation/{apis,api-cases,scenarios}.yaml | ✓ collect 9 项 / 0 错误 |

### 真实执行结果

- **DSL 用例**（suite=api，6 条）：5 passed / 1 failed。失败项 `order_center_order_amount_zero_01` 预期 400 INVALID_AMOUNT，实际 SUT 返回 201——正确暴露已知缺陷。run ID：`order-center-all-20261023-131346-562878-01b2a74c`。
- **接口 CASE**（suite=api，2 条）：2 passed，exit 0。run ID：`order-center-api-20261023-131535-957808-f79ceb13`。
- **业务场景**（suite=workflow，1 条 create→query）：1 passed，exit 0。run ID：`order-center-workflow-20261023-131624-717647-947ad9d9`。
- **Audit**：PASS，req=5/5，ac=5/5，defects=1（DFT-20261023-001：amount=0 缺陷）。

### 缺陷登记

`test_data/defects.yaml` 记录 DFT-20261023-001：POST /api/orders amount=0 返回 201 而非 400 INVALID_AMOUNT，关联 ORDER_CENTER-ORDER-003 / AC-001 / order_center_order_amount_zero_01，附 run 证据。

### 注意事项

- test Profile Host 启动时会清理 DEV_WORKSPACE.yaml 中未注册的项目目录；注册后 order-center 持久保留。
- apis.yaml 的 order-create requestSchemaJson 设为 '{}'，因 automation inputJson 使用 `_json` 包装，请求体 schema 校验会误报；响应断言仍由 assertionsJson 保证。

## 驾驶舱读取缺陷修复（2026-10-23）

order-center 资产项目（prefix `ORDER_CENTER`）接入后，驾驶舱出现「项目汇总存在读取问题」。排查确认是两处独立的读取缺陷，均已修复；状态：已修复，待打包验收。

### 缺陷一：case_id 的 32 字符上限误判长前缀项目

- 现象：合法用例 `order_center_order_amount_negative_01`（37 字符）被 audit/assets 报「case_id 格式不合规」，驾驶舱因此显示读取问题。
- 根因：`runtime/workbench/catalog.py` 的 `_CASE_ID_RE` 写作 `^[A-Za-z][A-Za-z0-9_]{1,31}_[0-9]+$`，首字符之外的主体限 31 字符，等价于给整个 ID 设了 32 字符人为上限；`ORDER_CENTER` 前缀加模块、功能、测试点与序号后自然越界。
- 修法：去掉长度上限，保留原语义——首字符为 ASCII 字母、只含 `[A-Za-z0-9_]`、以 `_<数字序号>` 结尾、下划线前至少一个字符；前缀段仍须与 `TEST_PROJECT.yaml` 的 `project.prefix` 一致（大小写不敏感）。同步更新规则注释与错误消息，明确不设长度上限、长前缀项目必须可用，不新增其它长度阈值。

### 缺陷二：overview 对单项目失败与未登记范围整体报错

- 现象：已登记项目的目录或 `TEST_PROJECT.yaml` 丢失（项目仍留在 `DEV_WORKSPACE.yaml`）时，`overview` 直接 exit 2，驾驶舱整页报错；请求里混入工作区未登记的项目 ID（陈旧的前端选择、其他窗口移除的项目）时同样整体失败。
- 根因：`runtime/DEV_WORKBENCH/overview.py` 的 `overview()` 把 `project_context()` 放在 try 之外，读取失败直接冒泡；未登记 ID 走 `raise ValueError("Overview includes an unregistered project")`。
- 修法：`project_context()` 与 `asset_view()` 一并放进 try，单项目失败只追加一条 `"{projectId}: {exc}"` 到 errors 并 `continue`，其余项目照常汇总；未登记的 projectIds 改为忽略，在返回的新字段 `ignoredProjectIds` 中列出，`projectIds` 只返回已登记项，仅当 projectIds 不是字符串数组时才 `raise ValueError`。前端据此收敛概览范围，并在驾驶舱以弱提示说明已跳过未登记项目。

### 契约落点与验证入口

- 规格同步：case_id 结构规则见[功能规格](modules/workbench.md)的 ID 规则段，驾驶舱容错见同文档「页面及 Agent · 模块职责」；命名模板同步 `packages/dev-workbench/templates/specs/naming-convention.md`。
- 验证命令（工程目录 `project/dev-workbench`）：
  - `python -X utf8 packages/dev-workbench/runtime/cli.py overview --workspace artifacts/project-flow-ui/workspace --input --json`，stdin 传 `{"projectIds":["xj-oams","dev-workbench","order-center"]}`。
  - `python -X utf8 -m pytest tests/python -q`
  - `npx vitest run`
- 状态：已修复，待打包验收。
## 开发工作台流程约束与方案审阅（2026-10-23）

本轮把「写功能必须走开发工作台」固化为入口约束，并在项目管理页新增「方案审阅」页签，让 Agent 针对需求或反馈判定新增模块还是迭代现有模块。源码、外部资产与历史报告原位保留；目录没有 Git 元数据，未初始化仓库、未提交或推送。

### 入口约束（仓库根，codex 与 dsh 共用）

- 新增 `.agents/skills/development-workbench/SKILL.md`：7 条铁律——开工先启动工作台；需求写工作台；方案先行；功能用例与接口/业务测试写工作台；问题走问题反馈并转需求；执行与证据留痕；代码改动可追溯到需求/方案 ID。明确例外只保留「工作台不可用先报阻塞」与「纯脚手架改动不经过工作台」。
- 根 `AGENTS.md`：硬约束表新增禁止 15–17、必须 10–11；新增「九·五、开发工作台流程约束（强制，codex 与 dsh 都适用）」对照表；任务分布与关联文档加入该 Skill。DSH 侧已自动将该 Skill 计入可用技能目录。

### 方案审阅（插件侧）

- 资产：新增 `runtime/workbench/proposals.py` 台账（`PROP-YYYYMMDD-NNN`；`kind` new-module/iterate；`status` draft/accepted/implemented/rejected；字段含 plan、impact、linked_requirement_ids、linked_feedback_ids）。`catalog.py` 装载（台账不存在时不产生治理告警），`assets.py` 投影 `AssetView.proposals` 并统计 `openProposals`。
- 写入通道：CLI `proposals` / `create-proposal` / `update-proposal`；Host 三个 Remote（`listProposals` / `createProposal` / `updateProposal`）与三个 Agent Tool（`dsh_dev_get_proposals` / `dsh_dev_create_proposal` / `dsh_dev_update_proposal`）；Client Store `createProposal` / `updateProposalStatus`。
- 页面：项目管理页签顺序为「需求管理 → 方案审阅 → 文件管理 → 问题反馈」。方案审阅页支持状态/类型/模块筛选、新建（标题+描述必填）、状态流转与「交给 Agent 完善方案」；需求行与反馈行各加「方案审阅」入口，把稳定 ID 带入任务。
- Agent：`proposalTasks.ts` 固定 `requirement-engineer` 预设并携带 `proposal: true`；prompt 要求先判定新增模块/迭代并给依据，再给实施计划与影响范围，**首轮只出草稿，确认后才调用 `dsh_dev_create_proposal` 落盘 draft**。
- 模板：`_template/TEST_PROJECT.yaml` 增加 `assets.proposals`，并新增空台账 `docs/功能模块/proposals.yaml`。

### 验证

- 插件独立 `pnpm verify` 通过：类型检查、18 个测试文件 168 项 Host/Client 测试、构建、Host/Client 语法及 ModuleLoader 样式生命周期检查。
- Python 全量回归 **408 passed**（新增 `tests/python/core_contracts/test_proposals.py` 7 项与 `tests/python/test_assets.py` 方案投影/静默 2 项）；同一轮修正了 `test_assets` 中已过期的 summary 精确断言（补 `openFeedback` / `openProposals`）。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：`package: 204 files, 10 Skills; 0 errors`，包含 `runtime/workbench/proposals.py` 与模板 `proposals.yaml`。
- 根 `node scripts/prechange.mjs` 仍报 78 条历史断链（当前检出缺少 `.agents` 与 `docs` 若干文件），本轮新增的相对链接（`AGENTS.md`→Skill、dev-workbench README/workbench.md→Skill）均通过校验。

### 未完成与未验证

- **未部署**：test Profile 3094 仍在运行旧包（`GET /` 返回 401 可证实例在跑），方案审阅页签需要打包安装后才可见；部署需先停实例，未经授权不做。
- 未在真实浏览器完成「发起方案审阅 → Agent 出草稿 → 落盘 → 页面回看」闭环，保持 `runtime-unverified`。
- codex 是否加载 `.agents/skills` 取决于其自身配置；即使不加载 Skill，根 `AGENTS.md` 的「九·五」表格已承载同一约束。

### 部署（2026-10-23，已授权「启新停旧」）

- 用户授权：改动工作台架构/插件代码后直接启新停旧，不再逐次确认。该规则写入根 `AGENTS.md` 必须表第 12 行与「九·五」对照表、Skill 铁律第 8 条与 §5 部署段、工程 `AGENTS.md` 交付形态。

## 项目管理模块改名与产品内容（2026-10-26）

按用户指令「项目管理里面的需求模块 需求编写变成项目管理，是需求，不是改功能」，本轮只改资产与文档，不改插件源码、UI、机检规则，不部署。

### 资产与内容

- 功能模块 `需求编写` 改名为 `项目管理`，仍是一个模块；目录 `02-需求编写` → `02-项目管理`。
- `requirements.yaml`：`modules` 收敛为 `网关` + `项目管理`；原 6 条 REQ 只把 `module_id` 改为 `项目管理`，ID/标题/AC/状态逐字保留；新增 `PM-001..PM-007`（draft），覆盖模块总览、方案审阅、问题反馈、文件管理；`changes` 追加 6 条 updated + 7 条 created，历史条目未改写。
- `02-项目管理/README.md`：新增产品总览（定位、用户、主流程、子模块地图、成功指标、非目标）与四个子模块章节；13 条需求均按八段正文 + 评审表组织。
- 同步更新：功能模块索引、`PROJECT.md`、`GLOSSARY.md`、工作区/项目 `AGENTS.md`、`docs/modules/workbench.md`。

### 验证

- `lint-requirements.py`：17 requirements、42 AC、2 modules，0 FAIL、2 条历史 GATEWAY R5 WARN。
- `audit`：errors=[]；需求 17、AC 42、覆盖率分母 4、覆盖 100%；draft 的 ZERO_COV 为预期 warning。
- `assets`：modules 为 `网关` + `项目管理`；17 条需求中 13 条归属 `项目管理`。
- `node tools/check-content.mjs`：0 errors。
- 未运行 `pnpm verify`、未打包、未重启 3094（本轮无代码改动）。

### 问题反馈

- 通过参数化 CLI 登记 8 条反馈（见 `docs/功能模块/feedback.yaml`）：`FB-20261026-001` 模块改名/子模块组织无页面入口、`FB-20261026-002` 模块树只统计 active、`FB-20261026-003` 台账不支持子模块层级、`FB-20261026-004` 页面/页签/业务模块同名、`FB-20261026-005` 模块筛选口径不一致、`FB-20261026-006` 模块下拉无子模块选择、`FB-20261026-007` 写需求单条录入、`FB-20261026-008` 同一模块下 REQ/PM 两套 ID 域。本轮不修功能，全部保持 open。
- 模块树计数仍可能显示 0，属于上述反馈 #2，不在本轮范围。（下一节已按用户指令修复）

### 未完成与未验证

- 未在真实浏览器逐页走查；数据层与机检已通过，UI 需刷新资产后人工确认。
- 子模块目前只体现在 README 章节，不在模块树分层；如后续需要分层，另立需求并改 R10/R7 与客户端计数/筛选。（下一节已按用户指令修复）
- 执行：`pnpm build` + `pnpm pack:plugin`（`package: 204 files, 10 Skills; 0 errors`）→ 停旧实例 PID 46304（`--profile test --port 3094`）→ `dsh plugin --profile test remove dsh-dev-workbench` → `add artifacts/dsh-dev-workbench.tgz` → `dsh --profile test --port 3094 --no-open` 重启（日志 `tmp/tw-start-new.stdout.log`）。
- 验证：无 token `GET /` 与 `GET /api` 均为 401；带启动日志 token 访问为 303 且下发 1 个 cookie，随后 `GET /` 为 200、页面含 `__DSH_BOOT__`，客户端模块清单含 `dsh-dev-workbench/client.js`；安装后的 `lib/client.js`、`lib/host.js`、`lib/client.css` 与源码构建 SHA256 逐一一致；`lib/host.js` 含 `dsh_dev_get_proposals`，安装包含 `runtime/workbench/proposals.py` 与模板 `proposals.yaml`。
- 未做：未在真实浏览器点开「方案审阅」页签完成一次写方案/状态流转，保持 `runtime-unverified`。token 未写入本文件。

## 问题反馈全部修复与清理（2026-10-26）

按用户指令「根据现在记录的问题 全部解决 然后清理掉」，本轮把 8 条反馈全部修复，验证后清空反馈台账。

### 反馈与修复对照

| 反馈 | 修复 |
|---|---|
| FB-20261026-001 模块改名/子模块组织没有页面入口 | 需求页新增「模块管理」向导（新增子模块/重命名模块/调整顺序），生成 requirement-engineer 任务，Agent 先给方案再落盘 |
| FB-20261026-002 模块树/下拉只统计 active | ModuleTree 接收全部需求计数（含 draft）；RequirementForm 的「尚无需求」改为按全部需求判断 |
| FB-20261026-003 台账不支持子模块层级 | modules 启用 `/` 分层；lint R10 按完整路径比对，R7 允许父模块由子模块满足 |
| FB-20261026-004 页面/页签/业务模块同名 | 页签「需求管理」→「需求」，模块树加「业务模块」标题，页标题改为「项目管理 · 需求」 |
| FB-20261026-005 模块筛选口径不一致 | 需求/反馈/方案/缺陷/用例/自动化统一用 matchesModule 前缀匹配 |
| FB-20261026-006 模块下拉无子模块选择 | 新增 ModuleSelect：按 `/` 缩进、父模块标「（分组）」、支持新建模块；写需求/反馈/方案共用 |
| FB-20261026-007 写需求单条录入 | 新增「批量写需求」：每行「模块 | 意图」，一次交给 Agent 起草多条 draft |
| FB-20261026-008 同模块 REQ/PM 两套 ID 域 | 按子模块划分 ID 域并写入术语表：需求管理沿用 REQ，其余子模块用 PM，同一子模块内不混用 |

### 数据与文档

- `requirements.yaml`：modules 为 网关 + 项目管理 + 4 个子模块；12 条需求 module_id 调整到子模块；追加 12 条 updated changes；原 6 条 REQ 与 4 条 GATEWAY 的 ID/AC/正文不变。
- README 拆分：`02-项目管理/README.md`（总览 + PM-001）、`需求管理/README.md`（6 条 REQ）、`方案审阅/README.md`（PM-002/003）、`问题反馈/README.md`（PM-004/005）、`文件管理/README.md`（PM-006/007）。
- 同步：功能模块索引、PROJECT、GLOSSARY、工作区/项目 AGENTS、workbench 规格、requirement-writing Skill、需求分析师人设、模板 AGENTS/requirements。

### 验证

- `lint-requirements.py`：17 requirements、42 AC、6 modules，0 FAIL、2 条历史 GATEWAY R5 WARN。
- `audit`：errors=[]；需求 17、AC 42、覆盖率分母 4、覆盖 100%。
- `assets`：modules 为 网关 + 项目管理 + 4 个子模块；17 条需求按子模块归属；feedback=0（已清理）。
- `pytest tests/python/test_lint_requirements.py`：5 passed。
- `pnpm verify`：typecheck + 20 文件 179 测试 + build + check-client 全绿（新增 `module-tree.test.ts`、`module-dialogs.test.ts` 与 `projections.test.ts` 分层用例）。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：`package: 212 files, 10 Skills; 0 errors`。
- 部署：停旧实例 PID 53368（含 cmd.exe 父进程）→ remove/add → 3094 重启（新实例 PID 27488）；无 token `GET /` 401、带 token 303、随后 200 且含 `dsh-dev-workbench/client.js`；安装包 `lib/host.js`、`lib/client.js`、`lib/client.css` 与源码构建 SHA256 一致；安装包含 ModuleManageDialog（新增/重命名/调整顺序）、BatchRequirementDialog、ModuleSelect。
- 反馈台账：8 条先置 closed，验证后清空为 `feedback: []`；页面显示「尚未登记使用反馈」。修复对照保留在本节。

### 未完成与未验证

- 浏览器视觉走查：页面已打开并完成 HTTP/数据层验证，但未逐页截图核对布局；模块树、模块管理、批量写需求的视觉效果需人工刷新确认。
- 模块管理/批量写需求仍通过 requirement-engineer 任务落盘，不是确定性 Host 写入；Agent 首轮草稿、用户确认的交互契约保持不变。

## 2026-10-26 工作台体验与刷新优化

### 刷新与数据一致性

- 「刷新资产」不再只重载项目清单和资产快照，同时重载自动化资产、代码变更与驾驶舱汇总；刷新完成后已打开的接口目录、接口 CASE 和项目指标保持有数据，不再因刷新回到空白。
- 同一项目重复选择改为 no-op，只有真正切换项目才清空旧上下文；驾驶舱下钻到当前项目时不再重置已加载模块。

### 资产提示降噪

- `[ZERO_COV]` warning 只对本轮覆盖率分母内的需求与 AC 发出；draft、deferred 等未纳入分母的记录仍写入 `diagnostics.zero_coverage`，并新增 `status` / `included` 字段，页面提示不再被草稿需求的零覆盖淹没。
- 实测：`开发工作台（自测）` 的「资产读取提示」由 51 条降为 0；`xj-oams` 仍显示 7 条，其中包含处于分母内的 `XJ_OAMS-AUTH-001` 及其 5 条 AC 的真实零覆盖。

### 文案与交互

- 项目配置里的迁移提示改为「保存后前往 DSH 设置 → 开发工作台，在『存量项目迁移』中先预览再执行」，不再指向不存在的「项目管理 → 迁移」入口。
- README 与本文档的项目资料说明改为「上传前可修改待传文件名；已保存文件不支持页面内改名」，与实际能力一致。
- 问题反馈与方案审阅的状态下拉在保存期间禁用并显示「正在保存…」，避免重复提交；保存结果由 store 返回值驱动。

### 稳定性

- 页面内容增加错误边界：单个模块渲染异常时显示模块名、错误摘要和重试入口，切换页面/工作区/项目/上下文代次时自动重置，不再整页空白。
- Host 文件指纹增加并发合并：同一次刷新触发的并行读取共享一次文件系统遍历，遍历完成即清除，不做时间窗缓存，文件变化仍即时生效。

### 验证与部署

- 新增回归：`store.test.ts` 覆盖刷新重载四个视图与同项目重选 no-op；`test_assets.py` 覆盖 draft 需求不产生 ZERO_COV warning、active 需求仍产生。
- `pnpm verify`：typecheck + 20 文件 180 测试 + build + check-client 全绿；`pytest tests/python/test_assets.py` 54 passed。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：`package: 212 files, 10 Skills; 0 errors`。
- 部署：停旧实例（PID 47784，含 cmd.exe 父进程 43132）→ remove/add → 3094 重启（新实例 PID 40700）；无 token `GET /` 401、带 token 303、随后页面 200 且含 `dsh-dev-workbench/client.js`；安装包 `lib/host.js`、`lib/client.js`、`lib/client.css` 与源码构建 SHA256 一致。
- 浏览器实测：刷新后驾驶舱指标与项目明细保持；自动化页刷新后接口目录、2 条接口 CASE 与 7 条提示保持；迁移文案新版本已进入交付包。

### 未验证

- 状态下拉的「正在保存…」未在真实台账上执行变更验证，避免污染本地反馈/方案记录；仅完成代码审查、类型检查与构建验证。
- 未逐页截图核对错误边界的视觉效果与各页面布局。

## 2026-10-26 资料传输与弹层稳定性优化（第二批）

### 资料传输

- Python 分块上限由 256 KiB 提升到 2 MiB；`FileView` 新增 `maxReadBytes`，页面按服务端返回的上传/读取上限分块，不再硬编码 256 KiB。20 MiB 文件的传输子进程调用由约 80 次降为约 10 次，同时减少每次分块前的整文件 SHA256 重算次数。
- 文本预览仍只读取首个 256 KiB，提示文案按实际读取长度显示；下载使用完整分块。
- Agent 工具描述与模块规格同步为 2 MiB。

### 渲染稳定性与筛选

- 环境管理、项目配置、Agent 任务三个弹层纳入错误边界；弹层渲染异常时可重试或关闭，不再影响页面其余部分。
- 需求状态筛选每个需求只计算一次覆盖率，避免同一行重复遍历验收标准。

### 验证与部署

- `pnpm verify`：typecheck + 20 文件 180 测试 + build + check-client 全绿。
- `pytest tests/python/test_files.py`：31 passed；`pytest tests/python/test_cli.py -q -k file_protocol`：2 passed，其中新增 3 MiB 文件经 CLI 上传并以 2 MiB + 1 MiB 分块读回。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：`package: 212 files, 10 Skills; 0 errors`；安装包 `lib/host.js`、`lib/client.js`、`lib/client.css`、`runtime/DEV_WORKBENCH/files.py` 与源码构建 SHA256 一致。
- 部署：停旧实例（PID 40700 + cmd 34236）→ remove/add → 3094 重启（新实例 PID 27744）；无 token `GET /` 401、token 303、带会话 `GET /` 200 且启动清单包含 `dsh-dev-workbench/client.js`。
- 浏览器实测 3 MiB `twb-chunk-test.txt`：上传只发 2 次 `uploadFileChunk`（2 MiB + 1 MiB）；预览只发 1 次 `readFile`（length 262144，页面显示「仅预览前 256.0 KiB」）；下载发 2 次 `readFile`（offset 0/2097152，length 2097152），落盘 3,145,728 字节且内容全部为 `A`；测试后已通过页面删除并确认磁盘清理。

### 未验证

- 弹层错误边界的真实异常注入与视觉走查未执行；仅完成类型检查、服务端渲染测试与构建验证。

## 2026-10-26 轮询与资料列表优化（第三批）

### 任务轮询

- 空闲任务轮询由每 4 秒改为每 8 秒，运行中仍为 1.2 秒；页面隐藏时暂停轮询，恢复可见立即刷新。
- Host 连续返回相同任务快照时不再构造新状态，避免整页每 4 秒无意义重渲染；新增回归覆盖同一任务多次轮询不触发订阅者。

### 资料列表

- 上传完成和删除成功后直接采用服务端返回的 `FileView` 更新本地列表与选择状态，不再额外调用一次文件列表；大文件较多时少一次全量 SHA256 扫描。
- 上传过程中若部分文件已成功、后续失败，仍走重新读取列表的兜底路径，保持与磁盘一致。

### 验证

- `pnpm verify` 全绿：typecheck + 20 文件 181 测试 + build + check-client；新增 1 条轮询去重回归。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：`package: 212 files, 10 Skills; 0 errors`；安装包 `lib/host.js`、`lib/client.js`、`lib/client.css`、`runtime/DEV_WORKBENCH/files.py` 与源码构建 SHA256 一致。
- 部署：停旧实例（PID 27744 + cmd 30540）→ remove/add → 3094 重启（新实例 PID 62172，父进程 27824）；无 token `GET /` 401、token 303、带会话 `GET /` 200。
- 浏览器实测：空闲 20 秒内 `task` 轮询间隔均为 8.0 秒；`/files` 请求只有进入文件管理时的一次列表读取，上传与删除成功后都不再追加列表请求，页面分别正确显示 1 个文件和 0 个文件。

### 未验证

- 页面隐藏时暂停轮询依赖 `document.visibilityState`，未在浏览器中模拟隐藏/恢复；仅完成代码审查、单元回归与构建验证。

## 2026-10-26 资料版本校验优化（第四批）

### 版本派生

- 资料 `revision` 改为由文件设备、inode、大小、纳秒修改时间和创建时间派生；列表、读取和删除不再为每个文件读取并哈希全量内容。上传完整性仍由分块写入后的完整 SHA256 校验。
- 读取前后同时核对设备、inode、大小与时间戳，外部改写或同尺寸覆盖会触发 `revision` 冲突，提示刷新后重试。
- 20 MiB 资料连续分块下载不再每块重读整个文件；列表在文件较多或较大时也不再产生全量内容读取。

### 验证

- `pytest tests/python/test_files.py -q`：32 passed，新增同尺寸外部改写仍产生版本冲突的回归。
- `pytest tests/python/test_cli.py -q -k file_protocol`：2 passed，覆盖 3 MiB 文件经 CLI 分块上传与读回。
- `pnpm verify` 全绿：typecheck + 20 文件 181 测试 + build + check-client；`pnpm pack:plugin` + `node tools/check-package.mjs`：`package: 212 files, 10 Skills; 0 errors`。
- 部署：停旧实例（PID 62172 + cmd 27824）→ remove/add → 3094 重启（新实例 PID 57628，父进程 49840）；无 token `GET /` 401、token 303、带会话 `GET /` 200；安装包 `lib/host.js`、`lib/client.js`、`lib/client.css`、`runtime/DEV_WORKBENCH/files.py` 与源码 SHA256 一致。
- 浏览器实测 20 MiB 资料：上传为 10 个 2 MiB 分块，列表请求保持 1 次；预览只发 1 次 `readFile`，返回前 256 KiB。外部同尺寸改写并调整 mtime 后，预览返回 `File revision conflict; refresh before reading` 并在页面显示错误；刷新列表后删除成功，手动刷新新增 1 次列表请求，`documents/uploads` 已清空。

## 2026-10-26 工作领域导航重构与新页面（第五批）

### 导航结构

- 侧栏由 8 个平级页面收敛为 5 个工作领域入口：项目管理（项目概览 / 产品文档 / 需求列表 / 文件管理）、测试管理（测试分析 / 测试用例 / 接口与场景 / 测试执行 / 缺陷管理）、研发管理（技术方案 / 开发任务 / 代码变更与 Review）、Agent 执行记录、项目配置。DSH `sidebar.panellist` 只提供平级图标项，分组改由内容区顶部子导航承载（`role="tablist"`，`aria-label` 为「域名 + 工作区」）。
- `main` key 改为 `dev-workbench-project`、`dev-workbench-testing`、`dev-workbench-dev`、`dev-workbench-agents`、`dev-workbench-config`；9 个旧 key 保留为别名（`legacyPanels` / `legacyTarget`），历史链接与已保存的面板选择继续可解析，`dev-workbench-environments` 落到测试分析并同时打开环境抽屉。
- 「问题反馈」改为需求列表页内的视图切换（`ledgerView`）；「历史运行」与「报告证据」并入测试执行页下半区；环境选择只出现在测试分析、测试用例、接口与场景、测试执行四个子页。
- 子页选择按项目记忆（`store.sections`），切换项目时恢复各自上次的子页、台账视图与自动化页签。

### 新增能力

- 产品文档：新增只读 CLI `documents` / `document` 与 `@Remote('documents')` / `@Remote('document')`。根集合与功能设计扫描保持一致（`project/docs` + 模块 `docs` 声明 + `assets.designs` 覆盖），跳过符号链接、`.git`、`node_modules` 与缓存目录；单篇上限 512 KiB（超出标 `truncated`），单项目上限 500 篇；标题取 frontmatter `title`、否则首个一级标题、否则文件名。前端 `markdown.tsx` 自写轻量渲染（标题降两级且与页面标题去重、列表、管道表格、代码块、行内代码、加粗、链接），不引入 Markdown 依赖、不渲染 HTML。
- 测试分析：消费既有 `check` / `audit` 结果与 `assets.summary`，把静态检查、显式探活、需求追踪审计与覆盖缺口集中到一页，并可从指标跳到对应子页。
- 开发任务：只读派生视图，聚合已采纳/实施中的方案、版本测试计划与已完成的提交影响分析，勾选后交给 `requirement-engineer` 拆解；不新建台账、不引入第二套状态机。
- Agent 执行记录：主区为工作台任务账（新增 `TaskManager.list(limit=100)` 与 `@Remote('tasks')`，按 `workspaceRoot` 过滤、`createdAt` 倒序、上限 500），辅区为宿主最近会话（按 `cwd` 过滤当前工作区、`updatedAt` 倒序取前 20），并明确标注宿主会话列表不含 Agent Preset 与工作台来源标记。
- 项目配置：由抽屉改为整页，保留 `DEV_WORKSPACE.yaml` 的 revision 校验、默认项目与默认项目目录编辑、迁移指引，并列出已登记项目与环境清单。

### 验证与部署

- `pnpm verify` 全绿：typecheck + 24 文件 216 测试 + build + check-client。
- `python -m pytest tests/python -q`（带 `PYTHONUTF8=1`）：419 passed / 1 skipped。未设 UTF-8 时 `test_lint_requirements.py` 的 3 条会因为子进程输出按本地代码页解码而失败，属运行环境问题，不是代码缺陷。
- 新增回归：`navigation.test.ts`（域/子页/旧 key 别名/环境边界）、`documents.test.ts`（Markdown 渲染 + 产品文档页）、`devTasks.test.ts`（拆解载荷）、`agentRecords.test.ts`（任务账 + 宿主会话过滤）、`tasks.test.ts`（`list` 排序与上限）、`projections.test.ts`（三条新工具描述）、`tests/python/test_documents.py`（读取边界与截断）。
- 交付包：`pnpm pack:plugin` + `node tools/check-package.mjs` → `package: 227 files, 10 Skills; 0 errors`；`node tools/check-content.mjs` → `content: 28 documents, 43 relative links, 4 JS files; 0 errors`。
- 部署（启新停旧，共六轮）：每轮 `pnpm pack:plugin` → `node tools/check-package.mjs` → 停旧实例（含 cmd.exe 父进程）→ `dsh plugin --profile test remove/add dsh-dev-workbench` → 3094 重启；每轮均核对无 token `GET /` 401、带 token 303、随后带会话 `GET /` 200 且启动清单含 `dsh-dev-workbench/client.js`，并比对安装包 `lib/host.js`、`lib/client.js`、`lib/client.css` 与源码构建的 SHA256。最终实例 PID 45364；`host.js` 319597A1BF075E5D861CFC1F5175A1C3A1F5F0843C93E4D9681794FE6A63D61C、`client.js` 4F55AB9FF76EC1726A3DBEDA32BEBE128EE426C9CBCD1D940C11274D329ECB94、`client.css` 0174E617F67140AD745141E5E66353C7C735EB30A0822AB39DD033886C6A1000（后两轮只改 `styles.css`，`host.js` 始终未变）。
- 服务端实跑：对活动工作区 `F:\AgentWork\dsh-test\workspace` 的 `dev-workbench` 项目执行 `documents`，返回 1 个根（`docs/功能模块`）与 7 篇文档（README、01-网关、02-项目管理及其子目录 README，标题取自 frontmatter），`document` 读取其中一篇返回 7462 字节正文且 `truncated: false`；浏览器实际加载的 `dsh-dev-workbench/client.js` 已包含 `twb-domain-tabs`、`twb-doc-layout`、`sectionDefinition`、`legacyTarget`、`devTask`、`markdownBlocks` 等新标识。

### 浏览器走查与走查中修掉的缺陷

- 走查方式：`chrome --headless=new --screenshot` 在 DSH 沙箱下仍不可用（命名管道被拒绝访问），改用 `--remote-debugging-port=9333` + CDP WebSocket：先点侧栏域入口让工作台 main 面板渲染，再逐个子页截图并采集指标（`Emulation.setDeviceMetricsOverride`、`Page.captureScreenshot`、`Runtime.evaluate`）。
- 覆盖 14 个子页（项目管理 4 + 测试管理 5 + 研发管理 3 + Agent 执行记录 + 项目配置）与 1440 / 880 / 540 三档宽度：全部页面 `pageOverflowX: 0`、`tabRows: 1`、每页只有一个「当前项目」选择器（`projectSelects: 1`）、控制台无 error / warning；环境选择只出现在测试分析、测试用例、接口与场景、测试执行；有子导航的 12 页 navHeight 56，单页域不再渲染导航条（navHeight 为 null，卡片顶到 header 下）；三档宽度 navHeight 分别 56 / 144 / 144，子导航始终单行。
- 走查发现并修复 4 处真实缺陷：
  1. 头部与顶部导航各渲染了一个「当前项目」下拉（重复选择器）→ 删除 header 里的那一个，项目切换只保留在内容区顶部导航。
  2. 新页面用到的 `.twb-metrics`、`.twb-object-list`、`.twb-object-summary`、`.twb-doc-head`、`.twb-doc-item-active`、`.twb-environment-select` 六个类名在 `styles.css` 中缺失，导致测试分析指标不成网格、开发任务勾选行没有布局 → 补齐样式并加容器查询（指标 3 列，1100px 退 2 列，600px 退 1 列）。
  3. Agent 执行记录与项目配置是单页域，仍渲染了一条空导航框 → 新增 `showNavigation` 判定，无任何导航项时整条 `nav` 不渲染。
  4. 域子页「需求列表」与需求台账视图页签「需求列表」重名 → 页内页签改为「需求台账」，与子页名区分。
- 产品文档的 Markdown 表格原本被当作段落输出（`| a | b |` 原样显示）。项目文档里表格是常态（`workspace/dev-workbench/docs` 下共 225 行表格），因此给 `markdown.tsx` 补了管道表格解析与 `.twb-markdown-table` 样式，并对正文首个标题做了去重（`dedupeTitle`），实测 `docs/功能模块/README.md` 表格线框正常、标题不再重复。
- 第二轮更细的走查（先点侧栏域入口，再逐个交互）又修掉两处排版缺陷：
  1. 表格单元格里的英文单词被拦腰断行（`active` 显示成 `activ e`）：`.twb-markdown` 的 `overflow-wrap: anywhere` 继承到 `td`，长 ID 挤窄列宽后允许在任意字符断开 → 给 `.twb-markdown-table th, td` 单独设 `overflow-wrap: break-word`（短词不断，超长串仍可断）。
  2. 产品文档左目录的长路径溢出左栏被硬裁：目录条目是 `<button>`，`.twb button` 的 `inline-flex` + `white-space: nowrap` 压过了单类选择器 `.twb-doc-item`。改用两级选择器 `.twb-doc-tree .twb-doc-item` 覆盖回 `display: block` 并允许折行，路径与模块标题用 `overflow-wrap: anywhere`。实测 7 个目录条目 `overflowItems: []`、`overflowSmall: 0`、`tableOverflowX: 0`、`pageOverflowX: 0`，DOM 计算样式为 `display: block / white-space: normal`。
- 修复后按最终部署再跑一遍全量复验（14 个子页 + 三档宽度，同一 CDP 会话）：14 页全部 `projectSelects: 1`、`overflowX: 0`，有子导航的 12 页 `navH: 56`，环境选择仅出现在测试分析/测试用例/接口与场景/测试执行，Agent 执行记录与项目配置 `navH: null`；产品文档正文在三档宽度下 `overflowItems: 0`、`overflowSmall: 0`、`brokenShortWords: []`、`cells: 62`，控制台 0 条 error/warning。540 宽下表格容器 `tableOverflowX: 305` 属预期（`.twb-markdown-table` 自身横向滚动），页面级 `pageOverflowX` 仍为 0。

### 交互覆盖与未验证项

- 交互走查已覆盖：产品文档目录读取与搜索过滤（输入「网关」由 7 篇筛到 1 篇）、打开文档后的表格/代码渲染、需求列表模块树筛选与分页、需求台账/问题反馈页签切换、测试用例三页签、测试执行默认套件与优先级、环境管理抽屉、以及「准备 Agent 任务」抽屉的草稿内容与关闭。
- 仍未在浏览器中实证：「交给 Agent」类按钮的**实际派发与落库**（抽屉只验证到草稿生成与关闭）、任务账「停止」按钮（当前任务账为空）、旧 key 深链（`?panel=dev-workbench-environments` 等）的真实点击跳转——这三项由 vitest、宿主投影测试与 CLI 实跑覆盖。
- 视觉走查基于 Chrome headless + CDP 单视口截图，未做真实设备的触屏 / 缩放字体验证；Safari 与 Firefox 未验证。

## 2026-10-27 顶部导航点击体验优化（P0 + P1）

### 起因与实测证据

- 用户反馈「项目管理的顶部导航栏点击逻辑感觉不是很好」。用 CDP（`--remote-debugging-port=9333` + WebSocket，`Runtime.evaluate`/`Page.captureScreenshot`）在 1440 宽的真实实例上逐页点击取证，得到四条硬证据：
  1. 测试管理 5 个子页页签起点并非固定：有「当前环境」选择器时 x = 728/812/896/993/1077，切到「缺陷管理」（无环境选择器）后整体左移 184px 变成 544/628/712/809/893，切回「测试用例」又右移 184px——页签随上下文控件显隐整排漂移。
  2. 进入「需求列表」后顶部出现第二组页签（需求台账 / 问题反馈），此时同时有两项 `aria-selected="true"`；切到「问题反馈」时页面 h1 与说明仍是「需求列表」，与正文内容不一致。
  3. 项目下拉把「新建项目 / 接入已有项目 / 移除当前项目」三条命令混进 `<select>` 的 optgroup，选完命令要回弹到当前项目再弹对话框，语义混杂。
  4. 页面 h1 右侧的「项目配置」与侧栏第 5 项指向同一目标，重复入口。

### 改动

- 导航重排（`Workbench.tsx`）：顶部导航只剩「域内子导航」一组页签，固定左对齐；项目选择、环境选择与「环境管理」收进右侧 `.twb-nav-context`（`margin-left:auto`）。页签起点不再受上下文控件显隐影响。再次点击当前已选页签时 `pageScroll` 回到顶部而不是重复 `setSection`。
- 「问题反馈」提升为项目管理域的第 4 个子页（`navigation.ts` 的 `SectionId` 增加 `feedback`，域内顺序为 项目概览 / 产品文档 / 需求列表 / 问题反馈 / 文件管理）。随之删除 `store.ts` 的 `ledgerView` 与 `setLedgerView`（页内第二层视图切换不再需要），`projectTabs` 只记忆 `sections` 与 `automationTab`；h1 与说明始终来自当前子页定义。
- 项目下拉只做切换（`Projects.tsx`）：`<select aria-label="当前项目">` 里不再有 optgroup 与 `#create`/`#register`/`#remove` 伪选项。新建 / 接入 / 移除收进相邻的菜单按钮（`aria-label="项目管理"` + `aria-haspopup="menu"`），面板 `role="menu"`、`aria-label="项目管理操作"`、三个 `role="menuitem"`，外部 `mousedown` 与 `Escape` 关闭。面板常驻 DOM 用 `hidden` 收敛，静态渲染也可断言菜单项。
- 删除内容区重复的「项目配置」入口：该入口只由侧栏第 5 项承担。
- 项目概览指标（`ui.tsx` 的 `Metric` 增加 `disabled`）：钻取依赖单个项目，`Dashboard` 在 `selected.length !== 1` 时改为禁用态（`.twb-metric-disabled` + `aria-disabled`）并显示 `role="status"` 提示，不再静默无反应。
- 样式（`styles.css`）：新增 `.twb-nav-context`、`.twb-project-menu`、`.twb-project-menu-panel`（含 `[hidden]` 与菜单项样式）、`.twb-metric-disabled`；删除已无引用的三条 `.twb-nav-tabs` 规则；`@container workbench (max-width:800px)` 内改为页签整行、上下文整行、`nav-end` 靠右。

### 验证

- `pnpm verify` 全绿：typecheck + 24 文件 219 测试 + build + check-client。
- 新增/改写回归：`navigation.test.ts`（域内 15 个子页、`feedback` 子页定义与环境边界）、`modules.test.ts`（项目域按「页签在前、上下文在后」的顺序断言；新增「页签横坐标不随环境选择器显隐变化」；把「页内台账视图切换」改写为「问题反馈是独立子页、带自己的 h1、导航只有一组 tablist」；新增概览指标多选禁用提示）、`projects.test.ts`（下拉不含命令、菜单项存在）、`store.test.ts`（去掉 `ledgerView` 断言）。
- 规格同步：`docs/modules/workbench.md` 的五域表、顶部导航段、问题反馈段、项目切换段、模块职责表与能力矩阵均按新结构改写。

### 部署与浏览器复核

- 启新停旧第七轮：`pnpm pack:plugin` + `node tools/check-package.mjs`（227 files / 10 Skills / 0 errors）→ 停旧实例 PID 45364 → `dsh plugin --profile test remove/add` → 3094 重启，新实例 PID 32776。无 token `GET /` 401、带 token 303、带会话 200（38925 字节，含 `dsh-dev-workbench/client.js`）。SHA256 与源码构建一致：`host.js` **319597A1BF075E5D861CFC1F5175A1C3A1F5F0843C93E4D9681794FE6A63D61C**（未变）、`client.js` **E1BEBE1F77F707ED236E50F1178B7046C8C5A88DF4A37BA5B070CA579C4FB6B5**、`client.css` **2D57062CEBCDA732835A8EBE9377ECE3303CDBFD5B131DF2EC02CEB70C7A1C7A**。
- CDP 实测（1440×1000，逐页点击）：
  - 页签不再漂移：测试管理 5 个页签在 测试分析 / 测试用例 / 接口与场景 / 测试执行 / 缺陷管理 四页起点完全相同（x = 309/393/477/574/658），只有 `.twb-nav-context` 左边界随环境选择器变化（有环境 799、无环境 975）。项目域 5 个页签 x = 309/393/477/561/645。
  - 所有域 `nav` 内只有一组 `role="tablist"`；研发管理 3 个页签。
  - 项目域页签为 项目概览 / 产品文档 / 需求列表 / 问题反馈 / 文件管理；内容区不再有「项目配置」按钮（`hasConfigButton: false`）。
  - `select[aria-label="当前项目"]` 的选项只剩两个项目，命令项消失。
  - 菜单：点击 `aria-expanded` 由 false 变 true、面板 `hidden` 由 true 变 false 且三项菜单项可见（面板 180×125，右边界 1406 < 1440，无溢出）；点「新建项目」弹出 `role="dialog" aria-label="新建项目"` 且菜单收起；`Escape` 与面板外 `mousedown` 都能关闭。
  - 已选页签再点一次回到顶部：需求列表滚到 483（最大值）后点击当前页签，`scrollTop` 归 0 且页签保持选中。
  - 问题反馈页 h1 = 「问题反馈」、说明 = 「登记使用中的问题与痛点，转成需求或方案变更。」，导航内 `tablist` 数量为 1、选中项只有「问题反馈」；文件管理页 h1 与说明同样跟随子页定义。
  - 概览页指标禁用态 7 个（工作区两个项目都勾选），并显示「只勾选一个项目即可点击指标」提示。
  - 单页域（Agent 执行记录、项目配置）不渲染导航条；三档宽度 880 / 540 下页签仍单行、上下文整行靠左、`overflowX: 0`，控制台 0 条 error / warning。

### 未验证

- 键盘方向键在页签间移动（roving tabindex 与 `aria-controls`/`role="tabpanel"` 关联）仍是已知遗留：本轮 P2 未做，页签当前全部 `tabIndex=0`，用 Tab 逐个穿越。
- 环境管理抽屉的 `[role="dialog"]` 仍缺 `aria-label`（历史遗留）。

## 2026-10-27 项目管理改为单项目工作台（需求文档 02）

### 起因与开发前核对

- 需求文档 02《项目管理（单项目工作台）》V1.0：多项目汇总职责移交「工作驾驶舱」后，「项目管理 · 项目概览」改为单项目工作台——只展示当前项目的头部、指标、风险与资产入口，删除多项目明细表与「已选 N 个项目」「全部选择」这类范围交互。
- 按需求第 10 节 6 条开发前检查清单先核对现状，未直接改数据模型。核对结果（差异即实施边界）：
  1. 项目选择器与域内导航可复用：`Projects.tsx` 的 `select[aria-label="当前项目"]` + `store.selectProject` + `navigation.ts` 域/子页模型足够，不新增路由。
  2. 指标口径已有等价来源：单项目 `asset_view` 的 `summary` 17 键与旧 overview 的 `AssetSummary` 同源同口径，因此概览改用 `state.assets.summary`，不再请求 `overview`。
  3. 项目内部页面都已携带 `state.filters.projectId`，切换与下钻天然保留项目上下文。
  4. 测试管理、研发管理各页读 `state.filters.projectId`；Agent 执行记录域是跨项目汇总，没有项目选择器（需求 3.2「进入时携带当前项目筛选条件」对该域不成立）。
  5. 现有「项目配置」是**工作区级**配置（默认项目、默认项目目录、环境管理），项目清单里没有名称/描述/仓库地址/工作目录这些项目级字段的编辑能力。
  6. 项目没有生命周期/归档字段：`DEV_WORKSPACE.yaml` 只有 `path`/`enabled`，`TEST_PROJECT.yaml` 的 `project` 段只有 `id`/`name`/`prefix`。

### 留痕

- 需求 `DEV_WORKBENCH-PM-008`「项目概览改为单项目工作台并移除多项目汇总」（status: draft，8 条 `-AC-001..008`）+ 方案 `PROP-20261027-002`（kind iterate，status draft，linked_requirement_ids 指向 PM-008）落盘到 `workspace/dev-workbench/docs/功能模块/requirements.yaml` 与 `proposals.yaml`；`02-项目管理/README.md` 补八段正文与评审表，模块索引计数同步，新增 `02-项目管理/功能用例.csv` 8 条 UI 用例。
- 自检：`tools/lint-requirements.py` → 19 requirements / 60 ACs / 7 modules，0 FAIL，2 WARN（GATEWAY-001/003 历史高风险 AC 不足 2 条，未掩盖）；`cli.py audit` → status PASS、errors 为空，覆盖率分母仍只含 4 条 active 需求（draft 与方案不进分母）。

### 改动

- `Dashboard.tsx` 整体重写为单项目工作台（126 行）：
  - 项目头部：项目名称、`项目 ID`、状态、工作目录、`切换项目`（聚焦顶部下拉，不渲染第二个选择器）、`项目配置`（内容区唯一入口，跳「项目配置」域）。
  - 关键指标 7 项取自 `state.assets.summary`：功能用例、待评审功能用例、接口 API、接口 CASE、接口场景、测试计划、缺陷数（note 带未关闭数）。
  - 风险与待处理：高风险需求未覆盖、未关闭缺陷、待评审功能用例、未关闭问题反馈、未关闭技术方案，每条跳对应页并带上筛选。
  - 项目资产入口：产品文档（文档列表条数）、需求列表（需求数与 AC 覆盖）、文件管理（不预统计，显示「暂不可用」并说明原因）。
  - 删除：「已选 N」、`全部` 按钮、项目复选框（`.twb-project-picker`）、「项目明细」表格、被忽略项目提示。
- 数据规则：快照 `projectId` 与当前项目不一致时一律按「暂不可用」处理，切换期间不把上个项目的数字挂到当前项目；指标只有在数据来源可信时才渲染为可点击按钮（无 `onClick` 时 `Metric` 退化为 `div`，不伪装成按钮）；`assets.errors` 非空时整块指标不显示任何数字，只显示错误明细与「重试读取」；需求台账真实为 0 时给「尚无需求，可前往需求列表创建或导入」引导而非数字 0。
- `store.ts`：`selectProject` 失败时回滚到原项目的项目信息、资产快照与筛选并提示重试（需求 4.1）。
- 测试与规格：`tests/client/modules.test.ts` 的多项目概览用例改写为单项目语义（无多项目控件、未知 vs 真实 0、错误态 + 重试、切换期旧快照不串项目、空需求引导、指标不可点击文本），`docs/modules/workbench.md` 的域表、导航段、项目切换段、模块职责表与能力矩阵按单项目口径改写。

### 验证

- `pnpm verify` 全绿：typecheck + 24 文件 229 测试 + build + `check-client`（ModuleLoader 激活与样式清理通过）。
- `PYTHONUTF8=1 python -m pytest tests/python -q` → 427 passed, 1 skipped, 9 warnings（耗时 280.87s）。
- `node tools/check-content.mjs` → 28 documents / 43 relative links / 23 JS files，0 errors。

### 部署与浏览器复核

- 启新停旧第八轮：`pnpm pack:plugin` → `artifacts/dsh-dev-workbench.tgz`（627664 B），`node tools/check-package.mjs` → 230 files / 10 Skills / 0 errors；停旧实例 PID 32428 → `dsh plugin --profile test remove/add` → 新实例 PID 51584（日志 `artifacts/workbench-3094-20261027-122454.log`）。无 token `GET /` → 401，带 token → 303，带会话 → 200（38925 字节，含 `dsh-dev-workbench/client.js`）。安装后 SHA256 与源码构建逐一相等：`host.js` **43FA472A34F4A842DBF8137C49D67C34346EFABDDB46D2AA54B165BC6A893A3A**、`client.js` **1C519F25B7900421140A2505671E15956974EBEFB34D4598B2E6115132CA5661**、`client.css` **FC66CFB6E487ECF4DB14CE1BB00D2D4567C282C1CE28B454CBEE4DC36968BEC5**。
- CDP 实测（1440×1000，0 条 console error）：
  - AC-001：进入项目管理后 h1 与区块均为「项目概览」，头部含项目名称、`项目 dev-workbench`、状态、切换入口、项目配置、工作目录；`.twb-project-picker` 不存在，正文无「已选 」「项目明细」「全部」。
  - AC-002/AC-003：指标为 功能用例 14、待评审 14、接口 API 0、CASE 0、场景 0、测试计划 0、缺陷数 0（均有可信来源，渲染为按钮）；文件管理显示「暂不可用」且不可点击；点「功能用例」→ 测试用例页，顶部「当前项目」仍为 dev-workbench。
  - AC-005：切到 xj-oams，250ms 时出现 `role="status"`「正在读取当前项目资产…」且不残留旧项目数字；稳定后指标为 0/0/1/2/1/0/2，资产区 产品文档 0、需求列表 1（AC 覆盖 0/5）、文件管理 暂不可用。
  - AC-007：内容区「项目配置」按钮数 1，点击进入项目配置页（工作区默认项 / 已登记项目 (2) / 环境管理 (1)）；整页计数为 2 只因侧栏同名域入口。
  - AC-008：驾驶舱点「进入项目」→ 项目概览 h1、`当前项目` = dev-workbench、概览区块存在。
- 一处一次性探测：点击面板与子页后 `location.hash` 恒为空、`history.length` 不变，`history.back()` 直接离开工作台回到宿主会话页 —— 宿主 SPA 不把面板选择写入 URL。

### 未验证 / 与需求的差异

- 项目状态与归档：需求 4.1/7 要求区分正常与归档并按规则限制写操作，但项目清单没有任何生命周期字段，**本期不伪造**：头部固定显示「状态 · 暂不可用」并注明「项目清单未提供生命周期或归档字段」，未实现归档只读。
- 项目配置层级：需求 4.4 要求只管理项目级配置（名称、描述、仓库地址、工作目录），现有「项目配置」仍是工作区级（默认项目、默认项目目录、环境管理），项目清单里也没有这些字段的写入路径。本期只做到「入口唯一、不与系统/用户设置混淆、不新增系统级设置」，项目级字段编辑留待后续需求。
- 浏览器前进/后退：需求 4.2 的「浏览器前进/后退后状态一致」在插件层无法实现——宿主 SPA 不把面板/子页选择写入 URL，后退会离开工作台；域内导航与项目上下文（需求 4.2 其余两条）已满足。
- Agent 执行记录域仍是跨项目汇总，不挂项目选择器；需求 3.2 的「进入专业模块携带当前项目筛选」对测试管理、研发管理成立，对该域不成立。
- AC-002/004/006（未知口径、读取失败、空需求台账）只有渲染层回归覆盖，未在真实实例构造故障复现：不伪造数据的前提下无法让真实资产读取失败或让可选口径缺省。
- 后端 `overview` 操作与 Agent 工具 `dsh_dev_get_overview` 按兼容保留，页面不再请求；多项目汇总的长期唯一入口是 `cockpit`。


## 2026-10-27 工作驾驶舱（跨项目只读汇总入口）

### 起因与实测证据

- 落实用户需求《需求文档 01：工作驾驶舱》V1.0：工作台缺少统一跨项目总览入口。新增左侧一级导航「工作驾驶舱」，集中汇总用户有权限访问的全部已登记项目、跨项目待处理事项与 Agent 执行情况，帮助判断整体是否正常、哪些项目需要关注、下一步进哪里。
- 实现前核对了 10 条验收标准依赖的数据源，确认两处「无真实来源」并在页面上显式标注为未知而不是补 0：`TEST_PROJECT.yaml` 没有生命周期/归档字段（项目状态、活跃项目数），缺陷台账没有时间字段（更新时间显示「来源未提供时间」）。

### 改动

- **后端聚合（Python）**
  - 新增 `packages/dev-workbench/runtime/DEV_WORKBENCH/cockpit.py`：`cockpit(workspace: Path)` 以 `workspace_projects` 为权限与范围口径（跳过 `enabled: false`），逐项目复用 `asset_view` 投影，输出 `generatedAt / projectIds / ignoredProjectIds / projects / todos / summary / errors / warnings`。
  - 待办只汇总已有台账条目，不新建业务模型：问题反馈（`open`、`analyzing`）、方案（非 `implemented`/`rejected`）、缺陷（非 `closed`/`已关闭`）、未评审功能用例按项目聚合为一条。每行带 `projectId`、`projectName`、`source`、`sourceLabel` 与目标 `section`。
  - 未知语义严格区分：17 项资产指标只要有一个项目读取失败或缺键就整体为 `null`（`_totals` 不用 `setdefault(metric, 0)`），`activeProjects` 恒为 `null`；读取失败的项目仍保留行，`summary=null`、`pending=null` 并在 `errors` 里给出原因。
  - 修改 `packages/dev-workbench/runtime/DEV_WORKBENCH/cli.py`：`operation` choices 增加 `cockpit`，dispatch 在 `overview` 之后、项目级 `resolve_project` 之前插入分支，保证它是工作区级只读操作。
  - 新增 `tests/python/test_cockpit.py`（8 项用例）。

- **Host 服务与共享类型**
  - `packages/dev-workbench/src/shared/api.ts` 追加 `CockpitProjectRow`、`CockpitTodoSource`、`CockpitTodo`、`CockpitSummary`（17 项指标均为 `number | null`）、`CockpitView`。
  - `packages/dev-workbench/src/host/index.ts` 新增 `@Remote('cockpit') async cockpit(signal: AbortSignal): Promise<CockpitView>`，走 `query('cockpit', [], signal, snapshot())` 只读通道。
  - `packages/dev-workbench/src/host/tools.ts` 新增 `dsh_dev_get_cockpit` 描述（Typert 生成 Remote 方法时缺描述会直接导致 Host 启动失败）。

- **前端页面与状态**
  - `packages/dev-workbench/src/client/navigation.ts`：`DomainId` 与 `SectionId` 增加 `cockpit`，作为首个域（key `dev-workbench-cockpit`）注册单页；新增 `isWorkspaceWide(section)` 供壳层判断「不绑定项目」。
  - `packages/dev-workbench/src/client/index.ts`：侧栏 `order` 改为 `sidebarOrder(id, index)`，驾驶舱用负权重排到平台内置「插件」「自动化任务」之前，其余工作台域仍在平台入口之后。
  - `packages/dev-workbench/src/client/store.ts`：状态增加 `cockpit?`，新增 `loadCockpit()`（按 workspaceRoot + generation 双重校验防串快照，失败保留旧数据只报错）；`refresh()` 无条件重读驾驶舱；`loadWorkspace` 换根与 `invalidateProjectAssets` 时失效该快照。
  - 新增 `packages/dev-workbench/src/client/modules/Cockpit.tsx`：全局概览 4 指标（项目总数 / 活跃项目数未知 / 待处理事项数 / 运行中 Agent 任务）、风险概览 4 指标、项目状态表（搜索 + 「进入项目」先 `selectProject` 再导航）、待处理事项表（来源模块 + 所属项目 + 状态 + 时间 + 「打开记录」深链）、Agent 执行概况（运行中/已完成/失败 + 最近 5 条任务）。未知统一渲染 `暂不可用` 并带 `title` 说明，真实 0 渲染数字。
  - `packages/dev-workbench/src/client/Workbench.tsx`：内容三元链在 `overview` 之前插入 `cockpit` 分支；工作区级页面隐藏子导航与「准备 Agent 任务」按钮。
  - `packages/dev-workbench/src/client/styles.css`：末尾追加 `.twb-cockpit` 系列样式（风险指标底色、项目/待办表、Agent 三列指标、搜索框宽度与容器查询断点），未改动既有类。

- **规格与台账**
  - `docs/modules/workbench.md`：六域结构（驾驶舱为第一域、无子导航）、新增「工作驾驶舱（2026-10-27）」整节（五区域职责 + 6 条数据规则）、共享服务 operation 清单加 `cockpit`、刷新段说明驾驶舱一并重读、能力矩阵 6 个入口、ignoredProjectIds 文案对齐。
  - 台账经工作台既有写入通道登记：`docs/功能模块/requirements.yaml` 新增模块「工作驾驶舱」与需求 `DEV_WORKBENCH-COCKPIT-001`（P0 / high / draft，10 条 AC 逐条对应需求文档 01 的验收标准）；`docs/功能模块/proposals.yaml` 新增方案 `PROP-20261027-001`（kind `new-module` / draft / linked_requirement_ids 指向该需求）。
  - 规格与代码改完后同步更新本文件。

### 验证

- `pnpm verify`（cwd `project/dev-workbench`，`PYTHONUTF8=1`）→ exit 0：typecheck + 24 个测试文件 **229 项测试**全部通过 + build + `check-client`（`client delivery: ModuleLoader activation and stylesheet cleanup passed`）。新增覆盖：
  - `tests/client/navigation.test.ts`：域顺序含驾驶舱、`isWorkspaceWide` 判定、未知 section 回退到驾驶舱。
  - `tests/client/modules.test.ts`：驾驶舱渲染（全局概览/风险/项目状态/待处理/Agent 概况文案）、未知与真实 0 的区分、项目读取失败时的可读提示、工作区级页面无项目切换器、四类待办来源到页面的映射（`defect → defects` 等）。
  - `tests/client/store.test.ts`：`refresh()` 只发一次驾驶舱请求、`loadWorkspace` 不触发驾驶舱读取。
  - `tests/python/test_cockpit.py`：聚合口径、未知不为 0、读取失败保留行、待办谓词。
- 修复一处真实 BUG（在线验收发现）：前端待办来源映射表键名误写成复数，后端 `source` 是单数 `defect`/`proposal`，导致点击缺陷与方案待办时报「暂不支持从驾驶舱打开来源为「缺陷管理」的事项」。改为与后端一致的单数键，并加回归测试锁住映射。

### 部署与浏览器复核

- 启新停旧：`pnpm pack:plugin` → `artifacts/dsh-dev-workbench.tgz`（627,664 字节）→ `node tools/check-package.mjs`（230 files / 10 Skills / 0 errors）→ 停旧实例 → `dsh plugin --profile test remove dsh-dev-workbench` → `add <tgz>` → 用 DeepSeek Harness 自带 `dsh` 以 `--profile test --port 3094 --no-open` 起新实例（监听 PID 51584，日志 `artifacts/workbench-3094-20261027-122454.log`）。
- HTTP 三判据：无 token `GET /` → **401**；带 token → **303** 且下发 `dsh-auth-…` Cookie；带 Cookie `GET /` → **200**、38,925 字节、HTML 含 `dsh-dev-workbench/client.js`。
- SHA256 一致（安装目录 `~/.dsh/profiles/test/node_modules/dsh-dev-workbench/lib` vs 源码 `packages/dev-workbench/lib`）：`host.js` **43FA472A34F4A842DBF8137C49D67C34346EFABDDB46D2AA54B165BC6A893A3A**、`client.js` **1C519F25B7900421140A2505671E15956974EBEFB34D4598B2E6115132CA5661**、`client.css` **FC66CFB6E487ECF4DB14CE1BB00D2D4567C282C1CE28B454CBEE4DC36968BEC5**；另确认构建后没有比 `lib/client.js` 更新的源文件。
- CDP 真实浏览器实测（headless Chrome + `--remote-debugging-port=9333`，1440×1000）：
  - 侧栏顺序 = 工作驾驶舱 / 插件 / 自动化任务 / 项目管理 / 测试管理 / 研发管理 / Agent 执行记录 / 项目配置 / 更多；点击后该项 `panelActive` + `aria-current=page`，h1 为「工作驾驶舱」。
  - 工作区级语义：页面无「当前项目」选择器、无「准备 Agent 任务」按钮；头部显示「数据更新 2026-10-27T… · 覆盖 2 个可访问项目」。
  - 真实零值 vs 未知：活跃项目数显示「暂不可用 · 项目清单暂无生命周期字段，未虚构统计」，项目状态列显示「暂不可用 · 项目清单未提供状态字段」，同时「打开的问题反馈 0」「运行中 Agent 任务 0」显示真实 0。
  - 项目搜索输入 `xj` 后项目表只剩 `xj-oams`；清空恢复 2 行。
  - 「进入项目」→ h1 变「项目概览」、`select[aria-label="当前项目"]` 的值为被点击项目 ID、页签选中「项目概览」；返回驾驶舱仍是 2 行全量汇总。
  - 待办深链三类全部通过：缺陷待办 → 「缺陷管理」+ 搜索框回填该缺陷 ID + 列表收敛到该条；方案待办 → 「技术方案」+ 搜索框回填该方案 ID + 列表显示该草稿；用例待办 → 「测试用例」+「功能设计」页签 + 默认待评审筛选。跳转过程中无 `role=alert` 报错。
  - 控制台除平台自身噪声（session 释放、locale subscriber 等）外无工作台错误。
- 截图：`artifacts/logs/cockpit-3094-verified.png`（1440×1000，最终侧栏顺序），另有 `cockpit-3094.png`（初版）、`cockpit-todo-defect.png` / `cockpit-todo-proposal.png` / `cockpit-todo-cases.png`（三类深链）。

### 未验证

- 「问题反馈」来源的待办深链只做了单元测试（当前工作区没有未关闭的反馈条目，无法在线点击验证）；其余三类来源已在线实测。
- 项目级「局部失败」在线场景未构造（需要一个能读取清单但资产投影抛错的项目），当前仅由 Python 与前端单测覆盖。
- 键盘可达性与更高/更低分辨率下的信息密度未逐项走查；截图基于 1440×1000 单视口。

## 2026-10-29 多项目根目录与 Agent 会话（仓库独立化）

### 变更范围

本工程从 dsh-base 脚手架仓库中独立为 `T-tang-tao/dsh-workbench` 独立仓库，仓库根为项目根目录，下分 `code/`（源码工程）与 `workspace/`（资产工作区）。同一批次完成插件的四处工作区改造。

### 一、相对工作区根

- `Config.workspaceRoot` 支持相对路径，默认值由空串改为 `project`，相对 Host 进程 cwd 解析；绝对路径仍受支持。
- 设置页与「项目配置」页回显解析后的绝对路径；工作区清单 `DEV_WORKSPACE.yaml` 缺失时，`workspace()` 返回 `configured: false`，提示信息带绝对路径。
- Python runtime 侧 `command.ts` 的执行 cwd 同步使用解析后的绝对路径。

### 二、项目根目录下发

- 工作区清单新增可选 `project.root`（相对清单目录，默认 `"."`，允许至多一层前导 `..`）。解析结果必须位于工作区根内；显式登记在工作区根之外的项目保留兼容，其项目根即资产目录本身。
- `ProjectView` 增加 `projectRoot`，CLI `project_row()` 与前端 `ProjectRow` 同步新增该字段。
- Agent prompt 增加「项目根目录：`<path>`」；`dispatchAgentTask` 以 `projectRoot`（缺省回落 `workspaceRoot`）创建 DSH workspace，**会话 cwd = 项目根目录**，Agent 同时可见 `code/` 与 `workspace/`；资产路径仍相对 `workspace/`。

### 三、新建项目骨架

- `create_project` 生成 `<项目>/code/`（空目录 + 说明）与 `<项目>/workspace/{TEST_PROJECT.yaml, docs/功能模块/*, testcases/, automation/, test_data/, reports/}`，清单写入 `project.root: ".."`。
- `projectsRoot` 缺省时回落到工作区清单的 `projectsRoot`，默认 `"."`，新项目落 `project/<项目>/`。
- 显式指定 `path` 时按单一资产目录处理，不强制 `{code,workspace}` 布局。

### 四、代码与资产分离

由既有 manifest 能力承担：`source.remote.url` 指向新仓库地址、`source.repo` 取 `code`（相对项目根），`assets.*` 路径不变（仍相对 `workspace/`）。命名空间与契约未改动。

### 五、验证

- `pnpm verify`（cwd `code/`）→ exit 0：typecheck + 24 个测试文件 **233 项测试**全部通过 + build + `check-client`（`client delivery: ModuleLoader activation and stylesheet cleanup passed`）。
- `python -m pytest tests/python -q`（cwd `code/`）→ **434 passed, 1 skipped**。
- `pnpm pack:plugin` → `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` → `package: 230 files, 10 Skills; 0 errors`。
- runtime CLI 自检（`--workspace F:\AgentWork\dsh-base\project --project dsh-workbench`）：`workspace` 返回 `workspaceRoot=F:\AgentWork\dsh-base\project`、`project.path=...\dsh-workbench\workspace`、`projectRoot=...\dsh-workbench`、`projectsRoot="."`；`assets`、`preview-project`、`audit` 均 exit 0，`audit` 返回 `"status": "PASS"`，errors/warnings 为空。
- 真实 Web 验收（3094 test Profile）见本文件后续记录。

## 2026-10-30 脚手架拆分收尾与真实安装验收

### 变更范围

本轮完成 dsh-base / dsh-workbench 两层仓库拆分的收尾，并补两处实现缺口。

### 一、默认工作区被配置覆盖

- `cordis.patch.yml` 里 `workspaceRoot: ''` 会覆盖配置 schema 的默认值 `project`，导致新装 Profile 的「项目配置」页显示「尚未配置测试资产工作区」。改为 `workspaceRoot: 'project'`，与 schema 默认值一致，相对路径仍由 Host 进程 cwd 解析。

### 二、新建项目清单写 `source.repo: code`

- `create_project` 生成 `<项目>/{code,workspace}` 骨架时，清单除 `project.root: ".."` 外一并写 `source.repo: code`，使「源码目录 = code/」在新建项目上直接成立（此前只对已登记项目成立）。
- 补单测断言 `manifest["source"]["repo"] == "code"`。

### 三、验证

- `pnpm verify`（cwd `code/`）→ exit 0：typecheck + 24 个测试文件 **233 项测试**全部通过 + build + `check-client`（`client delivery: ModuleLoader activation and stylesheet cleanup passed`）。
- `python -m pytest tests/python -q`（cwd `code/`）→ **434 passed, 1 skipped**。
  - 说明：未设 `PYTHONIOENCODING` 时，`tests/python/test_lint_requirements.py` 有 3 项失败（子进程中文 stdout 在 GBK 控制台下被解码成乱码，断言里的中文子串匹配不上）。该失败与本次改动无关——`git stash` 后同样复现；设 `PYTHONIOENCODING=utf-8` 后 5 项全部通过。
- `pnpm pack:plugin` → `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` → `package: 230 files, 10 Skills; 0 errors`。
- 插件重装核对：test Profile 已安装包与源码工程逐文件 SHA256 一致——`cordis.patch.yml` `3D0F2575…`、`runtime/dev_workbench/projects.py` `F960B07F…`、`lib/host.js` `505942EE…`、`lib/client.js` `57D295EF…`、`lib/client.css` `8DA1303A…`。
- runtime CLI 自检（`--workspace F:\AgentWork\dsh-base\project --project dsh-workbench`）：`workspace` 返回 `workspaceRoot=F:\AgentWork\dsh-base\project`、`projectRoot=F:\AgentWork\dsh-base\project\dsh-workbench`、`projectsRoot="."`；`assets` 退出 0；`preview-project`（`path=dsh-workbench/workspace`）退出 0，warnings 为空。

### 四、真实 Web 验收（3094 test Profile，cwd = `F:\AgentWork\dsh-base`）

- 「项目配置」页：资产工作区根（只读，绝对路径）= `F:\AgentWork\dsh-base\project`；已登记项目 `dsh-workbench`，项目根目录 = `F:\AgentWork\dsh-base\project\dsh-workbench`；默认项目目录 = `.`。
- 「新建空项目」（经 runtime CLI `create-project`，与 UI 同一 Python 代码路径）：生成 `project/<新项目>/{code/README.md, workspace/{TEST_PROJECT.yaml, docs/功能模块/*, testcases/{workflows,ui,perf}, automation/*, test_data/env-test.yaml, reports/}}`，清单写 `project.root: ".."` 并自动登记进 `DEV_WORKSPACE.yaml`。
- Agent 任务：「准备 Agent 任务」草稿 prompt 真实包含 `项目根目录：F:\AgentWork\dsh-base\project\dsh-workbench`；点「交给 Agent」后真实创建会话并投递 prompt，DSH workspace 记录（`storages/workspace.json` → `workspaces`，id `4ae3e707-200d-45d7-8721-1ad8862ba53d`）的 path = `F:\AgentWork\dsh-base\project\dsh-workbench`，即**会话 cwd = 项目根**，Agent 同时可见 `code/` 与 `workspace/`。
  - 该次会话最终因 DeepSeek 账号 **QUOTA 额度用尽**失败，属账号侧限制，与本次工作区改造无关。
## 2026-10-30 配置入口收敛到侧栏「项目配置」页

### 问题

插件此前向 DSH 全局设置注册 `settings.section`（「开发工作台」分区），把资产工作区根、Python 解释器、默认项目与默认项目目录、存量项目迁移分散在两个入口；且「默认项目目录」既能在 DSH 设置改、又能从「项目配置」页改，两个可编辑入口会互相覆盖。

### 变更

### 一、移除 DSH 全局设置分区

- 删除 `src/client/index.ts` 中的 `settings.section` 注册行与 `src/client/Settings.tsx`；插件不再出现在 DSH 全局设置页。
- 新增 `src/client/modules/ConnectionSettings.tsx`：导出 `WorkbenchConfig { workspaceRoot, pythonExecutable }` 与连接设置表单组件，只写宿主 `ConfigForm`，回显解析后的工作区绝对路径。`useSyncExternalStore` 补第三个参数 `getServerSnapshot`，避免 React 服务端渲染报 "Missing getServerSnapshot"。
- 删除无引用的死代码 `src/client/modules/WorkspaceConfig.tsx`、`src/client/modules/Environments.tsx`。
- `src/client/Workbench.tsx` 的渲染分支把 `activeSection === 'config'` 提到「工作区未配置」空状态**之前**：工作区没配好时「项目配置」页仍可打开并修路径，否则用户在界面里无法自救；其余子页保持空状态引导，空状态文案改为「请在侧栏「项目配置」中维护资产工作区目录与 Python 解释器。」。

### 二、配置归位到「项目配置」页

`src/client/modules/ProjectConfig.tsx` 重写为五张卡片：宿主连接设置 → 工作区默认项 → 存量项目迁移 → 已登记项目 → 环境管理。

- 工作区默认项写 `DEV_WORKSPACE.yaml`；空串是「清除」语义（传 `undefined` 会在 JSON 序列化时被丢掉，反而清除不了）。
- 存量项目迁移的目标取**已保存**的 `projectsRoot`，不用未落盘的输入去搬文件。

### 三、`projectsRoot` 唯一真相源归到清单

- 宿主插件 `Config` 与 schema 删除 `projectsRoot`（schema 行尾保持 `...volatile()})`）；`snapshot()` 与 `RuntimeConfig` 同步去掉该字段。
- `createProject` 不再向运行时注入 `projectsRoot`，新建项目落点由 `DEV_WORKSPACE.yaml` 决定；`ProjectCreateRequest.projectsRoot` 仅保留为单次调用的显式覆盖。
- `src/client/navigation.ts` 更新 config 域与 section 的描述文案。

### 四、验证

- `pnpm verify`（cwd `code/`）→ exit 0：typecheck + 24 个测试文件 **235 项测试**全部通过 + build + `check-client`（`client delivery: ModuleLoader activation and stylesheet cleanup passed`）。
  - 新增 2 项测试：config 域断言「宿主连接设置 / 资产工作区 / Python 解释器 / 存量项目迁移」存在且不含「DSH 设置」；回归守卫读 `src/client/index.ts` 断言不含 `settings.section`；host 侧新增断言 `create-project` payload 不含 `projectsRoot`。
- `python -m pytest tests/python -q`（cwd `code/`）→ **434 passed, 1 skipped**，与基线一致。
- `pnpm pack:plugin` → `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` → `package: 232 files, 10 Skills; 0 errors`。
- dsh-base 侧 `pnpm verify` → exit 0；`pnpm prechange` → `96 documents, 490 relative links, 6 JS files, 5 contracts, 77 temp paths; 0 errors`。dsh-base 本轮无代码改动（`project/` 已整体 gitignore）。

### 五、真实 Web 验收（3094 test Profile，cwd = `F:\AgentWork\dsh-base`）

- 插件重装核对：test Profile 已安装包与源码工程逐文件 SHA256 一致——`lib/client.js` `72ED20B693C8`、`lib/host.js` `0EE22E931F59`、`lib/client.css` `1F8409FE6A2D`、`cordis.patch.yml` `3D0F25754FC0`；已安装 `lib/client.js` 内检索 `settings.section` 命中 0 次。
- **DSH 全局设置页已无「开发工作台」分区**：设置弹窗的「账号与余额 / 通用设置 / 模型 / 内置插件 / Agent 预设」逐页检查，正文均不含「开发工作台」；侧栏「插件」页正文也不含「资产工作区」「Python 解释器」标签。
- **侧栏「项目配置」页承载全部配置**：宿主连接设置（资产工作区 = `project`，回显解析为 `F:\AgentWork\dsh-base\project`；Python 解释器 = `python`）、工作区默认项（默认项目、默认项目目录 = `.`，修订 `b8046d6bb6a0`）、存量项目迁移、已登记项目 (`dsh-workbench`，项目根 `F:\AgentWork\dsh-base\project\dsh-workbench`)、环境管理 (`selftest`) 均可见。
- **保存往返**：把 Python 解释器改成 `python.exe` 并保存 → 宿主配置落盘到 test Profile 的 `cordis.patch.yml`（`pythonExecutable: python.exe`），页面状态回到「已与宿主配置同步」；改回 `python` 再保存 → 该文件恢复原样（值等于插件默认值时宿主不再保留覆盖项）。
- **工作区未配置时仍可自救**：把资产工作区改成 `project-missing-check` 保存 → 「项目配置」页照常打开并显示「宿主连接设置」卡片与解析后的绝对路径，未被「尚未配置测试资产工作区」空状态挡住；此时其他子页显示空状态并引导「请在侧栏「项目配置」中维护资产工作区目录与 Python 解释器。」，错误信息带绝对清单路径。验收后已改回 `project`。