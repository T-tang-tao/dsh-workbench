---
title: 开发工作台流程约束与方案审阅实施记录
type: implementation-plan
created: 2026-10-23
status: completed
---

# 开发工作台流程约束与方案审阅

把「写功能必须走工作台」固化到仓库根 Skill，并在项目管理页新增方案审阅页签，让 Agent 针对需求或反馈判定新增模块还是迭代现有模块，产出实施计划与影响范围。

## 分工与验收

1. 入口约束：仓库根新增 `.agents/skills/development-workbench/SKILL.md`，并在 `AGENTS.md` 的硬约束、任务分布与关联文档中引用。codex 与 dsh 都读同一份约束。
2. 资产：新增 `runtime/workbench/proposals.py` 台账（`PROP-YYYYMMDD-NNN`，状态 draft/accepted/implemented/rejected，kind new-module/iterate），`catalog.py` 装载，`assets.py` 投影为 `AssetView.proposals` 并统计 `openProposals`。
3. 写入通道：CLI 增加 `proposals` / `create-proposal` / `update-proposal`；Host 增加同名的三个 Remote 与 `dsh_dev_*` 工具；Client Store 增加 `createProposal` / `updateProposalStatus`。
4. 页面：项目管理新增「方案审阅」页签（列表、筛选、新建、状态流转、交给 Agent 完善方案）；需求行与反馈行各加「方案审阅」入口，把稳定 ID 带入 `requirement-engineer` 任务。
5. 验证：`pnpm verify`（typecheck + vitest + build + check-client）与 Python 契约测试；test Profile 实际界面验收单独记录，离线通过不等于在线通过。

## 工作记录

- 改动前本地无 Git 元数据，原位实施；不初始化仓库、不推断提交授权。
- 方案与需求、反馈、缺陷分属不同 ID 命名空间；方案不进入覆盖率分母，也不写 `requirements.yaml` 的 `changes`。
- Agent 侧固定「先草稿后落盘」：确认后才调用 `dsh_dev_create_proposal`。
- 本轮不新增侧边栏页面、不改现有需求/反馈状态机、不做方案与代码变更的自动关联。
