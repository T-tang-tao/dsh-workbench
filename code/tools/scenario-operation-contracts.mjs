// Audit only. The operation name is scoped to its Host, never a permission grant.
// Each row describes the business effect, the authority to follow and a negative case.
const workbench = [
  ['files readFile', '读取项目资料清单或分块内容', '项目资料目录', '项目不匹配、越界路径或外部链接不得返回内容'],
  ['beginFileUpload uploadFileChunk', '预留上传会话并暂存分块', '上传会话与暂存区', '错项目、乱序或超限不得发布成品'],
  ['finishFileUpload', '校验并发布完整文件', '项目资料目录', '哈希不符或同名文件已出现不得覆盖'],
  ['cancelFileUpload', '释放本次暂存与预留', '上传会话', '重复取消不得删掉成品或另一项目的文件'],
  ['deleteFile', '按修订删除指定资料', '项目资料目录', '文件已变化应拒绝旧修订'],
  ['environments environmentDocument', '读取环境清单或配置文档', '项目环境文件', '无权限或不可解析不得伪装成空配置'],
  ['environmentOperation', '按请求维护环境', '项目环境与引用关系', '无效内容不得替换在用配置'],
  ['environmentHealth check', '检查环境或项目，探测可访问外部服务', '运行环境及检查结果', '未探测不能声称环境可用'],
  ['createProject registerProject', '创建或接入项目', '工作区登记与项目清单', '重名、路径冲突或修订过期不得覆盖'],
  ['removeProject', '解除项目登记', '工作区登记', '保留外部仓库、项目资料和测试资产'],
  ['migrateProjects updateWorkspaceConfig initializeWorkspace', '初始化或更新工作区', '工作区配置及迁移记录', '目标不符、冲突或部分失败不得报整体成功'],
  ['previewProject inspectProjectInit', '检查接入方案', '目录与已有项目清单', '已有工作区不得按空目录执行创建'],
  ['prepareProjectInit executeProjectInit', '准备或执行确认的初始化方案', '初始化记录与工作区登记', '目标或方案变化须重新核对'],
  ['getProjectInitStatus projectInitRecovery projectInitRecords', '定位已有初始化及恢复信息', '初始化记录', '历史记录缺失不得静默创建第二个会话'],
  ['cancelProjectInit resolveProjectInitRecovery', '取消或处理遗留初始化', '初始化状态及暂存目录', '不得清理不属于本次操作的目录'],
  ['getScenarioComposition', '解析继承、覆盖与诊断', 'Host 场景配置', '显式空集合不能恢复为默认全部'],
  ['saveScenarioComposition', '按修订保存工作区或项目覆盖', 'Host 场景配置', '拒绝作用域错配和陈旧修订，保留未知 ID'],
  ['listGithubRepositories inspectGithubRepository gitEnvRepositories', '通过已登录身份查询仓库', 'GitHub CLI', '认证失败不能显示为无仓库'],
  ['projectGitStatus gitEnvCheck', '检查仓库拓扑与本地工具', 'Git 工作区与环境', '无仓库不能显示为干净分支'],
  ['gitEnvLogin gitEnvProxy', '触发登录或检查与设置代理', '本地 GitHub CLI 与代理配置', '取消或失败不得显示登录成功或泄露凭据'],
  ['projectGitInit projectGitSetRemote', '初始化仓库或更新远端', '项目 Git 配置', '拒绝跨项目路径及不符合预期的远端'],
  ['overview cockpit', '聚合多项目状态与待办', '已登记项目快照', '局部读取失败不得投影成无风险'],
  ['automation', '读取接口和场景', '自动化台账', '按项目隔离，读取失败不假设零条'],
  ['saveAutomation importOpenApi', '按修订保存自动化资产或预览导入', '自动化台账', '未确认的 OpenAPI 导入不得写入'],
  ['impact', '读取变更影响与来源', '项目影响分析记录', '历史分析不可替代当前提交'],
  ['configureSource analyzeChanges', '配置来源或分析提交差异', 'Git 来源与影响分析记录', '来源改变后不能沿用旧结论'],
  ['saveImpactSuggestions saveVersionPlan', '保存建议或版本计划', '分析及计划资产', '计划不等于验收、合并或发布'],
  ['setRepositoryCredential repositoryCredential', '保存凭据或读取绑定状态', '本地凭据存储', '换源不得复用未绑定凭据，禁止返回明文'],
  ['documents document documentHistory documentBaseline documentVersion productDocsBaseline', '定位文档、历史和基线', '项目文档与 Git 历史', '基线缺失不得解释为无差异'],
  ['reviewSnapshot reviewStatus', '核对评审对象和状态', '产品文档及评审记录', '过期评审不可代表当前版本'],
  ['confirmProductDocument productDocReview productDocCommit', '确认、评审或提交文档', '文档版本与评审记录', '正文变化不得沿用先前确认'],
  ['pushBranch createPr prMerge syncBaseline', '执行分支推送、建单、合并或基线同步', '本地与远端 Git 引用', '验证目标及操作结果，失败不推进交付状态'],
  ['prStatus', '查询远端 PR', '代码托管平台', '未查询到不代表已合并'],
  ['reviewFunctionalCases', '提交用例评审', '功能用例资产', '评审记录不能代替实际执行'],
  ['engines runtimeStatus probeExecutable', '发现引擎、运行时或解释器', '运行时管理器及本机环境', '探测成功不能代替实际测试'],
  ['retryRuntime', '重新准备受管解释器', '受管 Runtime', '旧环境回退不得冒充新版本就绪'],
  ['createWork updateWork transitionWork archiveWork restoreWork deleteWork', '创建、编辑或流转工作', 'Work 存储', '核对幂等键、状态前置及归档限制'],
  ['getWork listWorks listWorkPage listProjectWorks', '读取工作或关联列表', 'Work 存储与项目关联', '跨页、跨项目不得串用选择'],
  ['linkWorkProject unlinkWorkProject', '变更工作与项目关联', 'Work 项目关系', '解除关联不得删除项目本身'],
  ['startWorkAgentRun startWorkTestRun', '启动执行并记录关联', 'Work Run 与 Agent 或测试服务', '执行未启动不能生成通过证据'],
  ['refreshWorkAgentRun refreshWorkTestRun refreshWorkRun cancelWorkRun', '对账或请求取消执行', '实际任务与 Work Run', '取消请求不能代替终态回执'],
  ['listWorkArtifacts getWorkArtifact', '读取成果及版本', 'Work Artifact', '同名成果不能替代明确版本'],
  ['recordUiImpact registerUiDesignVersion createUiVisualEdit', '记录设计影响、版本或视觉修改', '设计版本与 Work 成果', '草稿不得替换已批准基线'],
  ['listUiDesignVersions listUiDesignDrafts getUiDesignVersion readUiDesignFile getUiDesignCapabilities listProjectUiDesignAssets', '读取设计版本、文件或能力', '设计清单及项目投影', '不得通过多项目 Work 读取其他项目基线'],
  ['generateUiHandoff recordUiQa', '生成交接或记录设计 QA', '已批准设计与关联 Artifact 版本', '来源校验不符时不得复用旧 QA'],
  ['createWorkArtifact appendWorkArtifactVersion submitWorkArtifact', '创建、追加或提交成果', 'Work Artifact 版本链', '旧版本不可被新内容原位覆盖'],
  ['startWorkArtifactReview decideWorkArtifact', '发起评审或记录决定', '成果评审记录', '过期决定不得批准新版本'],
  ['promoteWorkArtifact', '晋升成果到业务资产', '项目权威写入端与晋升回执', '写入失败不得仅更新晋升标记'],
  ['listWorkRuns listWorkRunsPage getWorkRun listWorkTicketLinks', '查询运行与 Ticket 关联', 'Work Run 及关联表', '无链接不能推断任务已完成'],
  ['createWorkRun updateWorkRun confirmWorkRunContext appendWorkRunEvidence', '写入执行记录、上下文或证据', 'Work Run', '来源或修订不一致时不得冒充当前证据'],
  ['listWorkPlans listWorkSteps listWorkLegacyPlans getWorkCompletionGate', '读取计划、旧记录和完成门禁', '工作步骤与验收依据', '导入历史不能自动通过当前门禁'],
  ['createWorkPlan transitionWorkPlan createWorkStep updateWorkStep transitionWorkStep acceptWorkStep', '维护计划步骤及验收决定', 'Work 计划与步骤', '不满足前置或缺证据不得完成步骤'],
  ['workspace projectContext project assets', '读取工作区及项目投影', '工作区登记和项目快照', '无登记或上下文变化不得返回其他项目资产'],
  ['releases saveReleasePlan setReleaseStatus', '读取版本、保存计划或更新状态', '版本台账', '本地状态不代表远端已发布'],
  ['bindFeedbackWorkflow getFeedbackWorkflow updateFeedbackWorkflow approveFeedbackWorkflow setFeedbackWorkflowOptions', '读取、绑定或推进反馈工作流', '项目与会话绑定、阶段回执', '错误绑定及旧修订不得审批当前草稿'],
  ['listFeedback createFeedback updateFeedback', '读取或维护反馈', '反馈台账', '反馈录入不得直接激活需求'],
  ['moduleCreate requirementCreate requirementUpdate', '维护模块与需求草稿', '需求台账及模块正文', '冻结正文不能通过普通更新覆盖'],
  ['requirementVersionGet requirementVersionList requirementVersionCompare requirementDeliveryTrace requirementVersionActivationPreflight', '核对版本、差异和交付链', '需求版本及投影', '预检不能推进状态'],
  ['requirementVersionCreateDraft requirementVersionRestoreAsDraft', '创建或恢复为草稿', '需求版本链', '恢复不得覆盖当前生效正文'],
  ['requirementVersionApprove requirementVersionActivate', '记录审批或启用版本', '需求评审及激活投影', '启用 A 不得变更 B，旧修订不得越过门禁'],
  ['entityPatch', '按实体及修订提交变更', '项目台账写协议', '冲突或字段非法不得部分写入'],
  ['writePreview validateEntity', '预览或校验变更', '台账写协议', '不得推进修订'],
  ['issuesSettings setIssuesSettings', '读取或配置项目同步', '项目同步设置', '不得混用不同工作区的同名项目'],
  ['syncIssues', '拉取并去重导入问题', 'GitHub 只读查询与反馈台账', '失败不得报告成功，不向 GitHub 回写'],
  ['createDefect updateDefect', '创建或更新缺陷', '缺陷台账', '关联证据须对应实际执行'],
  ['listProposals createProposal updateProposal reviseProposal', '查询、登记、更新或修订方案', '方案台账', '旧修订不得覆盖新版本'],
  ['refresh', '失效项目缓存', '查询缓存', '不应改变业务资产'],
  ['audit', '检查资产及门禁', '项目资产和审计结果', '错误或门禁失败不得展示为通过'],
  ['collect preview', '收集用例或构建执行预览', '引擎与执行配置', '收集可加载项目代码，预览不能启动正式运行'],
  ['start stop', '启动测试或请求终止', '运行管理器与测试进程', '启动或停止请求均不能代表通过'],
  ['tasks task logs history historyPage artifact', '查询任务、日志、历史及证据', '运行管理器与项目报告', '未结束、无结果和执行通过须区分'],
]

const superagent = [
  ['workspace team agents getCapabilityCatalog', '读取团队、角色与能力', '项目登记、团队与能力目录', '已配置不得投影为真实调用'],
  ['board workflow tickets ticket runCenter events ticketToolAudit', '查询任务、运行及审计事件', '主控任务与会话证据', '历史导入、计划、派发和实际执行应分别标明'],
  ['projectAutonomy projectPolicy', '查询项目策略', '项目 Policy', '未读到不能按默认值提交更新'],
  ['setProjectPolicy setProjectAutonomy setTicketAutonomy', '变更策略或推进方式', '项目或任务 Policy', '拒绝越权和过期更新，不移除独立审核'],
  ['workbenchContext assetDetail', '查看项目上下文或资产详情', 'Workbench 资产服务', '跨项目资源不可直接复用'],
  ['attachContext refreshContext', '导入或更新任务上下文', 'Ticket 引用及项目权威资产', '过期上下文须重新核对，不能覆盖权威资产'],
  ['orchestratorId workControlContext workScenarioDraft', '查询主控会话、绑定范围或场景草稿', '项目会话与 Work 端口', '缺少项目不得自动选取其他项目'],
  ['ensureOrchestrator bindWorkControl', '确保或绑定主控会话', '主控会话注册与 Work 绑定', '重试不能重复建会话，已绑定范围不得漂移'],
  ['confirmWorkScenarioDraft createTicket', '确认草稿或建单', '主控 Ticket 及场景快照', '组合或上下文变化时拒绝旧确认'],
  ['previewTicketComposition scenarioSources previewScenarioReplan', '查询来源或预览组合', '注册表、项目资产及任务快照', '不得派发或推进阶段'],
  ['planTicket confirmScenarioReplan', '设置计划或确认重规划', '任务计划与组合快照', '保留已执行证据，不把预览当确认'],
  ['startTicket continueTicket retryTicket resumeTicket', '申请执行、继续、重试或恢复', '调度器、槽位与会话', '项目登记变化、旧身份或不满足门禁不得派发'],
  ['pauseTicket cancelTicket failTicket', '暂停、取消或标记失败', 'Ticket、会话与执行隔离', '保留已有成果和失败证据'],
  ['recheckDirectoryStepReport', '重新核验目录步骤报告', 'Eval 与实际报告', '无法核实的结果不得通过'],
  ['confirmVersionHandoff', '确认版本交接', '版本、分支和工作树回执', '来源不符不得继续交付'],
  ['startReview decideTicket', '发起独立评审或记录验收决定', 'Reviewer、Eval 与 Ticket', '旧轮次或不完整证据不得通过'],
  ['approvals mandates', '查询审批与授权范围', '审批和授权记录', '过期授权不得视为有效'],
  ['decideApproval grantMandate revokeMandate', '决定审批或授予、撤销权限', '人工决策与 Policy', '限定操作、对象和时效，不能替代其他确认'],
  ['promptVersions savePrompts', '读取版本或保存团队提示词', '提示词版本账本', '拒绝过期基线，不覆盖新版本'],
  ['artifact', '读取任务成果', '主控成果存储', '不得越出所属任务目录'],
  ['migrationCheck', '检查迁移前置条件', '迁移诊断与历史数据', '检查不得执行真实迁移'],
]

export function operationContracts(namespace, names) {
  const groups = { Workbench: workbench, SuperAgent: superagent }[namespace]
  const remaining = new Set(names)
  if (remaining.size !== names.length) throw new Error(namespace + ' duplicate Remote name')
  const result = new Map()
  for (const [members, effect, authority, negative] of groups) {
    for (const name of members.split(' ')) {
      if (!remaining.delete(name)) throw new Error(namespace + ' stale or duplicate operation contract: ' + name)
      result.set(name, { effect, authority, negative })
    }
  }
  if (remaining.size) throw new Error(namespace + ' missing operation contracts: ' + [...remaining].join(', '))
  return result
}
