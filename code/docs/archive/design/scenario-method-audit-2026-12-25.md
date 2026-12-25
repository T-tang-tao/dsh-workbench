---
title: 场景包逐方法与跨层证据增量审计
type: design
status: draft
updated: 2026-12-25
issues: 170, 171
---

# SCENE-001 / SCENE-002 增量审计（待独立复核）

## 基线和结论

本轮产品源码基线为 dev **355533092d7f10db53a8bfe10069482aa9aaec56**，不替换旧审计快照，不改变业务、权限、产品模型或发布。历史 [场景包审计](../../design/scenario-packages-audit.md)、[Remote 归属](../../design/scenario-remote-inventory.md)、[客户端归属](../../design/scenario-client-inventory.md)、[影响索引](../../design/scenario-impact-index.md) 仍是原阶段的历史输入；本轮按最新基线补全可复查的逐方法证据。结论为**作者静态复核及既有验证事实**，不是独立 Reviewer 的审批或全站真实运行验收。

- 177 个 Workbench Remote：76 个工具描述符、101 个显式排除；AST 逐方法验证第一条语句为本方法名的 assertAgentRemoteCall，不能由下一个方法或注释代替。
- 52 个 SuperAgent Remote：3 个直接 ready / assertHumanRemote，49 个 run 包装；既有检查核对共享包装先 ready、再调用 guard、最后进入 action。另有 12 个 SuperAgent 独立角色工具，不按 Remote ACL 展开。
- 190 个客户端 TS/TSX 文件归属：shared 53、shared-agent-center 36、shared-superagent 36、scenario-composition 16、requirements 19、ui-design 3、development 4、testing 13、review 1、release 9。
- [逐 Remote 方法源码矩阵](scenario-method-inventory.md) 记录每个入口的请求/返回形状、精确源码行、工具或排除、首层门禁、方法体内的直接调用/静态操作字符串，以及客户端、内部 Host 和测试的属性名引用候选。229 行均真实生成，两次执行完全一致；包含缺 guard 的负向样例。未解析动态/别名/同名方法时保留未确认，不将候选引用当作执行覆盖。

复核命令（code/）：node tools/check-scenario-boundaries.mjs --methods；原默认 check:scenarios 不输出大矩阵；另可 node tools/check-scenario-client.mjs --report 核对所有客户端调用、handoff、imports。矩阵是冻结源码时点，不自动宣称后来提交通过。

## 跨层业务权威和门禁核对

下表从当前源码核对主要业务数据流，而不是为场景复制服务。方法级细节以矩阵对应行及真实方法体为准。静态核对、工程测试、实机证据分别列示；其余历史用例须逐项对照 [统一验收](../../design/scenario-packages-acceptance.md)。

| 业务链 | 客户端 → Host / 工具 → 权威数据或运行服务 | 约束及检查点 | 当前验证口径 |
| --- | --- | --- | --- |
| 工作区 / 项目 / 文件 | Projects、ProjectConfig、ProjectFiles、store → TestWorkbench 的 workspace/project/preview/register、fileConfig、uploadPayload、query/payload → DEV_WORKSPACE.yaml、TEST_PROJECT.yaml 与注册项目、项目文件 | host/index.ts 的 registered/projectOperation；原工作区与项目绑定、文件分块 uploadOrigin、取消清理保留，环境/写操作与正式运行互斥；RuntimeManager 不作为业务权威 | 工程回归；P25 实机历史 worktree 回收及 P40 RC3 升级有记录；未逐方法真实点击 |
| 场景注册和组合 | scenarios/registry、definitions、client/组合根与 ProjectConfig → get/saveScenarioComposition → ScenarioCompositionService、composition storage → Work/Ticket 组合快照 | 静态内置 manifest；保存时主机校验 workspace/project，默认/继承/空/未知明确；组合不授予工具权限、运行中不隐式重排 | 64 子集、旧深链、配置及策略回归属于工程验证；P46 实机六场景入口；全组合/跨设备真实运行未完成 |
| 需求 / 反馈 | Feedback、Requirements、RequirementVersionDialog、专业 Preset / 受控 dsh_dev_create_requirement_draft → Workbench Remote/工具桥 → payload('requirement-versions', action) → runtime/dev_workbench/cli.py → runtime/workbench/requirement_versions.py；反馈通过 updateFeedback 等原台账路由 | projectOperation 注册与 CAS、幂等键、immutable Draft、明确 baseVersionId/changes；policy.canAuthorRequirementDraft 要求当前同项目/执行角色/步骤/会话；approve/activate 另有 Only a human 门禁，即便工具描述符可见亦不等于授权；启用需产品文档 gate、review 状态、审批准据、内容哈希、执行引用和持久投递回执 | P73/74/75 TT 隔离实际免费模型、真实反馈反例/正例、唯一新 Draft/修订及独立需求审核 PASS。审批/启用未执行，不代表正式产品测试 |
| 产品文档 / 索引与方案 | ProductDocs / RequirementForm、Proposals → confirmProductDocument/productDocReview/productDocCommit、createProposal/reviseProposal → runtime/dev_workbench/product_doc_review.py、product_docs.py 与项目 docs、方案台账 | 模块 canonical 文档与需求指向保持；PD lint / 基线门禁；Draft 与 Active 不混用。方案启动不等同审批或执行。原项目资产保留 | P69–P71 实机受控草稿、README/共享索引及功能用例设计，原文档未启用；真实方案批准和实施仍待 |
| Work / SuperAgent | WorkCenter、Plan/Run/Artifact components、BoardPanel → TestWorkbench WorkService / WorkControlPort 与 SuperagentService → WorkRepository、Ticket store、Assignment、Session、Report、Eval、Review | 人类 Remote 入口与 Agent 角色工具分开；Work/Session/plan/step/run 映射、项目注册、CAS、回执、重试/恢复、Guard/Mandate、租约和清理、候选绑定；实际审核记录与历史 report 不同 | P17–P53 多个隔离真实流程；P75 SA009 首次拒绝、同 Ticket 重试与独立审核、P76 实机历史/当前分离；仍缺队列、多设备和完整正式交付联合路径 |
| UI 设计与交付物 | UiDesignAssets、WorkUiDesignSection → UiDesignService / WorkService / ArtifactPromotionService → Work 产物不可变版本与项目 UI index | 设计版本、范围、来源/哈希与明确推广；旧版本和草稿保留；通用工具不得任意写 Work 或设计台账；不因 UI 开启赋权 | 工程与既有局部桌面验证；真实设计→开发交接待验，有待补实际版本/QA |
| 测试 / 证据 | Cases / Automation / Environments / Execution / Reports / Defects → TestWorkbench、TaskManager、RuntimeManager、WorkRun → Python runtime 项目配置、用例、真实 Run、归档和日志 | 正式运行前需要配置/权限与候选一致；失败或未知不能宣称通过；环境/文件写互斥；区分设计、自测及正式 Run；恢复与结果归档 | P41、P50/52 真实 1/1 pytest 及归档，P71 8 个 pending 用例仅设计；完整场景包综合正式 Run/候选证据仍待 |
| 审核 / Git / 版本 | Changes、Releases、CreatePrDialog、PrStatusDialog → review 元数据、Git/PR Remote、Python git_pr/release 模块 → 项目仓、版本台账 / 远端 | Workbench Git/PR 读写、候选 head/base、版本维护人与合并权限分离；不能从审核或代码自测推断发布；SuperAgent Reviewer 只读范围与独立审核记录 | 现有工程门禁回归；当前合成项目不授权真实 PR 发布/正式仓变更，跨设备真实 Git/无 Git 同源验收未完成 |

### 运行边界及已发现的问题

1. Host 真实 Typert principal 由 peer 固定；src/host/call-session.ts 封锁 Agent 直接调用 Remote，仅可信工具桥或人类/进程内允许进入；src/host/tools.ts 通过 withCallerSession 调方法，角色及项目范围仍由 policy 等下游门禁控制。SuperAgent 独立 host/Remote wrapper 与 hostRemoteDenial 同一原则。没有将所有描述符视为可执行授权。
2. 某些 Remote 只有接口、工具桥、内部服务或历史兼容声明，矩阵对无直接客户端候选保留空边。以 requirementVersionCreateDraft 为例，实际受控工具成功调用与 ArtifactPromotionService 内部路由均存在，不应误判为未实现或删除。对于其余无直接 UI 候选，仍需独立确认是兼容/内部/专用工具还是遗漏入口。
3. P76 真实桌面：SA-20261225-009 已完成需求阶段的协作图正确显示实际独立审核，产物准确显示 RV-WBTODO-REQ-002-0002，旧失败及导入分析保留；但阶段交付卡仍显示“审核：未记录”，与真实 review-SA-20261225-009-requirement-my2xano0 PASS 不符。src/superagent/client/collab.ts 的 deliveryCardsOf 将 WorkflowAttempt 的 Assignment 状态与 Session 的 SUCCEEDED 混用；此前未检查独立 Review 与 assignmentId 的对应。应另修并真实复验，不以本审计掩盖。任务级 0/4 是尚未落入 Ticket.acceptance 的独立口径，不直接用 Review PASS 改写任务或正式测试覆盖。
4. 启用明确需要人类审批；Host requirementVersionApprove 和 requirementVersionActivate 均显式拒绝 callerSessionId。当前合成新需求仍 Draft，canonical 模块产品文档也仍是旧 Draft。复验“检查启用条件”拒绝（只有 Review 版本可以启用）是真实负对照；不得把测试操作者身份冒充真实人类，也不得修改原需求/方案、产品文档以绕开门禁。将正向人类批准和启用列为独立实机门禁。

## 工程、实机及风险的证据分层

产品源码同一 SHA 35553309 已在 TT 通过 verify:full：234 个 TS 文件、2160 个 TS 测试；1053 个 Python 通过、2 跳过；pack SHA256 3bd2aa521778e8e2a8916c5f3bf6d6ce4d08a44d1128230407cd7d826247d89e。真实隔离 DSH（非正式 Profile）923/923 安装文件同源。P76 重启后实际检查 009、008、007，旧8 Ticket、旧版本、原需求、反馈与新修订哈希未被修改，009 revision11，Eval FAIL/PASS/PASS 保留、0 当前租约。实机证据是隔离任务场景，不是所有方法运行覆盖；所用真实 WorkBuddy 免费模型属于 P73–P75，P76 未再次调用模型。

风险：方法引用矩阵的 AST 不是完整跨模块调用图；间接动态接口、Python 每个操作的业务语义及每个按钮的可达性仍有待复核。产品守卫失效时禁止靠场景权限掩盖。保持既有引擎边界、单插件、可回退版本打包；先用需求纵向试点（反馈→需求→真实审核→独立人类审批/启用→方案/开发/测试→归档），再 UI、开发、测试、审核发布场景，最后跨场景、组合、旧数据和版本回退；不重新引入 GitHub Actions。

## 收口标准

- [x] 当前全 Remote / 实际首层 Guard、工具归属与文件归属、方法请求/返回及可见调用定位；可重复生成矩阵。
- [x] 新增主要跨层数据权威、现有可复用机制、已验证场景与真实缺口；与旧版审计和现行产品/引擎规格保持关联。
- [ ] 间接调用及每条方法的业务语义/运行时访问控制的独立审核，不把属性名引用当权限、可达性或实际覆盖。
- [ ] 独立 Reviewer 复核冻结源码、逐方法异常/边界与主要资产来源；未复核的 UI、跨设备、真实审批和后续现场门禁继续开放。
- [ ] #170 独立审计结论、#171 独立架构审查完成才正式关闭；本作者增量不冒充验收。

回退：删除本轮仅审计生成工具/文档增量即可恢复旧审计工具，不涉及产品源码、任何项目数据或正式环境。
