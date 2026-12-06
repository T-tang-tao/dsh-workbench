---
title: 开发工作台实施记录（索引）
type: implementation-ledger
created: 2026-10-21
updated: 2026-11-26
status: active
---

# 实施记录（索引）

> **`git log` 是实施历史的真相源。** 本文件只保留索引与当前状态：按日期归档的流水在 [`workspace/reports/实施记录/`](../../workspace/reports/实施记录/)，一次改动的细节看对应提交。规格见 [功能规格](modules/workbench.md)；文档与代码不一致时按仓库规则停下报告，不要用历史流水推断当前行为。

## 当前状态

| 任务 | 产物与依赖 | 状态 |
| --- | --- | --- |
| Python | 内置通用内核、CLI、collect/run、JSON 查询及测试 | 已实现；测试数量与通过情况以对应日期归档与 `git log` 为准，不代表当前 HEAD |
| Host | 独立构建工作区、Typert、共享服务、缓存及执行管理 | 已实现；同上 |
| Client/资源 | Workbench 四个业务入口（工作 / 项目空间 / Agent 中心 / 工作台配置）与独立 SuperAgent、页面标题取一级入口、说明进 `?` 提示、Preset/Skills、原生 Agent 交接 | 源码与测试已覆盖；当前 test Profile 在线状态未在本次核验 |

| SuperAgent | 独立伴生插件：Ticket 队列、Assignment/Session、Worker 派发、Report/Eval、团队独立审核、审批授权、会话超时、团队运行设置、Capability Catalog、执行隔离、Run Center、迁移对账 | P6-001 已加入只读 Capability Catalog，统一适配 Agent、Workbench Tool 与 Python Test Engine，并暴露 `superagent/getCapabilityCatalog`；已通过 PR #40 合入 dev（merge commit `d253d7b`）。P6-002 已完成 Host Remote 鉴权、Mandate/Approval 主体与策略版本绑定及负向测试，并已在本地合入 dev（merge commit `d33d22c`）；P6-003 已完成执行隔离与 Git Worktree 租约实现并在本地 dev 合入 `c9508af`；P6-004 Run Center 已在本地 dev 合入 `4777483`；P6-005 已在本地 dev 合入 `39d5eae`；P6-006 已完成性能基准、全量验证、安装和浏览器验收，并已合入本地 dev（be0233fa）；用户已确认验收，后续阶段保持暂停。既有团队运行设置与在线验收结论见对应实施记录 |
| 受管文档 Agent 闭环 | 模板/提示词版本化、任务配置冻结、文档生成/审查状态机、驾驶舱待办 | **未实现/待评审**：REQ-007..010 均为 draft；当前源码只有只读产品文档与普通 Agent 会话交接，不含该闭环 |
| 集成验收 | 动态原型、打包、根检查、真实执行、Web 验收证据 | 页面与只读 Agent 已验；完整 Agent 闭环 runtime-unverified |

安装边界：插件安装到内置 Web 模板创建的专用 `test` Profile（端口 3094），不部署 `desktop`；早期无 `.git` 时「未提交未推送」的操作记录已不约束当前仓库，版本控制规则见仓库根 `AGENTS.md`。

## 最近变更（2026-11-05）

> 以下按 Git 提交记录整理，只说明仓库已有提交，不代表本次重新运行验证。

- **文档治理**：规格瘦身、实施流水归档、资产去重，新增文档预算检查脚本。
- **Workbench 导航收敛**：侧栏业务域调整为工作驾驶舱、需求、方案、测试、交付五项；项目资料与 Issues 归入需求域，项目配置和 Agent 执行记录保留为页头入口。
- **Workbench Issues 同步**：新增项目级 GitHub Issues 手动/自动拉取配置与反馈台账去重；不接 webhook、不自动建需求。
- **SuperAgent 调度与治理**：增加单 Worker 槽位排队、派发与重试、Approval/Mandate 授权治理、消息持久化投递与退避重试。
- **SuperAgent 看板与交互**：调整任务卡、协作图、下一步动作、取消流程及项目上下文交互。

## 最近 5 条

- **2026-12-06 托管 Python Runtime 与干净环境安装验收**：新增 RuntimeManager（固定 Python 3.12.7、下载 SHA256 校验、隔离 venv、依赖安装、健康检查、状态持久化、并发单飞、跨进程锁、失败重试与旧环境回滚）；Host 启动异步准备并在 Python 操作前门禁，返回 `RUNTIME_NOT_READY` / `RUNTIME_INSTALLING` / `RUNTIME_INSTALL_FAILED` 结构化错误；首次启动与设置页改为自动准备、进度/失败诊断/显式重试，Python 解释器降为高级覆盖。新增三平台 `install-smoke`：临时 HOME/DSH_HOME 安装包、启动 Web、等待 Runtime ready、重装、卸载并校验 `project/` 数据保留。已合入 dev：`5accb6d`（#113/#117）、`47f81db`（#114/#118）、`91286a8`（#115/#119）；`pnpm verify` 170 files / 1575 tests 通过，本地 smoke 在 Windows 使用本地归档通过（Runtime Python 3.12.7 ready，重装与卸载后 Web 均可访问），三平台 CI 结果以对应 Actions 记录为准。
- **2026-11-26 工作空间导航重排与工作入口融合**：一级导航改为概览、我的工作、需求、方案与开发、测试、缺陷、交付、Git 管理；概览只保留「项目总览」并取消二级页签；我的工作三页签改为待我决定 / 任务 / 工作入口，工作入口融合原首页与原概览 · 工作入口，已选项目时继续展示项目任务单与 Agent 入口。`git-env` 仍为独立一级分区「Git 管理」，工作区级、不要求项目。同步更新 `navigation.ts`、`WorkEntry.tsx`、导航/模块/store 断言，以及 `workbench-cockpit.md`、`workbench.md`、`naming.md`。验证：`pnpm verify` 通过（148 files / 1394 tests）；`check-docs` 0 errors。
：工作空间「我的工作」新增 Git 管理页，宿主新增 `gitEnvCheck` / `gitEnvLogin` / `gitEnvRepositories` / `gitEnvProxy` 四个页面专用 Remote（不暴露 Agent Tool）。检测 git/gh 版本与路径、Windows 系统代理、git 生效代理来源（url 级 > http.proxy > HTTPS_PROXY > ALL_PROXY）、gh 登录态（token 仅掩码）；未登录不请求仓库列表，已登录按更新时间倒序列出账号项目；支持 `gh auth login --web` 等待授权（5 分钟超时、可取消）与默认键 `http.https://github.com.proxy` 的 global 代理写入/清除，写前展示前后值并二次确认，写后回读校验，操作记录落本机 JSONL。导航、页面、共享类型与 Agent 工具排除同步更新；新增 `tests/host/git-environment.test.ts` 并更新导航/模块断言。验证：`node scripts/build.mjs --typecheck` 通过；Vitest 148 files / 1392 tests 全通过；build、check-theme、check-docs（0 errors）、check-content（0 errors）、requirements/product-docs lint 通过。`check-client` 原预算 3,550,000 在 HEAD 基线已超（3,598,228 字节）；按项目负责人要求将上限调整为 4,000,000，调整后 `check-client` 通过（当前 3,628,218 字节）。已提交 `07dfff0` 并推送 `work/collab-008-git-env`（PR #60）。

- **2026-11-24 四域导航与页面归并**：侧栏由六个业务入口收敛为工作 / 项目空间 / Agent 中心 / 工作台配置四个，SuperAgent 保持独立；工作域合并工作首页、工作任务、待我决定与全局看板为四页签；执行记录迁入 Agent 中心，能力与工具、Agent 团队改名并前置全部 Agent；项目工作入口改为项目空间概览的可见页签并新增「打开项目看板」；移除运行诊断、迁移与对账、界面偏好的占位入口。新增 `DEV_WORKBENCH-REQ-028`（draft）与模块 README / 产品文档 v0.4 同步；`pnpm verify:full` 通过（135 files / 1263 Vitest + Python 868 passed / 2 skipped），CSS 换行修复后 `pnpm verify` 通过（135 files / 1264 Vitest；Python 未因 CSS-only 变更重跑）。test Profile 安装包 SHA256 `637a62a7105ffb5d0a50e3556d8b98f2a44e39d771f7da7e72a3be55e93cc452`；在线验收通过：四入口顺序、工作四页签、看板只读且无项目选择器、Agent 三页签与全部 Agent 表、项目概览工作入口与打开项目看板、设置单页、1024 无横向溢出、console 0 error；证据见 `tmp/ia-nav/artifacts/`。改动由 `0e041c9` 合入 `dev`（PR #52，merge `adaf1ee`），并由 `256b2e4` 合入 `master`。
- **2026-11-23 工作任务页面 UI 与归档/删除**：修复 Work 列表行被通用按钮样式覆盖导致的居中、nowrap、胶囊外观与空态按钮叠字；搜索框收敛为 420px、补「搜索」标签、清空按钮、Esc 清空与「匹配 N 个」计数，并重置全局输入框边框/焦点样式；统一「工作任务」列表/详情的卡片、工具栏、空态与令牌内距，详情去掉实现口径并把 Work ID/来源收进「技术信息」；Work 领域新增 `archivedAt/archivedBy/archiveReason`、`includeArchived` 列表过滤与 `WORK_ARCHIVED` 只读门禁，提供归档/恢复与无执行证据的受控永久删除（`WORK_ARCHIVE_BLOCKED` / `WORK_DELETE_BLOCKED`、revision CAS、删除幂等）。新增/更新 Work 策略、Service、Repository、Host Remote、Client 行渲染与布局契约测试；`pnpm verify:full` 132 files / 1215 Vitest + 863 Python（2 skipped）通过，`pnpm pack:plugin` 与 `node tools/check-package.mjs`（506 files / 0 errors）通过，test Profile 安装后 1024/1366/1600 宽度完成列表、详情、搜索、归档/恢复与删除弹窗验收；证据见 `tmp/work-center-ui/screenshots/`。本任务未提交、未推送。
- **2026-11-22 文档与发布基线刷新**：README / AGENTS / 工程说明 / 架构补齐整体架构、Work 闭环、Ticket 状态、分支与发布流程图；新增 GitHub Actions（dev 构建 Artifact、`v*` tag 发 Release，v0.1.5 已发布）；删除入库的 `release/` 二进制；`dev` 整体合入 `master`。
- **2026-11-22 DC-P2-002 ProjectLink 关联审计**：Work 聚合新增追加式 `projectLinkHistory`，覆盖来源关联、link、主项目降级和 unlink；定向 Work Service/Host Remote 50 tests、`pnpm typecheck`、`pnpm verify` 通过，已合入本地 dev（merge commit `2f74e63`）。最新 dev 的 `pnpm verify:full`、`pnpm pack:plugin`、`node tools/check-package.mjs`（473 files / 0 errors）、test Profile 安装、源码/安装文件 SHA256 核对和真实浏览器验收均通过；用户已确认当前 TODO 收尾，本任务记录为「已验收」。详见 `workspace/reports/实施记录/2026-11/DC-P2-002-ProjectLink关联审计实施记录-2026-11-22.md` 与 `workspace/reports/P2-002-安装后浏览器验收-2026-11-22.md`。
- **2026-11-22 DC-P2-001 ProjectLink 权限边界**：新增 actor/action 级 Project access resolver，Host 传递 callerSession，link/unlink/read 越权负向覆盖通过；已合入本地 dev（merge commit `bc27eba`），仍保持单用户 workspace 边界。详见 `workspace/reports/实施记录/2026-11/DC-P2-001-ProjectLink权限边界实施记录-2026-11-22.md`。
- **2026-11-22 DC-P1-004 核心回归**：修正 Vitest 对 `*.test.tsx` 的发现范围；定向 UI 回归 7 tests、最新全量 Vitest 124 files / 1174 tests 通过，已合入本地 dev（merge commit `9c1da73`）并通过 `pnpm verify:full`；证据见 `workspace/reports/实施记录/2026-11/DC-P1-004核心回归与可运行性实施记录-2026-11-22.md`。
- **2026-11-21～2026-11-22 P6-006 性能/安全/E2E/用户验收**：新增迁移基准、runtime 版本一致性和迁移负向测试；已合入本地 dev（be0233fa），最新 dev 的 `pnpm verify:full`、打包/包检查、test Profile 安装与 Work/Project/Artifact 浏览器验收通过；用户已确认验收，后续阶段保持暂停。详见 `workspace/reports/P6-006-安装后浏览器验收-2026-11-21.md`。
- **2026-11-21 P6-005 迁移对账**：新增确定性快照、checksum、dry-run 差异、幂等/回滚、影子读和只读 `migrationCheck` Remote rehearsal；已在本地 dev 合入 `39d5eae`；详见 `workspace/reports/实施记录/2026-11/P6-005迁移对账与回滚演练实施记录-2026-11-21.md`。
- **2026-11-21 P6-004 Run Center**：新增执行中心投影、隔离资源/诊断/事件展示、取消/恢复/重试入口和凭据脱敏；已在本地 dev 合入 `4777483`；详见 `workspace/reports/实施记录/2026-11/P6-004运行中心与故障恢复实施记录-2026-11-21.md`。
- **2026-11-21 P6-002/P6-003 治理与执行隔离**：Host Remote 调用方边界、Mandate/Approval 主体绑定、执行隔离租约、Git Worktree、测试数据/报告/端口隔离和路径/并发保护已在本地 dev 合入 `d33d22c` / `c9508af`；详见对应实施记录。
- **2026-11-21 P6-001 Capability Catalog**：统一 `CapabilityView` 只读契约，适配 SuperAgent Agent、Workbench Tool 与 Python Test Engine；新增 `superagent/getCapabilityCatalog`，Tool schema 复用生成的 Typert Remote codec；详见 `workspace/reports/实施记录/2026-11/P6-001能力目录与适配实施记录-2026-11-21.md`。
- **2026-11-08 SuperAgent 团队运行设置**：审核计划补齐与所有入口统一门禁、ProjectPolicy revision/CAS、Assignment 超时释放槽位、团队运行摘要与五组设置、窄屏页头入口落地；随后将“自我审核”收口为团队独立审核，审核节点永久保留，支持自动派发/人工启动并固定只读 Reviewer；Reviewer 绑定改为读取 Host 实际上报成员能力。86 文件 / 847 条测试通过；最新包已安装，六组设置、四档宽度、1280x720 sticky footer、人工启动固定 Reviewer、自动派发、槽满排队补派及取消终态文案均已验证。最新 `review.dispatch-started` 尚未用安装后新建 Ticket 复验，超时释放和错误身份拒绝仍未在线闭环。
- **2026-11-08 写协议结构化重构**：`writes.py` 1660 → 96 行门面，拆出 lock/journal/ledger_io/ledger_normalize/entity_registry/patch_ops/write_protocol/write_tools/patch_api，依赖改为单向、实体走 `EntitySpec` 自注册，行为契约不变。
- **2026-11-05 文档治理落地**：统一规格、归档实施记录、资产去重并增加文档检查。
- **2026-11-05 Workbench 五域导航**：侧栏收敛为工作驾驶舱、需求、方案、测试、交付。
- **2026-11-05 Issues 同步**：支持项目级手动/自动拉取 GitHub Issues 并写入反馈台账。

## 分析记录

- **2026-11-08**：[SuperAgent 团队运行配置生效分析与交互优化建议](../../workspace/reports/实施记录/2026-11/SuperAgent团队运行配置生效分析与交互优化建议-2026-11-08.md)：审核配置链路、角色模型、并发与超时及团队运行摘要加五组设置设计；审核门禁、策略 CAS、超时、自动派发/人工启动、固定只读 Reviewer、绑定可见性与六组 UI 已实施，模型、自动推送/合并和项目并发明确未接入。
- **2026-11-08**：[SuperAgent 团队运行配置生效与看板优化实施报告](../../workspace/reports/实施记录/2026-11/SuperAgent团队运行配置生效与看板优化实施报告-2026-11-08.md)：记录独立审核语义、配置迁移、运行设置 UI、能力矩阵、验证证据与后续模型/并发/隔离设计。
- **2026-11-08**：[SuperAgent 团队运行下一阶段开发计划](../../workspace/reports/实施记录/2026-11/SuperAgent团队运行下一阶段开发计划-2026-11-08.md)：按审核在线闭环、只读模型可观测、安全模型路由、项目并发与写入隔离、自动交付门禁的顺序列出可执行任务、失败测试、接口与验收标准。
- **2026-11-08**：[SuperAgent 架构与操作体验走读及优化建议](../../workspace/reports/实施记录/2026-11/SuperAgent架构与操作体验走读及优化建议-2026-11-08.md)：第一轮 F1–F3（操作可信度）、第二轮 F4–F6（看板表达与统计口径）与第三轮收尾（重试派生卡并入原节点）均已实施；`pnpm verify` 通过，test Profile 看板完成页面核验，F5 交接弹窗与 F6 relay 以单测和安装包核对为准。

## 归档索引

| 年月 | 文件 | 条目数 | 主题 |
| --- | --- | --- | --- |
| 2026-10 | [2026-10](../../workspace/reports/实施记录/2026-10/实施记录-2026-10.md) | 42 | 插件起步、测试 Profile、模块化与性能、项目追踪/自动化/影响分析、导航与文档、工作驾驶舱、多项目根目录、主流程 M1–M9、页头与卡片统一 |
| 2026-11 | [2026-11](../../workspace/reports/实施记录/2026-11/实施记录-2026-11.md) | 13 | 产品文档规范与 Agent 写作闭环、机检 PD13–PD15、来源需求可追溯、需求评审记录与批量流转、项目配置页收口、M21 目标模块可选、SuperAgent 团队运行设置、写协议结构化重构 |

## 条目清单

### 2026-10（42 条）

| 日期 | 标题 |
| --- | --- |
| — | 历史验证摘要（不代表当前 HEAD 的重新验证） |
| 2026-10-21 | 测试专用 Profile 迁移 |
| 2026-10-21 | UI 优化与实际验收 |
| 2026-10-22 | 测试工程师模块化、性能与在线验收 |
| 2026-10-23 | 开发工作台定位与需求写作能力 |
| 2026-10-22 | 项目追踪、自动化测试与代码影响分析 |
| 2026-10-22 | 内容区颜色与项目管理 |
| 2026-10-22 | 项目导航、文件管理与环境管理 |
| 2026-10-23 | order-center 全流程验收 |
| 2026-10-23 | 驾驶舱读取缺陷修复 |
| 2026-10-23 | 开发工作台流程约束与方案审阅 |
| 2026-10-26 | 项目管理模块改名与产品内容 |
| 2026-10-26 | 问题反馈全部修复与清理 |
| 2026-10-26 | 工作台体验与刷新优化 |
| 2026-10-26 | 资料传输与弹层稳定性优化（第二批 |
| 2026-10-26 | 轮询与资料列表优化（第三批 |
| 2026-10-26 | 资料版本校验优化（第四批 |
| 2026-10-26 | 工作领域导航重构与新页面（第五批 |
| 2026-10-27 | 顶部导航点击体验优化（P0 + P1 |
| 2026-10-27 | 项目管理改为单项目工作台（需求文档 02 |
| 2026-10-27 | 工作驾驶舱（跨项目只读汇总入口 |
| 2026-10-29 | 多项目根目录与 Agent 会话（仓库独立化 |
| 2026-10-30 | 脚手架拆分收尾与真实安装验收 |
| 2026-10-30 | 配置入口收敛到侧栏「项目配置」页 |
| 2026-10-31 | 工作台主流程 M1：需求状态闭环与生命周期展示 |
| 2026-10-31 | 工作台主流程 M2：项目概览的阶段门行动卡 |
| 2026-10-31 | Agent 执行记录：会话归档后不再展示该会话的记录 |
| 2026-10-31 | 工作台主流程 M3：导航按主流程重排与需求级「不需要开发」 |
| 2026-10-31 | M3.1 真实链路补验：评审并启用端到端 |
| 2026-10-31 | 工作台 M4：启用前覆盖预检 |
| 2026-10-31 | 工作台 M5：项目概览并入工作驾驶舱（总览范围 |
| 2026-10-31 | 工作台 M6：项目级「不需要开发」开关 |
| 2026-10-31 | 工作台 M7：取消「项目」域，项目资料与问题反馈并入「需求」域 |
| 2026-10-31 | 工作台 M7 补充：需求列表与产品文档改为固定双栏 |
| 2026-10-31 | 工作台 M8：方案与开发任务页的卡片层级与文案收口 |
| 2026-10-31 | 工作台页头：「刷新」并入右侧动作区 |
| 2026-10-31 | 工作台 M9：项目管理入口收敛与工作区页面返回 |
| 2026-10-31 | 工作台 M9：全站卡片统一与通用 Card 组件 |
| 2026-10-31 | 工作台 M10：需求页折叠导航的竖排叠字修复与全站文字重叠审计 |
| 2026-10-31 | 工作台 M11：默认项目配置（页头一键设默认 + 打开时按默认项目选中 |
| 2026-10-31 | 工作台页头：「返回工作驾驶舱」并入右侧动作区 |
| 2026-10-31 | 工作台 M17：ai-trading-os 需求从 markdown 需求档迁进台账 |

### 2026-11（13 条）

| 日期 | 标题 |
| --- | --- |
| 2026-11-01 | 工作台 M12：产品文档规范与 Agent 写作闭环 |
| 2026-11-01 | 工作台 M13：项目约定随初始化落地 + 产品文档去掉需求阶段分析 |
| 2026-11-01 | 产品文档页：只留文档浏览（去掉状态卡与规范面板 |
| 2026-11-01 | 工作台 M14：ai-trading-os 产品文档口径统一到 12 章规范 |
| 2026-11-01 | 产品文档页：卡头不再压住目录搜索框 |
| 2026-11-01 | 工作台 M15：产品文档来源需求可追溯（PD12 |
| 2026-11-01 | 工作台 M16：三条写作要求变成机检（PD13 / PD14 / PD15 |
| 2026-11-01 | 工作台 M18：评为 active 之前的三件收尾（口径校准 / 评审清单 / 补登记 |
| 2026-11-01 | 工作台全流程实测与两批修复（4 个只读 Agent + Lead 收口 |
| 2026-11-01 | 工作台 M19：需求评审记录 + 批量流转脚本（把"人填结论、机器改三处"固化 |
| 2026-11-01 | 工作台 M20：项目配置页 UI 收口（研发模式标签 / 表头 / 提示语气 |
| 2026-11-02 | 工作台 M21：写需求时目标模块可选，由 Agent 判断归属 |
| 2026-11-08 | 写协议结构化重构：writes.py 拆成单向依赖模块 |
| 2026-11-09 | 台账写入全入口保留头注释并加 audit 校验；产品生命线补共同资产入口；REQ-012 任务主线需求落库 |
| 2026-11-17 | 测试体系 dogfood 第 1 轮缺陷：目录预检按清单解析、标识提示以配置为准、空态接入入口、路径回显归一化、包含性错误中文化、启动期会话工作区修复收敛 |
| 2026-11-23 | 页面信息层级：标题取一级入口、说明收进 `?` 提示、设置与治理改名工作台配置、修复执行记录导航 |
| 2026-11-23 | 删除项目级研发模式：移除项目配置开关、`saveProjectSettings` 端点与 `codeImpact` 投影，开发与用例设计始终并行 |
| 2026-11-23 | 工作任务页面：修复列表行样式与空态，统一详情信息层级，新增 Work 归档/恢复与受控永久删除 |
| 2026-11-24 | 页面数据展示与跨页关系审计：模块矩阵基线/草稿分解、覆盖率分母文案、功能用例未关联需求、产品文档草稿需求提示、任务单/运行/协作标签中文化；新增只读审计脚本 |
| 2026-11-24 | 开发包自动同步：`pnpm dev:sync` 完成 verify/pack/check/停旧/安装/重启/校验；`pnpm hooks:install` 在 dev 更新后后台触发；CI 增加 PR 触发 |
| 2026-11-25 | Agent Center 多项目编队控制台：工作域由四页签收敛为首页/任务/待我决定，Agent 中心新增默认页「运行总览」（总览/项目画布/运行中心三视图），项目画布以唯一项目主控卡 + 需求编队 Pod 呈现，完成与取消独立进历史，`fleet-board` 旧深链映射到 `agent-center`；P1 补活动 Pod 间真实依赖线与高亮，P2 补按状态/按阶段/依赖三布局、跨项目需求检索、Agent 目录菜单与项目空间“打开项目看板”交接 |
| 2026-11-25 | Agent 团队加载性能：新增轻量 `team` Remote（不读工作台项目/资产）、`workspace()` 合并工作台读取、总览使用 summary board、项目画布只读一次完整 board、项目资产读取延后；test Profile 实测团队表 1005ms→112ms |
| 2026-11-25 | 工作空间合并（REQ-031）：侧栏由工作/项目空间/Agent 中心/工作台配置四入口收敛为工作空间/Agent 中心/工作台配置三入口；工作空间一级导航为七个分区（我的工作 + 概览/需求/方案与开发/测试/缺陷/交付），默认落到我的工作 · 首页；我的工作为工作区级、不显示项目选择器；`dev-workbench-work`、`dev-workbench-project-space` 等旧 key 仍可达；Work/Project 数据模型、权限与 ProjectLink 不变 |
