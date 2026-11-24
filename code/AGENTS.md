---
title: 开发工作台项目工作规则
type: agent-guide
created: 2026-10-23
updated: 2026-11-22
status: active
audience: AI coding agents (维护开发工作台本工程时生效)
---

# 开发工作台项目工作规则

本工程是「开发工作台」DSH 插件的源码（包名 `dsh-dev-workbench`），同时是自身的第一个 dogfood 项目。
本文件声明的约束优先于外层 dev-dsh 仓库的 `AGENTS.md`；外层指南只用于脚手架层面的通用规则。

## 一、需求与反馈入口（铁律）

1. 需求可通过工作台「写需求」入口，或直接执行该入口交接的需求写作与落盘流程，不要求操作前端页面。
2. 需求正文遵循 `requirement-writing` Skill 和「先草稿后落盘」交互顺序；用户明确要求直接落盘或不用确认时可跳过草稿确认。
3. 使用中遇到的问题、痛点、不好做的地方，统一通过工作台反馈页面或其对应业务工具登记，不允许散落在聊天记录、临时文档或 TODO 注释里。
4. 反馈转成需求可通过页面交接或直接执行等价需求流程；落盘后必须把反馈状态置为 `converted` 并回填 `linked_requirement_id`。
5. 反馈不是需求，不得直接计入覆盖率分母，不得直接标记为 `active`。
6. 方案可通过页面或相同业务工具创建；遵守草稿及用户确认要求，不直接手写 `proposals.yaml`。方案不是需求，不进入覆盖率分母。
7. 进入本工程前先加载 dsh-base 脚手架的 `development-workbench` Skill（脚手架仓库根 `.agents/skills/development-workbench/SKILL.md`；本仓库为独立仓库，不含该 Skill）；本仓库允许直接调用工作台业务逻辑，不要求页面操作。本工程代码级测试使用本工程既定框架（TypeScript 测试随 `pnpm verify`，Python runtime 测试使用 pytest）。被测项目的 pytest 用例与数据位于资产工作区对应项目的 `testcases/`，规则见该项目自身的 `AGENTS.md`。

## 二、Agent 任务路由与上下文顺序

工作台提供专业 Agent 会话与 SuperAgent 主控任务两种入口，两者不能混为一谈：

- **专业会话**用于单领域咨询、分析、写作或设计，使用页面指定的专业 Preset 和任务 prompt；遵守该入口声明的只读/写入边界。
- **主控任务**用于跨阶段推进、业务资产交付和验收。主控先读取项目与来源对象、检查重复任务及前置资产，再生成任务卡；默认由用户确认后建 Ticket 并启动。建单、会话创建或 Agent 接受任务都不代表交付完成。
- SuperAgent 使用 Host 配置的全局 Worker 槽位（默认 1），槽位繁忙时排队；阶段步骤按计划顺序执行。Worker 通过 Report 汇报，Host 负责 Eval、独立审核门禁与 Ticket 状态流转；Agent 不得直接改 Ticket/Eval。执行前补齐所需上下文，关键授权和验收遵循项目 Policy。

**必须按任务类型加载上下文，禁止所有任务一律先读代码：**

| 任务 | 首要上下文 | 源码读取时机 |
|---|---|---|
| 写需求 / 评审需求 | 项目规则、需求写作规范、模块 README、需求台账、反馈、来源资料 | 只有需要核实现状或技术约束时 |
| 方案审阅 | 模块 README、现有需求、关联反馈、相关产品/技术资料；方案审阅默认只读 | 需要验证技术可行性时 |
| 编写 / 更新产品文档 | active 需求、现有产品文档、产品文档模板、功能用例、模块规则 | 需要核实当前实现行为时 |
| 设计功能用例 | 已确认需求、产品文档、既有功能用例与测试规范 | 不默认读取源码 |
| 开发实现 | 需求与 AC、已确认产品文档、技术方案、项目规则、架构规格 | 开发计划确认且用户明确同意开始后，读取相关源码 |
| 测试设计 / 执行 | 需求、产品文档、功能用例、接口/场景资产、测试环境与测试规范 | 定位实现差异或缺陷原因时 |
| 代码分析 / 重构 | 项目规则、工程规格、目标源码与相关测试 | 按任务目标读取源码 |

需求评审启用并完成对应产品文档的逐需求确认后，「需求开发」与「设计功能用例」是两个可并行分支，不设项目级或需求级「是否需要开发」开关；是否开发由评审结论与主控判断。技术方案是开发计划的一部分，不要求先完成独立方案审阅。开发 Agent 必须先形成计划，经用户确认后归档方案草稿，再等待用户明确开始开发；未获开始指令不得修改源码。功能用例设计不等同于自动化实现或正式测试执行。

任务完成汇报必须区分：已完成产物、实际执行的验证、未验证项、阻塞/待人工确认项。不得从会话已创建、任务已接受、方案已归档、Agent 自述或流程图节点推断业务完成。

## 三、代码与资产约束

- **规格按边界读取，不全量灌入上下文**：先读 [文档地图](docs/README.md)，根据改动所在包与功能定位权威规格，再用标题/关键词检索相关章节；只读取命中章节及必要上下文，不默认全文读取模块规格。
  - `packages/dev-workbench/src/work/` 的 Work、ProjectLink、Plan/Step、Run、Artifact 与完成门禁：查 `docs/modules/work.md` 与 `docs/work-data-model.md`。
  - `packages/dev-workbench/src/context/` 的项目上下文与 Context Manifest：查 `docs/modules/work.md` 的「Run 与上下文」。
  - `.github/workflows/`、版本号与发布：查 `docs/ci-cd.md`；版本号唯一来源是 `packages/dev-workbench/package.json`。
  - `packages/dev-workbench/src/superagent/` 的 Ticket、阶段、Worker、Report/Eval、审批与投递：查 `docs/modules/superagent.md`；WorkBench 与驾驶舱导航边界见相应模块规格。
  - 跨包调用、依赖边界、目录职责或整体架构调整：查 `docs/architecture.md` 相关部分。
  - 构建、测试、运行时基础设施：优先查对应包内说明、测试和配置；只有影响已定义业务行为时才回查模块规格。
  - 纯局部重构、类型修正、测试补充且不改变外部行为：无需为了流程而修改业务规格。
- **改行为前先确认规格**：若行为发生变化，先定位并更新对应规格，再改代码；若规格已准确描述目标行为，则无需重复改写。发现规格与实现冲突时先报告差异、判断变更归属，不得直接把实现当成规格或反向覆盖。
- `code/` 不纳入 dsh-base 根 pnpm workspace；在本目录执行 `pnpm install`、`pnpm verify`、`pnpm pack:plugin`。
- 只发布一个插件包 `dsh-dev-workbench`（内含 7 个 Agent 预设）、Typert 0.2.2-rc.3、构建产物写入 `lib/`，不要手改 `lib/`。
- 页面读取和写入的需求、缺陷、反馈、方案台账属于**资产工作区中各项目自己的 `docs/功能模块/`**，具体路径由该项目的 `TEST_PROJECT.yaml` 的 `assets` 配置决定；本仓库内开发工作台的 dogfood 资产位于本仓库的 `workspace/` 目录。这些文件是页面只读投影的权威数据源；有 Host 服务或 Typert 工具的操作使用对应业务逻辑，需求写作按 Agent 文件落盘流程执行，不要误写到本工程源码目录下的 `docs/`。
- 每个模块面向人的产品文档是 `<模块 docs 目录>/产品文档.md`，骨架固定为包内 `templates/docs/product-document.md` 的 12 章（写作规则见 `docs/modules/workbench.md` 的「产品文档规范与 Agent 写作闭环」，机检 PD1–PD15 由 `runtime/dev_workbench/product_docs.py` 提供，`tools/lint-product-docs.py` 是它的薄封装）。新建项目的 `README.md`、`AGENTS.md`、`workspace/docs/产品文档模板.md` 由 `templates/projects/_template/` 渲染，改这三份文件等于改所有新项目的约定，必须同步改模板。

## 四、交付形态

- 构建包输出到仓库根 `tmp/<task-id>/artifacts/dsh-dev-workbench.tgz`（默认 `tmp/dev-workbench/artifacts/`），安装到专用 `test` Profile（端口 3094），不部署 desktop。
- 安装命令见 [README.md](README.md) 的「安装与回滚」段。
- **推进方式：启新停旧，不再逐次确认。** `dev` 更新后优先执行一条命令 `cd code && pnpm dev:sync`：完成 `pnpm verify` → `pnpm pack:plugin` → `node tools/check-package.mjs` → 停旧实例（含其 `cmd.exe` 父进程）→ `dsh plugin --profile test remove` 再 `add <tgz>` → 重启 3094 → 核对安装包与源码构建 SHA256；安装前自动备份到 `tmp/dev-sync/backup/`。需要保留完整 Python 验证时用 `pnpm verify:full` 后再执行同步。手工排障时仍按原顺序执行；同版本包直接 `add` 会提示 Already up to date，必须先 `remove`。
- 构建缓存、日志、截图、隔离 Profile 和中间副本同样写入根部 `tmp/<task-id>/{cache,logs,profiles,scratch}/`，不得写在 `artifacts/`、源码目录或全局 Profile 根部。收尾只删除自己的 `tmp/<task-id>/` 精确目录；复用的 `test`、`desktop`、`web` Profile 和其它任务目录必须保留。
- **CI 与发布**：`dev` push 由 GitHub Actions 跑 `pnpm verify` → `pnpm pack:plugin` → `node tools/check-package.mjs` 并上传 Actions Artifact；`v*.*.*` tag 走同一流水线并创建 GitHub Release（tag 必须等于 package.json 版本）。`.tgz` 不提交进仓库（旧 `release/` 目录已废弃）。CI 设 `TZ=Asia/Shanghai`，涉及日期的测试不得依赖本机时区。

## 五、验证

- 改动后跑本目录 `pnpm verify`（typecheck + test + build + check-client + check-theme-tokens + check-docs + check-content + lint:content），全绿才算完成。
- 交付前跑本目录 `pnpm verify:full`（= `pnpm verify` + `python -m pytest tests/python -q`）；需要 Python 3.12+ 与 `runtime/pyproject.toml` 声明的依赖（pytest、pyyaml、responses 等，`pip install -e "packages/dev-workbench/runtime[test]"` 可一次装齐）。Python runtime 用例红同样算未交付。
- UI 与 Agent 真实场景需在 test Profile 验收，离线验证不等于在线通过。
