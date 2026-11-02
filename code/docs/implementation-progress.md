---
title: 开发工作台实施记录
type: implementation-ledger
created: 2026-10-21
updated: 2026-11-02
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
- 新增 `docs/功能模块/README.md`（模块索引 + 写作规范 + 质量门 R1–R9 + Agent 交接契约）、`docs/功能模块/02-需求编写/README.md`（6 条需求完整八段正文与评审表）、`docs/功能模块/网关/README.md`（4 条存量需求按八段补齐并单列质量门遗留）、`docs/PROJECT.md`、`docs/GLOSSARY.md`、项目级 `AGENTS.md` 与 `testcases/AGENTS.md`。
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

- 模块 ID 与模块目录统一为中文：`gateway` → `网关`，`requirement` → `需求编写`。目录保持 `网关`、`02-需求编写`，去掉数字前缀后与模块 ID 一致。
- 同步引用点：`requirements.yaml` 的 `modules` 与 10 条需求的 `module_id`、两个模块 README 首段、`网关/功能用例.csv` 的「所属模块」列（6 行）、`testcases/gateway/data/gateway.yaml` 的 `meta.module`。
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

- 功能模块 `需求编写` 改名为 `项目管理`，仍是一个模块；目录 `02-需求编写` → `项目管理`。
- `requirements.yaml`：`modules` 收敛为 `网关` + `项目管理`；原 6 条 REQ 只把 `module_id` 改为 `项目管理`，ID/标题/AC/状态逐字保留；新增 `PM-001..PM-007`（draft），覆盖模块总览、方案审阅、问题反馈、文件管理；`changes` 追加 6 条 updated + 7 条 created，历史条目未改写。
- `项目管理/README.md`：新增产品总览（定位、用户、主流程、子模块地图、成功指标、非目标）与四个子模块章节；13 条需求均按八段正文 + 评审表组织。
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
- README 拆分：`项目管理/README.md`（总览 + PM-001）、`需求管理/README.md`（6 条 REQ）、`方案审阅/README.md`（PM-002/003）、`问题反馈/README.md`（PM-004/005）、`文件管理/README.md`（PM-006/007）。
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
- 服务端实跑：对活动工作区 `F:\AgentWork\dsh-test\workspace` 的 `dev-workbench` 项目执行 `documents`，返回 1 个根（`docs/功能模块`）与 7 篇文档（README、网关、项目管理及其子目录 README，标题取自 frontmatter），`document` 读取其中一篇返回 7462 字节正文且 `truncated: false`；浏览器实际加载的 `dsh-dev-workbench/client.js` 已包含 `twb-domain-tabs`、`twb-doc-layout`、`sectionDefinition`、`legacyTarget`、`devTask`、`markdownBlocks` 等新标识。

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

- 需求 `DEV_WORKBENCH-PM-008`「项目概览改为单项目工作台并移除多项目汇总」（status: draft，8 条 `-AC-001..008`）+ 方案 `PROP-20261027-002`（kind iterate，status draft，linked_requirement_ids 指向 PM-008）落盘到 `workspace/dev-workbench/docs/功能模块/requirements.yaml` 与 `proposals.yaml`；`项目管理/README.md` 补八段正文与评审表，模块索引计数同步，新增 `项目管理/功能用例.csv` 8 条 UI 用例。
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

## 2026-10-31 工作台主流程 M1：需求状态闭环与生命周期展示

用户反馈（2026-10-31）：需求确认后同时面对「整理产品文档 / 结合需求做测试与验收 / 开发」，「假如不需要开发呢」，从需求到产品需求的状态不知道怎么处理，导航里需求是否该排第二。诊断与方案记录在 `docs/superpowers/plans/2026-10-31-workflow-stage-gate.md`（方案 A：阶段门 + 需求状态闭环 + 按流程重排导航，分 M1/M2/M3）。本轮只交付 M1。

### 一、需求状态闭环

- `src/client/agent.ts`：`RequirementMode` 增加 `activate`；`AgentContext` 增加 `reviewConclusion` / `reviewer` / `reviewNotes`；新增 `REVIEW_CONCLUSION_LABELS`；`buildAgentPrompt` 增加评审结论行与 activate 铁律段（在模块 README 评审表登记六列、`status` 改 `active` 并在 `changes` 追加 `activated`；结论为退回则保持 `draft` 并追加 `returned`；不得改正文与 AC；audit `errors` 为空且机检 0 FAIL）。
- `src/client/requirementTasks.ts`：新增 activate 载荷；`intent` 改为可选（该模式不写正文）。
- 新增 `src/client/modules/RequirementActivateDialog.tsx`：评审结论三选（通过 / 有条件通过 / 退回草稿）、评审人可空、评审依据与遗留项（非「通过」时必填才允许提交）。
- `src/client/modules/Requirements.tsx`：draft 行加「评审并启用」并置为主按钮，active 行改为「重新评审」；此前只有「发起变更 / 完善此需求」，页面没有把评审结论落盘的出口。

### 二、生命周期展示与筛选

- 需求行摘要新增生命周期徽章（`draft` 草稿、`active` 基线，`pending` / `blocked` / `deferred` 原样展示）。
- `src/client/ui.tsx` 的通用 `Filters` 增加可选 `statusLabel` 与 `extra`，签名向后兼容（6 个模块复用，不动既有调用）。
- 需求页修掉了一直错位的筛选语义：覆盖率筛选改名「覆盖情况」，另加页面本地的「生命周期」筛选且不进 `ViewFilter`，避免 `filterRequirements` 两个维度混用。

### 三、覆盖率分母口径

- `runtime/workbench/catalog.py:521-524`：`_DEFAULT_GATES["coverage_statuses"]` 由 `["active","pending","blocked","draft"]` 改为 `["active"]`，与规格「draft 不进分母」一致；项目显式声明的 `traceability.coverage_statuses` 仍优先，非法声明回退到新默认值。
- `templates/projects/_template/docs/功能模块/requirements.yaml:17`：模板显式声明同步改为 `[active]`，否则新建项目会用旧口径绕过默认值。
- `tests/python/test_assets.py`：新增 `test_audit_without_declared_traceability_keeps_draft_out_of_the_denominator`，走真实 `workbench.catalog.audit()` 断言 `coverage_policy`、分母与 matrix 的 included 标记；把默认值改回旧四状态时该测试立即红。

### 四、规格与测试

- `docs/modules/workbench.md` 新增「需求状态闭环与生命周期展示（2026-10-31）」：唯一启用入口、落盘契约（不新增 Host 写工具，写文件仍走 Agent 通道）、展示与筛选、概览口径、分母默认值、不在本节范围的项；同步更新 :29 状态流转段与「页面及 Agent」需求列表行。
- `tests/client/modules.test.ts` 新增 4 条：activate 任务载荷、退回保持 draft + returned、需求页生命周期徽章与「评审并启用」、筛选标签与概览口径。

### 五、验证

- `pnpm verify`（cwd `code/`）→ exit 0：typecheck + 25 个测试文件 **262 项** + build + `check-client`。
- `python -X utf8 -m pytest tests/python/test_assets.py -q` → **55 passed**；同轮独立全量 `python -m pytest tests/python -q` → **467 passed, 1 skipped**。
- `pnpm pack:plugin` → `tmp/workflow-stage-gate/artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` → `package: 237 files, 10 Skills; 0 errors`。

### 六、部署与真实 Web 验收

- 停旧启新：停旧实例 PID 28124（含 `cmd.exe` 父进程 14948）→ `dsh plugin --profile test remove/add` → 3094 重启（新实例 PID 28160；为取访问 token 又带 `-RedirectStandardOutput` 重启一次，token 只留在启动日志）。
- 安装包与源码构建 SHA256 一致：`lib/client.js` `F96F8160C3C9…`、`lib/host.js` `09FC24C5…`。
- HTTP 三判据：无 token `GET /` → **401**；带 token → **303** 并下发 Cookie；带 Cookie `GET /` → **200**、39,012 字节、含 `dsh-dev-workbench/client.js`。
- 浏览器（Playwright，`pageerror` 0）：需求列表 49 行，生命周期徽章 **4 基线 / 20 草稿**；「按生命周期筛选」选项为「全部生命周期 / 草稿（待评审启用）/ 基线（已启用）/ 其他状态」，切换后行数 49 → 41 → 9；active 行按钮「准备关联用例执行 / 方案审阅 / 发起变更 / 重新评审 / 让 Agent 补齐此需求」，draft 行按钮「准备关联用例执行 / 方案审阅 / 完善此需求 / 评审并启用 / 让 Agent 补齐此需求」；弹窗三字段齐全，默认「通过」可提交、切「退回草稿」后提交禁用、填依据后恢复、取消可关闭；项目概览需求卡为「基线 4 · 待评审启用 20 · 验收标准覆盖 4/4」。
- 未在真实页面提交一次 activate 任务（会消耗模型额度并改写台账）；按钮到任务的载荷由 `tests/client/modules.test.ts` 覆盖，该路径保持 `runtime-unverified`。

### 七、未做

- M2「当前阶段 + 下一步」行动卡、M3 导航重排与「不需要开发」分支均未开始；M1 只解决「需求怎么变成基线」与状态可见性，项目概览仍无阶段引导。
- M2 完成后：项目概览已有阶段门与唯一主按钮；导航重排与「不需要开发」显式开关仍未开始。

## 2026-10-31 工作台主流程 M2：项目概览的阶段门行动卡

### 一、要解决的问题

用户原话里的三条：「确定好之后开始有 2 个 1，一个整理产品文档，一个结合需求做测试验收」，「假设我是开发就需要开发，但假如我不需要开发呢」，「从需求到产品需求的状态怎么处理」。M1 补上了需求状态的唯一出口，但页面上仍然只看到七个统计指标和一堆风险条目：从哪一步开始、这一步做完下一步点哪里、这个项目到底要不要开发，全靠使用者自己拼。

### 二、改动

- `src/client/stages.ts`（新增）：`stageProgress(assets: AssetView | undefined): StageProgress` 纯函数，把项目资产快照合成六阶段（S1 需求起草 / S2 需求基线 / S3 方案与开发 / S4 功能用例 / S5 执行与验收 / S6 缺陷与交付），返回 `{ current, headline, detail, action, steps }`。不发起请求、不写文件、不新增台账。
- S3 用宽松门：`openProposals === 0` 即视为这个项目不需要开发，标 `skipped` 直接进 S4；不要求「每条需求都有已采纳方案」，否则永远卡在方案阶段，正好复现用户的抱怨。
- S5/S6 恒为 `unknown`（「待确认」）：执行结果与版本测试计划都不在项目资产快照里，宁可说不知道，也不臆造阶段结论；`errors` 非空或资产未加载时整卡只显示「数据不可用」，不给阶段、不给主按钮。
- `src/client/projections.ts` 新增 `lifecycleOf(status)`，`filterRequirements` 增加可选 `lifecycle` 维度（`draft` / `active` / 其余 `other`）；`src/client/store.ts` 的 `ViewFilter` 增加可选 `lifecycle`。不传时行为与改动前完全一致，`projections.test.ts` 既有字面量无需改动。
- `src/client/modules/Requirements.tsx`：生命周期筛选从页面本地 `useState` 改为读 `filter.lifecycle` 并写回 `store.setViewFilter`，`lifecycleOf` 从页面尾部迁到 `projections.ts`。这样阶段卡的主按钮可以直接把需求列表收到草稿桶。
- `src/client/modules/Dashboard.tsx`：概览头部之下、统计之上插入一张「当前阶段与下一步」卡（`aria-label="当前阶段与下一步"`）——当前状态一句、原因一句、唯一主按钮（`aria-label="当前阶段下一步：…"`，文案带条数）、六阶段进度带（`aria-current="step"`，`skipped` 标「可跳过」、`unknown` 标「待确认」）；`startStage(action)` 先写 `ViewFilter.lifecycle`（仅当按钮声明 `lifecycle`）再复用既有 `drill()`。
- `src/client/styles.css`：追加 `.twb-stage-card` / `.twb-stage-strip` / `.twb-stage-<state>` / `.twb-stage-note` 等样式，跳过与待确认用虚线边框区分「没做」与「不知道」。
- `docs/modules/workbench.md`：新增「项目主流程与阶段门（2026-10-31）」一节（六阶段定义、S3 宽松门、唯一出口与不做页头常驻的理由、主按钮契约、不臆造结论、不在本节范围）；同时把上一节「生命周期筛选是页面状态，不进 ViewFilter」改成交代 `ViewFilter.lifecycle` 的真实口径。

### 三、测试

- `tests/client/stages.test.ts`（新增 7 条）：无需求停在起草 / 非 active 需求进基线且按钮带 `lifecycle: 'draft'` / 有待定稿方案进方案阶段 / 无待定稿方案时方案阶段标 `skipped` 并进用例 / `summary` 缺 `openProposals` 时回退快照计数 / 有未评审用例时按钮带 `review: true` / 评审完停在执行且执行与交付为 `unknown` / 资产损坏或未加载时「数据不可用」且无按钮。
- `tests/client/projections.test.ts`（新增 1 条）：`lifecycle` 与覆盖率筛选互不干扰，不传时结果不变。
- `tests/client/modules.test.ts`（新增 3 条）：概览阶段卡存在且只有一个主按钮、文案含「待确认」；`store.setViewFilter('requirements', { lifecycle: 'draft' })` 后需求页筛选器渲染为选中草稿（阶段按钮的写路径可见）；资产 `errors` 时显示「数据不可用」且不出现主按钮。

### 四、验证

- `pnpm verify`（cwd `code/`）→ exit 0：typecheck + **26 个测试文件 / 273 项**（M1 后为 25 / 262，新增 11 项）+ build + `check-client`（`client delivery: ModuleLoader activation and stylesheet cleanup passed`）。

### 五、真实 Web 发现并修掉的一个缺陷

首轮真实页面验收发现：在需求列表里用「按生命周期筛选」切到草稿，行数不变（49 → 49），而从概览阶段卡点进来却是 41。原因是 `Requirements.tsx` 的 `useMemo` 依赖写成了 `[items, filter.query, filter.module, filter.status, filter.priority]`，新增的 `filter.lifecycle` 不在依赖里，选择器改了 store 但投影不重算；从阶段卡进来是首次挂载，所以只有那条路径正确。

修法：依赖收敛成 `[items, filter]`——`store.setViewFilter` 每次都换新对象，后续再加筛选维度不必改这里，也不会再漏依赖。SSR 快照渲染测不出这类缓存缺陷，所以这条只能靠真实页面回归，已记在这里作为教训。

### 六、部署与真实 Web 验收

- 打包与核对：`pnpm pack:plugin` → `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` → `package: 239 files, 10 Skills; 0 errors`（M1 为 237 文件）。
- 停旧启新：停 3094 旧实例（PID 3200）→ `dsh plugin --profile test remove/add` → 重启（本次实例由带 `-RedirectStandardOutput` 的启动方式取得访问 token，token 只留在启动日志里）。
- 安装包与源码构建 SHA256 一致：`lib/client.js` `BC13018E36F835CC3563425E5D148CEDE3D9F1FC253D1FED5EB1D6BAC89E3CBD`、`lib/host.js` `09FC24C50D53B57EF2D69F3B486C3E3005B86F17F3B8E74A90117B508755073D`。
- 浏览器（Playwright，`pageerror` 0）：项目管理 · 项目概览顶部出现「当前阶段与下一步」卡——`需求待评审进入基线` + `还有 20 条需求没有进入基线：只有评审通过并启用的需求才计入覆盖率分母。` + 唯一主按钮 `评审并启用 20 条需求`；六阶段进度带 `需求起草（done）/ 需求基线（current，aria-current=step）/ 方案与开发（pending）/ 功能用例（pending）/ 执行与验收（unknown，待确认）/ 缺陷与交付（unknown，待确认）`。
- 主按钮写路径验证：点击后落到需求列表且「按生命周期筛选」为 `draft`、恰好 20 行；改回「全部生命周期」24 行、切「基线（已启用）」4 行、切回草稿 20 行，行摘要徽章为「草稿 + high + 待补齐」。

## 2026-10-31 Agent 执行记录：会话归档后不再展示该会话的记录

### 一、要解决的问题

用户原话（两句）：「那我假设在绘画区归档啊，那你岂不是安静的执行记录里面的执行记录是我点击的是打开了之前的，但是我不确定之前的绘画假设是归档了，我点过去就是空白的呀」；「我说的是 agent 执行记录里面不不展示，只是这个模块东西。就是我归档的会话，比如说一个初始化的执行记录，我归档了，你这里还要展示吗？」

问题的两层：
1. 归档会话在 DSH 里是**工作区级归档集合**（`workspaceRegistry.archivedSessionIds`，跨重启持久、归档不清空 workspace 名额、恢复即回原位），归档后会话从所有分组界面消失，`uiWorkspace.openSession` 又是无回执的 `void`，页面无从判断点过去是空白还是真会话。
2. 执行记录页当时还挂着「最近对话」卡片，直接渲染宿主会话列表快照（`services.sessions.list`）——这个接口既不是 Client Service 契约的一部分，也不含归档概念，会话一被归档就整条凭空消失，用户看到的「记录没了」其实是宿主会话列表抖动。

结论口径（用户定）：**归档是用户「收起这段对话」的意图，该会话产生的执行记录整体不再在执行记录页展示**；记录本体（任务账、`.dev-workbench/logs`、运行归档）不删不改。

### 二、改动

- `src/shared/api.ts`：`TaskView` 增加可选 `sessionId`（发起该任务的 DSH 会话；页面手动发起的运行没有归属，缺省即无入口）。
- `src/host/call-session.ts`（新增）：`AsyncLocalStorage<string>` 实现的 `withCallerSession(sessionId, run)` / `callerSessionId()`。会话归属靠调用链携带，不给 `RunRequest` 加字段、不加依赖。
- `src/host/tools.ts`：工具执行处用 `exec.agent?.id`（`ToolExecutionInput.agent`）包裹 dispatch，使「Agent 通过工具发起运行」这条路径能落到发起它的会话。
- `src/host/tasks.ts`：`start()` 开头读 `callerSessionId()`，非空时写进 `StoredTask`；旧记录无该字段照旧工作。
- `src/host/archived.ts`（新增）：`archivedSessionIds(ctx)` 经 `ctx.get('workspaceRegistry').archivedSessionIds` 读归档集合；`requireState()` 可能抛错，**取不到就按「没有归档」处理**（fail-open，宁可多显示一条也不误藏证据）。
- `src/host/index.ts`：`@Remote('tasks')` 在返回前过滤掉归档会话的记录。归档只影响读，不影响写。
- `src/client/modules/AgentRecords.tsx`：删掉「最近对话」卡片与 `useSessions`，页面只剩工作台任务账；`task.sessionId` 存在才显示「打开会话」，`openSession` 抛错时提示「无法打开该会话，它可能已被归档或删除。」；尾注写明归档即不展示、恢复即恢复。
- `docs/modules/workbench.md`：Agent 执行记录一节改为「页面只有一个 Agent 任务任务账区块，初始化记录与 Agent 任务记录都在其中，不渲染任何宿主会话清单」，新增「归档会话」条款（判定只认工作区归档集合、不得用会话列表快照推断、归档不动任务账与日志、无 `sessionId` 的记录不受影响、读不到归档集合按没有归档处理），并同步域表格与页面表两行。

### 三、测试

- `tests/client/agentRecords.test.ts` 重写为 5 条：任务账渲染与有效通过；只有运行中才给「停止」；页面不再出现「最近对话 / 宿主会话」；只有带 `sessionId` 的记录渲染 1 个「打开会话」且渲染期间不调用 `openSession`；空态只出现「当前项目还没有 Agent 任务」。
- `tests/client/modules.test.ts`：既有的「最近对话」断言由 `toContain` 改为 `not.toContain`。
- `tests/host/records.test.ts`（新增 2 条）：归档会话 s2 后 `tasks()` 只返回另外两条；归档集合读不到（registry 缺失）时三条全保留。
- `tests/host/tasks.test.ts`（新增 1 条）：`withCallerSession('session-1', …)` 包裹后落盘的 `sessionId` 与 `list()` 返回值均为 `session-1`；未包裹的 `start()` 为 `undefined`。

### 四、验证

- `pnpm verify`（cwd `code/`）→ exit 0：typecheck + **27 个测试文件 / 275 项**（上一节为 26 / 273）+ build + `check-client`（`client delivery: ModuleLoader activation and stylesheet cleanup passed`）。唯一 stderr 是既有的 `useLayoutEffect does nothing on the server` 警告（`Workbench.tsx:67`，与会话归档无关）。
- 打包：`node tools/pack-plugin.mjs` → `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz`；`node tools/check-package.mjs` → `package: 243 files, 10 Skills; 0 errors`（上一节为 239 文件）。
- 工作区审计：`python code\packages\dev-workbench\runtime\cli.py --workspace F:\AgentWork\dsh-base\project --project dsh-workbench audit --json` → `errors: []`、`warnings: []`、`status: PASS`（新增的 `DEV_WORKBENCH-EXEC-001-AC-009` 因需求仍为 draft 不进入覆盖率分母）。
- 顺带记一条命令口径：`audit` 必须同时给 `--workspace` 与 `--project`，且 `--workspace` 指向**含 `DEV_WORKSPACE.yaml` 的工作区根**（本仓库的清单在 `dsh-base/project/`，不在 `workspace/` 下）；`python -m DEV_WORKBENCH` 未安装，只能走 `code/packages/dev-workbench/runtime/cli.py`。

### 五、部署

- 停旧启新：停 3094 旧实例（PID 10984）→ `dsh plugin --profile test remove dsh-dev-workbench` → `add tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz` → `dsh --profile test --port 3094 --no-open` 重启，`GET /?token=…` → 200。
- 安装包与源码构建 SHA256 一致：`lib/host.js` `1178DD9AAF7A…`、`lib/client.js` `49C861160D36…`、`lib/client.css` `20E57D4F9206…`。
- 真实页面（Playwright，chromium，1440×900，`pageerror` 0）：带 token 打开 `http://127.0.0.1:3094`，点侧栏「Agent 执行记录」→ 页面只剩「Agent 任务 (0)」任务账与空态「当前项目还没有 Agent 任务」，**页面上已无「最近对话 / 宿主会话」任何文本**；尾注为「会话归档后它的记录不再显示，恢复归档即恢复」。截图 `tmp/dev-workbench/artifacts/agent-records-3094.png`。
- 安装产物抽查：`lib/host.js` 内可见 `callerSessionId`（:107、:184）、`archivedSessionIds`（:392-395）与 `const archived = archivedSessionIds(this.ctx)`（:1209）；`lib/client.js` 经 esbuild 压缩，中文已转成大写 `\uXXXX`，用转义形式能命中「打开会话」、且「最近对话」无命中。

### 六、未做

- 存档/取消归档的**点击闭环**仍未跑：要验证「归档 → 该会话记录消失 → 取消归档 → 记录恢复」需要在真实工作台会话里产生一条 Agent 发起的运行、再归档那个会话，会消耗模型额度并改动 test Profile 的真实会话数据。该链路保持 `runtime-unverified`，行为由 `tests/host/records.test.ts` 与 `tests/client/agentRecords.test.ts` 覆盖；真实页面只验证到「页面不再有宿主会话区块、任务账与空态正常」。
- 任务账里目前不会出现项目初始化记录：初始化走的是独立 `project-init` 会话 + 客户端本地状态，`tasks()` 只返回 `TaskManager` 的任务。也就是说页面现在只剩 Agent 任务记录，`DEV_WORKBENCH-EXEC-001` 的 R1/AC-001（初始化完成后出现 1 条初始化记录）在实现上仍未落地，属既有缺口，本次未扩大范围去补。
- 需求 `DEV_WORKBENCH-EXEC-001` 仍是 draft，未评审进入基线；`执行记录` 模块的功能用例（`.csv`）仍待补，AC-009 目前无自动化用例登记。

### 七、同日补正：导航描述同步与重装复验

- `src/client/navigation.ts`：Agent 执行记录域的 `description` 与分节 `description` 由「查看工作台任务和最近的 Agent 对话。」改为「查看工作台交给 Agent 的任务；会话归档后它的记录不再展示。」——页面已不渲染任何宿主会话清单，旧文案与实际不符。
- 复验（重装后）：`pnpm verify` 27 个测试文件 / 275 项通过 + build + check-client；`node tools/pack-plugin.mjs` + `check-package.mjs` → 243 files, 10 Skills; 0 errors；安装包与源码构建 SHA256 一致：`lib/host.js` `1178DD9AAF7A…`、`lib/client.js` `F3AF137F6062…`（较上表变化来自本次文案）、`lib/client.css` `20E57D4F9206…`。
- 真实页面（Playwright）：页面结构已按 M3 重排，侧栏无「Agent 执行记录」，需先点「工作驾驶舱」再点页头入口才进入该页；进入后页面描述为新文案，任务账「Agent 任务 (0)」、空态「当前项目还没有 Agent 任务。」正常，页面上无「最近对话 / 宿主会话」。截图 `tmp/dev-workbench/artifacts/agent-records-3094.png`。
- 部署口径教训（本轮踩坑）：①`dsh` CLI 打印 `dsh web: http://…?token=…` 后会另起一个脱离的进程承载服务器，重定向的日志抓不到真正监听进程的 token，日志里的 token 可能是上一轮的旧值；②token 每次启动重新生成，重启后旧链接一律 401（浏览器提示 `dsh web authentication required; reopen the URL printed by dsh web.`）；③后台 job 里起的实例会随 job 结束被连带终止，交付给用户时以用户自己终端执行 `dsh --profile test --port 3094 --no-open` 打印的 URL 为准。

## 2026-10-31 工作台主流程 M3：导航按主流程重排与需求级「不需要开发」

用户反馈的第二层问题（导航顺序、「假如不需要开发呢」）在 M3 收口，方案与 M1/M2 记录见 docs/superpowers/plans/2026-10-31-workflow-stage-gate.md。

### 一、导航重排

- 侧栏由「工作驾驶舱 / 项目管理 / 测试管理 / 研发管理 / Agent 执行记录 / 项目配置」改为「工作驾驶舱 / 需求 / 方案 / 测试 / 交付 / 项目」，需求按用户反馈落到第二位。
- navigation.ts：DomainDefinition 增加 sidebar: boolean；agents 与 config 只注册 main 面板不占侧栏位次；新增 sidebarDomains 与 needsProject(section)；legacyPanels 保留 9 条旧面板 key（含 'dev-workbench-dev' → plan/proposals、'dev-workbench-changes' → delivery/changes），'dev-workbench-requirements' 已是域 key 从别名表移除。
- Workbench.tsx：「当前项目」选择器的显示条件从硬编码域名改为 needsProject(activeSection)；页头新增「Agent 执行记录」「项目配置」两个入口，低频页不再占侧栏。
- index.ts：main 面板对全部域注册，sidebar.panellist 只渲染 sidebarDomains，order 按数组位次。

### 二、需求级「不需要开发」

- code_impact 字段（module 默认 / none）贯穿三处：runtime/workbench/assets.py 的归一与投影、src/shared/api.ts 的 RequirementRow、tools/lint-requirements.py 新增 R12 机检。
- 需求列表：code_impact: none 显示「不需要开发」徽章，行内动作可在「标记需要开发 / 标记不需要开发」间切换，走 Agent 的 impact 模式（只改该字段，不改正文与 AC）。
- 阶段门：S3 只在「基线需求里还有需要改代码的、且没有任何已采纳/已实施方案」时阻塞；全部标为不需要开发时 S3 显示为跳过，直接从需求进测试。

### 三、规格与测试

- docs/modules/workbench.md 新增「工作领域导航按主流程重排（2026-10-31）」，「项目主流程与阶段门」补需求级「不需要开发」段与 S3 门描述；旧导航节改名标注已被取代。
- 测试：navigation.test.ts 整文件重写；stages.test.ts 覆盖 S3 三种判定；modules.test.ts 覆盖徽章与反向动作；requirementTasks.test.ts 覆盖 impact 载荷；store.test.ts 的 sections 期望值同步。

### 四、验证

- pnpm verify（cwd code/）→ exit 0：27 个测试文件 **281 项** + build + check-client。
- python -X utf8 tools/lint-requirements.py ..\workspace → 24 requirements / 100 ACs，0 FAIL / 2 WARN（R5 既有）。
- pnpm pack:plugin → tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz；node tools/check-package.mjs → 243 files, 10 Skills; 0 errors。

### 五、部署与真实 Web 验收

- 停旧实例 → dsh plugin --profile test remove/add → 3094 重启；安装包与源码构建 SHA256 一致（lib/client.js 6AE5F8E1…、lib/host.js 1178DD9A…）。
- 侧栏 6 个域入口顺序正确；需求 / 方案 / 测试 / 交付 / 项目五域页头、页签与项目选择器均按新结构渲染；交付域为单页域（无页签）但保留当前项目选择器，页头出现「Agent 执行记录」「项目配置」。
- 概览阶段卡与需求列表联动复验：主按钮 → 需求列表 按生命周期筛选=draft 20 行；切「基线」→ 4 行；每行带「标记不需要开发 <ID>」动作。
- 排查记录：首轮探测出现的「交付域 h1 超时 / 找不到侧栏『项目』按钮」是复用了过期 token 的旧实例（页面停在 401 提示）导致，重启实例后两次全部通过，非回归缺陷。

### 六、未做

- activate 链路已真实跑通并回滚（见文末「2026-10-31 M3.1」）；impact 任务未真跑，载荷由单元测试覆盖。
- 项目级「整个项目不需要开发」开关未做。

## 2026-10-31 M3.1 真实链路补验：评审并启用端到端

### 一、目的

M1 交付的「需求状态闭环」里，draft → active 的落盘只经单元测试覆盖，没有在真实页面跑过一次。本次补验用一次真实点击验证：弹窗字段 → Agent 载荷 → 两文件写入 → 评审表与 changes 一致性。

### 二、执行

- 目标需求 DEV_WORKBENCH-REQ-001（draft，high，项目管理/需求管理）；台账先整目录备份到 tmp/workflow-stage-gate/scratch/backup-功能模块（17 文件）。
- 需求域 → 生命周期筛选 draft → 展开该行 → 「评审并启用」弹窗填 结论=通过 / 评审人=lead（工作台自测）/ 依据 → 「交给 Agent 启用」→ Agent 任务确认弹窗 → 「交给 Agent」。
- 会话约 2 分钟完成（requirement-engineer）。

### 三、结果

- 只改 2 个文件、其余 15 个 SHA 未变：requirements.yaml（status → active，changes 追加 action: activated 共 8 行）与 项目管理/需求管理/README.md（frontmatter updated、索引表状态、评审表 6 列）。
- 弹窗三字段与评审结论原样进入 Agent 任务说明（外部确认的结论未被改写）。

### 四、发现

- 启用后 traceability 质量门禁 FAIL：「高风险 requirement DEV_WORKBENCH-REQ-001 零覆盖」（fail_high_risk_zero_coverage=true）；资产审计 errors 空，需求机检 0 FAIL 2 WARN。
- 启用入口不做覆盖预检：high 风险需求可以零用例进入基线，用户会得到「启用成功但门禁红」。这是流程缺口，不是启用逻辑缺陷。

### 五、处置与验证

- 撤销自测改写：从备份恢复两个文件，17 个文件哈希全部一致；门禁复验 gate_failures 回到 []，需求机检仍 0 FAIL 2 WARN。撤销理由：评审记录为自测伪造，不应留在项目真实台账，且会让门禁长期 FAIL。
- 改写前后文件另存 tmp/workflow-stage-gate/artifacts/activated-requirements.yaml、activated-需求管理-README.md 作为证据；截图 scratch/m3-20-activate-dialog.png、m3-22-agent-task-dialog.png、m3-23-agent-session.png。

### 六、未做

- 「启用前覆盖预检」未实现（候选方案见计划文档第十二节第 6 小节）。
- impact（标记不需要开发）任务未真跑，载荷仍由单元测试覆盖。

## 2026-10-31 工作台 M4：启用前覆盖预检

**背景**：M3.1 真实补验发现，完全没有关联用例的高风险需求可以一键进基线，进门后审计质量门禁立刻 FAIL（「高风险 requirement X 零覆盖」），用户拿到的是「启用成功 + 门禁红」。计划文档第十二节列了三个候选，采纳候选 1（弹窗覆盖预检），否决候选 2（用例先行硬顺序，与用户「需求确认后先做产品文档与测试验收」的诉求冲突）。

**设计**：只预检、不禁止。

- 判据 activationCoverageGate(requirement)（src/client/activation.ts）：只看审计矩阵口径的需求–用例关联（requirement.caseIds，来自 matrix.case_ids，即用例声明的 requirement_ids）；只关联验收标准而没有用例引用需求的同样算零覆盖；有覆盖返回 null。
- 分流三条：结论为「退回草稿」不预检（不改状态，门禁不受影响）；risk 为 high / critical 且零覆盖 → role=alert 阻塞警示 + 勾选框「已知晓高风险零覆盖门禁风险」，勾选后才能提交；其余风险 → role=note 只提示不阻塞。
- 不发起请求、不改 Agent 载荷、不新增 Host 工具；不校验 AC 级零覆盖（页面资产没有 AC 状态字段，AC 未进基线时本来就不进分母）。

**交付文件**（packages/dev-workbench/ 下）：

| 文件 | 改动 |
|---|---|
| src/client/activation.ts | 新增：BLOCKING_RISKS、ActivationGate、activationCoverageGate |
| src/client/modules/RequirementActivateDialog.tsx | 引入预检；新增 acknowledged 状态；渲染 gate 区（alert / note）；ready 追加「阻塞未勾选则禁止提交」 |
| src/client/styles.css | 新增 .twb-activate-gate 与 .twb-activate-gate.twb-blocking |
| tests/client/activation.test.ts | 新增 7 条（高风险/Critical 阻塞、medium 只提示、有用例返回 null、只关联 AC 仍零覆盖、弹窗静态渲染含阻塞类与勾选框、有覆盖不渲染警示） |
| docs/modules/workbench.md | 「需求状态闭环与生命周期展示（2026-10-31）」内新增「启用前覆盖预检（2026-10-31）」段 |

**验证**：

- pnpm verify（cwd project/dsh-workbench/code）→ exit 0，28 个测试文件 288 项通过（M3 后为 27/281）。
- pnpm pack:plugin → tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz；node tools/check-package.mjs → 245 files, 10 Skills; 0 errors。
- 部署：停旧 3094 监听进程 → dsh plugin --profile test remove/add → dsh --profile test --port 3094 --no-open。SHA256 与源码一致：lib/client.js 7EF815A293031A7ECE442246D0C2B5A8DCF4AA185BAA768C3BEFE0F44180E737；lib/host.js 未变 1178DD9AAF7A6EAE5A06826B8B21472BBEFA8A0E8627D83741478CAAC09F47A1。
- 真实 Web（Playwright probe_m4.py，pageerror 0）：需求域生命周期筛 draft；DEV_WORKBENCH-PM-003（medium 零覆盖）→ 警示 role=note、无勾选框、文案含「不会触发高风险零覆盖门禁」；DEV_WORKBENCH-REQ-001（high 零覆盖）→ role=alert、class 为 twb-activate-gate twb-blocking，填依据后提交按钮仍 disabled，勾选后才 enabled；把结论改为「退回草稿」→ 警示消失。全程未点提交。
- 台账未改动：审计 errors []、gate failures []、REQ-001 仍 draft、active 仍 4 条；需求机检 25 requirements 108 ACs 0 FAIL 2 WARN（R5 既有）。截图 scratch/m4-01-medium-note.png、m4-02-high-blocked.png、m4-03-high-acked.png、m4-04-returned.png。

**未做**：不阻止提交（先启用后补用例是工程师的真实决策，页面只把后果说清）；不校验验收标准级零覆盖；项目级「整个项目不需要开发」开关（用户未要求）；activate 与 impact 的 Agent 任务本轮未再真跑。

## 2026-10-31 工作台 M5：项目概览并入工作驾驶舱（总览范围）

**触发**：用户「项目概览和驾驶舱貌似可以合并啊。好像你切换也可以放在驾驶舱啊。好像用不着分开」（2026-10-31）。两页同口径（风险 4 项与项目概览 5 条同源自 `summary`），切换要换页、下钻要换页，改一处口径要改两处。

**设计**：不揉成一页，而是把驾驶舱升级为「带总览范围的页面」。

- 驾驶舱主面板顶部 `select[aria-label="总览范围"]`，选项「全部项目（N）」+ 各可访问项目，默认全部项目，每次进入都从全部项目开始（不进入按项目记忆的页签快照）。
- 范围=全部项目：保留原五区块（全局概览 / 风险概览 / 项目状态 / 待处理事项 / Agent 执行概况）；删除恒为未知的「活跃项目数」；项目状态行「进入项目」改为「只看此项目」，只切范围不跳页。
- 范围=某个项目：只渲染原项目概览五区块（项目头 / 当前阶段与下一步 / 当前项目数据统计 / 风险与待处理 / 项目内容）；项目头不再有「切换项目」「项目配置」，切换由范围控件承担。
- 范围选中项目时 `selectProject`，其他域跟随；范围回到全部项目不回滚其他域当前项目。
- 「项目」域删除「项目概览」子页，只剩「项目资料」「问题反馈」；`dev-workbench` 旧面板 key 别名改指工作驾驶舱。

**交付文件**（packages/dev-workbench/ 下）：

| 文件 | 改动 |
|---|---|
| src/client/navigation.ts | SectionId 去掉 overview；project 域 sections 收为 files/feedback；sectionIcons 删 overview；legacyPanels 的 dev-workbench 改指 cockpit |
| src/client/Workbench.tsx | 移除 Dashboard 的 sections 映射与分发分支；面板 key 抽出 panelKey，驾驶舱只随工作区根变化 |
| src/client/modules/Cockpit.tsx | 拆外层 Cockpit（范围控件 / 失效回退 / choose 切换并 selectProject）与内层 GlobalScope（原五区块，行按钮改「只看此项目」） |
| src/client/modules/Dashboard.tsx | 改为可嵌入区块：props 收窄 store/state/navigate，删 focusSwitcher 与两个页内按钮，头部说明指向范围控件 |
| src/client/styles.css | .twb-cockpit 子选择器改后代选择器；新增总览范围条、跨项目区块与单项目区块容器规则 |
| docs/modules/workbench.md | 新增「工作驾驶舱合并项目概览（2026-10-31）」节；就地更新位次表、别名、模块职责表、多项目汇总口径、切换与跳转规则、取数与性能（含面板不重建）、能力矩阵 |
| tests/client/{modules,navigation,store}.test.ts | 断言改到新口径；新增驾驶舱面板 key 守卫（不随 projectId/上下文代次重建） |

**台账**（workspace/）：

- `docs/功能模块/requirements.yaml`：新增 `DEV_WORKBENCH-COCKPIT-002`（P0/high/draft，AC-001..008）+ changes 两条（created、updated）。
- `docs/功能模块/工作驾驶舱/README.md`：需求索引加 COCKPIT-002；新增八段正文（R1-R10、AC 表、边界 8 条）；COCKPIT-001 末尾追加「AC-003 与 AC-007 已被取代」；评审表加行。
- `docs/功能模块/工作驾驶舱/功能用例.csv`：新建 6 条（COCKPIT_scope_01..06）。
- `docs/功能模块/proposals.yaml`：新增 `PROP-20261031-001`（iterate，draft）。
- `docs/功能模块/项目管理/README.md`：PM-008 标题下方加现状变更说明，索引行与用例表说明标注相关 AC 移交 COCKPIT-002。
- `docs/功能模块/README.md`：模块索引工作驾驶舱改为 2 条需求。

**验证**：

- pnpm verify（cwd project/dsh-workbench/code）→ 28 个测试文件 289 项通过（原 281）；check-client 通过。
- `python -X utf8 tools/lint-requirements.py ..\workspace` → 25 requirements / 108 ACs / 8 modules，0 FAIL、2 WARN（既有 GATEWAY-001/003 AC 少于 2 条）。
- `python -X utf8 packages\dev-workbench\runtime\cli.py --workspace F:\AgentWork\dsh-base\project --project dsh-workbench audit --json` → status PASS，errors/warnings/defects 全空。
- 打包部署：pnpm pack:plugin → 245 files / 10 Skills / 0 errors；停旧 3094 → dsh plugin --profile test remove/add → dsh --profile test --port 3094 --no-open。
- 真实 Web（Playwright accept_cockpit.py，pageerror 0，1440×1100）：AC-001 范围默认「全部项目（3）」且只列 3 个可访问项目、页头无项目下拉；AC-002 五区块齐全、无「活跃项目数」也无任何「暂不可用」占位；AC-003 切到「开发工作台（自测）」后只剩单项目五区块、跨项目三区块消失、提示「当前总览范围只包含这个项目」；AC-004 全文「切换项目」0 次、内容区「项目配置」0 个、整页 1 个、页头无项目下拉；AC-005 点「只看此项目」仍停在驾驶舱（侧栏 aria-current=page）、范围变为该项目、需求页当前项目同步为该项目；AC-006 切回全部项目后需求页当前项目仍为原项目；AC-007 首次进入只发 cockpit+tasks，二次进入不再汇总，切单项目只发 project/assets/documents 不发 cockpit；AC-008 项目域页签只有「项目资料」「问题反馈」。截图 cockpit-scope-all.png、cockpit-scope-project.png、cockpit-scope-entered.png、project-domain.png。
- 环境备注：3094 的 URL token 只能用一次——重启后先 Invoke-WebRequest 预检会消耗掉 token，随后浏览器加载得到 dsh web authentication required 与 401。正确顺序是重启 → 从日志取 token → 直接交给 Playwright；页面刚起来时侧栏渲染慢，导航按钮要 wait_for_selector 等 60s。

**过程中修正的真机缺陷**：范围切换后页面「点了没反应」——面板 ErrorBoundary 的 key 含 `state.filters.projectId` 与 `state.contextGeneration`，`selectProject` 会把驾驶舱整体重建，局部范围状态被重置回「全部项目」。改为驾驶舱的 key 只随工作区根变化（其他子页不变），并加源码守卫测试锁定。

**未做**：COCKPIT-001 的覆盖用例仍为「待补」（新 CSV 只覆盖 COCKPIT-002 的范围切换）；`项目管理/功能用例.csv` 的 `project_single_01..08` 作为历史设计保留不改（PM-008 走变更评审）；不把单项目范围提升为全局「视图模式」。## 2026-10-31 工作台 M5：质量门禁状态上阶段卡

**背景**：M2 的阶段卡只回答「走到哪一步」。阶段卡在「需求基线」时，门禁可能已经 FAIL（例如某条高风险需求零覆盖却已启用），页面上看不到任何提示——用户在流程里前进，门禁在后台变红。M3.1 记录的第 3 个候选即此问题。

**设计**：门禁与阶段并列，但不合并。

- 门禁只有一处算法：runtime/workbench/catalog.py 的 apply_gates(report, project)（覆盖率阈值 + fail_high_risk_zero_coverage + warnings_as_errors），审计报告、状态报告与现在的工作台页面共用它，前端不复算，避免同一项目两套结论。
- 资产快照 AssetView 多一项 qualityGates.failures：runtime/dev_workbench/assets.py 的 asset_view 在 audit(project) 之后直接调用 apply_gates，不做第二套聚合。
- 页面只在阶段卡内加一行 div[aria-label="质量门禁"]：无失败项「质量门禁 PASS」；有失败项「质量门禁 FAIL · N 项」，用 details 展开失败项原文；errors 非空或快照未加载显示「质量门禁：待确认」，不写 PASS。
- 门禁不参与阶段判定，也不加按钮：门禁答「基线是否达标」，阶段答「下一步做什么」，两者可以同时为真。
- 位置：阶段卡渲染在「工作驾驶舱」的单项目范围（2026-10-31 起项目概览已并入驾驶舱，见 docs/modules/workbench.md「工作驾驶舱合并项目概览（2026-10-31）」）。

**落盘**：code/packages/dev-workbench 下六个文件——runtime/dev_workbench/assets.py（import apply_gates、asset_view 增加 qualityGates）、src/shared/api.ts（QualityGateView + AssetView.qualityGates?）、src/client/stages.ts（gateSummary(assets) 纯函数与 GateState/GateSummary）、src/client/modules/Dashboard.tsx（阶段卡内渲染门禁行）、src/client/styles.css（.twb-stage-gates / .twb-gate-pass|fail|unknown）、测试三个（tests/client/stages.test.ts 4 条、tests/client/modules.test.ts 概览 2 处、tests/python/test_assets.py 1 条锁定「快照门禁 == catalog.apply_gates」）。规格 docs/modules/workbench.md 新增「门禁状态上阶段卡（2026-10-31）」，并把「页面及 Agent」单项目范围一行补上门禁行。

**验证**：

- pnpm verify（cwd project/dsh-workbench/code）exit 0：28 个测试文件 294 项通过（M4 后为 288），typecheck / build / check-client 全过。
- python -X utf8 -m pytest tests/python/test_assets.py -q → 57 passed。
- pnpm pack:plugin + node tools/check-package.mjs → 245 files, 10 Skills, 0 errors；停旧实例、plugin remove/add 后核对 SHA256 一致：lib/client.js B287315D1B35A1F6B78E3DD67DD6402C2CDFCADD5D4482FCEDD976A454D7E5CF、lib/host.js 1178DD9AAF7A6EAE5A06826B8B21472BBEFA8A0E8627D83741478CAAC09F47A1（Python 侧改动不进 host.js 打包）。

**真实 Web（Playwright，pageerror 0）**：

- PASS 分支：工作驾驶舱 → 总览范围切到「开发工作台（自测）」→ 阶段卡多出一行，class 为 twb-stage-gates twb-gate-pass，文本「质量门禁 PASS」，无 details；阶段仍为「需求待评审进入基线」。
- FAIL 分支：为验证真实渲染，临时把一条 high 风险草稿需求（DEV_WORKBENCH-REQ-001）置为 active，Python apply_gates 得到 ["高风险 requirement DEV_WORKBENCH-REQ-001 零覆盖"]，页面渲染 class twb-stage-gates twb-gate-fail、文本「质量门禁 FAIL · 1 项」，展开 details 得到同一条原文；阶段判定仍是「需求待评审进入基线」，证明门禁不参与阶段。
- 数据已恢复：requirements.yaml 从备份原文回写，requirements.yaml.gatebak 已删除；复验 catalog.apply_gates → []，机检 25 requirements / 108 ACs / 0 FAIL / 2 WARN（R5 既有），页面复验回到「质量门禁 PASS」。
- 截图：tmp/workflow-stage-gate/scratch/m5-01-cockpit-gates.png（PASS）、m5-02-cockpit-gate-fail.png（FAIL）、m5-03-cockpit-gate-pass.png（恢复后 PASS）。

**观察（未修）**：实例刚启动后的首次资产读取有一次返回「数据不可用」，页面正确显示「质量门禁：待确认」与「数据不可用」，第二次进入即恢复；属 DSH 启动竞态，与本功能无关，但顺带验证了 unknown 分支的真实渲染。

**未做**：门禁行不提供「去补用例」跳转（避免阶段卡多出第二个按钮）；门禁历史与趋势未记录（审计报告里已有，页面不重复存储）。

## 2026-10-31 工作台 M6：项目级「不需要开发」开关

### 背景
M3 只做了需求级 `code_impact`（单条需求可标「不需要开发」）。整个项目是纯配置、运维或文档类交付时，逐条标记繁琐，且阶段卡仍会停在「方案与开发」。用户选择第②个后续候选：给项目级总开关。

### 设计
- 真相源是项目清单 `TEST_PROJECT.yaml` 的 `project.development: required | none`，缺省 `required`；不用第二套台账。
- 读取：`ProjectView.development` 与 `ProjectView.revision`（revision = 清单文件 SHA256）。
- 写入：远端端点 `saveProjectSettings`（运行时 `project-settings`），载荷 `{ projectId, development, expectedRevision }`；工具名 `dsh_dev_update_project_settings`。只改这一个键，写前比 expectedRevision，原子写（tempfile + fsync + os.replace）。
- 生效：`stageProgress(assets, development)`，`development === 'none'` 时 S3「方案与开发」整段跳过（`skipped`），阶段卡下方多一行说明。
- 需求级与项目级的关系：项目 `none` 时资产投影的 `code_impact` 缺省跟随项目模式，需求里显式写 `module`/`none` 仍优先。

### 落盘文件
| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/runtime/dev_workbench/project_settings.py`（新建） | `DEVELOPMENT_MODES`、`project_development(manifest)`、`manifest_revision(path)`、`save_project_settings(context, payload)` |
| `packages/dev-workbench/runtime/dev_workbench/assets.py` | `:190-192` `_code_impact(requirement, default="module")`；`:221-222` 用 `project_development` 算 default；`:234` 传参 |
| `packages/dev-workbench/runtime/dev_workbench/cli.py` | `:30` choices 加 `project-settings`；`:77` import；`:99` project_view 增 development/revision；`:354` 写操作清单；`:373-379` dispatch（写后重新解析项目，避免投影旧值） |
| `src/shared/api.ts` | `ProjectSettingsWrite`；`ProjectView.development/revision` |
| `src/client/api.ts` | `saveProjectSettings(request)` |
| `src/host/index.ts` / `src/host/tools.ts` | `@Remote('saveProjectSettings')` → `payload('project-settings', …)`；工具描述符 `dsh_dev_update_project_settings` |
| `src/client/store.ts` | `saveProjectSettings(development)`：无项目或清单 revision 时 fail；成功后写回 `project:${id}` 缓存、`invalidateProjectAssets`、重读资产 |
| `src/client/stages.ts` | `stageProgress(assets, development = 'required')`，S3 判定改为受 development 控制 |
| `src/client/modules/Dashboard.tsx` | 取 `state.project?.development` 传入；阶段卡加 muted 说明行 |
| `src/client/modules/ProjectConfig.tsx` | 新卡 `section[aria-label="研发模式"]`（`select[aria-label="项目研发模式"]` + 保存按钮） |
| `tests/client/{stages,store,modules}.test.ts` | 4 条新用例 |
| `tests/python/test_project_settings.py`（新建） | 14 条 |
| `docs/modules/workbench.md` | 新增「项目级「不需要开发」（2026-10-31）」段 |

### 验证
- `pnpm typecheck` / `pnpm verify`（cwd `code/`）exit 0：28 个测试文件 **298 项**通过，build 与 check-client 均绿。
- `pytest tests/python -q`（`PYTHONUTF8=1`）**487 passed, 1 skipped**，249s。不设 PYTHONUTF8 时 `test_lint_requirements.py` 3 条因 cp936 解码失败，属既有环境问题（该文件不导入 dev_workbench）。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors。
- 部署到 test Profile 后核对 SHA256 与 `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz` 内一致：`lib/client.js` `93D53ACE3DEAC175AFAA6AAAD31B2FC5157C890709B0203F549CF39FB6509F2F`，`lib/host.js` `9A1FAAC1C620037BFCB3407D751336D95E0BE8467EB1730889115C8BF38B1207`（host 变化来自新增 @Remote）。

### 真实 Web 验收（Playwright，pageerror 0）
工作驾驶舱 → 项目配置 → `section[aria-label="研发模式"]`：
- 初始 `select[aria-label="项目研发模式"]` = `required`，按钮「已生效」；卡片说明含「此开关不改需求状态、评审记录与覆盖率口径」。
- 切到 `none` 保存 → notice「已标记为不需要开发：方案与开发阶段会整段跳过。」，`TEST_PROJECT.yaml` 出现 `development: none`。
- 工作驾驶舱单项目范围阶段卡多出「本项目在「项目配置 → 研发模式」标记为不需要开发：方案与开发阶段整段跳过。」；质量门禁仍 PASS（开关不影响门禁口径）。
- 切回 `required` 保存 → 清单恢复 `development: required`；验收后按备份覆盖回原文件（SHA256 `3C111D8BE44B51FA8EB236EA27478186F40C3A5BC4D3E3328B2F7A6F5F48957C`），清单里不再保留该键。
- 截图：`tmp/workflow-stage-gate/scratch/m6-01-config-required.png`、`m6-02-config-none.png`、`m6-03-cockpit-skipped.png`、`m6-04-config-restored.png`。

### 未做
- 项目级 `none` 与「需求级显式值」的冲突提示没有加到需求列表；仍按「显式优先」静默处理。
- 开关切换没有历史留痕（不改 changes），只有 project 清单的一行值。

## 2026-10-31 工作台 M7：取消「项目」域，项目资料与问题反馈并入「需求」域

### 触发
用户原话（2026-10-31）：「问题反馈和和资料也可以放到需求里面吧？感觉项目这个没有必要存在了吧？好像。」上一轮把单项目总览并入驾驶舱后，「项目」域只剩项目资料与问题反馈两页，两页都是需求的输入侧：资料是待整理的原始素材，反馈是意见来源；项目管理的真实入口（新建/接入/切换、项目配置）本来在页头动作区与驾驶舱「总览范围」。用户选择「搬两页 + 删域」，需求域保留四个页签，不做资料页合并。

### 设计
- 侧栏由六项变五项：工作驾驶舱 → 需求 → 方案 → 测试 → 交付。`DomainId` 删除 `project`；面板 key `dev-workbench-project` 保留为别名，指向「需求 · 项目资料」，旧入口不 404。
- 需求域四个子页：需求列表 / 产品文档 / 项目资料 / 问题反馈；域描述改为「整理产品文档、资料与需求，登记反馈；评审通过后进入基线。」
- 反馈与缺陷分工写进子页描述（「登记问题；能复现的提缺陷，要做的事转需求或方案。」），不新增字段、不与测试域缺陷重复建模。
- 驾驶舱「待处理事项」的 feedback 行照旧下钻，目标域自动从项目域换到需求域（`navigate()` 走 `domainOf(section)` + `selectPanel(domain.key)`，分发逻辑不用改）。
- 规格：`code/docs/modules/workbench.md` 新增「项目域并入需求域（2026-10-31）」一节，并就地更新位次表、`main` key 与别名表、模块职责表、能力矩阵；2026-10-26 的历史快照节按「不重写历史」原则保持原样。

### 交付文件
| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 新增「项目域并入需求域（2026-10-31）」节；位次表删「项目」行、需求域子页与职责改写；`main` key 删 `dev-workbench-project` 并写入别名表；模块职责段/职责表/能力矩阵改五项 |
| `packages/dev-workbench/src/client/navigation.ts` | `DomainId` 去 `project`；需求域 sections 追加 files/feedback 并改写域描述；删除 project 域定义块与 `FolderKanban`；`legacyPanels` 加 `dev-workbench-project → requirements/files` |
| `packages/dev-workbench/src/client/index.ts` | 侧栏入口注释 6 → 5 |
| `tests/client/navigation.test.ts` | 五入口、需求域四页签、`firstSection('requirements')`、`panelKey('files')`、`legacyTarget('dev-workbench-project')` |
| `tests/client/modules.test.ts` | 五入口与四页签断言；项目域 scoped 测试改需求域；feedback/files 子页 render 改需求域 |
| `tests/client/store.test.ts` | 页签记忆快照去掉 `project` 键 |
| `workspace/docs/功能模块/requirements.yaml` | 新增 `DEV_WORKBENCH-PM-009`（7 条 AC）；changes 追加 PM-009 created 与 COCKPIT-002 updated（收窄 AC-008） |
| `workspace/docs/功能模块/项目管理/README.md` | 需求索引行、PM-009 八段正文、评审表行 |
| `workspace/docs/功能模块/项目管理/功能用例.csv` | 追加 `DEV_WORKBENCH_pm_nav_01..05` |
| `workspace/docs/功能模块/README.md` | 项目管理模块说明（3 条需求，入口并入需求域） |
| `workspace/docs/功能模块/proposals.yaml` | 追加 `PROP-20261031-002`（iterate，draft） |

### 台账
- `requirements.yaml` 现 26 requirements / 51 changes；PM-009 为 P0/high/draft，AC-001..007：侧栏五项无项目域 / 需求域四页签顺序 / 项目资料行为不变 / 问题反馈写回与缺陷分流说明 / 旧 key 与页签映射不报错不 404 / 驾驶舱 feedback 待办跳需求域并收敛筛选 / 未配置工作区空态无残留入口无 404。
- COCKPIT-002 的 AC-008 只保留「总览范围所选项目被移除、读取失败或不可访问 → 回退全部项目、失败项显示暂不可用而不是 0」，结构口径转由 PM-009 接管。
- `项目管理/功能用例.csv` 现 34 行（表头 + 33），新增 5 条导航用例；PM-008 正文与 `project_single_01..05` 作为历史设计不改。

### 验证
- `pnpm verify`（cwd `code/`）：28 个测试文件 **298 项**通过，build 与 check-client 全绿。
- `python -X utf8 code\tools\lint-requirements.py workspace`：`26 requirements, 115 ACs, 8 modules; 0 FAIL, 2 WARN`（WARN 为既有 GATEWAY-001/003 AC 少于 2 条）。
- `audit --json`：`status: PASS`，errors/warnings 空。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors。
- 真实 Web 验收（3094 test Profile，Playwright，视口 1440×1100，`page_errors: []`）：
  - AC-001 侧栏域标签 `['工作驾驶舱','需求','方案','测试','交付']`，无「项目」。
  - AC-002 点侧栏「需求」后页签 `['需求列表','产品文档','项目资料','问题反馈']`，h1 = 需求列表。
  - AC-003 项目资料页 h1 = 项目资料、正文含「上传」、页头 `select[aria-label="当前项目"]` 1 个。
  - AC-004 问题反馈页 h1 = 问题反馈、正文含「缺陷」与「转需求/转方案」。
  - AC-005 需求 → 项目资料 → 驾驶舱 → 需求 来回后仍停在「问题反馈」（页签记忆），侧栏仍无项目域。
  - AC-006 驾驶舱待处理事项里 feedback 行点「打开记录」→ 落到需求域问题反馈页（`domain_button_current` 含「需求」）。
  - 截图：`tmp/dev-workbench/artifacts/pm009-sidebar.png`、`pm009-requirements-files.png`、`pm009-requirements-feedback.png`、`pm009-feedback-from-todo.png`。
  - 环境备注：3094 的 token 单次有效且页面刷新会重新鉴权，故「旧 key 兼容」改用单测覆盖（`legacyTarget('dev-workbench-project')` → `{domain:'requirements',section:'files'}`、`panelKey('files')` → `dev-workbench-requirements`），真机不再 reload。

### 未做
- 需求域两个「资料」入口（产品文档 vs 项目资料）没有合并，按用户决定保留两页。
- 问题反馈与测试域缺陷仍是两个模型，只靠页面说明分流，没有跨模块转换按钮。
- 项目域删除后没有迁移已保存的项目域页签数据（`projectTabs` 只是内存记忆，无持久化残留）。

## 2026-10-31 工作台 M7 补充：需求列表与产品文档改为固定双栏

### 触发
用户原话（2026-10-31）：「需求页面左侧的模块和右边的是分开的，就是是滑动右边模块的时候，你左边模块它不要动，不然的话，它的操作逻辑不是很好。」现象实测：整页滚动容器是 `.twb-page`，模块树用 `position: sticky` 吸顶，但滚动时先跟着内容上移 138px 才吸住，看起来就是「左边也在动」。

### 设计
- 页面自身不再滚动（`.twb-page` 在有双栏时 `overflow: hidden`），模块树/文档目录与右栏各自滚动，页头与左栏恒在视口内。
- 需求列表：`.twb-module-tree` 同时是双栏容器（新增 `twb-split` 类），`align-items: stretch`，右侧 `.twb-card` 独立滚动；模块树去掉 `sticky`。
- 产品文档：卡内 `.twb-doc-split` 用 `grid-template-rows: minmax(0, 1fr)` 撑满卡高，目录与正文各自滚动；原 `.twb-doc-layout` 的 `align-items: start` 与目录 `max-height: 640px` 会被同一元素的新规则盖住，故这组规则放在 `styles.css` 末尾。
- 窄屏（容器 ≤800px / ≤1000px）仍上下堆叠，只让下半部滚动。
- 规格：`docs/modules/workbench.md` 的布局段补「需求列表与产品文档用固定双栏……窄屏时两栏上下堆叠，只让下半部滚动」。

### 交付文件
| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/src/client/styles.css` | `.twb-module-tree` 改 `align-items: stretch`；`.twb-tree-panel` 去 `sticky`、加 `overflow: auto`；新增 `.twb-page:has(.twb-split)`/`.twb-split` 固定双栏组与文件末尾的 `.twb-doc-split` 固定双栏组（含窄屏容器查询） |
| `packages/dev-workbench/src/client/modules/Requirements.tsx` | 根元素加 `twb-split` 类 |
| `packages/dev-workbench/src/client/modules/ProductDocs.tsx` | 双栏容器加 `twb-doc-split` 类 |
| `docs/modules/workbench.md` | 布局段补固定双栏说明（需求列表与产品文档两页） |

### 验证
- `pnpm verify`（cwd `code/`）：28 个测试文件 **298 项**通过（`styles.css` 无单测断言，只有 build 读取打包）。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors；重装进 test Profile 3094。
- 真实 Web 验收（Playwright，视口 1440×900，`page_errors: []`）：
  - 需求列表：滚动前后 `page.scrollTop` 恒 0、页头 top 恒 18、模块树 top 恒 180（`position: static`），右侧卡片 `clientHeight 698 / scrollHeight 1732`，滚轮 600 后 `card.scrollTop=600`，左栏与页头不动。
  - 写需求弹层：背景层 `position: fixed`、覆盖 1440×900 整屏，弹层 720×526 居中；点背景可关闭（`backdrop` 计数归 0）。
  - 产品文档：目录 `clientHeight 644 / scrollHeight 818`，正文 `clientHeight 644`，页面 `scrollTop` 恒 0；在目录上滚轮 400 后 `docTree.scrollTop=174`、正文与页头不动。
  - 截图：`tmp/dev-workbench/artifacts/layout-requirements-split.png`、`layout-requirements-dialog.png`、`layout-docs-split.png`（更早一轮的 `layout-req-split*.png` 为同组改动）。

### 未做
- 窄屏（视口 800px 以下）改为上下堆叠 + 整页滚动：第一版沿用固定双栏，390×844 下模块树吃掉 420px、右侧清单只剩 33px 高、文档正文只剩 79px，实测不可用；现在窄屏恢复 `.twb-page` 滚动，左栏限高 240px 独立滚动。390×844 实测：需求列表页高 4080、滚轮后 `page.scrollTop=500`、模块树限高 240；产品文档页高 999、目录 240、正文 246。截图 `tmp/dev-workbench/artifacts/layout-mobile-requirements.png`、`layout-mobile-docs.png`。
- 折叠模块树后的宽度自占用沿用既有 `twb-module-tree-collapsed`，本轮未改。



## 2026-10-31 工作台 M8：方案与开发任务页的卡片层级与文案收口

### 触发
用户原话（m01834）：「方案的开发任务，这个 UI 这个页面有几个卡片。有那个，没有那个 I 显示不好，没有 Padding。啊有就是还有一些过渡性的防御性注释在 UI 里面展示就很奇怪，看起起来就好像就没有必要写得这么，就是一些功能。 UI 上的功能它还还要解释一遍，很奇怪。优化一下。」实测（Playwright，视口 1560×1050）：开发任务页外层 `.twb-card` 包住 `.twb-workspace-grid`，三张来源卡与外层卡左边框贴死（x 都是 297）、相邻卡垂直间距 0，因为 grid 的 `gap` 只作用于列之间；aside「本次交给 Agent」标题直接贴边框；正文还留着「选择要带入开发任务的已采纳方案。」「可选择要包含的方案、测试计划和影响分析；未选择时包含全部可用来源。」这类解释功能本身的句子。

### 设计
- 卡片只有一层。`.twb-card` 只画边框与圆角，自身 padding 保持 0，正文一律进 `.twb-card-body`（`padding:14px 16px`、纵向 `gap:12px`），列表行沿用 `.twb-object-summary`；同列堆叠新增 `.twb-stack`（`gap:16px`）。理由：grid 的 `gap` 不作用在列内子元素，卡中卡再叠加会让标题左边界与留白错位。
- 开发任务页删掉包住整页的外层卡：`.twb-module` → `.twb-workspace-grid`，左列 `.twb-stack` 承载三张来源卡（已采纳方案 / 版本测试计划 / 提交影响分析，section-head 只留标题与计数，空态是 `.twb-card-body.twb-muted` 一句），右侧 `aside.twb-card` 用 section-head + card-body 装 `.twb-request-summary`、来源计数与主按钮。
- 文案只留用户需要的信息：删除开发任务页三处「选择要带入…」、右侧「可选择要包含…未选择时包含全部可用来源。」、与页头重复的「从已采纳方案、影响分析与测试计划整理开发任务。」；方案页 section-head 说明句（保留「8 条方案 · 6 条待处理」）、Empty 的「针对需求或反馈发起方案审阅。」、新建方案弹窗的「必填标题与描述；类型、模块与关联编号可留空由 Agent 判断。」。
- 空态不为了统一层级硬拆：没有来源时仍是单张卡 + `Empty`（标题「还没有可用来源」+ 下一步去哪），因为那时页面只有一件事。

### 交付文件
| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/src/client/modules/DevTasks.tsx` | 去掉整页外层卡，改 `.twb-module` + `.twb-workspace-grid`；左列 `.twb-stack` 三张来源卡；右侧卡改 section-head + card-body；删解释句与重复标题 |
| `packages/dev-workbench/src/client/modules/Proposals.tsx` | section-head 只留计数；Empty 去掉子句；新建方案弹窗去掉填写说明 |
| `packages/dev-workbench/src/client/styles.css` | 新增 `.twb-card-body`（14px 16px / gap 12）与 `.twb-stack`（gap 16），并注明「卡片自身无内边距」「列内堆叠由 twb-stack 负责」 |
| `packages/dev-workbench/tests/client/modules.test.ts` | 方案页断言改计数并断言说明句不再出现；新增开发任务页单层卡片与空态用例 |
| `docs/modules/workbench.md` | 「UI 文案与信息层级（2026-10-30）」补「卡片与版式（2026-10-31）」段（卡片只有一层、card-body、twb-stack、不重复页头目的、不解释功能本身） |

### 验证
- `npx vitest run packages/dev-workbench/tests/client/modules.test.ts`（cwd `code/`）：51 passed（改前 50）。新增用例断言 `.twb-card` 精确 4 张、不含三句解释文案、空态 1 张。
- `pnpm verify`（cwd `code/`）：exit 0，28 个测试文件 **299 项**（M7 为 298），typecheck / build / check-client 全过。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors；`plugin --profile test remove/add` 重装 3094 后 SHA256 与包内一致：`lib/client.js` **1C28D7C2545B8F24F4DC911BE924C8963170CA651767696F9F88187E4D0BA4C0**、`lib/host.js` **9A1FAAC1C620037BFCB3407D751336D95E0BE8467EB1730889115C8BF38B1207**（本轮只动客户端，host 未变）。
- 真实 Web（Playwright，`page_errors: []`）：技术方案页 section-head 现为「8 条方案 · 6 条待处理」；开发任务页 4 张 `.twb-card`（三张来源卡 x=296 w=920 y=156/307/421，aside x=1236 w=308），`.twb-card-body` 计算 padding 一律 `14px 16px`，`.twb-stack` 相邻间距 16 / 16（改前 0），`.twb-page .twb-card .twb-card` 计数 **0**；正文不再出现「选择要带入」「未选择时包含全部可用来源」。截图 `tmp/workflow-stage-gate/scratch/m7d-01-proposals.png`、`m7d-02-devtasks.png`。

### 未做
- 其他页面尚未统一到 `.twb-stack`：需求列表、测试用例、代码变更页仍是「外层卡 + 内层卡」的组织；本轮只在规格里定下版式约定，按需逐页收口。
- `.twb-card` 自身 padding 仍为 0（正文靠 card-body / object 行留白），没有为兼容旧结构改成「给卡加内边距」的方案。
- 窄屏（容器 ≤800px）没有重新截图复核；本轮只改层级与间距，双栏折叠逻辑未动。

## 2026-10-31 工作台页头：「刷新」并入右侧动作区

### 触发
用户原话（m00001）：「以刷新新按钮的位置可以，就显得很奇怪，不是。没有设计好。」实测（CDP 量取 3094 实例，视口 1600×1000）：`.twb-header` 是 `display:flex; justify-content:space-between` 的单行，普通页有 3 个直接子元素（标题 / 「刷新」的独立 `twb-header-actions` / 两个入口按钮的 `twb-header-actions`），space-between 把它们平均摊开，「刷新」单独浮在页头正中、左右都脱节；子页 4 个子元素时返回按钮、标题、刷新、入口同样被摊成四段。另有实现与规格不符：`activeSection !== 'config'` 让「刷新」在 Agent 执行记录页仍然出现，而 `docs/modules/workbench.md` 第 358 行要求两页都不出现。

### 设计
- 页头从「3～4 个平级子元素 + space-between」改为「两簇」：左簇 `.twb-header-lead`（`flex: 1 1 auto`）装「返回工作驾驶舱」与标题说明，右簇 `.twb-header-actions`（`flex: 0 1 auto`）是唯一的动作区。刷新不再参与 space-between 的三段均分，标题吃掉剩余空间，动作区整体贴右边缘。
- 动作区内部按「先页级、后工作区级」排序：页级「刷新」→ 1px 分隔线（`aria-hidden="true"`，纯视觉分组）→「Agent 执行记录」「项目配置」。理由：刷新作用于当前页数据快照，两个入口是工作区级导航，直接用间距并排会让三个按钮看起来是同一类，用户就分不清哪个是「对当前页做事」。
- 刷新按规格收敛：`const showRefresh = activeSection !== 'agents' && activeSection !== 'config'`，两页各自提供所需操作（执行记录页卡头有自己的刷新，配置页有「还原修改 / 保存设置」）。
- 窄屏不另写一套：容器 ≤600px 时页头本来就是 `flex-direction: column`，两簇自然上下堆叠，动作区改 `justify-content: flex-start` 并隐藏分隔线（竖线在堆叠布局里没有分组意义）。

### 交付文件
| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/src/client/Workbench.tsx` | `showRefresh` 常量；页头 JSX 重写为 `.twb-header-lead` + `.twb-header-actions` 两簇，刷新按钮与分隔线条件渲染 |
| `packages/dev-workbench/src/client/styles.css` | 新增 `.twb-header-lead` / `.twb-header-title{flex:1 1 auto}` / `.twb-header-actions{flex:0 1 auto}` / `.twb-header-divider`；`@container workbench (max-width:600px)` 内补 `.twb-header-lead{align-items:center}` 与 `.twb-header-divider{display:none}` |
| `packages/dev-workbench/tests/client/modules.test.ts` | 新增 `header()` 切片助手与 2 个用例：动作全部落在同一个右簇且顺序为「刷新 → 分隔线 → 执行记录 → 配置」；执行记录页与配置页页头不含「刷新」（按 header 切片断言，因为执行记录页卡头自身也有刷新按钮） |
| `docs/modules/workbench.md` | 新增「页头版式（2026-10-31）」小节：两簇划分、动作区内部顺序与分隔线、刷新只在有资产快照的页面出现、≤600px 堆叠且隐藏分隔线 |

### 验证
- `pnpm verify`（cwd `code/`）：28 个测试文件 **306 项**全过（M8 为 299），typecheck / build / check-client 全过；`pnpm pack:plugin` + `node tools/check-package.mjs` → 246 files, 10 Skills, 0 errors；重装 3094 后 `lib/client.js` SHA256 **B5C8C4338F4420334AB0655BB1EBE6613FFFC8CD2A5A8980BB896F74A0D039D8** 与源码构建一致。
- 真实 Web（CDP 原生量取，`tmp/header-refresh/artifacts`）：驾驶舱与需求列表页 `.twb-header` 直接子元素由 3 个降为 **2** 个，动作区一整簇贴右 —— 需求列表页「刷新」1246–1319、分隔线 x=1329、「Agent 执行记录」1340、「项目配置」1485–1584（与页头右缘齐平）；驾驶舱 1241–1579。Agent 执行记录页与项目配置页页头 `hasRefresh=false`、`hasDivider=false`、「返回工作驾驶舱」仍在最左（x=296）。容器 560px 时两簇堆叠（左簇 y=16 h=55、动作区 y=87），分隔线 `display:none`，三个按钮仍为一行 68–389，`scrollWidth==clientWidth` 无横向溢出。截图 `after-cockpit.png` / `after-requirements.png` / `after-agents.png` / `after-config.png` / `after-cockpit-narrow.png`，几何值同名 `.json`。
- 控制台只剩实例重启带出的会话释放告警（`Session reference ... is released`、`uiConversation.binding: unknown session`、`SlotAssemblyError: scope 'session-maybe'`）与连接重连提示，均来自我重启 3094 后浏览器里残留的旧会话；配置页本身渲染正常（页头 + 项目数据/解释器两组表单齐全）。

### 未做
- 页头动作区没有做「按钮过多时折叠成更多菜单」：现在最多 3 个按钮，容器 ≤600px 时靠 `flex-wrap` 换行已够；等到动作区超过 4 个再说。
- 本条设计变更没有登记到「项目管理 → 问题反馈」台账：反馈必须走工作台页面入口（`code/AGENTS.md` 铁律 3），本轮直接按用户口述改版式，未补登记。
- 其他页面的页头动作（如执行记录页卡头刷新、配置页保存/还原）版式未动，本轮只收口页头那一行。
## 2026-10-31 工作台 M9：项目管理入口收敛与工作区页面返回

### 触发

用户原话（m01070）：「现个项目管理的入口，好好规划一下。包括现在你的工作驾驶舱，它就不能新增项目什么的，就没有这个入口按钮。同时那个 Agent 执行记录，还有那个项目配置，你点进去了，它不能返回啊？没有返回按钮，它只能点左侧的导航才能返回去，就很奇怪。然后项目配置里面是不是有一个项目列表可以快速地移除、编辑什么的？感觉现在操作逻辑有点乱，不够清晰、简洁、明了。」四个可观察问题：驾驶舱没有任何项目动作入口；两个工作区级页面进页后只能靠侧栏返回；项目配置的项目列表没有行内操作；同类动作分散在菜单、弹层与列表，路径不一致。

### 设计

- 三条入口路径各管一段，不重复、不分叉：驾驶舱「总览范围」卡片右侧「新建 / 接入项目」主按钮与「项目设置」次按钮；内容导航「项目管理」菜单（新建 / 接入项目、继续初始化草稿、项目设置、移除当前项目…）；项目配置 · 项目列表每行「切换」「移除…」并配卡头「新建 / 接入项目」。
- 不删任何既有入口：页头「Agent 执行记录」「项目配置」保留；两页页头最左补「返回工作驾驶舱」，与驾驶舱「Agent 执行概况」卡头的「查看执行记录」形成往返闭环。
- 移除口径统一：行内与菜单打开同一个确认弹窗，目标是弹窗携带的 projectId，不再依赖「先切换当前项目」；仍要求 `expectedRevision`，过期写入按冲突返回。行内只有「切换」与「移除…」，不提供「编辑」——工作台没有项目改名接口，给了也是点了没反应。
- 项目弹层挂载点上移到工作台根节点：它原先只挂在项目选择器内部，而选择器只在有项目上下文的子页渲染，于是驾驶舱与项目配置这两个工作区级页面点入口只会改状态、不出现弹窗。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/src/client/Workbench.tsx` | `showBack` 常量；页头左簇加「返回工作驾驶舱」；`ProjectModal` 在根节点渲染（带 `key` 与 `busy`） |
| `packages/dev-workbench/src/client/Projects.tsx` | `ProjectModal` 导出；菜单加「项目设置」项；「移除当前项目…」携带当前项目 id；移除确认弹层用弹窗携带的 projectId 取名与路径；document 级 Esc 关闭 |
| `packages/dev-workbench/src/client/modules/Cockpit.tsx` | 「总览范围」卡片右侧「新建 / 接入项目」「项目设置」两个按钮 |
| `packages/dev-workbench/src/client/modules/ProjectConfig.tsx` | 项目列表加「操作」列（切换 / 移除…）、卡头「新建 / 接入项目」、说明文案 |
| `packages/dev-workbench/src/client/store.ts` | `ProjectDialog.projectId`；`openProjectDialog(mode, projectId?)` 按目标项目校验；`removeProject()` 移除弹窗指定的项目并只在移除当前项目时回退 |
| `packages/dev-workbench/tests/client/{modules,store,projects}.test.ts` | 新增 5 个用例（驾驶舱入口、两页返回、列表行操作、无项目上下文页面弹层、按目标项目移除）并让 `projects.test.ts` 的渲染助手同时挂上弹层 |
| `docs/modules/workbench.md` | 新增「项目管理入口与工作区页面返回（2026-10-31）」节；就地更新 4 处既有口径 |

### 台账

- `workspace/docs/功能模块/requirements.yaml`：新增 `DEV_WORKBENCH-PM-010`（P0 / high / draft，AC-001..007），`changes` 追加 PM-010 `created` 与 PM-001 `updated`（入口口径由 PM-010 承接）。
- `workspace/docs/功能模块/项目管理/README.md`：PM-010 八段正文 + 需求索引行 + 评审表行。
- `workspace/docs/功能模块/项目管理/功能用例.csv`：新增 `DEV_WORKBENCH_pm_entry_01..04`。
- `workspace/docs/功能模块/README.md`：项目管理条数 3 → 4。
- `workspace/docs/功能模块/proposals.yaml`：`PROP-20261031-003`（iterate / draft）。

### 验证

- `pnpm verify`（cwd `code/`）：28 个测试文件 **307 项**全过（M8 为 306），typecheck / build / check-client 全过。
- `python -X utf8 tools\lint-requirements.py ..\workspace`：`27 requirements, 122 ACs, 8 modules; 0 FAIL, 2 WARN`（WARN 仍是既有 GATEWAY-001/003 AC 少于 2 条）；`audit --json` 为 `PASS`，errors / warnings 为空。
- `pnpm pack:plugin` + `node tools\check-package.mjs`：246 files, 10 Skills, 0 errors；重装 test Profile（3094）后真机验收（1440×1000，`page_errors` 为空）：
  - AC-001 / AC-002：驾驶舱「总览范围」选择器 1 个，「新建 / 接入项目」「项目设置」各 1 个；点主按钮弹出「新建 / 接入项目」弹层（`role="dialog"`，标题同名），点背景后弹层计数归 0；「项目设置」落到项目配置页（返回按钮 1 个）。
  - AC-003：项目配置页与 Agent 执行记录页都有「返回工作驾驶舱」，驾驶舱与需求列表页都没有；点返回落回驾驶舱（`总览范围` 1 个）。
  - AC-004：项目列表 4 行，「操作」列存在，行内「切换」4 个、「移除…」4 个，当前项目标记 1 个。
  - AC-005 / AC-006：行内「移除…」弹出确认弹层，标题就是该行项目名（`开发工作台（自测）`）、含路径说明、含「同时删除本地项目目录」复选、确认按钮初始文案「确认移除项目」；点背景与按 Esc 都能关闭，项目数不变（4 → 4），没有误删。
  - AC-007：「项目管理」菜单 3 项（新建 / 接入项目、项目设置、移除当前项目…），点「项目设置」进入项目配置。
- 截图：`tmp/dev-workbench/artifacts/pm010-{cockpit-entry,create-dialog,config-list,remove-dialog,agents-back,project-menu}.png`。

### 过程中修正的缺陷

首轮真机发现驾驶舱点「新建 / 接入项目」毫无反应：`ProjectModal` 只挂在 `<Projects>` 内部，而 `<Projects>` 只在需要项目上下文的子页渲染（`needsProject`），驾驶舱、项目配置、Agent 执行记录都是工作区级页面。更糟的是移除弹层在点入口后不出现，等用户切到任一项目级页面时才突然盖住页面。修法：`ProjectModal` 改为导出并在 `Workbench.tsx` 根节点按 `state.projectDialog` 渲染，同时补一条守卫用例（无项目上下文的页面也要能弹出），并把规格里「项目弹层挂在工作台根节点」写成规则。

### 未做

- 项目改名 / 编辑能力仍不存在（需要后端接口与台账口径），列表行因此不给「编辑」。
- 「设为默认」没有放进列表行，仍在「项目默认设置」卡维护，避免同一设置两处入口。
- 弹层里的 Esc 关闭已改为 document 级监听，但没有做焦点陷阱增强（现有实现是 dialog 内 Tab 循环）。
- 本轮同样按用户口述直接改版式，没有走工作台「问题反馈 → 方案」登记通道。

## 2026-10-31 工作台 M9：全站卡片统一与通用 Card 组件

### 背景
- 用户反馈：方案页卡片大小与内边距不一、需求页 padding 也怪，要求全站卡片风格统一并给出通用卡片组件，避免每次开发 UI 各写一套。
- M8 只收口了「方案 / 开发任务」两页；其余页面仍是「外层大卡包内层卡」，且 20px 与 16px 内距混用。

### 落盘
- `src/client/ui.tsx` 新增通用组件 `Card`：`section.twb-card` + 可选 `.twb-section-head`（`h2` 带图标、一句 `description`、`.twb-flags` 里的 `actions`）+ `.twb-card-body`；`label` 决定 `aria-label`，`body={false}` 用于空状态这种没有标题正文的卡。
- `src/client/modules/Dashboard.tsx`：「风险与待处理」「项目内容」改用 `Card`（原来裸 `p`/`ul` 没有内距），空态改 `Card body={false}`。
- `src/client/styles.css` 追加「卡片尺度统一（2026-10-31）」段：三条同形兜底规则让 `.twb-card` / `.twb-asset-section` / `.twb-project-overview` 的直接子元素（`p`/`ul`/`ol`/`dl`/`blockquote`/`details`）自动带上卡内距；`.twb-credential` / `.twb-analysis-toolbar` / `.twb-impact-match` / `.twb-editor` / `.twb-overview` / `.twb-asset-warnings` 作卡直接子元素时补齐左右与上下内距；`.twb-tree-panel` 改为卡外观（背景、1px 边框、9px 圆角、`10px 10px 12px`）；`.twb-doc-split` 左右两栏内距改为令牌。
- 29 处页面带内距从手写 20px / 16px 改为 `var(--twb-card-pad-*)`：指标、面板标题、执行结果、运行指标、日志工具栏与日志体、设计说明、评审工具栏、证据、产物结论、文档正文、环境条、检查结果、运行体、窄屏筛选与用例工具栏、历史行、环境网格与动作区。有意保留 `.twb-environment` 子卡自身 15px 内距的对称设计与 `.twb-overview-projects > .twb-metric` 网格单元格内距。
- 卡片间距只留一个来源：`.twb-asset-section { margin-bottom: 0 }`，新增 `.twb-module > [role="tabpanel"]` 纵向 flex + `gap: var(--twb-card-gap)`。

### 测试
- 新增 `tests/client/card.test.ts`（7 条）：Card 标题行与正文、`body={false}` 不生成 `.twb-card-body`、三类卡共用同一条外观规则、30 余个内距选择器全部取令牌、没有页面把 `.twb-section-head` 左右内距归零（唯一例外 `.twb-editor > .twb-editor-footer`）、兜底规则存在、`.twb-tree-panel` 是卡。
- `tests/client/modules.test.ts` 新增「puts the overview panels on the shared card shape with the padded body」：概览里 `.twb-card` 恰好 2 张、`.twb-card-body` 2 个、两张卡的 `aria-label` 正确。
- 解析教训：断言 CSS 前必须先去注释（`/\*[\s\S]*?\*/g`）再拆规则，否则紧邻规则的注释会混进选择器，首跑因此 3 条失败。

### 验证
- `pnpm verify`（cwd `code/`）exit 0：29 个测试文件 315 项（M8 为 28/299），build 与 check-client 通过。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors。
- 部署后安装包与产物一致：`lib/client.js` 3451AF15AC0D650B67D5837A0D688E57FE2BB8503C7210229562EC6BECA8EF46。

### 真实 Web 验收（Playwright，1560×1050，pageerror 0）
- 16 个页面几何审计：全部 `low-inset=0`（容器内首个文字距边 <8px 判为贴边）；卡片数=驾驶舱 5 / 需求列表 2 / 产品文档 3 / 开发任务 4 / 接口与场景 2 / 测试执行 5 / 交付 3 / 项目配置 7。
- 卡片间距：接口与场景 `[20]`、交付 `[20, 20]`（修正前交付为 40）；交付首卡 `cardLeft=296`、标题 inset `15 / 17`；需求页左树 x=296 w=200 有边框圆角，右卡 x=516 与左树齐平。
- 截图：`tmp/workflow-stage-gate/scratch/m9b-01-automation.png`、`m9b-02-delivery.png`、`m9b-03-requirements.png`，以及 `m9-01`…`m9-05`。

### 未做
- 窄屏（<1200px）未重新逐页截图；`.twb-environment` 子卡 15px 与全局 16px 仍差 1px（有意保留，改它会破坏该子卡顶部标题与下面 15px 的内距对称）。

## 2026-10-31 工作台 M10：需求页折叠导航的竖排叠字修复与全站文字重叠审计

### 背景
- 用户反馈（m02175）：「需求页面的左侧，你下拉文字都叠在一起了」。
- 复现后确认不是展开态叠字，而是「折叠模块导航」后的折叠条：面板 44px、内距 `10px 10px 12px`（M9 我刚加的）→ 正文只剩 22px，「业务模块」被拆成 4 个单字竖排（每个 rect 12×15，y=192/209/226/243），40px 宽的折叠按钮顶在文字上；`.twb-tree-title` 此前没有 nowrap 与隐藏规则。

### 落盘
- `src/client/styles.css`（末尾「卡片尺度统一（2026-10-31）」段之后）新增：`.twb-module-tree-collapsed .twb-tree-panel { padding: 8px 0 0; align-items: center; overflow: hidden; }`、`.twb-module-tree-collapsed .twb-tree-title { width: 100%; justify-content: center; }`、`.twb-module-tree-collapsed .twb-tree-title > span { display: none; }`、`.twb-tree-title > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`。
- 曾用 `@container workbench-viewport (min-width: 801px)` 只在小屏隐藏标题，实测 1100 视口（容器 788）也不匹配，遂去掉 at-rule，改为折叠态无条件隐藏标题。
- `tests/client/card.test.ts` 新增「never squeezes the collapsed module tree title into stacked characters」：断言折叠态 padding `8px 0 0`、`overflow: hidden`、标题 `justify-content: center` 且 `width: 100%`、`> span` `white-space: nowrap`、折叠态 `> span` `display: none`，并断言折叠态规则写在 `.twb-tree-panel { background` 之后（顺序保证覆盖）。

### 验证
- `pnpm verify`（cwd `code/`）exit 0：29 个测试文件 316 项。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：246 files, 10 Skills, 0 errors。
- 部署后安装包与产物一致：`lib/client.js` BFADDEDDFA3383CDF35AF3A1C39243768F7DF73579040DD201410C9910A8AE4E。

### 真实 Web 验收（Playwright，pageerror 0）
- 折叠条：面板 44、`clientWidth 42 == scrollWidth 42`（修复前 `scrollWidth 62`）、标题 span `display:none` 且无 rect、展开按钮 40×34 完全落在面板内并居中、面板内可见文字 0。截图 `tmp/workflow-stage-gate/scratch/tree-final-1560-collapsed.png` 等 9 张。
- 展开态：1560 / 1280 / 1100 三个宽度 × scrollY 0 / 700，树面板 200（`clientWidth 198 == scrollWidth 198`）、23 条文字、两两相交 0。
- 全站文字重叠审计（`scratch/audit_pages_v3.py`，15 个页面 × 1560×900 与 1280×800 两个视口）：`overlapHits` 全 0、`pageerrors` 空。审计对 `main.twb` 内可见文字做两两相交检测，并跳过 `details:not([open])`、`display:none`、`opacity:0`、离屏与「被祖先滚动容器裁掉」的文字。

### 审计脚本的两个假阳性教训
- 关闭的 `<details>` 内容在新版 Chrome 里仍有布局盒（`content-visibility: hidden`），`getBoundingClientRect` 会返回 rect，落在后续行上造成上千条假重叠；必须先按 `details:not([open])` 过滤。
- `.twb-table-scroll` 这类 `overflow:auto` 容器会把超长表格裁掉，但被裁掉的文字仍有 rect；必须跳过「整块落在某个 `overflow != visible` 祖先之外」的 rect，否则「接口与场景」页会报一条 `getAgentDocumentTask` 压在「单接口用例」标题上的假重叠。
- 工作台不是 DSH 的默认页：审计第一页必须先点侧栏「工作驾驶舱」，否则 `main.twb` 不存在，`document.body` 兜底会把宿主侧栏（会话列表）的并行文字也算进来。
- `.twb-domain-tabs` 里的页签是 `role="tab"` 不是 `role="button"`，用 `get_by_role('button')` 会 10s 超时；用 `.twb-domain-tabs` 内的文本定位。

### 未做
- 窄屏（<1100px）未逐页截图；单页滚动到很靠下的位置未逐段审计（审计按当前视口做）。

## 2026-10-31 工作台 M11：默认项目配置（页头一键设默认 + 打开时按默认项目选中）

### 触发

用户原话（m00360，语音转写）：「呃目缺少一个默认项目的一个配置，导致我每次他都是要筛选。第一个项目但我可能要做第二个项目，所以说增加一个默认项目的一个配置。」实测（3094 实例）：工作区清单 `F:\AgentWork\dsh-base\project\DEV_WORKSPACE.yaml` 只有 `projects` 与 `projectsRoot`，没有 `defaultProjectId`，`selectProject` 于是回退到 `projects[0]`（dsh-workbench），用户每次打开都要手动把项目下拉切到第二个（ai-trading-os）。

根因不是「没实现」：`defaultProjectId` 的后端校验（`runtime/dev_workbench/projects.py:233` 的 `update_workspace_config`）、store 的选择优先级（`src/client/store.ts` 里「用户当前选中 > 工作区默认项目 > 列表首个」）和配置页的「项目默认设置」卡都早已存在。问题是这个设置只在「项目配置 → 项目默认设置」深处才有入口，用户在日常切项目的地方（页头项目下拉）看不到它，于是认为没有这个配置。

### 设计

- 优先级三档固定：当前会话仍有效的选中项目 → 工作区默认项目 `defaultProjectId` → 项目列表首个。前两档已存在，本轮只补入口与可见性，不改 fallback 顺序。
- 页头项目选择器旁的「项目管理」菜单新增一项：当前项目不是默认项目时是「设为默认项目」，已是默认项目时是「取消默认项目」（空串 = 清除语义，`DEV_WORKSPACE.yaml` 删键）。理由：设默认是「切换项目」时的意图，入口就放在切换的地方，一次点击完成，不用跳进项目配置页。
- 页头项目下拉里默认项目的选项文本追加「（默认）」，用户能看到下次打开会落在哪个项目。
- 两处入口写同一个字段，不设第二份状态：菜单只提交 `defaultProjectId`（不动 `projectsRoot`），配置页的「项目默认设置」卡仍同时管默认项目与默认项目目录，仍走 `expectedRevision` 校验。
- 配置页补一句口径文案：「打开工作台时的项目顺序：当前选中的项目 → 默认项目 → 列表首个。也可以在页头「项目」选择器旁的「项目管理」菜单里把当前项目一键设为默认。」，并同步改掉规格里「默认项目只在配置页维护」的旧口径。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/src/client/store.ts` | `updateWorkspaceConfig(patch, notice?)` 支持自定义提示；新增 `setDefaultProject(projectId)`：只写 `defaultProjectId`，提示「已将「X」设为默认项目。」/「已取消默认项目。」 |
| `packages/dev-workbench/src/client/Projects.tsx` | 引入 `Star`；`defaultProjectId` / `currentIsDefault` / `toggleDefault`；下拉选项对默认项目追加「（默认）」；「项目管理」菜单在「项目设置」之后加「设为默认项目 / 取消默认项目」 |
| `packages/dev-workbench/src/client/modules/ProjectConfig.tsx` | 「项目默认设置」卡补打开工作台的项目顺序与页头一键入口说明 |
| `packages/dev-workbench/tests/client/projects.test.ts` | `fixture` 增加 `defaultProjectId` 形参；新增 2 条用例：菜单设默认只提交 `defaultProjectId`（不含 `projectsRoot`）且写回 store；已是默认项目时下拉标记「（默认）」并提供「取消默认项目」 |
| `docs/modules/workbench.md` | 新增「默认项目与打开时的项目选择（2026-10-31）」小节（三档优先级表 + 两处入口 + 下拉标记）；改「项目管理入口」小节里「默认项目只在项目默认设置卡维护」的旧句 |

### 验证

- `pnpm verify`（cwd `code/`）：29 个测试文件 **318 项**全过，typecheck / build / check-client 全过。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：248 files, 11 Skills, 0 errors；重装 test Profile（3094）后 `lib/client.js` SHA256 **123009DD846FFE7C8160CEF6C00B618AE9017790F38D2F00B8D72D30F00A0F5A** 与源码构建一致。
- 真实 Web 验收（CDP 原生驱动 3094，1600×1000，脚本 `tmp/default-project/scratch/cdp-default.mjs` / `cdp-default2.mjs` / `cdp-config2.mjs`）：
  - 需求页页头「项目管理」菜单项为 `['新建 / 接入项目','项目设置','设为默认项目','移除当前项目…']`；当前项目先从 dsh-workbench 切到 ai-trading-os 后点「设为默认项目」，出现提示「已将「AI 交易操作系统（仅模拟交易）」设为默认项目。」，`DEV_WORKSPACE.yaml` 多出 `defaultProjectId: ai-trading-os`，下拉选项文本变为 `AI 交易操作系统（仅模拟交易）（默认）`。
  - 新会话（无手动选择）重新进入工作台 → 项目下拉值就是 `ai-trading-os`（列表首个是 dsh-workbench），证明默认项目确实优先于「列表首个」。
  - 菜单此时显示「取消默认项目」，点击后 `defaultProjectId` 从清单消失、下拉标记消失、菜单回到「设为默认项目」；验收结束把清单恢复成任务开始时的原状（不保留默认项目，等用户自己点一次）。
  - 项目配置页：「项目默认设置」卡里 `select[aria-label="默认项目"]` 选项为 `['不设置默认项目','开发工作台（自测）','AI 交易操作系统（仅模拟交易）']`，补的说明句渲染正常。
  - 截图：`tmp/default-project/artifacts/default-menu.png`、`default-set.png`、`default-landing.png`、`default-cleared.png`、`config-default.png`。

### 未做

- 没有把「设为默认」加到项目配置页的项目列表行：同一设置给三处入口会分叉，列表行只留「切换」「移除…」。
- 默认项目没有按用户/按会话记忆，也没有「最近打开过的项目」历史——一个工作区只有一个默认项目。
- 本条需求同样没有登记到工作台的需求/反馈台账（`code/AGENTS.md` 铁律：只能走页面入口），本轮按用户口述直接实现。

## 2026-11-01 工作台 M12：产品文档规范与 Agent 写作闭环

### 触发

用户原话（m00001，语音转写）：「产品文档也需要做一个规范……不同项目可以有一个通用模板……不是让 agent 随机发挥去写这个产品文档……我先写一个需求，需求我通过了，那这个时候我们要保持产品文档到最新。」实测（3094）：产品文档页只有只读浏览 + 「交给 Agent 梳理文档」「评估影响」两个只读交接，没有模板、没有状态、没有覆盖度；`runtime/dev_workbench/documents.py` 只做目录投影（`_title` / `_module_of`），从不判断「这篇文档是否符合规范」；`cli.py` 的 operation 列表里没有文档状态入口；仓库里唯一像产品文档的东西是 `workspace/docs/功能模块/项目管理/README.md` 顶部的「模块总览」片段，其余模块只有需求索引与八段正文——同样的问题由不同 Agent 写出来结构各不相同。

### 设计

规格：`docs/modules/workbench.md`「产品文档规范与 Agent 写作闭环（2026-11-01）」。

- **载体与分工**：产品文档写在 `<模块 docs 目录>/产品文档.md`（目录由台账 `modules[].docs` 声明），写「现在是什么样」；模块 README 保留需求索引、单条需求八段正文与评审表，写「历史上怎么定下来的」。两者不互相复制，项目级 `docs/PROJECT.md` 不并入。
- **12 章固定骨架**，标题统一写 `## <序号>. <标题>`，序号必须等于位置（机检比对标题文字时先剥掉 `N. ` 前缀）。缺章、乱序、改标题文字都是 error，禁止新增第 13 章。
- **第 8 章信息与权限必须是 A/B/C 三张表**：A 角色 × 对象 × 操作（允许/拒绝）、B 数据范围（归属规则/可见范围/脱敏字段）、C 越权与失败行为（场景/期望/错误码/是否审计）。本机单用户也要显式写结论，空表视为未写。
- **frontmatter 必填** `title / type: product-document / doc_id: PD-<模块编号>-001 / module_id / status / version / updated / owner / requirements[]`；`requirements` 与该模块台账 active 集合比对，漏覆盖记 stale。
- **机检单一实现** `runtime/dev_workbench/product_docs.py`（PD1–PD10），审计入口、`cli.py product-docs`、资产快照 `productDocs`、`tools/lint-product-docs.py` 四处共用同一份判定，避免「页面说合规、脚本说不合规」。
- **状态机** `missing → invalid → draft → stale → ok`，页面徽标文案固定为 待补 / 不合规 / 待确认 / 待同步 / 已确认。
- **阶段门**：需求基线之后插一道产品文档闸门，`missing | stale | invalid` 时 S2 停在「需求已进基线，产品文档待同步」并给「更新 N 个模块的产品文档」入口；`draft` 只写一句 detail，不拦阶段——草稿未评审不该卡住研发。
- **Agent 边界**：交接载荷 `AgentContext.documentTask` 只允许写目标模块的 `产品文档.md`，允许改 `version / updated / requirements / status(draft↔reviewing)` 与变更流水，不得改需求正文与状态、README 评审表、traceability 阈值；沿用「先草稿后落盘」，第一轮只出草稿与缺口清单。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 新增「产品文档规范与 Agent 写作闭环（2026-11-01）」整节（载体/12 章/三表/PD1–PD10/阶段门/Agent 边界/资产投影契约）；能力矩阵的技能数 10 → 11 |
| `packages/dev-workbench/runtime/dev_workbench/product_docs.py` | 新增 447 行：`product_doc_report(context)` / `render_product_docs(report)` / `REQUIRED_SECTIONS`(12) / `PERMISSION_BLOCKS`(A/B/C)；缺台账、坏 YAML、路径越界、单模块异常一律降级不抛 |
| `packages/dev-workbench/runtime/dev_workbench/assets.py` | 快照顶层插入 `productDocs`（位于 `qualityGates` 与 `summary` 之间），判定崩溃时降级 `available:false`，其余键名与顺序原样 |
| `packages/dev-workbench/runtime/dev_workbench/cli.py` | operation 列表加 `product-docs`（参数同 `audit`）；`--json` 输出投影，否则追加 `text` 每模块一行；仅 error 级 issue 退 1 |
| `packages/dev-workbench/runtime/workbench/status.py` | 新增 `product_docs_section`：invalid 记 error、missing/draft/stale 记 warning；`status()` 与 `render_status` 追加产品文档计数与告警行，既有 checks 与 next_action 一字未改 |
| `packages/dev-workbench/templates/docs/product-document.md` | 新增：12 章带序号骨架 + 逐章指引 + 全部表格表头（含 A/B/C 三张权限表） |
| `packages/dev-workbench/skills/product-doc-writing/SKILL.md` | 新增：先草稿后落盘、可写范围、12 章要求、ID 规则、PD1–PD10 自检、更新闭环、反模式、完成定义 |
| `tools/lint-product-docs.py` | 新增：薄封装，`--workspace/--project/--json`，error 级退 1；`--project` 可直接传项目目录 |
| `tools/check-package.mjs` | required 增加 `templates/docs/product-document.md`；Skill 计数 10 → 11 并校验两个 Skill 名 |
| `packages/dev-workbench/src/shared/api.ts` | 新增 `ProductDocsState / ProductDocsIssue / ProductDocsModule / ProductDocsView`，`AssetView.productDocs?` 可选 |
| `packages/dev-workbench/src/client/agent.ts` | 新增 `AgentContext.documentTask?`；仅在该字段存在时注入产品文档硬规则（唯一可写路径、允许改的字段、先草稿后落盘、完成定义） |
| `packages/dev-workbench/src/client/modules/ProductDocs.tsx` | 顶部「产品文档状态」卡（已确认 n/m、刷新、可折叠规范）、每模块徽标与唯一主按钮（按模板写产品文档 / 更新产品文档 / 已同步禁用），保留原两个只读交接 |
| `packages/dev-workbench/src/client/stages.ts` | 阶段顺序改为 需求基线 → 产品文档 → 方案 → 用例；`missing/stale/invalid` 时 S2 保持 current，`draft` 只写 detail |
| `packages/dev-workbench/tests/client/productDocs.test.ts` | 新增 12 例：状态文案与排序、按钮切换、`productDocs` 缺失与 `available:false` 两种降级、交接载荷、提示词注入 |
| `packages/dev-workbench/tests/client/stages.test.ts` | 新增 7 例 S2 分支（缺文档/待同步/不合规/草稿不拦/降级/无 active 需求） |
| `tests/python/test_product_docs.py` | 新增 55 例：PD1–PD10 逐条、投影键集合、summary 自洽、快照降级、CLI 与 lint 退出码 |
| `tests/python/test_product_doc_template.py` | 新增 6 例：模板/Skill 骨架、序号标题、A/B/C 表头 |
| `tests/python/test_lint_requirements.py` | `run_lint()` 补 `PYTHONIOENCODING=utf-8`（Windows 子进程中文 stdout 断言假失败，与产品代码无关） |
| `workspace/AGENTS.md`、`workspace/docs/功能模块/README.md` | 资产表加产品文档行与写作规则第 9 条；模块索引加「产品文档」列，新增「五、产品文档规范」（含权限三表口径） |
| `workspace/docs/功能模块/requirements.yaml`、`项目管理/需求管理/README.md` | 登记 `DEV_WORKBENCH-PM-011`（status: draft，模板生成 + 随基线同步），含八段正文与评审表行 |
| `workspace/docs/功能模块/**/产品文档.md` | 新增 7 份、改 2 份，共 8 个模块（网关 / 项目管理 + 4 个子模块 / 工作驾驶舱 / Agent 执行记录），全部 12 章 + A/B/C 三表，`status: draft`、`version: v0.1` |

### 验证

- `pnpm verify`（cwd `code/`）：30 个测试文件 **337 项**全过，typecheck / build / check-client 全过。
- `python -m pytest tests/python -q`：**548 passed, 1 skipped**（0 failed）。
- 真实工作区跑机检（`cli.py product-docs --workspace F:\AgentWork\dsh-base\project --project dsh-workbench --json`）：exit 0，`summary={modules:8, ok:0, draft:8, stale:0, missing:0, invalid:0}`，8 个模块 `state=draft`、`issues=[]`；`assets.productDocs` 存在且 `available:true`；`tools/lint-product-docs.py --project ..\workspace` exit 0。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：**249 files, 11 Skills, 0 errors**；包 SHA256 **8530AF348D78E165E221AA71D2AC2F7F464F90AE97D26A0C6BDBDDF43620ED47**；先 `remove` 再 `add` 装回 test Profile（3094），`lib/client.js` 落盘时间 17:29，启动日志无报错。
- 真实 Web 验收（CDP 原生驱动 3094，1600×1000，脚本 `tmp/product-docs-lead/scratch/cdp-product-docs.mjs` / `cdp-product-docs2.mjs`）：
  - 项目 `dsh-workbench`：页头汇总「已确认 0/8」，8 个模块徽标全是「待确认」，每模块一个「更新产品文档」按钮，无「产品文档状态待确认」降级提示，页面无 error 节点。
  - 项目 `ai-trading-os`（11 个模块、0 个产品文档）：全部「待补」+「按模板写产品文档」，验证缺失态。
  - 规范折叠面板文案已为新口径：「12 章固定骨架 · A/B/C 权限三表必填 · 需求进基线后同步」，第 8 章列表项为「8 信息与权限（A/B/C 权限三表必填）」，正文写明「须写 A/B/C 三张表」。
  - 截图：`tmp/product-docs-lead/artifacts/product-docs-page.png`、`product-docs-dsh-workbench.png`、`product-docs-spec.png`。

### 未做

- 阶段门的产品文档分支（`missing/stale/invalid` 时 S2 停在「需求已进基线，产品文档待同步」）只有 `stages.test.ts` 7 例覆盖：当前两个项目都不满足「需求全部进基线 + 产品文档缺失/过期」的组合（ai-trading-os 没有需求，dsh-workbench 还有 draft 需求），未在真实 UI 上触发验证。
- 交接按钮未在真实会话里点开验证：点击会真起一个 Agent 会话并携带写文件的硬规则，本轮按「不制造无用会话」处理，payload 由 `productDocs.test.ts` 断言。
- 8 份产品文档全部 `status: draft`，需要人工复核后才可改 `reviewing/active`；`已确认 0/8` 就是这个意思，不是机检失败。
- 模板版本冻结 / 提示词三层绑定 / 受管文档生成任务闭环（REQ-007~010）仍未做，仍是 draft 设计。
- `DEV_WORKBENCH-PM-011` 登记在子模块「项目管理/需求管理」，而 PM-001/008/009/010 挂在父模块「项目管理」，归属需人工确认后再改。

## 2026-11-01 工作台 M13：项目约定随初始化落地 + 产品文档去掉需求阶段分析

### 触发

用户原话（m00461 / m00478，语音转写）：「一个项目……它不在这个工作台下面，它就不知道。所以说初始化的时候，尽量把一些约束还是要初始化到 README 里面，知道那个其他的知道怎么去怎么去写，怎么归档。完了之后需要把现在两个项目去整理一下。同时你要注意，我看到现在有的产品文档里面，它只是需求阶段的去分析的东西，它也在这里，感觉不太对。所以说你现在要做这两个事情。」

实测两个问题都成立：

- 新建项目的 `_stage_project` 硬编码了两段极短的 README / AGENTS 正文，其中没有任何「产品文档 12 章」「怎么归档」「怎么自检」的约束；外部 Agent（Codex / Claude 直接打开仓库）读不到工作台里的技能与机检，只能靠猜。
- 8 份产品文档里混进了需求阶段的内容（`需求阶段` / `需求分析` / `候选方案` / `取舍` / `排期` / `进度` 等词命中 65 处）：第 1 章写成一屏痛点推导，章末还挂着「事实来源：本模块 README（577 行，状态 draft）登记 11 条需求，全部为 draft」这类台账统计与 `Proposals.tsx` 代码路径。

### 设计

规格：`docs/modules/workbench.md`「产品文档规范与 Agent 写作闭环」新增「写作硬规则 5」+ PD11，并新增整节「新建项目的约束初始化与外部 Agent 协作（2026-11-01）」。

- **产品文档不是需求分析报告**：痛点推导、方案取舍与候选对比、优先级讨论、评审过程、排期与里程碑、任务拆解、需求状态与进度、台账统计数字一律不进正文；第 1 章只留「问题陈述 + 不做的后果」各一两句；取舍理由留在需求正文或技术方案，状态与进度只体现在第 5 章状态机表。
- **机检 PD11**：扫描第 12 章以前的正文（含表格，不含 frontmatter），命中 15 词之一即 error，文案带命中的词与**文件行号**；第 12 章豁免（待确认问题与变更流水天然引用需求与版本）；`优先级` 与 `计划` 不进词表，避免误伤页面描述。state 判定顺序不变，命中即 `invalid`。
- **约束随初始化落地**：`executeProjectInit` 固定写三份文件，正文来自插件包模板、`project_init.py` 不硬编码——`README.md`（人读：目录分工 / 需求怎么写 / 产品文档怎么写 / 归档位置 / 自检命令 / 禁止事项 / 外部 Agent 边界）、`AGENTS.md`（Agent 入口：同源更短的命令化硬规则）、`workspace/docs/产品文档模板.md`（12 章骨架随项目落地一份，外部 Agent 直接照抄）。模板里只有项目名、项目 ID、资产目录三个占位，其余正文项目间完全一致。
- **已有项目只提示不改写**：文件已存在一律跳过并在 warnings 记「已存在，未覆盖」；项目配置页按只读投影 `conventions` 显示「项目约定未初始化」与缺失文件路径。
- **两个既有项目按现状写入**：dsh-workbench 补根 README 的「项目约定」六件事 + 根 AGENTS.md 第五节 7 条硬规则 + `workspace/docs/产品文档模板.md`；ai-trading-os 保持它自己的 `workspace/docs/requirements/` 四级需求结构与 `docs/product/` 派生层，不硬套工作台命名，只补「项目约定」与「文档写作与归档」两节。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 「写作硬规则 5」+ PD11 行与口径段；新增「新建项目的约束初始化与外部 Agent 协作（2026-11-01）」整节（三份文件表、README 六件事、已有项目、`conventions` 投影契约、与外部 Agent 的边界） |
| `packages/dev-workbench/templates/projects/_template/README.md` | 新增 92 行：项目约定入口，七节（目录分工 / 需求怎么写 / 产品文档怎么写 / 归档在哪 / 自检清单 / 禁止事项 / 外部 Agent 的边界），八段命名与工作台模块 README 逐字一致 |
| `packages/dev-workbench/templates/projects/_template/AGENTS.md` | 重写 45 行：五节命令化硬规则，保留原有测试资产段落原文；产品文档一节写明「不写需求阶段的分析」 |
| `packages/dev-workbench/runtime/dev_workbench/project_init.py` | `_stage_project(state_dir, draft, warnings=None)` 改读包内模板（`Path(__file__).resolve().parents[2]/"templates"`，不依赖 cwd），替换三个占位并生成三份文件；缺模板退化为最小正文并记 warning；merge 时已存在不覆盖 |
| `packages/dev-workbench/runtime/dev_workbench/product_docs.py` | 新增 PD11：`REQUIREMENT_STAGE_WORDS`（15 词）、`_stage_words()`（重叠取最长匹配）、`_requirement_stage_issues()`；`_frontmatter()` 多返回 `offset` 以便报文件行号 |
| `packages/dev-workbench/runtime/dev_workbench/project_settings.py` | 新增 `PROJECT_CONVENTIONS` 与 `project_conventions(context)` → `{ok, present, missing, checked}`，异常降级带 `error` 不抛 |
| `packages/dev-workbench/runtime/dev_workbench/cli.py` | `project` / `project-settings` 投影增加 `conventions` |
| `packages/dev-workbench/skills/product-doc-writing/SKILL.md` | §3 增加硬要求 4「只写当前成立的产品定义」；§5 扩到 PD1–PD11 并补判据；§7 反模式补第 9、10 条 |
| `packages/dev-workbench/src/client/agent.ts` | 产品文档硬规则块补「不得写需求阶段的分析」，列出豁免范围与 PD11 |
| `packages/dev-workbench/src/client/modules/ProductDocs.tsx` | 规范折叠面板补「只写当前状态：需求阶段的分析、进度与台账统计不进正文（PD11）」 |
| `packages/dev-workbench/src/client/modules/ProjectConfig.tsx` | 新增提示卡「项目约定未初始化」：列 `missing` 路径 + 外部 Agent 说明；`ok === true` 或字段缺失时零渲染 |
| `packages/dev-workbench/src/shared/api.ts` | 新增 `ProjectConventions`，`ProjectView.conventions?` 可选 |
| `packages/dev-workbench/tests/client/{productDocs,modules}.test.ts` | 新增 2 例（PD11 文案与提示词注入、约定提示卡的展示与不展示），原有用例全留 |
| `packages/dev-workbench/tests/python/{test_product_docs,test_project_init,test_project_settings}.py` | PD11 新增 21 例（15 词、第 12 章豁免、表格扫描、重叠词、行号、命中转 invalid）；初始化新增 3 例（占位替换、三件套生成、已存在不覆盖、缺模板降级）；约定投影新增 5 例 |
| `tools/check-package.mjs` | required 增加 `templates/projects/_template/{README,AGENTS}.md` |
| `README.md`、`AGENTS.md`（仓库根） | 新增「项目约定（不在工作台时怎么改）」六小节与顶部导航；AGENTS.md 追加第五节 7 条硬规则；§三.2 补「不在工作台时按第五节执行」以消除与原铁律的矛盾 |
| `workspace/docs/产品文档模板.md` | 新增 156 行：12 章骨架随项目落地一份，占位换成真实项目值 |
| `workspace/docs/功能模块/**/产品文档.md` | 8 份统一清理：第 1 章压成问题 + 后果，删台账叙述与代码路径，PD11 词表 65 处清零，补「行为依据：需求 DEV_WORKBENCH-XXX」，`version: v0.2`、`updated: 2026-11-01`、变更流水各加一行 |
| `/ai-trading-os/README.md`、`/ai-trading-os/AGENTS.md`（仓库外） | 各补「项目约定」与「文档写作与归档」两节，按其 `workspace/docs/requirements/` 与 `docs/product/` 现状写 |

### 验证

- `pnpm verify`（cwd `code/`）：30 个测试文件 **339 项**全过；typecheck / build / check-client 全过；`node tools/check-content.mjs` → 32 documents / 47 links / 9 JS，0 errors。
- `python -m pytest tests/python -q`：**576 passed, 1 skipped**（原 548，本轮 +28）。
- 真实工作区：`cli.py product-docs --workspace F:\AgentWork\dsh-base\project --project dsh-workbench --json` → `summary={modules:8, ok:0, draft:8, stale:0, missing:0, invalid:0}`、`available:true`；`tools/lint-product-docs.py --project ..\workspace` → 8 行全 0 问题、退出码 0；`cli.py project --json` → `conventions={ok:true, present:[README.md, AGENTS.md, docs/产品文档模板.md], missing:[]}`。
- PD11 反向验证：把真实产品文档复制到临时目录并插入「进度」→ `PD11 正文出现需求阶段内容：进度（第 41 行）`、`state=invalid`、退出码 1。
- `pnpm pack:plugin` + `node tools/check-package.mjs`：**250 files, 11 Skills, 0 errors**；包 SHA256 **7FE7AB7ACAB6538616BA0BA252DB0CE11C36AB00CC93055864969BE4A2410AE2**；先 `remove` 再 `add` 装回 test Profile（3094）。
- 真实 Web 验收（headless Chrome + CDP，1600×1000，脚本 `tmp/m13-acceptance/scratch/cdp-m13*.mjs`）：
  - 开发工作台（自测）· 产品文档页：页头「已确认 0/8」，8 个模块全「待确认」，每模块一个「更新产品文档」；展开规范面板可见「须写 A/B/C 三张表……只写当前状态：需求阶段的分析、进度与台账统计不进正文（PD11）」；无降级提示、无错误横幅、无 error 节点。
  - AI 交易操作系统 · 产品文档页：11 个模块全「待补」+「按模板写产品文档」（该项目尚无模块产品文档）。
  - 开发工作台 · 项目配置页：**不显**示「项目约定未初始化」（三份文件齐全）。
  - AI 交易操作系统 · 项目配置页：显示提示卡，正文列出「缺少以下文件：docs/产品文档模板.md」，与 `conventions.missing` 一致。
  - 截图：`tmp/m13-acceptance/artifacts/{m13b-product-docs-workbench,m13c-config-workbench,m13-project-config-ai-trading-os}.png`。

### 未做

- 两个既有项目里只补了约定与模板，没有为其补写模块产品文档（ai-trading-os 的 `product-docs` 仍报 11 个 `missing`）；它的 `workspace/docs/product/` 派生层与工作台 12 章载体是两套口径，`workspace/AGENTS.md` §十.5 已登记该偏差，本轮不改写。
- ai-trading-os 的既有索引漂移未修（`README.md` §三 只列 A1~A6，磁盘已有 `A7-ui-shell/`；A3 正文写「M1~M9」，实际有 `M10-strategy-pool.md`）——超出本轮授权，留给人工评审。
- 新建项目的初始化只在 pytest 里验证过三件套生成与占位替换，没有在真实 UI 上跑一次「新建项目」全流程。
- 切换项目时项目配置页偶发一条错误横幅「client api: testWorkbench/task failed: Failed to fetch」（切换瞬间的请求中断，冷启动与单独进入该页均无），本轮未归因，也未改动该链路的代码。
- 8 份产品文档仍全部 `status: draft`（`已确认 0/8`），需人工复核后才能改 `reviewing` / `active`。

## 2026-10-31 工作台页头：「返回工作驾驶舱」并入右侧动作区

### 触发

用户反馈「返回工作驾驶舱还是放在右上角不要放在最左边显示到奇怪」。上一轮把页头收敛成左右两簇时，「返回工作驾驶舱」留在左簇、排在标题之前：它和标题抢同一个起点，页头看起来有两个开头，而且离它真正要回去的那两个入口（同属页头动作区的「Agent 执行记录」「项目配置」）隔了整行页头，像个装饰按钮。

### 设计

- 左簇只放标题与说明；「返回工作驾驶舱」移到右簇（页头动作区）的最前面。
- 动作区分两组：先「就地动作」（返回上一级、刷新当前页），再用 1px 分隔线接工作区级入口「Agent 执行记录」「项目配置」。分隔线的出现条件从 `showRefresh` 改成 `showBack || showRefresh`，因此两种页面形态都是「一个就地动作 + 分隔线 + 两个入口」：`返回工作驾驶舱 | Agent 执行记录 · 项目配置`（Agent 执行记录、项目配置页）与 `刷新 | Agent 执行记录 · 项目配置`（驾驶舱与各域子页）。
- 窄屏（容器 ≤600px）仍是标题一行、动作区一行并左对齐、分隔线隐藏，返回按钮随动作区落到第二行首位。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 「工作区级页面的返回」改口径（返回按钮在右上动作区首项，并写明理由）；「页头版式」表与条目改为「就地动作 + 分隔线 + 两个入口」，补两种页面形态与窄屏行为 |
| `src/client/Workbench.tsx` | `showBack` 按钮从 `.twb-header-lead` 移入 `.twb-header-actions` 首位；分隔线条件改 `(showBack \|\| showRefresh)` |
| `tests/client/modules.test.ts` | 新增 `keeps the workspace back button inside the right-hand action cluster`（左簇不含返回、动作区内顺序为 返回 → 分隔线 → 执行记录 → 配置）；原「一个右侧动作簇」用例的注释同步 |

### 验证

- `pnpm verify`（cwd `code/`）：30 个测试文件 **340 项**全过；typecheck / build / check-client 全过。
- `pnpm pack:plugin` + `node tools/check-package.mjs` → **250 files, 11 Skills, 0 errors**；包 SHA256 `7FE7AB7ACAB6538616BA0BA252DB0CE11C36AB00CC93055864969BE4A2410AE2`；先 `remove` 再 `add` 装回 test Profile（3094）；源码构建与已安装 `lib/client.js` SHA256 均为 `8F1DB0CE65844701257B19FDD09C3B5694590CAA7E673CD3968D101F63E8A1C8`。
- 真实 Web 验收（headless Chrome + CDP，1600×1000，视口 1584，header x=296 w=1272；脚本 `tmp/back-button/scratch/cdp-back.mjs`）：
  - Agent 执行记录页：页头直接子元素 2 个（`.twb-header-lead` 296..1149、`.twb-header-actions` 1165..1568）；按钮「返回工作驾驶舱」1165（138 宽）、「Agent 执行记录」1324（`aria-current=page`）、「项目配置」1469；分隔线 x=1313 可见，且返回按钮的父元素就是 `.twb-header-actions`；无「刷新」。
  - 项目配置页：动作区 1160..1563，返回 1160、执行记录 1319、配置 1464（`aria-current=page`），分隔线 1308，无「刷新」。
  - 驾驶舱：动作区 1230..1568，刷新 1230、执行记录 1324、配置 1469，分隔线 1313，无返回按钮；三种页面页头高度都是 54、按钮同一行 y=18。
  - 点「返回工作驾驶舱」回到驾驶舱（动作区恢复为「刷新 | 执行记录 · 配置」）。
  - 窄屏 560×900：页头两行（lead y=16 h=55、actions y=87），动作区左对齐，返回 68、执行记录 212、配置 355，分隔线 `display:none`，`scrollWidth == clientWidth == 560` 无横向溢出。
  - 截图：`tmp/back-button/artifacts/{back-agents,back-config,back-cockpit,back-returned,back-agents-narrow,back-config-narrow}.png`，同名 json 是量到的几何值。

### 未做

- 页头动作区超过 4 个按钮时仍不折叠，也不进「更多」菜单。
- 本条设计变更没登记到问题反馈台账（`code/AGENTS.md` 铁律：反馈只能走工作台页面入口）。
- 与并行的 M13 收尾在同一个工作副本里进行，本轮没有 `git commit`。

## 2026-11-01 产品文档页：只留文档浏览（去掉状态卡与规范面板）

### 触发

用户原话：「在产品文档页产品文档状态，面产品文档规范，你前端页面不需要展示，你就直接展示产品文档就行了」（m00666）。页面顶部那张「产品文档状态」卡（状态徽标、`已确认 N/M`、`覆盖率 x/y`、每模块「更新产品文档」「查看问题」）与折叠的「产品文档规范（12 章固定骨架）」面板都属于机检口径，用户认为不该占界面。

### 设计

- 页面收敛成一张「产品文档」卡：卡头「刷新文档」「交给 Agent 梳理文档」（项目还没有任何产品文档时追加「按模板写第一份产品文档」）+ 文档树（搜索、按模块分组）+ 阅读器（标题、路径与体积、正文）。
- 状态与规范不再进界面：机检结论仍由 `assets.productDocs` 投影提供，服务概览阶段卡与阶段门；12 章骨架仍随交接载荷（`templatePath` + 必填章节与禁用词）下发。
- 写入入口贴着文档本身：空文档区 → 「按模板写第一份产品文档」；打开某模块的产品文档 → 文档头部「更新产品文档 / 按模板写产品文档 / 已同步」。
- 唯一例外：快照算不出 `productDocs`（字段缺失或 `available=false`）时保留一行 `twb-muted` 提示并附 `errors`，避免无依据时默认合规。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 新增「### 产品文档页版式（2026-11-01）」；「更新闭环」入口条改为贴着文档的两处；机检口径条去掉「产品文档页」 |
| `src/client/modules/ProductDocs.tsx` | 删除状态卡与规范面板（含 `expanded` / 状态徽标 / 覆盖率 / 问题明细 / `PRODUCT_DOC_STATE_TONES` / `ShieldCheck`）；新增 `currentModule` / `currentAction` / `pristine` / `statusWarning`，写入按钮进 `twb-doc-head`，首份文档按钮进空状态 |
| `tests/client/productDocs.test.ts` | `fixture(productDocs?, documents = [authDoc])`；两个状态展示用例改写为「只渲染文档」「骨架不进页面」；首份文档入口用例加「有文档时不出现」；浏览入口用例断言「更新产品文档」并去掉「刷新状态」 |

### 验证

- `pnpm verify`（cwd `code/`）：30 个测试文件 **340 项**全过；typecheck / build / check-client 全过（stderr 只有既存 `useLayoutEffect does nothing on the server`）。
- `pnpm pack:plugin` + `node tools/check-package.mjs` → **250 files, 11 Skills, 0 errors**；包 SHA256 `4DDB77DAF3AABC895A84C22A9AA46525DFDE8AAF32D8AA35AE0D2A354CD18091`；先 `remove` 再 `add` 装回 test Profile（3094）；源码构建与已安装 `lib/client.js` SHA256 均为 `8D1207395B2BDB0AE99D271FAB225B9DF3C4530F8907D737B77E7578F89B2CA6`。
- 真实 Web 验收（headless Chrome + CDP 9335，1600×1000，视口 1584；脚本 `tmp/product-docs/scratch/cdp-docs.mjs`、`cdp-docs2.mjs`）：
  - 需求 → 产品文档：`.twb-product-docs-status`、`.twb-product-doc-spec`、`.twb-product-doc-row` 三个选择器全部不存在；`.twb-doc-tree` 存在（抽样 12 项，分组为 A1/A2/A3…），卡头按钮只有「刷新文档」「交给 Agent 梳理文档」；`scrollWidth == clientWidth == 1584`。
  - 打开 README 类文档：文档头部只有「评估影响」「关闭」；打开 `docs/requirements/A1-cockpit/产品文档.md`（18 KiB）：文档头部出现「更新产品文档」「评估影响」「关闭」，状态卡与规范面板仍不存在。
  - 截图与量取：`tmp/product-docs/artifacts/{docs-requirements,docs-page,docs-open,docs-write-entry}.png` 与同名 json。

### 未做

- 产品文档需求里「每个模块显示 state 与 activeRequirements/coveredRequirements 计数」一条 AC 与本次界面口径冲突，未改需求正文，需走需求变更流程由人更新台账。
- 概览阶段卡仍保留「更新 N 个模块的产品文档」入口，点进来后要先在文档树里打开某模块的产品文档才能点「更新产品文档」，中间少一步直达。
- 状态投影字段（`summary`、`issues`、`missingSections` 等）仍在快照与类型里，只是页面不再渲染；清理属于后续接口收敛。
- 本条设计变更没登记到问题反馈台账（`code/AGENTS.md` 铁律：反馈只能走工作台页面入口）。

## 2026-11-01 工作台 M14：ai-trading-os 产品文档口径统一到 12 章规范

### 触发

M13 收尾时向用户报告三件待定，其中第一条是 ai-trading-os 有两套产品文档口径：`workspace/docs/product/` 是手写的派生层（overview / user-journeys / capability-map / ui-guide / roadmap / glossary），工作台 12 章规范则要求 `docs/requirements/<模块>/产品文档.md`，因此 `product-docs` 对该项目报 11 个模块 missing。用户回答两字：「统一」（m00675）。

### 设计

- **台账是模块的唯一定义处**：`workspace/docs/功能模块/requirements.yaml` 的 `modules` 从「11 个文档目录」收敛为 7 个业务模块（A1 驾驶舱 / A2 交易员 Agent / A3 研究台 / A4 模拟交易 / A5 数据与账本 / A6 运维与配置 / A7 界面外壳），每个模块的 `docs` 目录同时承载需求档与该模块的 12 章 `产品文档.md`；`docs/product`、`docs/benchmark`、`docs/reference`、`docs/requirements` 根这些非业务目录不再声明为模块，仍可浏览但不参与产品文档机检。
- **7 份模块产品文档**按包内 `templates/docs/product-document.md` 写：12 章固定顺序、第 8 章 A/B/C 三表、来源需求列；`status: draft` / `version: v0.1` / `requirements: []`（该项目需求台账尚为空），来源需求列填项目内既有编号（如 `A3-M4-F02`），拿不准写 `—` 并在第 12 章 Q 行写「待迁移到需求台账」。
- **`docs/product/` 退役为历史层**：README 重写为历史层导航（六篇 → 去向模块的映射表），六个文件加历史层横幅并改 `status: historical`，正文不删；`05-roadmap` 明确不属于产品文档内容（对应 PD11）。
- 两个项目的 `workspace/docs/产品文档模板.md` 都由包内模板派生，只替换「使用方式 / 本项目取值」两段，12 章骨架与 A/B/C 三表逐字保留。
- 本轮不改插件代码，验证靠机检与真实页面，不重新打包。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `ai-trading-os/workspace/docs/功能模块/requirements.yaml` | `modules` 收敛为 7 个业务模块（A7 为新增声明），头部注释改写为「modules 声明业务模块，各模块 docs 目录承载需求档与该模块产品文档」 |
| `ai-trading-os/workspace/docs/requirements/{A1-cockpit,A2-trader-agents,A3-research-desk,A4-paper-trading,A5-ledger-data,A6-ops,A7-ui-shell}/产品文档.md` | 新建 7 份 12 章产品文档（213 / 222 / 259 / 217 / 222 / 225 / 237 行，`PD-A1-001`…`PD-A7-001`，全 draft） |
| `ai-trading-os/workspace/docs/product/{README,01-overview,02-user-journeys,03-capability-map,04-ui-guide,05-roadmap,06-glossary-and-limits}.md` | 退役为历史层：README 改为导航与去向映射，六个文件加横幅并改 `status: historical` |
| `ai-trading-os/workspace/docs/产品文档模板.md` | 新建（174 行），由包内模板派生，写入本项目载体、`module_id`、`doc_id` 与机检命令 |
| `ai-trading-os/README.md` | §三 补 `A7-ui-shell`、A3 改 M1~M10、补 M10 行；§十二 加「产品文档唯一口径」；目录树补模块产品文档、`产品文档模板.md`、`功能模块/`、`product/（历史层）` |
| `ai-trading-os/workspace/docs/README.md` | §一 换成 7 模块产品文档表（模块 / 链接 / `module_id` / `doc_id`）+ 模板 + 历史层；读文档顺序改为「先模板，再按模块读产品文档」；A3 补 M10；§五 第 5 条改为产品文档口径（含 PD11 与 A/B/C 三表） |
| `ai-trading-os/AGENTS.md`、`ai-trading-os/workspace/AGENTS.md` | §七/§八 与 §一/§二.5/§三/§四/§五 改口径；§十.5 由「两套口径偏差」重写为「已统一（2026-11-01）」 |

### 验证

- `python -m dev_workbench.cli product-docs --project ai-trading-os --json` → `available: true`、`summary={modules:7, ok:0, draft:7, stale:0, missing:0, invalid:0}`、`errors`/`warnings` 空、每模块 `issues` 为 0；改台账时为 7 个 missing，写完后归零。
- `python tools/lint-product-docs.py` 两个项目均 exit 0：ai-trading-os `modules=7 ok=0 draft=7 missing=0 invalid=0`；dsh-workbench `modules=8 ok=0 draft=8 missing=0 invalid=0`。
- `cli.py project --json` 的 `conventions` 两个项目均 `{ok: true, present: [README.md, AGENTS.md, docs/产品文档模板.md]}`。
- ai-trading-os 相对链接体检（排除 `tmp/req-archive-20261031/requirements-backup/` 历史快照，其自身 67 条悬空链接与本次无关）：139 个 Markdown / 1445 条相对链接 / 0 missing。
- 真实 Web 验收（test Profile 3094，headless Chrome + CDP 9334，脚本 `tmp/m14-acceptance/scratch/cdp-m14.mjs`）：切到「AI 交易操作系统（仅模拟交易）（默认）」→ 需求 → 产品文档，文档树分组为 A1…A7 与 `docs`、叶子 59 项；打开「A1 驾驶舱产品文档」后文档头部为标题 + 路径 `docs/requirements/A1-cockpit/产品文档.md` + 动作「更新产品文档 / 评估影响 / 关闭」；`statusWarning` 为 false（`productDocs` 投影可用）；产品文档页无状态徽标与规范面板（符合「产品文档页版式」口径）；项目配置页 `conventions` 提示卡不再出现；两页无 `Failed to fetch` 横幅。截图 `tmp/m14-acceptance/artifacts/{m14-product-docs-ai-trading,m14-config-ai-trading}.png`。

### 未做

- 7 份新文档与 dsh-workbench 的 8 份都还是 `status: draft`，`ok` 计数为 0，人工复核后才能转 `reviewing` / `active`。
- ai-trading-os 的需求台账 `requirements` 仍为空，7 份产品文档的来源需求列写的是项目内旧编号（如 `A3-M4-F02`），待需求迁移进台账后再做引用校验。
- `docs/benchmark`、`docs/reference` 未纳入模块，若将来要参与机检需在台账里补声明。
- `code/AGENTS.md` 与 `dsh-workbench/workspace/AGENTS.md` 只写了产品文档载体与 12 章要求，没提 `workspace/docs/产品文档模板.md` 这份派生模板（ai-trading-os 的两份 AGENTS.md 已写）；属文案同步，随下次文档改动一并做。

## 2026-11-01 产品文档页：卡头不再压住目录搜索框

### 触发

用户原话（m00807）：「产品文档，搜索框下面，字和搜索重叠了」。

### 根因

产品文档页是定高双栏（`.twb-page:has(.twb-doc-split) .twb-shell > .twb-card { display: flex; flex-direction: column; min-height: 0; overflow: hidden }`）。卡头 `.twb-section-head` 用的是默认 `flex: 0 1 auto` 且基础样式带 `min-height: 0`，于是它和目录/正文一起被均摊收缩：实测卡头高 38px、内容需要 59px，标题下面那行说明「浏览项目产品文档与模块说明。」溢出到 `top 221–240`，而文档树搜索框在 `top 233`，两者重叠 7px（宽 168px）。窄屏（≤800px 容器）整页滚动、卡头不被压，所以只有宽屏能看见。

### 设计

卡头按内容高度固定，收缩只发生在文档树与阅读器上：`.twb-page:has(.twb-doc-split) .twb-shell > .twb-card > .twb-section-head { flex: 0 0 auto }`。理由：卡头是「这张卡是什么」的唯一说明位，被压矮后文字无处可去，只能压到下面的交互控件上；定高卡里该让步的是内容区，不是标题行。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `code/packages/dev-workbench/src/client/styles.css` | 定高双栏块新增 `.twb-page:has(.twb-doc-split) .twb-shell > .twb-card > .twb-section-head { flex: 0 0 auto }` 与原因注释 |
| `code/packages/dev-workbench/tests/client/card.test.ts` | 新增 `never lets the document card header shrink onto the tree search box`，断言该选择器的 `flex` 为 `0 0 auto` |
| `code/docs/modules/workbench.md` | 「产品文档页版式（2026-11-01）」新增一条：卡头按内容高度固定，不与目录搜索框重叠（引 m00807） |

### 验证

- 实测（test Profile 3094，headless Chrome + CDP 9336，视口 1600×1000）：修前卡头 38px（`scrollHeight 59`）、说明行 `221–240`、搜索框 `233–271`、重叠 `oy 7 / ox 168`；修后卡头 74px（`scrollHeight == clientHeight`）、说明行不动、搜索框 `269–307`、间距 29px、重叠为负（-29）。
- 全页文本 × 搜索框相交扫描：8 种宽度（900/1024/1152/1280/1366/1440/1600/1920）× 4 个滚动位置（0/120/240/360）共 32 组，修前 4 组命中（1366/1440/1600/1920 的 scrollTop=0），修后 0 组命中。
- `pnpm verify`（cwd `code/`）：30 个测试文件 **341 项**全过，typecheck / build / check-client 全绿。
- `pnpm pack:plugin` + `node tools/check-package.mjs` → **250 files, 11 Skills, 0 errors**；包 SHA256 `FA7546B80E8930101F91713DF2953DF91ACC1506B8DA4F83805158C6825C5CD9`；`remove` + `add` 后已安装 `lib/client.css` SHA256 `B79CB35929BBA899DA395E98C2612F5A0054955BCDB64F9E7B73086532EBD1B6`、`lib/client.js` SHA256 `5D9CC1F151AC727D51026CF7758E8DA1B50A6C7A7980448C9AAFB467330E7889` 与源码构建一致。
- 在线生效方式：该实例（3094，pid 32900）无需重启，浏览器刷新后即读到新样式（复核 `headFlex = 0 0 auto`、卡头 74px、间距 29px）。截图 `tmp/docs-search/artifacts/{page-search,tree-search,after-fix,after-install}.png` 与量取 `{search-probe,search-overlap,search-scan,fix-proof,after-install}.json`。

### 未做

- 目录搜索框仍在滚动容器里，目录滚下去后要滚回顶部才能搜索；改成 `position: sticky` 是独立体验改动，本次未做。
- `styles.css` 里状态卡遗留的 `.twb-product-doc-row` / `.twb-product-doc-spec` / `.twb-product-doc-issues` 等选择器仍未删除（不命中任何元素，渲染无影响）。
- 本次 UI 缺陷未登记到「问题反馈」台账（`code/AGENTS.md` 铁律：只能走工作台页面入口）。

## 2026-11-01 工作台 M15：产品文档来源需求可追溯（PD12）

### 触发

用户在我给出 M14 遗留三项后回「你继续做」（m00890）。本轮取「机检补强」这一条：产品文档里每条功能、规则都要指回来处——`F-xx` / `BR-xx` 的「来源需求」列写了编号，但此前没有任何机检保证这个编号真的存在，等于允许为了填格子编一个。

### 设计

- PD12 只查带「来源需求」列的表格（第 6 章功能范围与不包含项、第 7 章业务规则）：单元格为空，或里面的编号既不在台账 `requirement_id` 集合里、也不在该模块同目录需求档（`产品文档.md` 以外的 markdown）原文里出现过 → warning。第 8 章 A/B/C 三表当前不带该列，天然不参与；将来加列自动纳入。
- 两种编号体系都接受：台账有需求时用台账 ID（`DEV_WORKBENCH-PM-011`），台账还是空清单时用需求档原文编号（`A1-F1` / `M4-F2`）。不允许自造编号。占位 `—` / `–` / `-` / `无` 放行，多编号按 `、` `,` `／` `/` 空格切分。
- 级别 warning，沿用「error 计入不合规、warning 计入待同步」的既有口径，因此触发时模块 state 变 `stale`；不改变覆盖率分母，也不改变 `quality-gates.yaml` 的 FAIL 口径。
- 为了不误伤真实文档，先写了一个独立脚本按同一口径扫两个项目：15 份产品文档 0 命中（扫 433 个来源需求单元格），再用空参照集做可证伪对照，433 格全部报出。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `code/docs/modules/workbench.md` | 「### 机检口径」表新增 PD12 行（163 行）与 PD12 口径段（167 行）：两种编号体系、占位放行、第 8 章不参与、只判可追溯不判 active |
| `code/packages/dev-workbench/runtime/dev_workbench/product_docs.py` | 常量 `SOURCE_COLUMN`/`SOURCE_PLACEHOLDERS`/`SOURCE_SEPARATOR`/`SOURCE_NOTE`（91-97）；`_chapter_index`（363）、`_table_cells`（377）、`_module_requirement_text`（381）、`_source_requirement_issues`（408）；`_module` 接线（562）；state 判定把 warning 计入 stale（573-574）；docstring 改 PD1..PD12 |
| `code/packages/dev-workbench/runtime/workbench/status.py` | docstring 改 PD1..PD12；stale 明细追加 PD12 原文（284-285），否则仅 PD12 触发时明细为空 |
| `code/tests/python/test_product_docs.py` | PD12 区块（506-596）8 例：可追溯通过 / 自造编号 / 占位 `—`/`-`/`无` 参数化 / 空单元格 / 无该列不检查 / 一格多编号 / audit 呈现为 warning |
| `code/AGENTS.md` | §二 新增一条：产品文档载体、模板位置、PD1–PD12 与薄封装的关系、改模板等于改所有新项目约定 |
| `workspace/AGENTS.md` | 资产表加产品文档模板行；规则 9 重写为 12 章骨架 + A/B/C 三表 + 来源需求 + PD11 口径与机检命令 |
| `ai-trading-os/workspace/docs/requirements/**`（3 份） | A2 Q-04「A2-F1 至 A2-F8」→ F7、A6 Q-04 F6 → F5；A3 来源需求列 49 个三段合成编号（86 处）归一化为需求档原文 `M<n>-F<m>`；三份 version v0.2 + 变更流水各一行 |
| `tmp/m15-review/scratch/check_pd12.py` | 独立交叉验证脚本（台账 `requirement_id` ∪ 同目录需求档），本轮的预检与可证伪对照 |
| `code/packages/dev-workbench/skills/product-doc-writing/SKILL.md` | §5 自检清单标题改 PD1–PD12，新增 PD12 一条（来源需求列逐行可追溯、两种编号体系、占位 `—` + `Q-xx` 说明、第 8 章不参与） |
| `tmp/m15-review/scratch/doc_review.py`、`fix_source_ids.py`、`tmp/m15-review/artifacts/product-docs-review.md` | 人工复核包（15 份文档的章数/编号数/权限行/待确认问题）与来源编号纠错脚本 |

### 验证

- `python -m pytest tests/python -q`：**585 passed, 1 skipped**（M14 基线 576/1，+9）。
- `pnpm verify`（cwd `code/`）：30 个测试文件 **341 项**全过，typecheck / build / check-client 全绿；`node tools/check-content.mjs`：32 documents / 47 links / 9 JS，0 errors。
- 真实项目：`product-docs` 两个项目 0 条 PD12（`lint-product-docs.py` 均 exit 0，dsh-workbench 8 模块 / ai-trading-os 7 模块全 draft）；独立脚本结论一致，复核包 `warnings: 0`（15 份全部 12/12 章、标题逐字一致）。
- 可证伪对照：把参照集置空跑同一函数，433 个来源需求单元格全部报出（如 ai-trading-os A3 `M1-F8（第 6 章第 97 行）`），证明 0 命中是真通过而不是漏扫。
- `pnpm pack:plugin` + `node tools/check-package.mjs` → **250 files, 11 Skills, 0 errors**；首次包含 PD12 实现的包 SHA256 `08823D65507D50368F3A04B1C00ED640104B4CE7FA46205ED667DCE5D8D6AC71`，补上 SKILL.md 的 PD12 自检条后重打包 SHA256 `6A9E17D13E0C067E57325CF933E6C3609BA8A9E492FD5C53105F6342A6558748`；`remove` + `add` 重装 test Profile 后 3094 页面冒烟通过（产品文档页 8 个文档分组、无 `Failed to fetch` 横幅、项目配置页不再提示约定未初始化、已安装 SKILL.md 标题为「质量自检清单（PD1–PD12）」）。截图 `tmp/m15-review/artifacts/`。

### 未做

- 文档点开后的页头动作（更新产品文档 / 评估影响）本轮 CDP 脚本点击未命中，只做到「页面打开 + 文档树渲染」，不声称该项通过（M14 已单独验过）。
- ai-trading-os 的 0 条需求仍是空台账，来源需求只能用需求档原文编号；把需求正式迁进 `requirements.yaml` 需要用户授权。
- 15 份产品文档仍全 `draft`，「已确认 0/15」要人工复核后才能转 `reviewing` / `active`。
- PD12 只判「能不能追溯到」，不判这条编号对应的需求是否已变更或废弃——那要等需求状态机与文档章节锚点打通（REQ-007~010 范围）。
- 本轮 UI 无改动，未重新做视觉量取；`styles.css` 里状态卡遗留选择器仍未删除。

## 2026-11-01 工作台 M16：三条写作要求变成机检（PD13 / PD14 / PD15）

### 触发

用户 m01172：「你自己计划，继续」。前两轮的写作要求里，有三条一直是靠提示词和人来保证的：第 9 章必须写页面四态、第 6 章「本期不包含」必须写排除理由、第 7 章判定条件必须写成 EARS 句式。实际文档里这三处最容易糊过去，所以这轮把它们做成机检，让「写得随意」当场变成 warning。

### 设计

- `PD13`（四态不全）：第 9 章正文必须出现 `加载` / `空` / `失败` / `权限` 四个状态词，缺任一个 → warning。写「无此态」可以，但要指出是哪个态；只写「本页无特殊状态」不算。
- `PD14`（缺排除理由）：第 6 章「本期不包含」块里 `F-xx` 行的说明列少于 12 个字 → warning。12 字是「理由写得出来」的下限代理，不判理由是否成立。
- `PD15`（非 EARS）：第 7 章 `BR-xx` 判定条件列不同时含「当/若」与「则」 → warning。只判句式骨架，不判判据质量。
- 三条都只判结构、不判语义，命中计入「待同步」，不改覆盖率分母与 quality-gates FAIL 口径；PD1–PD15 的单一实现仍在 `product_docs.py`，`lint-product-docs.py` 与资产投影共用。

### 交付文件

| 文件 | 改动 |
|---|---|
| `code/docs/modules/workbench.md` | 机检表加 PD13/PD14/PD15 三行 + 三条口径段（什么算写了、12 字下限、EARS 骨架） |
| `code/packages/dev-workbench/runtime/dev_workbench/product_docs.py` | 常量 `PAGE_STATES` / `EXCLUSION_NOTE_MIN` / `EXCLUSION_ROW` / `EXCLUSION_MARKER` / `RULE_COLUMN` / `RULE_ROW`；`_chapter_lines` / `_page_state_issues` / `_exclusion_issues` / `_rule_condition_issues`，接线在 PD12 之后；docstring 改 PD1..PD15 |
| `code/packages/dev-workbench/runtime/workbench/status.py` | stale 明细改为「所有 warning 且非 PD6/PD7」，docstring 同步 PD1..PD15 |
| `code/tests/python/test_product_docs.py` | 新增 9 个用例（PD13 缺词/「无此态」放行、PD14 短说明/边界、PD15 缺「则」/多分支/列定位） |
| `code/packages/dev-workbench/skills/product-doc-writing/SKILL.md` | §5 质量自检清单扩到 PD1–PD15，新增三条自检表述 |
| `workspace/docs/功能模块/**/产品文档.md`（2 份） | 文件管理 BR-15、需求管理 BR-06 判定条件改「当…则…」，version 升 v0.3 |
| `ai-trading-os/workspace/docs/requirements/**/产品文档.md`（3 份） | A2 BR-08、A6 BR-05/BR-07、A7 BR-06/07/08/10/11 判定条件改「当…则…」，version 升一档 |

### 验证

- `python -m pytest tests/python -q`：PD13–PD15 落地后 `test_product_docs.py` 单文件 **94 passed**；并发窗口前的全量跑是 **594 passed, 1 skipped**（M15 基线 585/1，+9），窗口内的全量跑被环境杀掉，改为按文件分三组全绿（见下）。
- 正式机检：`lint-product-docs.py` 两个项目逐模块 0 问题、exit 0（dsh-workbench `modules=8 draft=8`，ai-trading-os `modules=7 draft=7`）；PD13/PD14/PD15 命中 0 条。
- 独立预检脚本 `tmp/m15-review/scratch/check_pd13_15.py` 与实现结论一致（`total: 0`）；预检时先发现的 10 条 PD15 真问题由 workspace 侧改写成 EARS 后清零。
- 可证伪验证 `tmp/m15-review/scratch/make_ws16b.py`：拿 A3 研究台的真实文档复制到临时工作区 `tmp/m15-review/ws16b`，第 9 章「权限」全改「身份」、F-34 说明压成「不做」、BR-01 去掉「则」，一次运行同时报出 `PD13 第 9 章未写「权限」状态`、`PD14 不包含项未写排除理由：F-34（说明 2 字，少于 12 字）`、`PD15 判定条件不是「当…则…」：BR-01（缺「则」）`，而 PD12/PD6 保持 0 条——说明三条新规则真的会咬人，且没有误伤可追溯性判定。
- 打包与安装：`pnpm pack:plugin` + `node tools/check-package.mjs` → **250 files, 11 Skills, 0 errors**；`dsh-dev-workbench.tgz` SHA256 `6340E94106EEB78210A824096232C75D6748935EDB3FEEEA3DD0D64C413ABBAB`；`remove` + `add` 重装 test Profile，3094 起服务。
- `pnpm verify`（cwd `code/`）：36 个测试文件 **392 项**全过，typecheck / build / check-client 全绿。
- 并发说明：本轮验证期间同一工作目录里有另一路会话在改写 `src/client/**` 与 `tests/client/**`（当时 `ProjectInitPanel.tsx` 报 TS18048、`modules.test.ts` 期望 `aria-label="切换到 示例"`、`store.test.ts` 的 sections 结构），所以打包推迟到那一路停下来、`pnpm verify` 重新全绿之后才做；并发期间我顺手修了 `ProjectFiles.tsx` 一处 JSX 三元表达式缺括号的语法错（typecheck 曾停在 TS1005）。
- 并发说明：全量 `pytest tests/python -q` 在写入窗口里两次被环境杀掉（`exit=-1`，停在 `test_cli.py::test_selected_native_nodeid_runs_once_and_records_actual_cli` 附近，该用例单跑 1 passed），改为按文件分三组跑：**142 passed + 1 skipped / 100 passed / 247 passed，全部 exit 0**，无失败项。
- 真实页面验收（headless Chrome CDP 9335，脚本 `tmp/m16-acceptance/scratch/cdp-m16.mjs`）：开发工作台产品文档页 9 个分组 / 17 个叶子，点开「网关产品文档」→ 头部标题、路径 `docs/功能模块/网关/产品文档.md`、动作「更新产品文档 / 评估影响 / 关闭」，第 8 章「信息与权限」在正文里，`statusWarning:false`、无 error 横幅；驾驶舱页同样无横幅。截图 `tmp/m16-acceptance/artifacts/{m16-product-docs-dsh-workbench,m16-cockpit}.png`。

### 未做

- 三条规则都只判结构：四态写的是不是真的那个态、排除理由是否成立、判据是否可观测，仍要人看。
- 15 份产品文档仍全 `draft`；ai-trading-os 需求仍没迁进台账，来源需求只能用需求档原文编号（需用户授权）。

## 2026-10-31 工作台 M17：ai-trading-os 需求从 markdown 需求档迁进台账

### 触发

M16 收尾时列出两件待定，其中一件是「ai-trading-os 的需求还在 markdown 需求档里，台账 `requirements: []` 是空骨架，所以产品文档的来源需求只能用旧编号、覆盖率与追溯都跑不起来」。用户回「你先弄进去」（m01466），授权把需求迁进 `workspace/docs/功能模块/requirements.yaml`。

### 设计

- **一个功能点 = 一条需求**：需求档里的 `A1-F1` / `M4-F2` 映射为 `TRADEOS-A1-01` / `TRADEOS-A3-M4-02`（ID 满足 `^[A-Z][A-Z0-9_]{1,15}-[A-Z][A-Z0-9-]*-\d+$`），`source` 保留原文档路径与功能点编号，原文可回溯；一个编号都不合并、不删除。
- **状态一律 `draft`**：需求档里的「已验证 / 已实现 / 开发中」是实现状态，记进 `description` 末尾，不当评审结论；`active` 只能由人评审后流转。因为 `traceability.coverage_statuses` 只含 `active`，迁移进来的 draft 不会改变覆盖率结论，也不会伪造覆盖率。
- **`module_id` 对齐目录名**：`modules[].module_id` 与 7 份产品文档 frontmatter 从中文名（`A1 驾驶舱`…）改为目录名（`A1-cockpit`…`A7-ui-shell`），中文业务名留在 `name`；不改目录名是因为改名要动 52 个文件 448 处引用。代价是 `lint-requirements.py` 的 R10 对 7 个模块各给 1 条「不是全中文名称」的 WARN——规则本身把英文代号列为历史容忍项，属已知豁免。
- **AC 只从原文提炼**：每条需求 1–4 条 AC，判据来自需求档的「验收标准 / 验收清单 / 功能点清单」，不发明行为；原文没有成段验收标准的模块（A1、A2 共 18 条）从其清单里提炼，evidence 偏薄的编号在「未做」里逐条列出待人工复核。
- **来源需求列改台账 ID**：7 份产品文档「来源需求」列共 217 处旧编号（`A1-F1` / `M4-F2`）替换为台账 ID，替换前先断言新 ID 在台账里存在；`—` 占位不动。

### 交付文件

| 文件 | 改动 |
|---|---|
| `ai-trading-os/workspace/docs/功能模块/requirements.yaml` | 写入 114 条 draft 需求、311 条 AC、114 条 `changes`（`action: created`，actor「工作台迁移」）；`modules` 的 `module_id` 改目录名；头部注释写明迁移口径、状态口径与「模块只声明业务模块」 |
| `ai-trading-os/workspace/docs/requirements/**/产品文档.md`（7 份） | 来源需求列改台账 ID（共 217 处）；Q 行口径由「尚未迁移」改为「已迁入台账（draft），转 active 后回填 `requirements`」；版本各升一档（A1/A4/A5 v0.2、A3/A7 v0.3、A2/A6 v0.4），各加一行变更记录 |
| `tmp/m17-migrate/scratch/{extract_reqs,brief,check_fragment,merge_ledger,map_source_ids,sync_doc_after_migration,report_state}.py|md` | 盘点 114 个功能点、四路片段校验、合并台账、来源编号映射与文档同步脚本（均只读/幂等断言，不留在交付面） |
| `tmp/m17-migrate/fragments/{s1-a1a2,s2-a3-m1m5,s3-a3-m6m10,s4-a4a7}.yaml` | 四份迁移片段（18 + 35 + 26 + 35 条），合并前各自通过 R1–R9/R12 口径校验 |

### 验证

- `python code/tools/lint-requirements.py F:\AgentWork\dsh-base\project\ai-trading-os\workspace` → **114 requirements, 311 ACs, 7 modules；0 FAIL，7 WARN**（7 条全是 R10 英文模块名豁免）；迁移前基线是 14 FAIL（R10×7 + R7×7）。
- `cli.py product-docs --project ai-trading-os --json` → `available: true`、`summary={modules:7, ok:0, draft:7, stale:0, missing:0, invalid:0}`、每模块 `issues: []`——说明 PD12（来源需求可追溯）在换成台账 ID 后依然 0 命中，PD6/PD7 也没有因新台账误报。
- `cli.py audit --project ai-trading-os --json` → `status: PASS`、`errors`/`warnings` 空（迁移前是 PASS 但台账为空，属空跑；现在能读到 114 条 draft 与 311 条 AC）。
- 片段级校验：四份片段合并前用 `check_fragment.py` 独立跑，全部 `结果：通过`（0 FAIL）；合并时断言 114 个 `requirement_id` 无重复。
- 映射脚本先 dry-run 报 217 处替换、0 条「不在台账」问题，再 `--apply`；`sync_doc_after_migration.py` 每处替换都断言命中次数为 1。

### 未做

- 114 条需求全部 `draft`，没走评审；`active` 与覆盖率仍为 0，产品文档 frontmatter 的 `requirements` 也仍是 `[]`，要等人工评审后回填。
- 证据偏薄、需人工复核的编号：A1-04/A1-06（仅「已移交」一句）、A1-08、A1-09（无验收小节）、A2-03（只验了 allow 收窄）、A2-05（导出未逐字节比对）、M3-F1~F5 / M4-F1~F5 / M5-F1~F4（进度表证据为「—」）、M2-F2~F5（仅阶段一 mock）、A4-F5/A4-F6、A5-F5/A5-F6、A7-F1~F12（需求状态「未开始」，AC 全为契约条款）。
- **M1-F8 口径冲突**：需求档该功能点小节写「未开始」，模块头与开发进度表写「已验证」；台账 `description` 暂按「已验证」记录，需人确认后统一。
- R10 的 7 条 WARN 属英文模块名豁免，若要清零得改目录名（52 个文件、448 处引用），未做。
- `docs/benchmark`、`docs/reference`、`docs/product`（历史层）仍不声明为模块，不参与产品文档机检。
- 本轮只改资产、不改插件代码，因此没有重新打包与重装 test Profile。

## 2026-11-01 工作台 M18：评为 active 之前的三件收尾（口径校准 / 评审清单 / 补登记）

### 触发

用户对 M17 汇报里留的三件待定回答「继续，你安排」。三件是：①116 条需求要不要评审转 `active`；②M1-F8 状态口径冲突按哪边；③薄证据编号是否逐条补证。用户在需求评审上不做批量授权，所以这轮只做「评审就绪」的三件机械活，不替人下评审结论。

### 设计

1. **M1-F8 以证据判定，不以小节的过期字段判定**：需求档 `M1-data-layer.md` 的 M1-F8 小节写「状态：未开始」，同档「功能点清单」写「已验证」且有两条可达证据（`reports/probe-market.json`、`reports/rpc-acceptance.20261017.json`）。判定为已验证，正文按同档 F1~F7/F9 惯例补归档进 `archive/finished-2026-10-31.md#m1-f8`，主档留指引行，并在两处变更记录写明校准理由。
2. **评审清单是材料，不是结论**：把台账 116 条需求逐条挂到需求档「开发进度 / 终态」表的状态与证据链接上，按 A（已验证 + 证据链接可达）/ B（已实现、开发中、或已验证但无可达链接）/ C（未开始）三级分类，产出 `需求评审清单.md`。分级只看状态词与链接是否可达，不评判证据是否足以支撑 AC —— 那必须人对着 AC 逐条看。
3. **补登记而非改编号**：迁移口径覆盖 A5-F1~F12，但需求档 2026-10-31 又新增了 A5-F13/F14（开发中），迁移时漏登。按需求档原文补登为 `TRADEOS-A5-13`/`TRADEOS-A5-14`（各 4 条 AC，`source` 指回需求档锚点），不改任何既有编号。A8（TSP 终端还原）本身写着「承接版本未定、状态上调待人工确认」，且未声明为模块，本轮不动，只在清单第六节记为待决。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `ai-trading-os/workspace/docs/requirements/A3-research-desk/M1-data-layer.md` | M1-F8 正文改为归档指引行；变更记录加 2026-11-01 校准行 |
| `ai-trading-os/workspace/docs/requirements/archive/finished-2026-10-31.md` | 新增 `### M1-F8`（含 `<a name="m1-f8">` 锚点、回链、状态校准说明）；M1 小节标题计数 8 点→9 点、已验证 7→8 |
| `ai-trading-os/workspace/docs/功能模块/requirements.yaml` | 补登 `TRADEOS-A5-13` / `TRADEOS-A5-14`（+2 条需求、+8 条 AC、+2 条 created change）；`TRADEOS-A3-M1-08` 追加一条 `updated` change 记口径校准（status 仍 draft） |
| `ai-trading-os/workspace/docs/功能模块/需求评审清单.md` | 新建（210 行）：分级口径、总览、建议批次、逐条清单（116 条）、评审后的流转步骤、口径与边界 |
| `ai-trading-os/workspace/docs/README.md` | 需求索引表加「需求评审清单」一行 |
| `tmp/m18-review/scratch/{collect_evidence,build_review_list,record_m1f8,add_a5_f13_f14,check_links}.py` | 证据抽取、清单生成、口径校准记录、补登记与链接体检脚本（只读聚合 + 幂等断言） |

### 验证

- `lint-requirements.py`（ai-trading-os）→ **116 requirements, 319 ACs, 7 modules；0 FAIL, 7 WARN**（7 条仍为 R10 英文模块名豁免）。
- `product-docs --project ai-trading-os --json` → `summary={modules:7, ok:0, draft:7, stale:0, missing:0, invalid:0}`，每模块 `issues: []`；补登记与归档后 PD12/PD6/PD7 无新命中。
- `audit --project ai-trading-os --json` → `PASS`，0 error / 0 warning。
- 评审清单分级结果：**A 级 27 条 / B 级 32 条 / C 级 57 条**；A 级的判定要求「状态=已验证」且证据列链接可解析，`probe-market.json` / `rpc-acceptance.20261017.json` / `key-rotation-acceptance.20261017.json` / `agent-toolpath-acceptance.20261017.json` 四个报告文件均实存。
- 链接体检：4 个新增/改动文档共 137 条相对链接，0 missing；评审清单自身无外链。
- 台账 `changes` 由 114 条增至 117 条（+2 created、+1 updated），`requirements` 条目无重复、`requirement_id` 全部唯一。

### 未做

- 没有任何需求转 `active`：评审人、日期、结论、依据必须由人给；本轮只把材料（清单 + 证据分级 + 流转步骤）备齐，等用户逐条或分批点头。
- B 级 32 条要「补一条真实运行记录」才能进评审，需要在真机环境跑一次对应功能点，属于要用户配合的现场动作，未做。
- A8（TSP 终端还原）7 个功能点既未声明为模块也未进台账：立项与否会决定是否要补第 8 份产品文档、是否让阶段门多一个 blocking 模块，等用户定。
- 7 条 R10 WARN（英文模块名）保留，与 M17 一致。

## 2026-11-01 工作台全流程实测与两批修复（4 个只读 Agent + Lead 收口）

### 触发

用户要求「多agent，对这个工作台从头到尾，全流程全页面，操作测试，分析操作逻辑，ui 设计，整体逻辑，边执行边找到优化的点，不要大改」。做法是先派 4 个只读 Agent 分域逐页实测（需求域 / 方案域 + 交付域 / 测试域 / 驾驶舱 + 项目配置 + Agent 执行记录），拿到 34 条带证据的发现，再由 Lead 只挑「小、明确、可验证」的项改，最后独立 Agent 回归复核。

### 设计

1. **只改能端到端验证的项**：34 条里 13 条落到代码；另有 7 条由独立复核（V-01~V-07）补出，两批共 20 处。跳过宿主外壳渲染的问答卡片（选项虚假选中 / 上一题下一题 / 每轮 1/1 / 静默重开）、资产侧模块口径、项目租约排队、输入长度上限。
2. **初始化链路是唯一 high**：`_normalize_draft()` 从不回传 `requirementDraft`，而 TS 侧 `ProjectInitDraft` 要求该字段必填，宿主按生成的 zod 契约校验工具输出，于是 `dsh_dev_prepare_project_init` 报 `missing required property "value.plan.draft.requirementDraft"`，拿不到 planDigest，「确认并初始化」整段不渲染。修法是让计划冻结并原样回传首条需求草稿，Agent 未给时四个字段为空串，保证契约恒定成立。
3. **本地化收在一处**：`errorText()` 增补 `command "X" was not found on PATH` 与 `(manifest|archive) identity mismatch` 两条模式，并剥掉 `subprocess-local:` 一类内部前缀；状态词表补 `incomplete`，新增 `statusName()`、`formatTime()`、`checkText()`，让状态列、时间列、检查原因共用同一套中文口径。
4. **空态与禁用要给出路**：筛选后为空的空态一律给「清空筛选条件」（方案 / 需求 / 问题反馈三处）；点击无效的按钮补 `title` 原因；历史运行空态说明它与 Agent 执行记录口径不同并给跳转。
5. **弹窗键盘闭环做成共享件**：`ui.tsx` 增 `useDialogFocus()`（打开收拢焦点、关闭还原到触发按钮）与 `dialogKeys()`（Escape 关闭、Tab 在弹窗内循环），批量写需求 / 模块管理 / 记录反馈三个弹窗改用它。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `packages/dev-workbench/runtime/dev_workbench/project_init.py` | `_normalize_draft()` 归一化并回传 `requirementDraft`（首条需求草稿随计划冻结） |
| `packages/dev-workbench/src/client/api.ts` | `errorPatterns` 增补解释器缺失与 identity mismatch；`errorText()` 剥离内部前缀 |
| `packages/dev-workbench/src/client/ui.tsx` | 状态词表补 `incomplete`；`Pagination` 只有一页不渲染；新增 `useDialogFocus`、`dialogKeys`、`statusName`、`formatTime` |
| `packages/dev-workbench/src/client/modules/Proposals.tsx` | 筛选空态给「清空筛选条件」；撤销失败恢复撤销入口、成功给提示；写方案弹窗内联校验提示与 `aria-invalid` |
| `packages/dev-workbench/src/client/modules/Changes.tsx` | 新增导出 `sourceDraftErrors()`，URL/分支/检查时间/影响映射字段就近报错；未保存提示；空 URL 禁用保存；`lastError` 本地化；保存令牌禁用原因 |
| `packages/dev-workbench/src/client/modules/Requirements.tsx`、`Feedback.tsx` | 筛选空态给「清空筛选条件」 |
| `packages/dev-workbench/src/client/modules/Reports.tsx` | 历史运行空态说明与 Agent 执行记录的差异，并给跳转 |
| `packages/dev-workbench/src/client/modules/AgentRecords.tsx` | 任务消息走 `statusName`/`errorText`，创建时间走 `formatTime` |
| `packages/dev-workbench/src/client/modules/EnvironmentManager.tsx` | 检查结论用 `Status` 渲染；新增导出 `checkText()` 把 `variable.`/`configuration:` 换成人话；禁用原因与修复建议 |
| `packages/dev-workbench/src/client/modules/ConnectionSettings.tsx`、`ProjectConfig.tsx` | 禁用按钮补 `title` 原因 |
| `packages/dev-workbench/src/client/modules/BatchRequirementDialog.tsx`、`ModuleManageDialog.tsx`、`Feedback.tsx` | 弹窗焦点收拢与 Escape/Tab 闭环 |
| `packages/dev-workbench/src/client/styles.css` | 新增 `.twb-field-error` 与 `[aria-invalid='true']` 描边 |
| `packages/dev-workbench/tests/client/fix-round3.test.ts`、`fix-round4.test.ts`、`fix-round5.test.ts`；`tests/python/test_project_init.py` | 13 条新增回归测试（错误本地化、状态词、分页、字段校验、`checkText`、时间格式、计划带需求草稿） |
| `docs/modules/workbench.md` | 规格先行：分页只有一页不渲染；新增「字段就近校验与禁用原因（2026-11-01）」「筛选空态、状态文案与运行口径（2026-11-01）」；`ProjectInitDraft` 补首条需求草稿与输出契约条 |
| `tmp/20261101-fullflow/REPORT.md` | 覆盖面、修复表、验证证据、明确不改项与原因、下一轮建议 |

### 验证

- `pnpm verify` → **39 个测试文件 / 412 条测试全通过**，build 成功，`client delivery: ModuleLoader activation and stylesheet cleanup passed`。
- `python -m pytest tests/python` → 610 passed / 1 skipped。
- 生成契约核对：用 `lib/typert.remote-client.js` 的 zod codec 校验 runtime 真实返回，`prepareProjectInit` 与 `getProjectInitStatus` 均 `ok: true, issues: []`（修复前会因缺 `requirementDraft` 被拒）。
- 装 test Profile 后 SHA256 三项一致（`lib/host.js C4DD41EBE305`、`lib/client.js F19A550C4B97`、`lib/client.css 2205EC0C6DF8`）。
- Playwright 实测：筛选空态清空、写方案内联提示、四弹窗 Esc 与焦点还原、配置检查中文徽标、未保存提示与空 URL 禁用、需求/问题反馈清空筛选、Agent 执行记录状态与时间本地化、禁用按钮原因、解释器缺失中文指引；控制台 0 console error / 0 pageerror。
- 独立复核：13 处中 11 pass / 0 fail / 2 无法验证（当时三个项目历史运行为空态）。

### 未做

- 宿主外壳的 `ask_user_question` 卡片（选项虚假选中、上一题/下一题恒禁用、每轮 1/1、静默重开新一轮）不在本仓库，只记录不修。
- 项目租约非阻塞导致写操作直接报「正忙」（F8/F9）：要改成排队或自动重试属架构改动。
- 资产侧模块口径（未声明模块进入模块树与选择器）按规格属资产治理，不改运行时聚合。
- 解释器保存前不做可用性探测：宿主配置表单 `mutate` 只校 revision，没有异步校验钩子；本轮只保证失败时报中文与下一步。
- 超长输入无上限、环境检查原始键名、冷启动首屏默认域未做。

## 2026-11-01 工作台 M19：需求评审记录 + 批量流转脚本（把"人填结论、机器改三处"固化）

### 触发

用户 m02397「你自己安排啊」、m02400「继续」——授权我自主推进。上一轮（M18）把 ai-trading-os 的 116 条需求按证据强度分成 A/B/C 三级，但转 `active` 要同时改三处（`requirements.yaml` 的 `status` 与 `changes`、模块 README 的评审表行、产品文档 frontmatter 的 `requirements`），现状只能靠 Agent 手改 YAML，漏一处就出现"台账 active 但 README 没有评审行"（lint R6 直接红）或"产品文档来源需求对不上"。缺的是**人机分工的接口**：人只下结论，机器做一致性。

### 设计

1. **记录文件即表单**：`<project>/docs/功能模块/需求评审记录.yaml`，每条 `requirement_id / title / conclusion / reviewer / date / basis / hint / note`。`conclusion` 三值 `pass|changes|defer`，空串=未评审。`hint` 由 `需求评审清单.md` 的等级与需求档状态自动抄入，只作提示，不参与判定。
2. **一个结论改三处**：`pass` → 台账 `status: active` + 追加 `activated` change + 模块 README 评审表写 `通过` 行（编号/评审人/日期/结论/依据）+ 产品文档 `requirements` 回填、`version` minor+1、`updated` 刷新、变更流水追加一行。`changes` → 台账保持 `draft` 并追加 `returned`，README 写"退回"行（依据取 `note`）。`defer` → 一律不写盘。
3. **fail closed**：未知需求 ID、`conclusion` 非三值、`pass` 缺 `reviewer/date/basis`、日期非 `YYYY-MM-DD`、`basis` 少于 6 字、同一 ID 出现两次——任一条命中就整批不写、退出码 1，避免"改了一半"。
4. **默认 dry-run**：不带 `--apply` 只打印 `pass/changes/defer/skip/pending/errors` 汇总，先看后写。幂等：已 `active` 且 README 已有行 → `skip`；已 `active` 但缺行 → 补登记（修复历史漏写）。
5. **不越界**：脚本不填 `reviewer/date/basis`、不改产品文档 `status`（`draft→reviewing` 仍由人/Agent 在写作流程里做）、不改需求正文与验收标准。
6. **`--init` 生成骨架**：`--force` 覆盖，`--grades A,B` 只列指定等级（抄自评审清单），其余条数在文件末尾留注释，避免 116 行大表挡住真正要评的 59 条。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 规格先行：新增「## 需求评审记录与批量流转（2026-11-01）」——记录文件路径与字段、三值语义、pass/changes/defer 各自写哪里、fail closed 清单、dry-run 与幂等规则、脚本不越界边界 |
| `tools/apply-requirement-review.py` | 新增（约 505 行）：`--init/--force/--grades` 生成骨架，`--apply` 写盘；`upsert_review_row` 维护 README 评审表、`update_product_doc` 更新 frontmatter 与变更流水、`_append_change` 写台账变更、`_write_ledger` 保留台账头部注释 |
| `tests/python/test_apply_requirement_review.py` | 新增 18 例：init 不覆盖、`--grades` 过滤、缺记录提示、dry-run 不写盘、pass 三处同步、无产品文档仍转 active、changes 保持 draft、defer 不写、空结论 pending、六种 fail closed、二次 apply 幂等、已 active 缺行补登记、pass 后 `lint-requirements` 无 R6、active 无评审行时 R6 1 FAIL |
| `ai-trading-os/workspace/docs/功能模块/需求评审记录.yaml` | 新增：`--init --grades A,B` 生成的 59 条表单（A 27 / B 32，479 行），结论与评审人留空 |
| `ai-trading-os/workspace/docs/README.md` | 需求索引增「需求评审记录」行（写清填法与一条脚本命令）；台账口径改为 116 条 / 319 AC |
| `ai-trading-os/workspace/AGENTS.md` | §二 新增第 7 条：需求状态流转只走评审记录 + 脚本，不许手改 `status`；Agent 不得代填评审人/日期/依据 |

### 验证

- `python -m pytest tests/python -q` → **630 passed / 1 skipped**（含新增 18 例）。
- 真项目 dry-run：`apply-requirement-review.py --project ai-trading-os/workspace` → `pass=0 changes=0 defer=0 skip=0 pending=59 errors=0`（116 条 draft 中 59 条列出、57 条 C 级未列出）。
- `node tools/check-content.mjs` → `32 documents, 47 relative links, 9 JS files; 0 errors`。
- 转 active 后的一致性由脚本内置回归保证：用例里 `pass` 之后跑 `lint-requirements` 为 0 FAIL，且 `active` 需求若缺 README 评审行会被 R6 判 1 FAIL——即"绕过脚本手改状态"这条路会被 lint 挡住。

### 未做

- 59 条结论仍需用户亲自填（评审人/日期/依据不可由 Agent 代填）；填完才谈得上批量 `active`。
- 工作台页面还没显示"待评审 n 条"：产品文档页/需求页目前不读 `需求评审记录.yaml`，本轮只做 CLI 与文件契约。
- B 级 32 条"需真机补一条运行记录"未动；A8（TSP 终端还原，7 功能点）立项与否仍待定。


## 2026-11-01 工作台 M20：项目配置页 UI 收口（研发模式标签 / 表头 / 提示语气）

用户反馈「项目配置里 UI 需要优化」。三处收口，均不改业务口径；规格先落 `docs/modules/workbench.md`「项目配置页 UI 收口（2026-11-01）」。

### 改动

1. **研发模式选项标签收敛**：`<select aria-label="项目研发模式">` 选项从长句收敛为「需要开发」/「不需要开发」，两个选项的后果合并为一条说明行（需要开发——需求基线后先落技术方案，再进入功能用例；不需要开发——跳过方案与开发，需求基线后直接做功能用例），接既有「阶段卡整段跳过 / 单条需求独立标记 / 不改状态与覆盖率口径」。值未变时主按钮仍显示「已生效」。
2. **项目列表表头可访问名收敛**：「默认环境」`th` 去掉 `title`（可访问名等于可见文本）；解释性 `title` 只留在「暂不可用」单元格（既有规格口径）。
3. **移除项目提示语气分级**：`WorkbenchState` 增 `noticeTone`，`notify(notice, tone)` 默认 `success`；勾选「同时删除本地项目目录」的移除结果用 `warning`（`TriangleAlert` 图标 + 危险色左边框 `.twb-notice-warning`），未删目录的登记移除保持 `success`（✓ + 主题色左边框）；`role` 仍 `status`。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `docs/modules/workbench.md` | 新增「### 项目配置页 UI 收口（2026-11-01）」 |
| `src/client/modules/ProjectConfig.tsx` | option 短标签 + 合并说明行；`th` 去 `title` |
| `src/client/store.ts` | `noticeTone` 字段、`notify(tone)`、`mutateProjects(tone)`、`removeProject` 按 deleteFiles 分 warning/success |
| `src/client/Workbench.tsx` | 引入 `TriangleAlert`，notice 按 tone 渲染图标与 class |
| `src/client/styles.css` | 新增 `.twb-notice-warning`（danger 左边框 + 淡红底 + 红图标） |
| `tests/client/modules.test.ts` | 研发模式断言改为短 option + 合并说明行 |
| `tests/client/store.test.ts` | 补 `noticeTone` 断言：保留=success、删目录=warning |

### 验证

- `pnpm verify` → **422 tests passed（40 files）**，build 通过。
- `pnpm pack:plugin` + `node tools/check-package.mjs` → `250 files, 11 Skills; 0 errors`。
- 部署 test Profile（3094）：remove 旧包 → add 新 tgz → 重启；`lib/client.js / lib/host.js / lib/client.css` 与源码构建 SHA256 一致。
- 在线验收（ego-browser 驱动 3094）：研发模式卡选项为「需要开发 / 不需要开发」+ 合并说明行；DOM 检查 `默认环境` 表头无 `title`；阶段卡与驾驶舱正常加载。

### 备注

- `styles.css` 含一处 GBK 编码的历史注释（非严格 UTF-8），本轮用二进制安全方式插入新规则，未改动历史字节。
- `check-package.mjs` 在 Git Bash 下 `tar` 会把 `F:` 误判为远端主机，需 `PATH="/c/Windows/System32:$PATH"` 用 Windows bsdtar 跑。


### 第二轮（同节追加）：padding 与防御性注释精简（m03319）

用户追加反馈「padding 没加、文字拥挤、防御性注释太多」。根因：styles.css 第 1008-1010 行只给卡内 `p,ul,ol,dl,blockquote,details` 补卡内距，裸 `div`（字段行 `.twb-req-fields`、按钮行 `.twb-inline-actions`、表格滚动区 `.twb-table-scroll`）贴边，且字段行与按钮行无垂直间距。改动：

1. **卡内裸 div 补内距**：新增规则给 `.twb-card > :where(.twb-req-fields, .twb-inline-actions, .twb-table-scroll)` 加左右 `margin: var(--twb-card-pad-x)`，字段行上距 `var(--twb-card-pad-y)`，按钮行上距 12px，表格滚动区上下距 `var(--twb-card-pad-y)`。
2. **间距拉大**：`--twb-card-gap: 20px→24px`；`.twb-module { gap }` 改用 `var(--twb-card-gap)`；`.twb-req-fields { gap: 4px→12px }`。
3. **注释精简**：研发模式卡副标题只留「当前项目：X。」；说明行合并为「需要开发：需求基线后先落技术方案，再进入功能用例；不需要开发：直接做功能用例。」；「默认项目目录」两条说明合并为一条。
4. 测试断言对齐新文案（`modules.test.ts`）。

验证：`pnpm verify` → **423 tests passed（40 files）**；重新 pack/部署 3094；ego-browser 在线走查 + vision 确认「下拉框与已生效无粘连、表单字段不再贴边、卡片间距均匀、无冗长防御性文字」。

踩坑记录：inline `python -c` 写入中文注释被 shell GBK 编码破坏（写成字面 `\uXXXX`），改用 write 工具写 UTF-8 脚本按字节区间替换修复；styles.css 尾部 GBK 历史注释未损坏。

## 2026-11-02 工作台 M21：写需求时目标模块可选，由 Agent 判断归属

### 触发

用户反馈（m00001）：「写需求时 模块不是必须选择的 agent可以自己分析到哪个模块」。原流程把目标模块作为必填项，用户没想清楚归属时被迫先选一个，容易选错；模块归属本可由 Agent 读模块索引与需求意图判断。

### 设计

1. **表单只留一句话意图为必填**：`RequirementForm` 的 `ready` 去掉 `!!resolvedModule` 条件；模块下拉的 `emptyLabel` 改为「不指定，由 Agent 判断归属」，文案说明留空后由 Agent 判断。仅选「新建模块」时仍需填模块名。
2. **载荷允许空模块**：`RequirementTaskInput.moduleId` 改为可选；`moduleHint` 的空模块分支改为「读模块索引与现有需求自行判断归属，在草稿里写明依据；候选都不匹配时再确认或新建」；create 与批量任务在模块留空时追加「不得要求用户先补模块」的 expected，避免 Agent 反问用户。
3. **批量写需求同样可选**：去掉 `BatchRequirementDialog` 默认预选叶子模块，默认模块留空；`parseBatchLines` 不再把「缺少模块」当错误，模块留空条目交给 Agent 逐条判断。
4. **反馈转需求与其余交接复用同一口径**：反馈未填模块时载荷模块留空，prompt 与规格同步说明由 Agent 判断归属。
5. **规格与 Skill 先行**：`docs/modules/workbench.md`、`skills/requirement-writing/SKILL.md`、`workspace/docs/功能模块/README.md` §8 交接契约同步为「模块可选」。

### 交付文件

| 文件 | 改动 |
| --- | --- |
| `code/docs/modules/workbench.md` | 录入表单必填收敛、prompt 携带项注明未选模块、反馈组装句补充归属判断 |
| `code/packages/dev-workbench/skills/requirement-writing/SKILL.md` | 模块命名段：未指定模块时自行判断并说明依据 |
| `code/packages/dev-workbench/src/client/requirementTasks.ts` | `moduleId` 可选；空模块 moduleHint；create/批量 expected 补归属约束；批量解析不再报缺模块 |
| `code/packages/dev-workbench/src/client/agent.ts` | 无模块兜底行与 requirement-writing 规则补「自行判断归属」 |
| `code/packages/dev-workbench/src/client/modules/RequirementForm.tsx` | `ready` 去掉模块必填；标题与空选项文案 |
| `code/packages/dev-workbench/src/client/modules/BatchRequirementDialog.tsx` | 默认模块不再预选；留空条目展示「由 Agent 判断」 |
| `code/packages/dev-workbench/tests/client/{fix-req,requirementTasks,module-dialogs}.test.ts` | 补未选模块可提交、prompt 兜底、空模块解析与空选项断言 |
| `workspace/docs/功能模块/README.md` | §8 写需求与交接清单改为模块可选 |

### 验证

- `pnpm verify` → **450 tests passed（41 files）**，build 通过。
- `pnpm pack:plugin` + `node tools/check-package.mjs`（Windows bsdtar）→ `250 files, 11 Skills; 0 errors`。
- 部署 test Profile（3094）：remove 旧包 → add 新 tgz → 桌面内置 CLI `dsh --profile test --port 3094 --no-open` 重启；`lib/client.js / lib/host.js / lib/client.css` 与源码构建 SHA256 一致；`GET /` 未认证 401。
- 在线验收：3094「需求」页打开「写需求」，弹窗可见「目标模块（可选，留空由 Agent 判断归属）」「不指定，由 Agent 判断归属」与说明「目标模块可留空，由 Agent 按模块索引判断归属」；用户在 3094 实测通过后要求推送。

### 未做

- `workspace/docs/功能模块/requirements.yaml` 的 REQ-005（draft）AC-001 与 `项目管理/需求管理/产品文档.md` F-03 仍按「模块必选」描述旧行为；两份资产属于需求正文与产品文档，按仓库规则不走外部改写，待经工作台需求变更与评审后同步。
- 未提交 `tmp/optional-module/` 下的构建产物（工作区临时目录，不入库）。
