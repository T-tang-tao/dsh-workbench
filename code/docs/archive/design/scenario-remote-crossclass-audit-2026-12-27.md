---
title: SCENE-001 Remote 跨类调用与业务边界补审
type: design
status: draft
updated: 2026-12-27
issues: 170, 171
---

# Remote 跨类调用与业务边界补审 (#170)

审计源码基准：dev `bd5864518e72c27670a0e8be4e4d3923ecd5730c`。129 个 Host TS 源文件按相对路径和实际内容计算 SHA256：`6405dc21858660cec222f8f4bf55d422d28e9efe0e02cc881c38e1b7384d62c1`。本稿只补足静态可检视证据，尚待独立审计，不改变权限、业务、发布或原验收状态。

## 1. 覆盖与复现

- 既有[影响索引](../../design/scenario-impact-index.md)、`--methods` 和客户端清单分别保留业务所有者、签名、首部门禁、页面/入口及同类调用。新增[逐 Remote 跨类矩阵](scenario-remote-crossclass-matrix-2026-12-27.csv) 229 行：Workbench 177（requirements 34、UI 11、开发 4、测试 22、审核 7、发布 8、公共 91）；SuperAgent 52（工作区团队 5、授权 10、上下文资产 5、主控 6、Ticket 执行 23、Prompt 迁移 3）。76 个 Workbench 工具描述/101 个明确排除，52 个 SuperAgent Remote 的 3 直接/49 公共入口门禁及 12 个独立工具面，190 个客户端文件通过既有静态清单检查。
- 通过 TypeScript 类型检查器解析调用签名/声明及导入别名，遍历项目内有函数体的跨类、跨文件、同类与回调候选边。229/229 有跨边界定位（含首部守卫/辅助函数），229/229 有门禁候选，114 条有 CLI 操作候选；唯一参与解析的本地函数体 1019 个。遍历上限 2500 个节点、深度 32；本次 0 根到限。修订版不再按名称漏掉非本地调用：229 根均含终点候选，共 36,460 次按根去重的代表终点记录（内建声明 22,560、外部声明 10,977、项目内无函数体声明 2,923）；实际 workspace 的两处 existsSync 均列为外部声明。独立负向控制覆盖动态索引、接口无体及内建声明；此冻结仓库的遍历没有出现动态索引终点，并不证明不存在动态执行。生命周期跳过单列。
- 定位含文件、行、列；从每个根按函数体去重只保留代表路径，跨词法父节点也计入边界候选。8,747 次按根遍历的嵌套词法调用带 lexical-nested 标记，并非运行证据；不覆盖所有构造调用、属性访问器、隐式执行、动态路径或所有控制条件。命名门禁/副作用仅辅助分类，不能证明授权有效、纯读或实际执行。
- 复现：在 `code/` 执行 `node --test tools/scenario-crossclass-audit.test.mjs`，再 `DSH_TASK_ID=170-crossclass-review-fix node tools/check-scenario-boundaries.mjs --methods --cross-class`（PowerShell 用 `$env:DSH_TASK_ID='170-crossclass-review-fix'`）。[可选静态脚本](../../../tools/scenario-crossclass-audit.mjs) 只解析源码，在任务临时目录生成完整性校验后的不可变批次（`artifacts/remote-semantic-a8df1df41ddc40b0aa03628c/`）；通过正向控制后才原子发布三份制品及 manifest，失败不得覆盖历史批次。矩阵 SHA256 `FA0E9DA1789655882AAF91E482EEAA037D22710002ED471D1D0381904D1E79FF`；完整链 JSON SHA256 `A680B1D588894B27962DD202D483D7AE7FB2E8A2428929E89BD73266C6FB2ABD`；摘要 SHA256 `6C687FC52323D8132DDF7FFEB87E26D06414A2CC071E266514A50D0A03ADC502`；manifest SHA256 `A8DF1DF41DDC40B0AA03628C1F3309CF0402CEE60342D144013E90D46EC467C4`。不同任务目录独立复跑四份哈希一致；两项负向及完整性控制通过。历史旧制品保留为原快照，不把本报告当后续合并态验收：最终应在新的精确冻结 SHA 重新生成并对照权限、实际原生会话。
- 既有精确 dev 工程证据：236 TS 文件 / 2195 测试通过，1053 Python 通过 / 2 跳过，单插件 923 文件。包内 8 个 `prompt-packs/presets/*.md`、11 个 `skills/*/SKILL.md`；仍需实际会话注入、能力/授权/调用日志对应，不能从打包目录推断实际工具权限。

## 2. 业务与权限抽查（源码定位以矩阵为准）

| 边界 | 解析出的跨层路径与权威 | 门禁/风险及验收现状 |
| --- | --- | --- |
| 场景组合 | Workbench get/saveScenarioComposition → host/index.ts assertCompositionScope → scenarios/composition.ts ScenarioCompositionService.read/write → 独立 storage；localStorage 仅个人可见性 | Remote human guard、工作区/登记项目、workspace+project revision CAS、有效ID、未知ID保留。隔离桌面已测两项目、空组合、恢复与未知个人偏好；物理跨设备未测。 |
| 工作区项目/Git/凭据 | Workbench projectGitInit/setRepositoryCredential → host/index.ts payload/projectOperation → host/project-operations.ts → query → subprocess/CLI；资产与凭据由各自原业务服务写 | Remote guard与项目登记，项目互斥、CLI级持久租约待 #244 独立审核；描述符不是授权；不能以同进程锁推断跨进程安全。 |
| Work 生命周期 | Workbench deleteWork → work/service.ts WorkService.delete → shared/work-lifecycle.ts workDeleteBlockers → repository.delete；listWorkPage 走 WorkService 查询 | 按 Work 状态、链接/运行/资产阻塞，禁止把归档当删除。Work/Agent/Run 由原服务持久化；真实多跳回收/失败恢复仍沿 #180/#199 测。 |
| 环境与测试资产 | Workbench environmentOperation → payload/projectOperation → runtime/dev_workbench/environments.py mutate_environment → project_lease/CAS/YAML parse/atomic write | 无效 YAML/重复名称/不合法 ID 真实 Host 拒绝，#247 无效编辑恢复证据已提交但未合 dev；正式测试仍按 env revision、质量门禁和归档证据，未执行不能当通过。 |
| Ticket 执行 | SuperAgent startTicket → shared run/assertHumanRemote → SuperagentService.startTicket → assertReportSettled、assertFreshVersionHandoff、assertTicketDependenciesCompleted、nextPendingStep → Store.updateTicket、分派 | Role 和项目绑定必须实际核验；WorkBuddy真实隔离执行器缺权限，W03 3/6、7/8，仅有部分真链，不能因路径存在宣称可派工。 |
| 重规划 | confirmScenarioReplan → SuperagentService.confirmScenarioReplan、WorkerSlotManager.exclusive、prepareScenarioReplan、assertScenarioReplanAllowed → Store.updateTicket/appendEvent | 组合不等于执行授权；新计划需明确确认，版本一致、在运行/保留旧会话时不可盲写。 |
| 资产/项目读取 | SuperAgent assetDetail → requireProject → resolveAsset → shortHash 指纹；独立 Workbench CLI 证据矩阵另见既有 #170 审计 | 项目注册、可达性、源码/资产 revision、报告权威；动态作用域和项目令牌必须靠权限回归，#243 尚待独立审核。 |
| 人类 Remote 与 Agent 工具 | host/call-session.ts assertAgentRemoteCall 与 superagent/host/policy.ts hostRemoteDenial；工具专门通过注册桥、PolicyEngine 身份/Assignment/Session/项目/角色门禁 | `WORKBENCH_READ` 匹配命名不等价纯读：check/collect/preview 可能读取文件、运行检查或暂存预览。路径候选中 `copyIds`、`diagnostics.push` 等并非持久写。必须核查终点、授权和真实反向测试。 |

## 3. 与架构及迁移接口

本补审不新增业务服务；六场景共享 Workbench 项目/资产接口、Work 与 SuperAgent Host，角色/Skill/Preset 以已有场景定义注册，资产业务唯一写方不变。首个需求纵向试点与后续 UI/开发/测试/审核发布迁移见原 #175–179 及影响索引。保留旧 Remote 合同、旧项目标识、个人偏好/Host 组合分离；历史导入和实际执行、授权和调用、Eval 和 Review 不能相互替代。真实回退与窄屏/错误页证据按 G1–G8 关联，不将静态 AST 认作验收。

**剩余：** 逐方法业务语义及动态/外部终点的独立复核、跨设备、真实受限执行器和全链路回退仍未全部通过。此报告补足已解析跨类静态证据；#170 不因 229/229 路径而关闭，#171 前置仍保持开启。
