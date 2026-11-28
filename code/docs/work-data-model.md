---
title: Work 工作域数据模型与存储契约
type: data-model
created: 2026-11-22
updated: 2026-11-23
status: active
audience: 维护者与 AI coding agents
---

# Work 工作域数据模型

本文只定义 Work 工作域的字段组织、持久化与读写边界。当前产品行为以[Work 规格](modules/work.md)为准；SuperAgent 自身 Ticket、Assignment、Session 等数据模型仍见[SuperAgent 规格](modules/superagent.md)。本文件不把方向 C 归档设计中的目标字段当作当前实现。

## 1. 存储所有权

- Work 使用独立 DSH Storage Domain `dev_workbench_works`，domain version 为 1；`works` 表每个 key 保存一个完整 Work 聚合记录。聚合更新由 WorkService 经 `KvTable.update` 执行，并检查调用携带的 revision。
- 聚合包含 Work 元数据、项目关系与历史、Plan、Step、Plan Decision、Run、Artifact、Artifact Decision、Promotion 及状态历史。`creationKeyHash` 与 `creationPayloadHash` 仅用于存储层幂等，公开读取时剔除。
- Ticket 账本、Workbench Task 元数据、Python Runtime 报告/归档与项目资产仍由各自原始服务持有。Work 只保存稳定引用、投影或摘要，不拥有这些正文与原系统生命周期。
- 兼容旧 Work 行时，缺失的 `statusHistory`、`projectLinkHistory` 按空数组读取，不在读取时伪造历史事件。

## 2. 聚合字段

| 子对象 | 主要字段 | 约束 |
|---|---|---|
| Work | `workId`, `title`, `goal`, `description`, `status`, `priority`, `origin`, `mainControl?`, `projectLinks[]`, `projectLinkHistory[]`, `plans[]`, `steps[]`, `planDecisions[]`, `runs[]`, `artifacts[]`, `artifactDecisions[]`, `artifactPromotions[]`, `activePlanId`, `revision`, `statusHistory[]`, `labels`, `dueAt?`, `owner?`, `archivedAt?`, `archivedBy?`, `archiveReason?` | UUID 身份；状态变更附原因、主体、时间与 revision；所有子对象归属同一 Work；归档字段是可恢复的可见性事实，不改状态 |
| WorkMainControl | `sessionId`, `workspaceRoot`, `projectId?`, `boundAt`, `boundBy` | 可选的主控会话绑定；绑定不是状态变更，不追加状态历史；旧行缺省视为未绑定；`projectId` 若存在必须属于本 Work 的 `projectLinks` |
| WorkProjectLink | `linkId`, `workId`, `projectId`, `relationType`, `isPrimary`, `linkedAt`, `linkedBy`, `revision` | 关系类型 primary/context/affected/source/delivery；同 Work 不重复关联同一项目，最多一个主项目；Primary 标识与类型一致 |
| Plan | `planId`, `workId`, `version`, `status`, `goalSnapshot`, `nonGoals[]`, `acceptanceCriteria[]`, `revision`, `changeHistory[]` | 每 Work 版本唯一；变更历史追加保存；后继版本有新 ID、递增版本、revision 从 1 开始并指向前版 |
| Plan Decision | `decisionId`, `planId`, `planVersion`, `targetRevision`, `decisionType`, `status`, `policyRevision`, `rationale`, actor/time/expiry | 接受或变更批准绑定准确版本、revision 与策略版本；过期或版本不符不可复用 |
| Step | `stepId`, `planId`, `order`, `dependsOn[]`, `capabilityRequirements[]`, `inputRefs[]`, `expectedArtifacts[]`, `acceptanceCriteria[]`, `status`, `retryPolicy`, `timeoutSeconds`, `authorizationProfile`, `contextPolicy?`, `acceptedRunId?` | 同一 Plan 中 order 唯一；依赖 DAG 必须有效；Succeeded 状态需有明确 Run 验收记录 |
| Run | `runId`, `workId`, `stepId?`, `executorType`, `status`, `attempt`, `retryOfRunId?`, 原执行系统 IDs、执行时间、结果、环境/代码指纹、`contextManifest?`, `evidenceRefs[]` | 每次尝试独立；原 Ticket/Assignment/Session/Task/Python run 引用不可互相替代；证据追加 |
| Artifact | `artifactId`, `workId`, `stepId?`, `type`, `title`, `status`, `latestVersion`, `versions[]`, `revision`, `supersedesArtifactId?` | 版本连续追加、旧版本 locator 保留；文件/内容版本保存 checksum 与 sourceRefs；正文在外部 locator |
| Artifact Decision / Promotion | Decision 绑定 Artifact 版本与 revision；Promotion 记录目标项目、目标类型、源版本、决策、幂等键、目标 ID/revision 或失败 | 只有现有领域服务成功后 Promotion 才为 succeeded；失败保留错误并允许幂等重试 |

WorkTicketLink 是只读投影，不持久化在 Work 行。显式 `{kind:'work', id: workId}` 链接必须匹配，即使 Work 没有 Project 关联；`waitingOn` 与 `open` 只透传 SuperAgent 当前值，读取失败或旧快照缺字段时保持缺省，不猜「none」或 false。仅凭同一 Project、标题相似或目标文本不建立关联。

完整字段 schema 以 `packages/dev-workbench/src/work/model.ts` 和 `src/context/manifest.ts` 为准；这里记录长期稳定的数据不变量，不复制每个请求 DTO。

### 2.1 归档字段与删除边界

- `archivedAt`、`archivedBy`、`archiveReason` 为可选字段；旧行没有它们时按「未归档」读取。存在 `archivedAt` 时必须有 `archivedBy`，由 schema 校验。
- 归档/恢复只更新这三个字段、`updatedAt` 与 `revision`，不改 `status`，也不追加状态历史。归档操作的主体与时间即审计记录。
- 归档 Work 在列表查询中默认排除；`WorkListRequest.includeArchived` 为 `true` 时一并返回。项目关联 Work 查询始终排除归档项。
- 永久删除直接移除 `works` 表中的整行聚合；删除前服务校验没有 Plan/Step/Plan Decision/Run/Artifact/Artifact Decision/Promotion，且状态不属于 `in_progress`、`waiting_human`、`blocked`。删除不保留 tombstone，删除后无法按 ID 读取。
- Work status、Plan/Step、Run、Artifact 等子对象写入在归档期间一律拒绝（`WORK_ARCHIVED`）；恢复后才能继续。

## 3. 写入、并发与幂等

- Work 创建要求 idempotency key。存储 key 为其 SHA-256；同 key、同 payload 返回原 Work，payload 不同返回冲突。工作项状态、关系、计划、执行和成果写入均经 WorkService，不由客户端直接修改聚合。
- Work 更新请求包含 `expectedRevision`；Plan/Step/Run/Artifact 等子对象操作同时校验所属 Work revision 及目标对象 revision。并发版本不符时拒绝，调用方需重新读取后决定下一步。
- 项目关联创建/移除通过当前 Host 调用主体执行项目级访问检查，并把 Work 聚合 revision 与关系审计历史一起更新。查看项目关联 Work 同样按主体过滤/拒绝未授权项目。
- Project 资产晋升是跨域副作用：先在 Work 聚合持久化批准决策与 pending Promotion，再调用 Workbench 对应 Requirement Version、Proposal、Defect 服务或 UI Design Index 写入；结果以成功/失败写回。以 idempotency key 避免重试重复建资产；不宣称多个存储域之间存在单一原子事务。

## 4. 原执行系统适配

Run 的 `executorType` 区分 agent、tool、test_engine、workbench_task、python_runtime、command_executor、external。状态转换保留 queued → starting → running 到终态的合法方向；终态不可被覆盖。失败重跑生成新的 `runId` 和 attempt，引用上一 Run 与重试理由。

EvidenceRef 包括 evidence ID、kind、sourceSystem、sourceId、locator、标题/媒体类型/checksum、时间及非递归 metadata。日志正文和报告正文不因 Work 记录而复制；只有原执行系统有效报告可证明测试通过。Run 的 Context Manifest 记录一次执行使用的项目、资产、文档、代码/测试请求等来源标识、修订、checksum、新鲜度与访问判断；正文仍回源读取并再次校验权限。

## 5. 限额与增长治理

Work 聚合的 `plans`、`steps`、`runs` 等关系必须能由 schema 约束且所有跨引用都指回同一 Work；Artifact、Decision、Promotion 均有 schema 数量上限与唯一 ID/幂等校验，见实现 schema。新表/字段演进必须保持旧 version-1 行可读取；不兼容字段变更前必须另定带备份、dry-run、对账和回滚步骤的迁移方案。

`runs` 与 `statusHistory` 是追加型事实，只增不减；内嵌在聚合行里会让「读一个 Work」的成本随执行轮次线性增长。治理方式分三层：

| 集合 | 处置 | 边界 |
|---|---|---|
| Plans、Steps、Plan Decisions、Artifacts、Decisions、Promotions | 继续内嵌 | 结构上限 100 / 500 / 500 / 500 / 1000 / 500，超限即拒绝写入（聚合失控信号，不做静默丢弃） |
| Runs | 内嵌近期窗口 + 归档 | 热行保留最近 50 条（`WORK_INLINE_RUNS`），其余迁到 `work_runs` 表 |
| 状态历史、项目关联历史 | 内嵌近期窗口 + 归档 | 热行保留最近 200 条（`WORK_INLINE_STATUS_HISTORY`），其余迁到 `work_status_history` 表；项目关联历史沿用 2000 上限 |

**一致性边界。** 压缩是写路径的纯函数（`compactWorkRecord`），在 `WorkRepository.put/update` 落盘前执行。可迁出的 Run 必须同时满足「终态」且「不是该 Step 的最新尝试」且「未被 Step 的 `acceptedRunId` 引用」——三条保证重试链、验收依据和 Step 的「最新一次执行」判定在任何时候都读得到。归档只搬冷数据，不改变任何业务语义：`listRuns`、`getRun`、`acceptedRunId` 校验、完成门禁读到的仍然是完整历史。

**写入协议（不丢、不重）。** 归档键是 `workId/runId` 与 `workId/eventId`，重复写入天然幂等，因此协议只需要保证顺序和确认：

1. **先写归档并回读校验，再切换热行。** 归档写失败或回读不到时，热行原样保留，冷数据一条不丢——最坏结果是白写一次归档；反过来（先切热行）一旦中途失败，被移出窗口的 Run 就永久消失。
2. **热行切换用 CAS。** `update` 在归档落盘后按读取时的 `revision` 提交；期间被别人改过就整段重放，不覆盖对方版本。
3. **崩溃只会留下重复，不会留下缺口。** 中断发生在「归档写完、热行未切」之间时，同一 Run 两边都在：合并读取按 id 去重，`WorkRepository.check` 报告重复，`reconcile` 重压热行即可消掉。
4. **删除顺序与写入相反。** 先摘热行再清归档：最坏留下孤儿归档（无读者、可回收），而不会出现「Work 还在、历史已经没了」。整个 `delete` 可重入。

**启动恢复。** Host 初始化时 `WorkService.reconcileArchives()` 只扫归档表里出现过的 Work，逐个 `reconcile`：重复条目压出热行、孤儿归档回收、一致的行不动；单个 Work 失败只记入 `failed`，不阻断启动，下次启动再核对。

**读取契约。** `getWork` 返回热行窗口，用于页面首屏；完整执行历史走 `listWorkRuns`（合并归档）或 `listWorkRunsPage`（`[createdAt, runId]` 复合游标、`total`/`hasMore`/`archived` 一并返回）。单个 Work 的列表与分页查询只读热行，不再随历史长度线性变慢。

**故障注入覆盖。** `tests/work/growth.test.ts` 是体量与分页基准（240 次尝试：热行只承载 50 条 Run，持久化体积不足完整聚合的 1/3；90 条 Run 翻 5 页不重不漏）；`tests/work/archive.test.ts` 逐项注入每个持久化边界——归档写失败、回读失败、热行切换失败、崩溃窗口重复、删除中断——断言的是同一组不变量：热行是归档的超集，合并视图的 Run 集合只增不减、不重复。

**迁移与回滚。** 归档表是新增表，沿用 domain version 1，旧行无需改写：升级后首次写入某 Work 时才产生归档行，未写入的旧行照旧整行读取。回滚只需把 `getWithArchive` 的合并结果整体写回热行并清空两张归档表；`work_runs`/`work_status_history` 不含热行没有的信息，回滚不丢事实。

方向 C 的 `migrationCheck` 属 SuperAgent 自身 JSON 账本的只读迁移演练，不迁移 Work Domain，不切换 Work/Ticket 或任何资产真相源；它输出确定性快照、差异和影子对账结论，不持久化迁移游标。
