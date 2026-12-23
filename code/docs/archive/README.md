---
title: 归档索引
type: archive
status: archived
---

# 归档索引

本目录存放已不再作为活文档维护的历史材料：一次性计划、已完成的设计草稿、被主规格吸收后的增补文档。

## 归档规则

1. 只有「已落地」或「已判定不实施」的文档才进本目录；仍在推进的计划留在原处，不提前归档。
2. 归档一律用 `git mv` 移动，保留历史；移动后不再改写正文（只允许追加状态边界说明）。
3. 每归档一份，在本表补一行：结论 + 吸收/落地提交（用 `git log --oneline` 核对，拿不准写「已落地，见 git log」，不预填未发生的提交号）。
4. `code/docs/archive/` 不计入 `code/docs` 活文档总行数预算（单文件预算仍生效），但目录内不得再写「当前行为」；当前规则以 `code/docs/modules/*.md` 为准。
5. 归档文档里对活文档的相对链接必须仍然可点；被引用方改名时同步修链接。

## 清单

| 文档 | 结论 | 吸收提交 |
|---|---|---|
| [design/managed-document-agent.md](design/managed-document-agent.md) | 受管文档 Agent 闭环设计草稿，从 Workbench 规格拆出归档；当前未实施 | 待实施（REQ-007..010 均为 draft） |
| [plans/project-health-remediation.md](plans/project-health-remediation.md) | 仓库体检问题修复计划；建立计划时代码与资产均未修复 | 待实施 |
| [plans/2026-10-21-engineer-workbench.md](plans/2026-10-21-engineer-workbench.md) | 工程师工作台首版实施计划；计划内 5 项已全部勾选落地 | 74c9971（初始版本随仓库入库） |
| [plans/2026-10-22-navigation-files-environments.md](plans/2026-10-22-navigation-files-environments.md) | 项目导航、文件管理与环境管理实施清单；对应行为已在 `workbench.md` 固化 | 已落地，见 git log（74c9971 起） |
| [plans/2026-10-22-project-automation-impact.md](plans/2026-10-22-project-automation-impact.md) | 项目追踪、自动化测试与代码影响分析实施清单；5 项已勾选 | 已落地，见 git log（74c9971 起） |
| [plans/2026-10-22-project-lifecycle-colors.md](plans/2026-10-22-project-lifecycle-colors.md) | 项目生命周期与内容区颜色实施清单；5 项已勾选 | 已落地，见 git log（74c9971 起） |
| [plans/2026-10-23-development-workflow-proposal-review.md](plans/2026-10-23-development-workflow-proposal-review.md) | 方案审阅与开发流程约束提案；规则已写进 `workbench.md`「方案审阅与开发流程约束」 | 已落地，见 git log（74c9971 起） |
| [plans/2026-10-31-workflow-stage-gate.md](plans/2026-10-31-workflow-stage-gate.md) | 主流程 M1–M3 的阶段门方案（含「假如不需要开发」）；M1–M21 已按序交付 | 已落地，见 git log（0b89354、6fcab50、91d7586） |
| [plans/2026-11-03-superagent-ui.md](plans/2026-11-03-superagent-ui.md) | SuperAgent 面板与工作流 UI 实施计划；页面契约已写进 `modules/superagent.md` §11 | 已落地，见 git log（2927cfc） |
| [plans/2026-11-07-workbench-worklog-design.md](plans/2026-11-07-workbench-worklog-design.md) | 以 SuperAgent Ticket 为工作载体的设计草案；正文自述未实现、未纳入现行基线，保留为设计参考 | 未实施（正文为设计参考） |
| [plans/2026-11-08-datagov-write-protocol-refactor.md](plans/2026-11-08-datagov-write-protocol-refactor.md) | 写协议结构化重构方案（writes.py 拆成 lock/journal/ledger_io/entity_registry/patch_ops/write_protocol/write_tools/patch_api + 门面）；§5 Phase A–E 已按序落地，异常与偏差见正文 §9 | 已实施，待人工提交后补 commit |
| [plans/2026-11-08-superagent-team-runtime-config.md](plans/2026-11-08-superagent-team-runtime-config.md) | 团队运行设置实施计划：审核节点永久保留，仅允许自动派发或人工启动；固定只读 Reviewer；模型覆盖、项目并发、写隔离等未接入项不伪装成可用配置。静态验证、最新包安装与设置 UI 在线验收通过；取消终态投影已在线复验，固定审核派发/排队由历史 Ticket 验证，最新事件与异常链路待新 Ticket 闭环 | 已实施，待人工提交后补 commit |
| [plans/2026-11-10-requirement-versioning-design.md](plans/2026-11-10-requirement-versioning-design.md) | 需求版本管理与变更回退设计；正文自述架构已冻结但未实现，仅完成只读审计，保留为设计参考 | 未实施（正文为设计参考） |
| [superagent-rd.md](superagent-rd.md) | 自主研发闭环（P0→P5）增补规格：审核 Agent、`reviews` 表、`decideNext`、Eval 审核门禁、项目策略均已实现；设计取舍并入 `modules/superagent.md` §16，兼容条款并入 §16.5 | 已落地，见 git log（2927cfc 起） |
| [plans/2026-11-06-data-model-proposal.md](plans/2026-11-06-data-model-proposal.md) | 2026-11-06 数据模型/读写协议/SQLite 迁移设计草案；后续保留用于追溯，当前实际数据载体见 `data-model.md`，Work 契约见 `work-data-model.md` | 已归档，当前实现未按该草案整体落地 |
| [plans/2026-11-direction-c/README.md](plans/2026-11-direction-c/README.md) | 方向 C Work / Project 双中心重构计划；31 项 DC-P1-001～DC-P6-006 已合入本地 dev，收尾验证与验收记录已归档；P6-007/P7 未启动。当前 Work 行为与数据契约见 [Work 规格](../modules/work.md) 和 [Work 数据模型](../work-data-model.md)，SuperAgent / Workbench 规则仍见各自现行规格 | 已落地，见 git log（2f74e63、be0233fa 及后续收尾提交） |
| [design/environment-management.md](design/environment-management.md) | 环境管理扩展设计草案：环境级账号与自定义参数、HTTP/数据库/SSH 监控卡片、执行前健康门禁与人工放行；已按设计落地，行为并入 `modules/workbench.md` 环境章节与 `data-model.md` | 已实施，见 git log（本次环境管理扩展） |

| [沉浸式工作区实施计划](plans/2026-12-11-immersive-project-workspace/plan.md) 与 [设计](plans/2026-12-11-immersive-project-workspace/design.md) | 单入口、项目推进和内嵌会话已落地到源码；实机补验继续由 #202 / #234 跟踪，现行规格在模块文档 | 3a1ca999 |

实施完成后，把对应条目的结论和吸收提交替换为实际结果；不预填未发生的提交号。
