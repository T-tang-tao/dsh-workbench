---
title: 开发工作台项目工作规则
type: agent-guide
created: 2026-10-23
updated: 2026-10-29
status: active
audience: AI coding agents (维护开发工作台本工程时生效)
---

# 开发工作台项目工作规则

本工程是「开发工作台」DSH 插件的源码（包名 `dsh-dev-workbench`），同时是自身的第一个 dogfood 项目。
本文件声明的约束优先于外层 dev-dsh 仓库的 `AGENTS.md`；外层指南只用于脚手架层面的通用规则。

## 一、需求与反馈入口（铁律）

1. **所有需求一律通过开发工作台「项目管理 → 需求管理」页的「写需求」入口提交**，不允许直接在代码仓里手写 `requirements.yaml` 或模块 README 正文。
2. 需求正文由 `requirement-engineer` 预设与 `requirement-writing` Skill 生成，遵循「先草稿后落盘」的交互顺序。
3. **使用中遇到的问题、痛点、不好做的地方，统一登记到「项目管理 → 问题反馈」页**，不允许散落在聊天记录、临时文档或 TODO 注释里。
4. 反馈转成需求的唯一路径是点击反馈条目上的「交给需求 Agent」；Agent 落盘后必须把反馈状态置为 `converted` 并回填 `linked_requirement_id`。
5. 反馈不是需求，不得直接计入覆盖率分母，不得直接标记为 `active`。
6. **方案（新增模块 / 迭代）通过「项目管理 → 方案审阅」发起**，由 Agent 先给方案草稿、用户确认后落盘，不允许直接手写 `proposals.yaml`。方案不是需求，不进入覆盖率分母。
7. 进入本工程前先加载 dsh-base 脚手架的 `development-workbench` Skill（脚手架仓库根 `.agents/skills/development-workbench/SKILL.md`；本仓库为独立仓库，不含该 Skill）：需求、方案、功能用例、接口/业务测试资产写工作台；本工程代码级测试使用本工程既定框架（TypeScript 测试随 `pnpm verify`，Python runtime 测试使用 pytest）。被测项目的 pytest 用例与数据位于资产工作区对应项目的 `testcases/`，规则见该项目自身的 `AGENTS.md`。

## 二、代码与资产约束

- 业务规则单一真相源：`docs/modules/workbench.md`。改行为前先改规格，再改代码。
- `code/` 不纳入 dsh-base 根 pnpm workspace；在本目录执行 `pnpm install`、`pnpm verify`、`pnpm pack:plugin`。
- 7 个包固定、Typert 0.2.1-rc.2、构建产物写入 `lib/`，不要手改 `lib/`。
- 页面读取和写入的需求、缺陷、反馈、方案台账属于**资产工作区中各项目自己的 `docs/功能模块/`**，具体路径由该项目的 `TEST_PROJECT.yaml` 的 `assets` 配置决定；本仓库内开发工作台的 dogfood 资产位于本仓库的 `workspace/` 目录。这些文件是页面只读投影的权威数据源，写入走 Host 服务与 Typert 工具，不要误写到本工程源码目录下的 `docs/`。
- 每个模块面向人的产品文档是 `<模块 docs 目录>/产品文档.md`，骨架固定为包内 `templates/docs/product-document.md` 的 12 章（写作规则见 `docs/modules/workbench.md` 的「产品文档规范与 Agent 写作闭环」，机检 PD1–PD11 由 `runtime/dev_workbench/product_docs.py` 提供，`tools/lint-product-docs.py` 是它的薄封装）。新建项目的 `README.md`、`AGENTS.md`、`workspace/docs/产品文档模板.md` 由 `templates/projects/_template/` 渲染，改这三份文件等于改所有新项目的约定，必须同步改模板。

## 三、交付形态

- 构建包输出到仓库根 `tmp/<task-id>/artifacts/dsh-dev-workbench.tgz`（默认 `tmp/dev-workbench/artifacts/`），安装到专用 `test` Profile（端口 3094），不部署 desktop。
- 安装命令见 [README.md](README.md) 的「安装与回滚」段。
- **推进方式：启新停旧，不再逐次确认。** 改到本工程后依次执行 `pnpm verify` → `pnpm pack:plugin` → `node tools/check-package.mjs` → 停旧实例（含其 `cmd.exe` 父进程）→ `dsh plugin --profile test remove` 再 `add <tgz>` → `dsh --profile test --port 3094 --no-open`，并核对安装包与源码构建的 SHA256。同版本包直接 `add` 会提示 Already up to date，必须先 `remove`。
- 构建缓存、日志、截图、隔离 Profile 和中间副本同样写入根部 `tmp/<task-id>/{cache,logs,profiles,scratch}/`，不得写在 `artifacts/`、源码目录或全局 Profile 根部。收尾执行 `pnpm temp:clean -- <task-id> --apply`，只删除自己的精确目录；复用的 `test`、`desktop`、`web` Profile 和其它任务目录必须保留。

## 四、验证

- 改动后跑本目录 `pnpm verify`（typecheck + test + build + check-client），全绿才算完成。
- UI 与 Agent 真实场景需在 test Profile 验收，离线验证不等于在线通过。
