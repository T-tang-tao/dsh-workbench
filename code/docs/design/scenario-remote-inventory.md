---
title: 场景 Remote 归属及静态边界清单
type: design
status: draft
updated: 2026-12-08
issues: 170
---

# 场景 Remote 归属与边界

核对源码快照 `768c4f62eacb9c0549381a212f0fe787168d0be7`。下面的归属是场景业务组织上的主要归属，shared 表示公共机制，**不是权限或排他性使用声明**。所有方法仍在原 Host，调用路径、数据权威及授权不迁移。工具桥与独立人工审批、运行环境、工作任务状态机仍使用既有实现。

静态检查结果：174 个 Remote、76 个工具描述符、98 个显式排除；全部具有 `assertAgentRemoteCall(name,this.ctx)`。此结果不证明运行时可达性、授权正确性或单个方法的完整业务语义。检查命令：`node tools/check-scenario-boundaries.mjs`（在 code/ 下）。

| 主要归属 | Remote（src/host/index.ts） | 工具（src/host/tools.ts） |
| --- | --- | --- |
| shared | `files` | `dsh_dev_list_project_files` |
| shared | `beginFileUpload` | `dsh_dev_begin_file_upload` |
| shared | `uploadFileChunk` | `dsh_dev_upload_file_chunk` |
| shared | `finishFileUpload` | `dsh_dev_finish_file_upload` |
| shared | `cancelFileUpload` | `dsh_dev_cancel_file_upload` |
| shared | `readFile` | `dsh_dev_read_file_chunk` |
| shared | `deleteFile` | `dsh_dev_delete_project_file` |
| testing | `environments` | `dsh_dev_list_environments` |
| testing | `environmentDocument` | `dsh_dev_read_environment` |
| testing | `environmentOperation` | `dsh_dev_write_environment` |
| testing | `environmentHealth` | 显式排除 |
| shared | `createProject` | 显式排除 |
| shared | `updateWorkspaceConfig` | 显式排除 |
| shared | `getScenarioComposition` | 显式排除（人类配置） |
| shared | `saveScenarioComposition` | 显式排除（人类配置） |
| shared | `previewProject` | `dsh_dev_preview_project` |
| shared | `registerProject` | 显式排除 |
| shared | `removeProject` | `dsh_dev_remove_project` |
| shared | `migrateProjects` | 显式排除 |
| shared | `inspectProjectInit` | `dsh_dev_inspect_project_init` |
| shared | `prepareProjectInit` | `dsh_dev_prepare_project_init` |
| shared | `executeProjectInit` | 显式排除 |
| shared | `getProjectInitStatus` | 显式排除 |
| shared | `cancelProjectInit` | 显式排除 |
| shared | `projectInitRecovery` | 显式排除 |
| shared | `resolveProjectInitRecovery` | 显式排除 |
| shared | `listGithubRepositories` | 显式排除 |
| shared | `inspectGithubRepository` | 显式排除 |
| shared | `projectGitStatus` | 显式排除 |
| shared | `gitEnvCheck` | 显式排除 |
| shared | `gitEnvLogin` | 显式排除 |
| shared | `gitEnvRepositories` | 显式排除 |
| shared | `gitEnvProxy` | 显式排除 |
| shared | `projectGitInit` | 显式排除 |
| shared | `projectGitSetRemote` | 显式排除 |
| shared | `projectInitRecords` | 显式排除 |
| shared | `overview` | `dsh_dev_get_overview` |
| shared | `cockpit` | `dsh_dev_get_cockpit` |
| testing | `automation` | `dsh_dev_get_automation` |
| testing | `saveAutomation` | `dsh_dev_save_automation` |
| testing | `importOpenApi` | `dsh_dev_import_openapi` |
| review | `impact` | `dsh_dev_get_code_impact` |
| review | `configureSource` | `dsh_dev_configure_repository` |
| review | `analyzeChanges` | `dsh_dev_analyze_changes` |
| review | `saveImpactSuggestions` | `dsh_dev_save_impact_suggestions` |
| review | `saveVersionPlan` | `dsh_dev_save_version_plan` |
| review | `setRepositoryCredential` | 显式排除 |
| review | `repositoryCredential` | `dsh_dev_get_repository_credential_status` |
| requirements | `reviewSnapshot` | 显式排除 |
| requirements | `reviewStatus` | 显式排除 |
| requirements | `confirmProductDocument` | 显式排除 |
| requirements | `productDocReview` | 显式排除 |
| requirements | `productDocCommit` | 显式排除 |
| release | `pushBranch` | 显式排除 |
| release | `createPr` | 显式排除 |
| release | `prStatus` | 显式排除 |
| release | `prMerge` | 显式排除 |
| release | `syncBaseline` | 显式排除 |
| testing | `reviewFunctionalCases` | `dsh_dev_review_functional_cases` |
| testing | `engines` | `dsh_dev_list_test_engines` |
| shared | `createWork` | 显式排除 |
| shared | `getWork` | 显式排除 |
| shared | `listWorks` | 显式排除 |
| shared | `listWorkPage` | 显式排除 |
| shared | `updateWork` | 显式排除 |
| shared | `transitionWork` | 显式排除 |
| shared | `archiveWork` | 显式排除 |
| shared | `restoreWork` | 显式排除 |
| shared | `deleteWork` | 显式排除 |
| shared | `linkWorkProject` | 显式排除 |
| shared | `unlinkWorkProject` | 显式排除 |
| shared | `listProjectWorks` | 显式排除 |
| shared | `startWorkAgentRun` | 显式排除 |
| shared | `refreshWorkAgentRun` | 显式排除 |
| shared | `startWorkTestRun` | 显式排除 |
| shared | `refreshWorkTestRun` | 显式排除 |
| shared | `cancelWorkRun` | 显式排除 |
| shared | `refreshWorkRun` | 显式排除 |
| shared | `listWorkArtifacts` | 显式排除 |
| shared | `getWorkArtifact` | 显式排除 |
| ui-design | `recordUiImpact` | 显式排除 |
| ui-design | `listUiDesignVersions` | 显式排除 |
| ui-design | `listUiDesignDrafts` | 显式排除 |
| ui-design | `registerUiDesignVersion` | 显式排除 |
| ui-design | `getUiDesignVersion` | 显式排除 |
| ui-design | `readUiDesignFile` | 显式排除 |
| ui-design | `generateUiHandoff` | 显式排除 |
| ui-design | `getUiDesignCapabilities` | 显式排除 |
| ui-design | `listProjectUiDesignAssets` | 显式排除 |
| ui-design | `recordUiQa` | 显式排除 |
| ui-design | `createUiVisualEdit` | 显式排除 |
| shared | `createWorkArtifact` | 显式排除 |
| shared | `appendWorkArtifactVersion` | 显式排除 |
| shared | `submitWorkArtifact` | 显式排除 |
| shared | `startWorkArtifactReview` | 显式排除 |
| shared | `decideWorkArtifact` | 显式排除 |
| shared | `promoteWorkArtifact` | 显式排除 |
| shared | `listWorkRuns` | 显式排除 |
| shared | `listWorkRunsPage` | 显式排除 |
| shared | `getWorkRun` | 显式排除 |
| shared | `createWorkRun` | 显式排除 |
| shared | `updateWorkRun` | 显式排除 |
| shared | `confirmWorkRunContext` | 显式排除 |
| shared | `appendWorkRunEvidence` | 显式排除 |
| shared | `listWorkPlans` | 显式排除 |
| shared | `listWorkSteps` | 显式排除 |
| shared | `createWorkPlan` | 显式排除 |
| shared | `transitionWorkPlan` | 显式排除 |
| shared | `createWorkStep` | 显式排除 |
| shared | `updateWorkStep` | 显式排除 |
| shared | `transitionWorkStep` | 显式排除 |
| shared | `acceptWorkStep` | 显式排除 |
| shared | `getWorkCompletionGate` | 显式排除 |
| shared | `listWorkTicketLinks` | 显式排除 |
| shared | `listWorkLegacyPlans` | 显式排除 |
| shared | `runtimeStatus` | 显式排除 |
| shared | `retryRuntime` | 显式排除 |
| shared | `initializeWorkspace` | 显式排除 |
| shared | `workspace` | `dsh_dev_get_workspace` |
| shared | `probeExecutable` | 显式排除 |
| shared | `projectContext` | 显式排除 |
| shared | `project` | `dsh_dev_get_project` |
| shared | `assets` | `dsh_dev_get_assets` |
| release | `releases` | 显式排除 |
| release | `saveReleasePlan` | `dsh_dev_save_release_plan` |
| release | `setReleaseStatus` | `dsh_dev_set_release_status` |
| requirements | `productDocsBaseline` | `dsh_dev_get_product_docs_baseline` |
| requirements | `documents` | `dsh_dev_list_documents` |
| requirements | `document` | `dsh_dev_read_document` |
| requirements | `documentHistory` | 显式排除 |
| requirements | `documentBaseline` | 显式排除 |
| requirements | `documentVersion` | 显式排除 |
| shared | `tasks` | `dsh_dev_list_tasks` |
| requirements | `bindFeedbackWorkflow` | 显式排除 |
| requirements | `getFeedbackWorkflow` | `dsh_dev_get_feedback_workflow` |
| requirements | `updateFeedbackWorkflow` | `dsh_dev_update_feedback_workflow` |
| requirements | `approveFeedbackWorkflow` | 显式排除 |
| requirements | `setFeedbackWorkflowOptions` | 显式排除 |
| requirements | `listFeedback` | `dsh_dev_get_feedback` |
| requirements | `createFeedback` | `dsh_dev_create_feedback` |
| requirements | `updateFeedback` | `dsh_dev_update_feedback` |
| requirements | `moduleCreate` | `dsh_dev_module_create` |
| requirements | `requirementCreate` | `dsh_dev_requirement_create` |
| requirements | `requirementUpdate` | `dsh_dev_requirement_update` |
| requirements | `requirementVersionGet` | `dsh_dev_requirement_version_get` |
| requirements | `requirementVersionList` | `dsh_dev_list_requirement_versions` |
| requirements | `requirementVersionCreateDraft` | `dsh_dev_create_requirement_draft` |
| requirements | `requirementVersionCompare` | `dsh_dev_compare_requirement_versions` |
| requirements | `requirementVersionRestoreAsDraft` | `dsh_dev_restore_requirement_version_as_draft` |
| requirements | `requirementVersionApprove` | `dsh_dev_approve_requirement_version` |
| requirements | `requirementVersionActivationPreflight` | `dsh_dev_preflight_requirement_activation` |
| requirements | `requirementVersionActivate` | `dsh_dev_activate_requirement_version` |
| shared | `entityPatch` | `dsh_dev_entity_patch` |
| shared | `writePreview` | `dsh_dev_write_preview` |
| shared | `validateEntity` | `dsh_dev_validate_entity` |
| requirements | `issuesSettings` | `dsh_dev_issues_settings` |
| requirements | `setIssuesSettings` | `dsh_dev_set_issues_settings` |
| requirements | `syncIssues` | `dsh_dev_sync_issues` |
| testing | `createDefect` | `dsh_dev_create_defect` |
| testing | `updateDefect` | `dsh_dev_update_defect_status` |
| development | `listProposals` | `dsh_dev_get_proposals` |
| development | `createProposal` | `dsh_dev_create_proposal` |
| development | `updateProposal` | `dsh_dev_update_proposal` |
| development | `reviseProposal` | `dsh_dev_revise_proposal` |
| shared | `refresh` | `dsh_dev_refresh_assets` |
| testing | `check` | `dsh_dev_check_environment` |
| testing | `audit` | `dsh_dev_audit_project` |
| testing | `collect` | `dsh_dev_collect_cases` |
| testing | `preview` | `dsh_dev_preview_run` |
| testing | `start` | `dsh_dev_start_run` |
| testing | `stop` | `dsh_dev_stop_run` |
| testing | `history` | `dsh_dev_list_runs` |
| testing | `historyPage` | `dsh_dev_page_runs` |
| testing | `task` | `dsh_dev_get_task` |
| testing | `logs` | `dsh_dev_get_logs` |
| testing | `artifact` | `dsh_dev_get_artifact` |

## 公共边界

- Work / Plan / Step / Run / Artifact 的创建、版本、授权、审核与完成状态由 Work service 维护；UI 设计资产沿原 Work 引用返回。
- SuperAgent 的 Remote、工具、权限策略、运行状态及独立审核仍为公共编排；场景不注册第二套服务或权限。
- Git 项目登记、环境检查与公共资产查询允许跨场景使用；发布场景引用版本计划与合并证据，不取得部署授权。
- Python 正式测试归档由已有测试引擎维护；场景不改变执行或验收门禁。

尚待完成：逐端点语义、二级页面调用链、运行时权限与真实 DSH Profile 验证，不能凭本表关闭全量验收。

## SuperAgent 公共编排 Remote 与工具

源码快照 `2525b8d1cff053fa13bce7821eaf53baf150b5c7`。所有 43 个 SuperAgent Remote 归 shared，不是场景独占权限。40 个走 run 包装（ready、assertHumanRemote、调用 action），3 个显式调用 assertHumanRemote；11 个 Agent 工具（含 AUDIT_READ 常量注册）从另一注册入口暴露。下面仅记录静态直接调用关系，不能证明下游策略或调用者身份覆盖完整。

| 公共职责 | Remote | 直接 Service 调用 | 人工 Remote 门禁 |
| --- | --- | --- | --- |
| 工作区与团队 | `workspace` | `workspace` | shared run |
| 工作区与团队 | `team` | `team` | shared run |
| 工作区与团队 | `board` | `board` | shared run |
| 策略与人工授权 | `projectAutonomy` | `projectAutonomy` | direct |
| 策略与人工授权 | `projectPolicy` | `projectPolicy` | direct |
| 策略与人工授权 | `setProjectPolicy` | `setProjectPolicy` | shared run |
| 策略与人工授权 | `setProjectAutonomy` | `setProjectAutonomy` | shared run |
| 策略与人工授权 | `setTicketAutonomy` | `setTicketAutonomy` | shared run |
| Ticket 与执行 | `workflow` | `workflow` | shared run |
| 上下文与资产 | `workbenchContext` | `workbenchContext` | shared run |
| 上下文与资产 | `assetDetail` | `assetDetail` | shared run |
| 上下文与资产 | `attachContext` | `attachContext` | shared run |
| 上下文与资产 | `refreshContext` | `refreshContext` | shared run |
| Ticket 与执行 | `tickets` | `tickets` | shared run |
| Ticket 与执行 | `ticket` | `ticket` | shared run |
| 工作区与团队 | `agents` | `agents` | shared run |
| 工作区与团队 | `getCapabilityCatalog` | `getCapabilityCatalog` | shared run |
| Work 与主控 | `orchestratorId` | `orchestratorId` | shared run |
| Work 与主控 | `ensureOrchestrator` | `ensureOrchestrator` | shared run |
| Work 与主控 | `workControlContext` | `workControlContext` | shared run |
| Work 与主控 | `bindWorkControl` | `ensureWorkControl` | shared run |
| Ticket 与执行 | `createTicket` | `createTicket` | shared run |
| Ticket 与执行 | `previewTicketComposition` | `previewTicketComposition` | shared run |
| Ticket 与执行 | `scenarioSources` | `scenarioSources` | shared run |
| Ticket 与执行 | `planTicket` | `planTicket` | shared run |
| Ticket 与执行 | `previewScenarioReplan` | `previewScenarioReplan` | shared run |
| Ticket 与执行 | `confirmScenarioReplan` | `confirmScenarioReplan` | shared run |
| Ticket 与执行 | `startTicket` | `startTicket` | shared run |
| Ticket 与执行 | `continueTicket` | `continueTicket` | shared run |
| Ticket 与执行 | `retryTicket` | `retryTicket` | shared run |
| Ticket 与执行 | `startReview` | `startReview` | shared run |
| Ticket 与执行 | `pauseTicket` | `pauseTicket` | shared run |
| Ticket 与执行 | `resumeTicket` | `resumeTicket` | shared run |
| Ticket 与执行 | `cancelTicket` | `cancelTicket` | shared run |
| Ticket 与执行 | `failTicket` | `failTicket` | shared run |
| Ticket 与执行 | `decideTicket` | `decideTicket` | shared run |
| 策略与人工授权 | `approvals` | `approvals` | shared run |
| 策略与人工授权 | `decideApproval` | `decideApproval` | shared run |
| 策略与人工授权 | `mandates` | `mandates` | shared run |
| 策略与人工授权 | `grantMandate` | `grantMandate` | shared run |
| 策略与人工授权 | `revokeMandate` | `revokeMandate` | shared run |
| Prompt 与迁移 | `promptVersions` | `promptVersions` | direct |
| Prompt 与迁移 | `savePrompts` | `savePrompts` | shared run |
| 上下文与资产 | `artifact` | `artifact` | shared run |
| Ticket 与执行 | `runCenter` | `runCenter` | shared run |
| Prompt 与迁移 | `migrationCheck` | `migrationCheck` | shared run |
| Ticket 与执行 | `events` | `events` | shared run |

| Agent 工具 | 可见直接 Service 调用 | 显式 withCallerSession 引用 |
| --- | --- | --- |
| `dsh_superagent_draft` | 无（草稿 / workflow route） | 无（不能据此判断下游授权） |
| `dsh_superagent_submit` | `createTicket` | 有 |
| `dsh_superagent_read` | `ticket`、`tickets` | 无（不能据此判断下游授权） |
| `dsh_superagent_agents` | `agents` | 无（不能据此判断下游授权） |
| `dsh_superagent_audit_read` | `readTechnicalAuditFile` | 有 |
| `dsh_superagent_test_asset` | `scopedTestAsset` | 有 |
| `dsh_superagent_report` | `report` | 有 |
| `dsh_superagent_review` | `submitReview` | 有 |
| `dsh_superagent_deliverable` | `addDeliverable` | 无（不能据此判断下游授权） |
| `dsh_superagent_git` | `git` | 有 |
| `dsh_superagent_decide` | `advise` | 无（不能据此判断下游授权） |
| `dsh_superagent_ticket` | `controlTicket` | 有 |

现有 hostRemoteDenial、Policy、Mandate、Dispatcher、Eval、Review 及 WorkControl 仍为独立权威。check-scenario-boundaries.mjs 新增对该静态清单、重复/未知接口、直接或共享门禁、可见 Service 委托和工具集合的校验。新接口需重新归类；不通过静态检查不能进入验证链。尚未逐个核查下游服务业务语义与所有二级 UI 实际执行，#170 仍待完整审计，#182 仍待设备验收。
