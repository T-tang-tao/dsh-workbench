---
title: 场景客户端归属与扩展契约
type: design
status: draft
updated: 2026-12-09
issues: 170, 171
---

# 场景客户端归属与扩展契约

源码基线 `21b2a9affca0c08b53a8e3e0b0a82ff3327042cd`。普通客户端 120 个 TS/TSX 文件（含声明），SuperAgent 客户端 30 个。主要业务归属不是 ACL、执行权限或禁止跨场景调用的规则。

| 主要归属 | 相对 src/client 的源码 |
| --- | --- |
| requirements | `modules/BatchRequirementDialog.tsx`、`modules/DocumentBaselineDialog.tsx`、`modules/DocumentHistoryDialog.tsx`、`modules/Feedback.tsx`、`modules/FeedbackWorkflowPanel.tsx`、`modules/ModuleManageDialog.tsx`、`modules/ModuleSelect.tsx`、`modules/ModuleTree.tsx`、`modules/ProductCurationDialog.tsx`、`modules/ProductDocCommitDialog.tsx`、`modules/ProductDocReviewDialog.tsx`、`modules/ProductDocs.tsx`、`modules/ProductReview.tsx`、`modules/RequirementForm.tsx`、`modules/RequirementIntakeDialog.tsx`、`modules/RequirementVersionDialog.tsx`、`modules/Requirements.tsx`、`requirementTasks.ts` |
| ui-design | `WorkUiDesignSection.tsx`、`modules/UiDesignAssets.tsx` |
| development | `devTasks.ts`、`modules/DevTasks.tsx`、`modules/Proposals.tsx`、`proposalTasks.ts` |
| testing | `modules/Analysis.tsx`、`modules/Artifacts.tsx`、`modules/Automation.tsx`、`modules/Cases.tsx`、`modules/Defects.tsx`、`modules/EnvironmentHealth.tsx`、`modules/EnvironmentManager.tsx`、`modules/EnvironmentTables.tsx`、`modules/Environments.tsx`、`modules/Execution.tsx`、`modules/ExecutionItems.tsx`、`modules/ExternalIntakeDialog.tsx`、`modules/Reports.tsx` |
| review | `modules/Changes.tsx` |
| release | `modules/CreatePrDialog.tsx`、`modules/PrStatusDialog.tsx`、`modules/PushBranchDialog.tsx`、`modules/ReleaseEditor.tsx`、`modules/Releases.tsx`、`modules/SyncBaselineDialog.tsx`、`release-association.ts`、`release-editor.ts`、`release-model.ts` |
| shared | `Projects.tsx`、`WorkArtifactSection.tsx`、`WorkCenter.tsx`、`WorkPlanSection.tsx`、`WorkRunSection.tsx`、`Workbench.tsx`、`agent.ts`、`agentCenter.ts`、`api.ts`、`clientHandoffRules.ts`、`clientPromptCatalog.ts`、`entryCards.ts`、`index.ts`、`markdown.tsx`、`model.ts`、`modules/AgentRecords.tsx`、`modules/AgentTask.tsx`、`modules/CapabilityCenter.tsx`、`modules/Cockpit.tsx`、`modules/ConnectionSettings.tsx`、`modules/ContinueWorkButton.tsx`、`modules/Extensions.tsx`、`modules/GitEnvironment.tsx`、`modules/Home.tsx`、`modules/ProjectAssets.tsx`、`modules/ProjectConfig.tsx`、`modules/ProjectFiles.tsx`、`modules/ProjectInitPanel.tsx`、`modules/ProjectLifecycle.tsx`、`modules/ProjectOnboarding.tsx`、`modules/ProjectWork.tsx`、`modules/ProjectWorks.tsx`、`modules/RuntimeSetup.tsx`、`modules/TeamPolicy.tsx`、`modules/WorkEntry.tsx`、`modules/collab.ts`、`navigation.ts`、`projections.ts`、`relations.ts`、`stages.ts`、`store.ts`、`styles.d.ts`、`ui.tsx`、`work-create-intent.ts` |
| shared-agent-center | `modules/agentCenter/` 下全部 29 个源码 |
| shared-superagent | `src/superagent/client/` 下全部 30 个源码 |

场景专有贡献和组合根位于 src/scenarios/client。公共例外：WorkUiDesignSection 在共享 Work 内承担设计业务；ContinueWorkButton 供需求、方案、缺陷、报告共用；发布页复用需求录入、文档整理及反馈表单；测试 ExternalIntakeDialog 复用代码影响与版本测试计划。共同组件不复制数据、权限或任务状态。

## 可复查调用证据

在 code/ 下执行 `node tools/check-scenario-client.mjs --report`，逐文件输出 AST 可见的 store/API 调用、onAgent 调用次数及相对 imports。普通客户端未分类或分类清单过期时失败。接入 check:scenarios，与 [Remote 清单](scenario-remote-inventory.md) 一起运行。静态表不解析任意别名、动态调用、回调传播或完整跨层数据流，不证明下游权限语义。

## 扩展决策

ADR：单插件静态装配；不采用动态第三方安装、独立插件或复制服务。Schema 为 src/scenarios/registry.ts 的 ScenarioDefinition 与 defineScenario；客户端契约见 scenarios/client/types.ts、composition.ts。

| 字段 | 约束 |
| --- | --- |
| id / version | 稳定小写 ID、正整数版本 |
| navigation / pages / entry | 从 navigation 派生页面；入口归本场景；校验公共页、旧别名、图标、分组 |
| dependencies | 显式依赖，不允许未知或循环 |
| agents / capabilities / clientHandoffs | 引用已有角色、Preset、Skill、Prompt、workflow、tool；不授予权限 |
| sourceAssets / taskEntries / launch | 资产主要归属、专业入口、工作目标及约束；沿用 Work |
| preferences | schemaVersion 1，默认全开；空集合全隐藏；项目 null 继承；未知 ID 保留但不启用 |

新增场景时在 definitions 用 defineScenario 声明稳定 ID、navigation、entry；在 client 声明自己的 render/refreshable/assetPolling。分别注册 builtins.ts、client/index.ts 两个组合根，无需添加中央业务页面映射。可执行的合成扩展示例及非法分组/图标、缺失/重复贡献、历史深链测试见 tests/client/scenario-navigation-recovery.test.ts。所有场景仍依原业务门禁运行。

## 验收边界

基线工程及设计基线回归 48194292196 已通过：1704 TypeScript、1005 Python、2 Python 跳过；818 个打包文件、0 错误。新增审计脚本需独立运行。用户 test Profile 3094 的完整业务 E2E、旧包回退及独立人工审计仍未执行，不以静态清单代替这些证据。
