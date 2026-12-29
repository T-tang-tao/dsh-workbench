import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { TypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import type { TestWorkbench } from './index.ts'
import { withCallerSession, withWorkbenchToolScope } from './call-session.ts'
import { workspaceIdentity } from './project-operations.ts'
import { internalRegistry } from '../shared/registry.ts'
import type { RawSuperagent, WorkbenchToolScope } from '../shared/ports.ts'
import { projectArguments, sameWorkbenchPath, workbenchProjectDenial } from '../shared/workbench-tool-project-scope.ts'
interface ToolDescriptor { name:string; description:string }
const descriptors:Record<string,ToolDescriptor>={
  files:{name:'dsh_dev_list_project_files',description:'输入 projectId 和当前 workspaceRoot 列出项目 documents/uploads 中的文件、类型、大小、时间和版本。上传上限 20 MiB，每个分块最多 2 MiB。'},
  beginFileUpload:{name:'dsh_dev_begin_file_upload',description:'预留项目文件上传，输入当前 workspaceRoot、projectId、单文件 name、size、type 和 SHA256。文件不得超过 20 MiB，不覆盖已有文件；随后分块上传并完成，失败时取消。'},
  uploadFileChunk:{name:'dsh_dev_upload_file_chunk',description:'输入 projectId、uploadId、offset 和 base64 data，依次上传最多 2 MiB 的原始字节。返回下一偏移，禁止乱序或跨项目使用上传 ID。'},
  finishFileUpload:{name:'dsh_dev_finish_file_upload',description:'输入 projectId 和 uploadId，校验完整长度与 SHA256 后原子写入项目 documents/uploads，返回最新文件列表。后续上传操作始终使用开始时的 workspaceRoot。'},
  cancelFileUpload:{name:'dsh_dev_cancel_file_upload',description:'输入 projectId 和 uploadId，取消该项目的临时上传并释放移除项目限制。'},
  readFile:{name:'dsh_dev_read_file_chunk',description:'输入 projectId、name、expectedRevision、offset 和可选 length，读取最多 2 MiB 文件，返回 base64 data、nextOffset 与 eof；全程沿用原版本防止混合读取。'},
  deleteFile:{name:'dsh_dev_delete_project_file',description:'使用当前 workspaceRoot、projectId、name、expectedRevision 删除项目 documents/uploads 中的单个文件；版本变化时拒绝删除，保留其他资产与历史报告。'},
  environments:{name:'dsh_dev_list_environments',description:'输入 projectId 和当前 workspaceRoot 获取环境 ID、服务地址、默认环境和配置诊断；返回 revision 用于后续修改，损坏 YAML 仍可列出和编辑。'},
  environmentDocument:{name:'dsh_dev_read_environment',description:'输入 projectId、id 和当前 workspaceRoot 读取完整原始环境 YAML、原始数据及版本。按用户明确要求提供明文编辑内容，保留未知字段与 ${VAR} 占位符，不解析环境变量。'},
  environmentOperation:{name:'dsh_dev_write_environment',description:'输入当前 workspaceRoot、projectId、expectedRevision、operation、id 和按需 sourceId/raw，新建、保存、复制、设默认或删除环境。保存校验完整 YAML；任务、收集或探活期间拒绝修改，删除环境保留历史报告。'},
  inspectProjectInit:{name:'dsh_dev_inspect_project_init',description:'只读检查当前工作区的建项环境：已登记项目、工作区版本、以及指定目录的清单、代码目录、文档目录与 Git 状态。不写任何文件，不修改登记。'},
  prepareProjectInit:{name:'dsh_dev_prepare_project_init',description:'冻结一份建项初始化计划：输入 workspaceRoot、mode（unified/existing/remote-code-separate-docs）、acquisition、remoteLayout（project-root/code-only）、docsSource（create/local-existing/clone/preserve）、文档远端、项目信息与代码来源，返回 planDigest、将创建/克隆/保留的文件、警告与阻塞项。已有 workspace 与清单按复用处理，不重复创建。仅写入工作区内的初始化状态目录，不创建项目文件，不登记项目；执行只能由用户在页面点击确认触发。'} ,
  previewProject:{name:'dsh_dev_preview_project',description:'输入 workspaceRoot/path，校验待接入外部项目并预览名称、稳定 ID、目录和自动扫描配置。返回 revision，确认接入时沿用该指纹。'},
  removeProject:{name:'dsh_dev_remove_project',description:'仅取消工作区项目登记，保留所有用例、脚本、报告、配置、令牌引用与扫描游标。需 workspaceRoot、expectedRevision、projectId；运行、分析或保存中禁止移除。'},
  cockpit:{name:'dsh_dev_get_cockpit',description:'读取工作驾驶舱：当前工作区所有项目、跨项目待处理事项与 Agent 执行概况。只读取各项目外部资产，未知指标返回 null（不等于 0），activeProjects 恒为 null 因为清单没有状态字段。'},
  overview:{name:'dsh_dev_get_overview',description:'输入projectIds（空数组表示全部）读取多项目驾驶舱汇总及可下钻项目指标。来源是各项目外部资产，不代表已运行测试。'},
  automation:{name:'dsh_dev_get_automation',description:'输入projectId读取 API 定义、单接口 CASE 和业务场景。检查 errors 与 warnings；接口缺失或引用无效时先修复资产。'},
  saveAutomation:{name:'dsh_dev_save_automation',description:'按 projectId、kind 和 JSON 保存 API、API CASE 或业务场景；携带 expectedRevision 防并发覆盖，并保持稳定 caseId/API ID 引用。'},
  importOpenApi:{name:'dsh_dev_import_openapi',description:'预览或确认 OpenAPI 导入。先用 confirm=false 查看新增、变更、删除及冲突；只有确认且旧 API CASE、业务场景引用仍有效时才写入。'},
  impact:{name:'dsh_dev_get_code_impact',description:'输入projectId读取只读远端 Git 配置、影响映射、提交分析、代码差异摘要、计划草稿和扫描状态；不要猜测未覆盖映射。'},
  configureSource:{name:'dsh_dev_configure_repository',description:'配置远端仓库 URL、分支、路径映射和每日扫描时间。凭据只通过工程师界面写入系统凭据库；Agent 不接收令牌。'},
  analyzeChanges:{name:'dsh_dev_analyze_changes',description:'只读 fetch 远端提交并返回有限长度 diff 摘要、受影响资产与未映射文件；不 checkout、不执行仓库代码、不启动正式测试。'},
  saveImpactSuggestions:{name:'dsh_dev_save_impact_suggestions',description:'保存针对 analysisId 未映射文件的 Agent 影响建议。每条必须附稳定资产 ID 和推断依据；建议不等于显式映射。'},
  saveVersionPlan:{name:'dsh_dev_save_version_plan',description:'更新版本测试计划草稿或标记 reviewed。审阅前必须补齐影响建议；此操作不修改自动化脚本，也不启动测试。'},
  repositoryCredential:{name:'dsh_dev_get_repository_credential_status',description:'输入projectId检查令牌引用和系统凭据库连接状态；不返回令牌、用户名凭据或可复用秘密。'},
  reviewFunctionalCases:{name:'dsh_dev_review_functional_cases',description:'对projectId中的 caseIds 批量更新功能用例评审状态；ID 需来自当前外部功能资产，未指定评审状态按待评审计。'},
  engines:{name:'dsh_dev_list_test_engines',description:'查看 pytest 与 Locust 性能引擎及可用性；pytest 是默认执行引擎，性能驱动不可用时不得假报支持。'},
  workspace:{name:'dsh_dev_get_workspace',description:'查看当前测试资产工作区及已注册项目。返回配置状态和项目ID，选择项目后再查询需求、用例或执行测试。'},
  project:{name:'dsh_dev_get_project',description:'输入projectId，查看环境服务地址、默认执行参数和自动化用例摘要。返回静态设计资产，不表示pytest已收集或测试已通过。'},
  assets:{name:'dsh_dev_get_assets',description:'输入projectId，查看资产规模与诊断：需求计数与需求索引（编号/标题/模块/风险/状态）、模块规模、功能用例/自动化/缺陷/反馈/方案计数、覆盖缺口与无效引用样本。不含需求正文与验收标准，需要时读 requirements.yaml 或模块文档；完整快照超过 64KB 时落盘并返回 spill 路径。'},
  documents:{name:'dsh_dev_list_documents',description:'输入projectId，只读列出项目 docs/ 与模块 docs 声明目录下的 Markdown 文档（路径、标题、模块归属、大小、时间）。跳过符号链接与缓存目录，超过 500 篇只列前 500 篇；不修改任何文件。'},
  document:{name:'dsh_dev_read_document',description:'输入projectId与项目内相对路径读取单篇 Markdown 正文，用于整理需求、方案与接口说明。拒绝绝对路径、越界路径与非 Markdown 文件，单篇最多 512 KiB（超出截断并标记 truncated）。'},
  productDocsBaseline:{name:'dsh_dev_get_product_docs_baseline',description:'输入projectId，只读读取基线分支（collaboration.baseline_branch）上各已声明模块的产品文档覆盖状态：exists/state/status/version/requirements。不 checkout、不返回文档正文、不写台账；Git 或基线不可用时逐模块返回 unavailable。'},
  tasks:{name:'dsh_dev_list_tasks',description:'列出当前工作区任务账中最近的受管任务（创建时间倒序，上限 100 条），用于查看 Agent 提交的执行记录。任务状态与有效通过结论以归档证据为准，取消与中断不能视为通过。'},
  refresh:{name:'dsh_dev_refresh_assets',description:'修改或新增项目资产后，输入projectId刷新该项目缓存。返回失效确认；随后重新查询需求、用例或collect。'},
  check:{name:'dsh_dev_check_environment',description:'输入projectId、env和probe，检查测试环境配置；仅probe=true会实际探活。返回PASS/WARN/FAIL、错误和诊断；静态检查不能当作服务已就绪。'},
  audit:{name:'dsh_dev_audit_project',description:'输入projectId，审计需求、用例、缺陷引用及质量门禁。返回错误、警告和追踪诊断，定位覆盖缺口与无效引用。'},
  listFeedback:{name:'dsh_dev_get_feedback',description:'输入projectId读取项目 Issues 台账，含 Issue ID、标题、描述、模块、严重程度、状态、关联需求ID与创建日期。Issue 不是需求，不进入覆盖率分母。'},
  createFeedback:{name:'dsh_dev_create_feedback',description:'输入projectId、title、description及可选module、severity、source新建一条 Issue；标题与描述必填，严重程度默认medium，初始状态为open。'},
  updateFeedback:{name:'dsh_dev_update_feedback',description:'输入projectId、feedbackId、status及可选linkedRequirementId更新 Issue 状态；status只取open/converted/closed，转成需求后置converted并回填关联需求ID；可选 expectedRevision 做行级乐观锁（与当前 revision 不符返回 CONFLICT）；不传会直接覆盖并返回告警。'},
  issuesSettings:{name:'dsh_dev_issues_settings',description:'输入projectId读取项目级 GitHub Issues 同步设置（mode/intervalMinutes/labels/repository）与最近一次同步结果；仓库缺省由项目仓库信息推导，推不出时 repositorySource 为 missing。'},
  setIssuesSettings:{name:'dsh_dev_set_issues_settings',description:'输入projectId与可选mode(off/manual/auto)、intervalMinutes(5-1440)、labels、repository修改 Issues 同步设置；只保存配置，不触发同步、不建单、不改需求状态。'},
  syncIssues:{name:'dsh_dev_sync_issues',description:'输入projectId立即同步一次 GitHub Issues：用本机 gh 拉取 open Issues，以 github:<owner/repo>#<number> 去重后导入为 open 状态的 Issue 记录，已导入计入 skipped。失败原因原样返回；不自动转需求、不改需求状态。'},
  getFeedbackWorkflow:{name:'dsh_dev_get_feedback_workflow',description:'读取绑定当前 Agent 会话的工作流。request 包含 workspaceRoot 和当前 sessionId；不能读取其他会话。真实资产投影为权威。'},
  updateFeedbackWorkflow:{name:'dsh_dev_update_feedback_workflow',description:'更新当前 Agent 会话绑定的工作流。request 包含 workspaceRoot、projectId、expectedRevision、stage、draft、summary，可传 workflowId 或 feedbackId 校验身份；functionalCases 是独立人工用例阶段，不得代替人工审批。'},
  createDefect:{name:'dsh_dev_create_defect',description:'输入projectId、title、severity（low/medium/high）、expected、actual及可选moduleId、evidence、caseIds、requirementIds、runId新建缺陷；初始status为new，回归用例如留空不能关闭。'},
  updateDefect:{name:'dsh_dev_update_defect_status',description:'输入projectId、defectId、status推进缺陷状态；只能沿new→open→fixed→verified→closed前进一步，resolved按fixed处理，closed为终态；关闭时可传regressionCaseIds，回归用例仍为空则拒绝；可选 expectedRevision 做行级乐观锁（与当前 revision 不符返回 CONFLICT）；不传会直接覆盖并返回告警。'},
  collect:{name:'dsh_dev_collect_cases',description:'输入request，按projectId、env、suite、level和可选pytest关键词发现真实执行项。返回精确nodeid、参数化实例、caseId、跳过状态、收集时间与缓存命中；request.refresh=true强制重新收集，不执行测试或创建运行归档。'},
  preview:{name:'dsh_dev_preview_run',description:'输入完整RunRequest，预览实际Python解释器、入口及参数化命令，供终端复现。本工具不启动测试。'},
  start:{name:'dsh_dev_start_run',description:'使用RunRequest执行测试：selection为all、selected或rerun-failed；selected必须提供准确caseIds/nodeids，report选择json/html/allure。返回taskId与参数快照；启动不代表通过，随后读取task、logs和归档证据。每Host同时最多一个正式任务。'},
  stop:{name:'dsh_dev_stop_run',description:'输入taskId停止测试，并等待受管进程树清理。返回最终任务状态；cancelled/interrupted不是通过，cleanup-failed需要重试停止。'},
  history:{name:'dsh_dev_list_runs',description:'输入projectId查看全部历史运行及独立的任务状态、证据完整性、有效通过结论。历史较多时优先使用dsh_dev_page_runs分页读取。'},
  historyPage:{name:'dsh_dev_page_runs',description:'输入projectId、offset和limit（1至100），分页查看最近运行。返回items与total；质量通过必须同时核对archiveComplete和effectivePass，不能把完成状态视为通过。'},
  task:{name:'dsh_dev_get_task',description:'输入taskId读取受管任务的状态、实际命令和最终结论；空taskId查询当前工作区最近任务。任务终止后再查归档，取消与中断不能视为通过。'},
  logs:{name:'dsh_dev_get_logs',description:'输入taskId和字节cursor增量读取运行日志，返回text、nextCursor和done。后续请求沿用nextCursor，避免反复下载全部日志。'},
  listProposals:{name:'dsh_dev_get_proposals',description:'输入projectId读取方案审阅台账：标题、类型（新增模块/迭代）、状态、关联需求与反馈、实施计划与影响范围。方案不进入覆盖率分母。'},
  createProposal:{name:'dsh_dev_create_proposal',description:'输入projectId、title、description及可选module/kind/plan/impact/source/linkedRequirementIds/linkedFeedbackIds新建一条status: draft方案。只会新增草稿，不会修改active需求。'},
  updateProposal:{name:'dsh_dev_update_proposal',description:'输入projectId、proposalId、status（draft/accepted/implemented/rejected）及可选linkedRequirementIds回填关联需求；可选 expectedRevision 做行级乐观锁（与当前 revision 不符返回 CONFLICT）；不传会直接覆盖并返回告警。方案状态流转不通知覆盖率或质量门禁。'},
  reviseProposal:{name:'dsh_dev_revise_proposal',description:'输入projectId、proposalId及可选title/description/plan/impact修订方案正文，summary写修订说明；只在draft/accepted状态可用，implemented/rejected已冻结。module/kind/source与机器字段不可改，变化视为新方案。'},
  moduleCreate:{name:'dsh_dev_module_create',description:'输入projectId、moduleId及可选name/docs/status声明一个功能模块，写入需求台账的modules段。新模块必须先用本工具声明；模块ID允许中文业务名与「父模块/子模块」形式，重复声明返回VALIDATION/duplicate。禁止用write/edit直接改requirements.yaml。'},
  requirementCreate:{name:'dsh_dev_requirement_create',description:'旧需求直写入口，仅作兼容；Agent 新建需求必须调用 dsh_dev_create_requirement_draft。新版本接口要求 expectedRevision、idempotencyKey，一次业务保存只生成一个完整 Draft 快照；旧接口返回 REQUIREMENT_VERSION_REQUIRED，且不得用 write/edit 绕过版本协议。'},
  requirementUpdate:{name:'dsh_dev_requirement_update',description:'旧需求更新入口，仅作兼容；Agent 修改或回退需求必须使用 dsh_dev_create_requirement_draft 或 dsh_dev_restore_requirement_version_as_draft。写操作必须带 expectedRevision 与 idempotencyKey；CAS_CONFLICT 先读取最新版本，不得写 requirements.yaml。人工审批与启用不属于 Agent 决策。'},
  entityPatch:{name:'dsh_dev_entity_patch',description:'输入projectId、entity、entityId、changes（JSON对象文本）及expectedRevision/idempotencyKey修改非需求台账实体；expectedRevision与当前revision不一致返回CONFLICT，先调用dsh_dev_write_preview读取最新状态。entity=requirement 时旧直写返回 REQUIREMENT_VERSION_REQUIRED；需求新建、修改和回退必须走需求版本工具及 dsh_dev_requirement_version_get/list。禁止用 write/edit 直接改台账文件。'},
  writePreview:{name:'dsh_dev_write_preview',description:'旧台账写预演，仅供非需求实体兼容。预演需求写入会返回 REQUIREMENT_VERSION_REQUIRED；需求比较调用 dsh_dev_compare_requirement_versions，最新 revision 与版本依据调用 dsh_dev_requirement_version_get/list。'},
  requirementVersionGet:{name:'dsh_dev_requirement_version_get',description:'输入projectId、requirementId和requirementVersionId只读读取不可变需求版本、内容哈希、审批与启用依据。历史版本可读不代表任务可执行；执行资格与生命周期分离。'},
  requirementVersionList:{name:'dsh_dev_list_requirement_versions',description:'输入projectId、requirementId及可选limit/cursor分页列出版本。用revision做后续CAS，用activeVersionId、latestVersionId与versionUnconfirmed判断当前依据；历史缺少版本依据时必须显示版本未确认。'},
  requirementVersionCreateDraft:{name:'dsh_dev_create_requirement_draft',description:'新建或修改需求时一次提交一个完整 Draft 快照。必须带 expectedRevision 和 idempotencyKey；修订已有版本先列出版本并传最新 baseVersionId，不使用 Active 代替候选；新建内容放顶层，acceptanceCriteria 取字符串列表，expectedRevision=0，不传 requirementId/baseVersionId/changes；priority 只能 P0/P1/P2，risk 只能 low/medium/high；修订必须保留 requirementId/baseVersionId，更改字段放 changes 对象，changes.acceptanceCriteria 用 {acId,text} 保留既有 AC ID，不得当成新建顶层写入；多字段修改合并到同一次调用，重试沿用同一 idempotencyKey，CAS_CONFLICT先重新读取。可选 releaseId：保存 Draft 后自动加入该版本计划；返回 releaseJoined=false 表示需求已保存但版本未加入，必须如实报告，不得声称已加入，也不得推进版本状态。成功只生成 Draft，提交人工审批后才能启用；Agent不得审批或启用。'},
  requirementVersionCompare:{name:'dsh_dev_compare_requirement_versions',description:'输入projectId、fromVersionId、toVersionId只读比较两个不可变版本，返回changedFields、before/after与sameContent。比较结果用于说明变更，不改变Active指针，也不能让旧证据通过新版本验收。'},
  requirementVersionRestoreAsDraft:{name:'dsh_dev_restore_requirement_version_as_draft',description:'输入projectId、历史requirementVersionId、expectedRevision与idempotencyKey，把历史内容复制成新 Draft 并记录来源版本。必须重新影响分析、人工审批和人工启用；不得移动Active指针冒充回退。'},
  requirementVersionApprove:{name:'dsh_dev_approve_requirement_version',description:'人工审批指定需求版本。Agent可看到工具注册但Host会拒绝Agent session；只能由页面人工操作。输入审批人、原因、expectedRevision和idempotencyKey，返回审批记录。'},
  requirementVersionActivationPreflight:{name:'dsh_dev_preflight_requirement_activation',description:'只读检查指定版本能否启用，核验审批、revision、内容哈希与执行引用。引用未知时必须fail-closed并进入人工处理；影响分析未完成时不得启用。'},
  requirementVersionActivate:{name:'dsh_dev_activate_requirement_version',description:'人工启用已完成审批与影响分析的指定需求版本。Agent可看到工具注册但Host会拒绝Agent session；只能由页面人工操作。启用追加不可变事件并替换Active指针，执行影响与SuperAgent强校验属于后续阶段。'},
  validateEntity:{name:'dsh_dev_validate_entity',description:'输入projectId、entity及可选entityId与changes（JSON对象文本），只校验不落盘：返回ok与errors（每项含field/code/message）。新建实体或改字段前预检用；不通过时错误码VALIDATION，按errors里的字段路径修正后重试。'},
  artifact:{name:'dsh_dev_get_artifact',description:'输入projectId、runId及相对name读取单次运行证据，例如result.json、env-check.json或report.html。返回内容与类型；结合task/history核对归档完整性和失败原因。'},
  saveReleasePlan:{name:'dsh_dev_save_release_plan',description:'按 projectId、expectedRevision、idempotencyKey 写入版本计划草稿：新建版本、调整需求集合与分支声明。release_id 由人填写，本期不自动生成；版本仓库登记及已登记版本的分支与负责人调整仅允许维护人；需求 ID 必须存在于需求台账且同一版本不得重复；只能写 status: draft，冲突返回 RELEASE_LEDGER_CONFLICT，未知需求返回 RELEASE_REQUIREMENT_UNKNOWN。不改需求状态、不改 Git。'},
  setReleaseStatus:{name:'dsh_dev_set_release_status',description:'人工推进版本计划状态：draft→active→released→archived。Agent 可看到工具注册但 Host 会拒绝 Agent session；active 要求需求集合非空，released 要求人工确认基线合并证据。只追加 changes 记录，不改需求状态与 Git。'},
}
/** 不暴露给 Agent 的端点：创建、登记、迁移与工作区清单写入必须走页面确认流程，令牌写入不得绕过确认；Work API 在 Work 专属权限/授权契约落地前仅供受信任 Client Remote 使用，不向 Agent Tools 暴露；probeExecutable 只服务于页头「项目配置」保存前的解释器校验；GitHub 仓库选择、初始化恢复对账、Git 拓扑写入与初始化任务账都是页面操作（对账和 Git 写入需要用户确认），不向 Agent 暴露；Git 环境检测、gh 登录与 git 代理写入只针对本机页面操作，同样不向 Agent 暴露。每个远程端点要么有描述符，要么在此显式排除；漏掉任一项会让 registerTools 整体失败。 */
const AGENT_EXCLUDED=new Set(['requirementDeliveryTrace','getScenarioComposition','saveScenarioComposition','releases','runtimeStatus','retryRuntime','initializeWorkspace','setRepositoryCredential','createProject','registerProject','migrateProjects','updateWorkspaceConfig','executeProjectInit','getProjectInitStatus','cancelProjectInit','probeExecutable','projectInitRecovery','resolveProjectInitRecovery','listGithubRepositories','inspectGithubRepository','projectGitStatus','projectGitInit','projectGitSetRemote','projectInitRecords','environmentHealth','gitEnvCheck','gitEnvLogin','gitEnvRepositories','gitEnvProxy','reviewSnapshot','reviewStatus','confirmProductDocument','productDocReview','productDocCommit','pushBranch','createPr','prStatus','prMerge','syncBaseline','documentHistory','documentBaseline','documentVersion','bindFeedbackWorkflow','approveFeedbackWorkflow','setFeedbackWorkflowOptions','createWork','getWork','listWorks','listWorkPage','updateWork','transitionWork','archiveWork','restoreWork','deleteWork','linkWorkProject','unlinkWorkProject','listProjectWorks','projectContext','confirmWorkRunContext','createWorkRun','updateWorkRun','appendWorkRunEvidence','listWorkRuns','listWorkRunsPage','getWorkRun','refreshWorkRun','cancelWorkRun','startWorkAgentRun','refreshWorkAgentRun','startWorkTestRun','refreshWorkTestRun','listWorkPlans','listWorkSteps','createWorkPlan','transitionWorkPlan','createWorkStep','updateWorkStep','transitionWorkStep','acceptWorkStep','getWorkCompletionGate','listWorkTicketLinks','listWorkLegacyPlans','listWorkArtifacts','getWorkArtifact','createWorkArtifact','appendWorkArtifactVersion','submitWorkArtifact','startWorkArtifactReview','decideWorkArtifact','promoteWorkArtifact','recordUiImpact','listUiDesignVersions','listUiDesignDrafts','registerUiDesignVersion','getUiDesignVersion','readUiDesignFile','generateUiHandoff','getUiDesignCapabilities','listProjectUiDesignAssets','recordUiQa','createUiVisualEdit'])
export function toolDescriptor(key:string):ToolDescriptor {
  const descriptor=Object.hasOwn(descriptors,key)?descriptors[key]:undefined
  if(AGENT_EXCLUDED.has(key))throw new Error(`Test workbench endpoint is not exposed as an Agent Tool: ${key}`)
  if(!descriptor)throw new Error(`Test workbench tool mapping is missing for endpoint: ${key}`)
  return descriptor
}
import { renderToolResult } from './write-renderers.ts'
import { renderAssetDigest } from './asset-digest.ts'
import type { AssetView, TaskView, WorkspaceView, ToolCapabilityDescriptor } from '../shared/api.ts'
export { renderToolResult }

/**
 * 生成物同时含 testWorkbench 与 superagent 两个 namespace；Workbench 工具只处理前者。
 * 不过滤会把 superagent/* 的方法当 Workbench 端点，缺描述符时直接让插件加载失败。
 */
export function workbenchEndpointKeys(endpoints: Iterable<string>): string[] {
  return [...endpoints].filter(endpoint => endpoint.startsWith('testWorkbench/'))
}

export function workbenchMethods<T>(entries: readonly (readonly [string, T])[]): (readonly [string, T])[] {
  return entries.filter(([endpoint]) => endpoint.startsWith('testWorkbench/'))
}

/**
 * Adapt the same generated Remote codecs used by Agent Tools into the read-only
 * Capability contract. This keeps catalog schemas aligned with actual codecs.
 */
export async function workbenchToolCapabilities(packageRoot: string): Promise<ToolCapabilityDescriptor[]> {
  const generated = await import(pathToFileURL(join(packageRoot, 'lib/typert.remote-client.js')).href) as { default: TypertRemoteInfo }
  const methods = workbenchMethods(Object.entries(generated.default.methods) as (readonly [string, TypertRemoteInfo['methods'][string]])[])
  return methods
    .filter(([endpoint]) => !AGENT_EXCLUDED.has(endpoint.split('/')[1]!))
    .map(([endpoint, method]) => {
      const key = endpoint.split('/')[1]!
      const descriptor = toolDescriptor(key)
      const input = method.input({ strict: true })
      return {
        key,
        name: descriptor.name,
        description: descriptor.description,
        inputSchema: input.jsonSchema as ToolCapabilityDescriptor['inputSchema'],
        outputSchema: method.result.jsonSchema as ToolCapabilityDescriptor['outputSchema'],
      }
    })
}

/**
 * 预设作用域只挂工具、不重复注册 host 服务：工具调用仍落到宿主已注册的 TestWorkbench。
 * 预设是独立插件作用域，全局工具不会自动可见，因此每个需要 dsh_dev_* 的预设都要显式挂本入口。
 */
export async function registerPresetTools(ctx: Context, service: TestWorkbench, packageRoot: string): Promise<() => void> {
  return registerTools(ctx, service, packageRoot)
}
async function resolveWorkbenchScope(sessionId: string): Promise<WorkbenchToolScope | undefined> {
  if (!internalRegistry.has('superagent-read')) return undefined
  return internalRegistry.require<RawSuperagent>('superagent-read').workbenchProjectScope?.(sessionId)
}

type ScopeResolver = (sessionId: string) => Promise<WorkbenchToolScope | undefined>
function ownsTask(service: TestWorkbench, task: TaskView | undefined, projects: WorkbenchToolScope['projects'], root: string): boolean {
  if (!task || !root || !task.workspaceRoot || workspaceIdentity(task.workspaceRoot) !== workspaceIdentity(root)) return false
  const bound = projects.find(project => project.id === task.projectId)
  if (!bound) return false
  // Legacy Task rows with no captured registered root have no scope proof: human
  // history remains readable, but a new session must not inherit their logs.
  let proof
  try { proof = service.toolTaskProjectIdentity(task.taskId) } catch { return false }
  return !!proof && sameWorkbenchPath(proof.projectRoot, bound.projectRoot)
    && !!bound.projectPath && sameWorkbenchPath(proof.projectPath, bound.projectPath)
}
function projectWorkspace(value: WorkspaceView, projects: readonly string[]): WorkspaceView {
  return { configured: value.configured, workspaceRoot: value.workspaceRoot,
    pythonExecutable: value.pythonExecutable, runtimeRoot: value.runtimeRoot,
    projects: value.projects.filter(row => projects.includes(row.id)), message: '当前会话授权项目',
    ...(value.defaultProjectId && projects.includes(value.defaultProjectId) ? { defaultProjectId: value.defaultProjectId } : {}),
  }
}

/** Generated codecs are also the native Tools' argument and output contracts. */
export async function registerTools(ctx:Context,service:TestWorkbench,packageRoot:string,workspaceRoot:()=>string=()=>'',resolveScope:ScopeResolver=resolveWorkbenchScope):Promise<()=>void> {
  const generated=await import(pathToFileURL(join(packageRoot,'lib/typert.remote-client.js')).href) as {default:TypertRemoteInfo}
  const disposers:Array<()=>void>=[]
  /** get_assets 的模型侧只回摘要（超限落盘给 spill）；页面 Remote 仍拿完整 AssetView。 */
  const resultText=(key:string,value:unknown):string=>key==='assets'?renderAssetDigest(value as AssetView,{workspaceRoot:workspaceRoot()}).text:renderToolResult(key,value)
  const methods=workbenchMethods(Object.entries(generated.default.methods) as (readonly [string, TypertRemoteInfo['methods'][string]])[])
  for(const [endpoint] of methods) {
    const key=endpoint.split('/')[1]!
    if(AGENT_EXCLUDED.has(key))continue
    toolDescriptor(key)
    if(typeof service[key as keyof TestWorkbench]!=='function')throw new Error(`Test workbench service method is missing for endpoint: ${endpoint}`)
  }
  try { for(const [endpoint,method] of methods) {
    const key=endpoint.split('/')[1]!
    if(AGENT_EXCLUDED.has(key))continue
    const descriptor=toolDescriptor(key)
    const input=method.input({strict:true})
    disposers.push(ctx.tools.register({...descriptor,parameters:input.jsonSchema as Record<string,unknown>,output:{schema:method.result.jsonSchema as JsonSchemaNode,render:(_args,value)=>[{type:'text',text:resultText(key,value)}]},async execute(args,exec){
      const parsed=input.create().parse(args) as Record<string,unknown>
      const values=method.parameters.map(p=>parsed[p.wire])
      if(method.cancellation)values.push(exec.signal)
      const sessionId = exec.agent?.id
      return withCallerSession(sessionId, async () => {
        const invoke = () => (service[key as keyof TestWorkbench] as (...args:unknown[])=>unknown).apply(service,values)
        if (!sessionId) return invoke()
        const scope = await resolveScope(sessionId)
        if (scope === undefined) {
          if (sessionId.startsWith('sa-')) throw new Error('SuperAgent 会话授权范围未就绪')
          return invoke()
        }
        const currentRoot = () => workspaceRoot() || service.toolWorkspaceRoot()
        const assertWorkspace = () => {
          if (!sameWorkbenchPath(scope.workspaceRoot, currentRoot())) throw new Error('当前会话所属工作区已变化，拒绝工具调用')
        }
        const liveScope = async () => {
          assertWorkspace()
          const current = await service.workspace(exec.signal)
          assertWorkspace()
          if (!current.configured || !sameWorkbenchPath(scope.workspaceRoot, current.workspaceRoot)) throw new Error('会话所属工作区不可用')
          const projects = scope.projects.filter(bound => current.projects.some(row =>
            row.id === bound.id && sameWorkbenchPath(row.projectRoot, bound.projectRoot)
              && (!bound.projectPath || sameWorkbenchPath(row.path, bound.projectPath))))
          return { current, projects }
        }
        const { current, projects: boundProjects } = await liveScope()
        const projects = boundProjects.map(project => project.id)
        if (!projects.length) throw new Error('当前会话没有仍有效登记的授权项目')
        const denied = workbenchProjectDenial(projects, descriptor.name, parsed)
        if (denied) throw new Error(denied)
        const ids = projectArguments(parsed).ids
        const selfWorkflow = key === 'getFeedbackWorkflow' && (parsed.request as {sessionId?:string}|undefined)?.sessionId === sessionId
        const separatelyScoped = selfWorkflow || ['workspace','tasks','task','logs','engines'].includes(key)
        if (!ids.length && !separatelyScoped) throw new Error('工作台工具缺少可核验的项目范围')
        if (key === 'workspace') return projectWorkspace(current, projects)
        const effective: WorkbenchToolScope = { workspaceRoot: scope.workspaceRoot, projects: boundProjects }
        return withWorkbenchToolScope(effective, async () => {
          if (key === 'task' || key === 'logs') {
            const task = await service.task(parsed.taskId as string)
            assertWorkspace()
            if (!ownsTask(service, task, boundProjects, scope.workspaceRoot)) throw new Error('任务不在当前工作区授权项目范围内')
            if (key === 'task') {
              const after = await liveScope()
              if (!ownsTask(service, task, after.projects, scope.workspaceRoot)) throw new Error('任务所属项目登记已变化')
              return task
            }
          }
          assertWorkspace()
          const result = await invoke()
          const after = await liveScope()
          const afterIds = after.projects.map(project => project.id)
          if (key === 'tasks') return (result as TaskView[]).filter(task => ownsTask(service, task, boundProjects.filter(project => afterIds.includes(project.id)), scope.workspaceRoot))
          if ((key === 'logs' && projects.some(id => !afterIds.includes(id))) || ids.some(id => !afterIds.includes(String(id)))
            || (selfWorkflow && result && !afterIds.includes((result as {projectId:string}).projectId))) throw new Error('工具执行期间项目登记或所属范围发生变化，拒绝返回结果')
          return result
        })
      })
    }}))
  }}catch(error){for(const dispose of disposers.reverse())dispose();throw error}
  return ()=>{for(const dispose of disposers.reverse())dispose()}
}

