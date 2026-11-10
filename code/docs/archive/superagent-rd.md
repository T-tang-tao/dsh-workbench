---
title: SuperAgent 自主研发闭环设计（P0 → P5）
type: archive
status: archived
---

# SuperAgent 自主研发闭环设计（P0 → P5）

> 本文是 `superagent.md` 的增补规格，回答「如何把任务分发器升级为 AI 软件研发控制系统」。
> 文档中的现状结论均对应仓库实际代码；行为规则与 `superagent.md` 冲突时以本文为准，并在实现完成后回写主文档。

## 1. 现状核查（P0）

| 能力 | 现状 | 代码依据 |
|---|---|---|
| Ticket / Assignment / Session / Report / Eval / Approval / Policy / Mandate / Event | 已具备，可持久化与恢复 | `src/host/schema.ts`、`src/host/store.ts`、`src/host/service.ts` |
| Agent 注册 | 5 个种子 Agent，按阶段静态选择 | `src/host/agents.ts` 的 `AGENT_SEEDS`、`STAGE_AGENT`、`pickAgent()` |
| 受控 Git | 已有 `dsh_superagent_git`，commit/review/push/merge 均受策略和审批约束 | `src/host/git.ts`、`src/host/service.ts` 的 `git()` |
| 确定性 Eval | 有汇报、验收证据、交付物、未解决项、Session、策略版本、正式测试七类检查 | `src/host/eval.ts` |
| 自主决策 | 只有 `advance` / `retry` / `none`，只处理 REVIEW 通过和 BLOCKED 重试 | `src/host/autonomy.ts` 的 `autoAction()` |
| 审核 | 没有独立审核 Agent，也没有结构化审核记录；`git review` 只是 diff 记录 | `src/host/agents.ts`、`src/host/git.ts` |
| 阶段编排 | 按 `kind` 选择固定阶段，阶段内只有一个执行步骤 | `src/host/service.ts` 的 `stagesFor()`、`dispatch()` |
| 质量门禁绑定版本 | 只绑定 Assignment 与正式 run，不绑定审核版本与 Commit | `src/host/eval.ts` |
| 自主化配置 | 项目级只有 `manual/confirm/auto` 三档 | `src/host/service.ts` 的 `projectAutonomy()` |

主要差距：

1. 没有 requirement review / code review 的专业 Agent 与结构化审核证据，开发 Agent 的汇报是唯一质量输入。
2. `autoAction()` 承担不了「审核失败→修复→复审」「测试失败→修复→回归」「重新规划」这些分支。
3. Eval 不检查审核结论是否绑定当前 Commit，旧审核可以掩盖新改动。
4. 阶段内只有单一步骤，无法表达「开发→审核→返工」或「需求→需求审核」。
5. 没有项目级自动审核、自动测试、重试上限等策略配置。

非目标（沿用需求文档第十八章）：不重建任务系统、不建独立 Git 平台、首期不做多 Worker 并发、不开放无条件 Shell、不做生产部署、不允许开发 Agent 自审、不允许伪造测试通过、不允许模型直接改 Ticket/Eval 持久化状态、不删除工作台既有导航与模块。

## 2. 设计总览

三层结构保持不变，只增强决策层与执行层：

```text
用户目标
  ↓
SuperAgent（唯一主控）
  ↓ 决策：CONTINUE / DISPATCH / RETRY / REPAIR / RE_REVIEW / RE_TEST / REPLAN / WAIT_APPROVAL / WAIT_USER / COMPLETE / BLOCK / FAIL
  ↓
专业 Agent（Requirement / Requirement Review / Solution / Development / Code Review / Test）
  ↓
Host 确定性控制（Ticket、Assignment、Session、Report、Eval、Approval、Policy、Git、Event）
```

关键取舍：

- **不新增阶段**。审核是阶段内的计划步骤（plan step），复用现有六阶段状态机与 `TicketStatus`，避免出现第二套冲突状态机。
- **计划驱动派发**。`PlanStep` 增加 `role`、`status`、`dependsOn`；派发按「当前阶段的下一个待执行步骤」进行，而不是一个阶段固定一个 Agent。
- **审核独立**。审核 Agent 使用独立 Session 与只读预设，只能提交结构化审核记录，不能修改开发分支。
- **版本绑定**。代码审核记录必须携带 `commit`，Eval 把审核 Commit 与当前 `HEAD` 比对；需求审核记录必须绑定需求资产 ID 与 revision。
- **策略复用**。自主化配置写入现有 `config` 表（key `project-policy:<projectId>`），不新建权限系统。
- **扁平组织模型不新增层级**。唯一主控定位为「任务总控」：每项目一个确定性会话、只读、不占 Worker 槽；并发单位是 Ticket 而非会话或 Agent 层级，同一项目多张 Ticket 并列、各自独立 Assignment / Session，用户从主控进入是把目标拆成多张任务，不派生子主控。首期不做多 Worker 并发是全局执行槽位为 1 的范围决定，不是缺少下级主控；放开槽位属后续实现轮次。

## 3. 数据模型增量

Storage domain 版本保持 1：新增 `reviews` 表与全部 optional 字段。`ctx.storageDomain` 的存储后端在打开单元时严格比较已存版本号、不识别 `compatibleVersions`，升版本会让既有项目 `version-mismatch` 打不开，因此本轮不升版本，演进限制为“只加可选字段、只加表”。

### 3.1 PlanStep

```ts
{
  id, title, stage, agentId, instruction,          // 既有
  role?: 'execute' | 'review' | 'test' | 'deliver',// 步骤角色，默认 execute
  status?: 'PENDING' | 'RUNNING' | 'PASSED' | 'FAILED' | 'SKIPPED',
  dependsOn?: string[],
}
```

- 新建 Ticket 时按任务类型生成默认计划；新功能/缺陷/重构默认包含需求审核与代码审核步骤。
- 阶段推进条件：该阶段的所有未跳过步骤都 `PASSED`，且最近一次 Eval `PASS`（人工验收时）。

### 3.2 Assignment

新增 `stepId?`、`role?`，用于把执行记录绑定到计划步骤与 Agent 角色。

### 3.3 ReviewRecord（新表 `reviews`）

```ts
{
  reviewId, ticketId, assignmentId, stage,
  reviewerAgentId, targetKind: 'requirement' | 'code',
  result: 'PASS' | 'NEEDS_FIX' | 'BLOCKED',
  summary,
  findings: [{ id, severity: 'BLOCKER'|'CRITICAL'|'MAJOR'|'MINOR'|'INFO',
               category: 'FUNCTIONAL'|'ARCHITECTURE'|'QUALITY'|'SECURITY'|'TEST',
               file?, line?, problem, impact?, suggestion? }],
  checks?: { requirement_match?, architecture_match?, security?, test_quality? },
  commit?, base?, artifactKind?, artifactId?, artifactRevision?,
  round, createdAt,
}
```

- 代码审核必须带 `commit` 与 `base`；需求审核必须带 `artifactId`。
- 审核记录只能通过 Worker 工具写入，模型不能直接改 Eval 或 Ticket。

### 3.4 Ticket

新增 `activeStepId?`；`attempt` 继续表示阶段内返工次数。

## 4. 审核门禁

### 4.1 需求审核门禁

需求阶段存在 `role='review'` 的计划步骤时：

- 必须有 `targetKind='requirement'` 的审核记录；
- 结论为 `PASS`；
- 审核记录绑定的 `artifactId` 等于本阶段交付的需求资产 ID；
- `NEEDS_FIX` / `BLOCKED` 一律不放行。

### 4.2 代码审核门禁

开发/测试/交付阶段存在 `role='review'` 的步骤时：

- 必须有 `targetKind='code'` 的审核记录；
- 结论为 `PASS`，且不存在 `BLOCKER` / `CRITICAL` / `MAJOR` 发现项；
- 审核 `commit` 必须等于当前仓库 `HEAD`；不一致时判 `INCOMPLETE`，提示重新审核；
- 审核记录必须能追溯到本 Ticket 的 Diff（`base` 非空）。

### 4.3 审核独立性与权限

- `agent-requirement-reviewer`、`agent-code-reviewer` 使用独立预设与独立 Session；
- 审核 Agent 只能读取代码、文档与 Git Diff，调用 `dsh_superagent_review` 提交审核记录；
- 审核 Agent 不得调用 `dsh_superagent_git` 的 `commit/push/merge/rebase/branch`，不得写业务资产；
- 审核记录写入后不可被同一次 Session 覆盖结论；新 Commit 必须产生新审核记录。

## 5. 自主决策

`autonomy.ts` 保留 `autoAction()` 兼容旧行为，新增 `decideNext()`：

| 输入 | 决策 | 处理 |
|---|---|---|
| `auto` 且 `REVIEW` + `PASS` + 当前阶段还有待执行步骤 | `DISPATCH` | 派发下一步骤（通常是代码审核） |
| `auto` 且 `REVIEW` + `PASS` + 步骤已全部通过 | `CONTINUE` | 进入下一阶段 |
| `BLOCKED` + 审核 `NEEDS_FIX` + 未超返工上限 | `REPAIR` | 重置本阶段步骤，带审核问题重新派发开发 |
| `BLOCKED` + 测试失败 + 未超测试返工上限 | `REPAIR` | 派发开发修复，再复审、回归 |
| `BLOCKED` + 可重试失败 + 未超 `maxAttempts` | `RETRY` | 新 Session 重试 |
| 存在待审批 / 策略拒绝 / 权限不足 | `WAIT_APPROVAL` | 保持阻塞，等待人工 |
| 达到次数或时长上限 | `BLOCK` | 记录已尝试内容、失败原因、建议 |
| 非 auto | `NONE` | 人工推进 |

上限：`maxAttempts`（阶段重试）、`maxReviewRetries`（审核返工）、`maxTestRetries`（测试返工）、`timeoutMinutes`（单任务超时）。超过上限不得继续自动派发。

## 6. 项目自主化配置

`config` 表 key：`project-policy:<projectId>`，JSON：

```json
{
  "autonomy": "manual | confirm | auto",
  "autoRequirementReview": true,
  "autoCodeReview": true,
  "autoTesting": true,
  "autoRetry": true,
  "autoCommit": true,
  "autoPush": false,
  "autoMerge": false,
  "requireRequirementConfirmation": true,
  "requireFinalAcceptance": true,
  "maxAttempts": 3,
  "maxReviewRetries": 2,
  "maxTestRetries": 2,
  "timeoutMinutes": 120
}
```

- `autoCommit/autoPush/autoMerge` 只决定「是否自动发起」，不绕过 Host 的 Policy、Approval 与 Mandate。
- 生产部署、危险删除、敏感信息、越权访问始终需要人工授权。

## 7. 实施阶段

| 阶段 | 交付 | 验收 |
|---|---|---|
| P0 | 本文现状/差距/设计 | 结论均可对应代码文件 |
| P1 | 审核 Agent、`dsh_superagent_review`、Review 表、独立预设 | 审核与开发身份独立；结构化问题可追溯；审核 Agent 不能改开发分支 |
| P2 | `decideNext()`、REPAIR/RE_REVIEW/RE_TEST、上限控制 | 审核失败能自动返工；测试失败能分类处理；达到上限正确阻塞 |
| P3 | Eval 审核门禁与 Commit 绑定 | 旧 Commit 审核不能证明新 Commit；缺审核证据不放行 |
| P4 | 项目自主化配置与权限统一 | 三档模式生效；自动模式不能绕过 Host 权限 |
| P5 | 任务详情/审核详情展示与端到端验证 | 用户能看到过程、停滞原因、代码/审核/测试追溯 |

## 8. 兼容与迁移

- domain `version: 1`，新增 `reviews` 表与 optional 字段；旧 Ticket 不需要清库，也不需要迁移脚本。
- 旧 Ticket 没有 `role/status` 的计划步骤按 `execute` 与 `PENDING` 解释。
- 旧 Eval 记录保留；新门禁只对升级后产生的汇报生效。
- 不修改已 `active` 的需求正文；不自动 commit / push。

## 9. 验证证据（2026-11-05）

| 验证面 | 命令 / 证据 | 结论 |
|---|---|---|
| 全量工程校验 | `cd code && pnpm verify` | 65 个测试文件、613 个用例全绿；typecheck、build、check-client 通过（含发布门禁、kind 模板修复、客户端入口归档/置顶修复、审核对象来源校验与返工指纹早停后复跑） |
| 审核闭环（真实 Store + Service + 临时 Git 仓库，假 Runtime） | `pnpm exec vitest run packages/superagent/tests/loop.test.ts` | 缺审核记录 → `INCOMPLETE` → `RE_REVIEW` 重派；补审核后 `PASS` → `CONTINUE` 进入 testing；`NEEDS_FIX` → `REPAIR` 退回 execute 步骤；过期 Commit 审核被拒 |
| 审核门禁与决策表 | `tests/review.test.ts`（14 用例） | `decideNext` 各分支、`requiredReviews` 缺/stale 不放行、PASS 带阻断问题被拒、非审核步骤不能提交审核；需求审核只接受本 Ticket 交付的资产（外部/伪造 ID 被拒）；同阶段连续两轮阻断问题指纹相同直接 `BLOCK`（不再消耗返工轮次），MINOR 级 findings 不参与指纹 |
| 接线 | `tests/wiring.test.ts`（5 用例） | 两个审核 Agent 绑定只读 preset；审核步骤强制走审核 Agent；`cordis.patch.yml` 声明两个 preset 与 `dsh_superagent_review`；工具注册集合包含审核工具 |
| 任务类型模板 | `tests/kind.test.ts`（8 用例） | 六类任务阶段裁剪、默认计划审核步骤、testing/delivery 步骤角色、关闭自动审核后不生成审核步骤 |
| 发布门禁 | `tests/promotion.test.ts`（6 用例） | 无验收/非 PASS/旧 Commit/缺审核/`NEEDS_FIX`/阻断 findings/旧审核 Commit 全部拒绝 push·merge；交付阶段前序未通过时 `stage-sequence` 判 `INCOMPLETE` |
| 客户端入口（归档恢复与置顶） | `tests/session.test.ts`（3 用例）+ test Profile（3094）真实回归 | 归档主控会话后从侧栏菜单点「SuperAgent」：会话先在宿主归档集合里被 `unarchive` 再打开，侧栏出现带「已置顶」标记的 `开发工作台主控 Agent` 且位于 `workbench-flow-demo` 分组首位；`~/.dsh/storages/workspace.json` 反馈 `pinnedSessionIds=["sa-orchestrator-e88e98e6dc"]`、`archivedSessionIds` 不含该会话 |
| 真实自主运行（需求审核闭环） | test Profile（3094）经 `superagent/createTicket` 建单 SA-20261104-008（kind=research，autonomy=auto，requestId=e2e-review-round2-20261105） | 真实模型会话链路完整跑通：analysis `PASS` → `CONTINUE` → requirements 一次 `RETRY` 后 `PASS` → `DISPATCH review` → 派发 `agent-requirement-reviewer`（preset `requirement-reviewer`，只读）→ `review.recorded NEEDS_FIX` 第 1 轮 → `REPAIR` 退回 execute → 重派 execute 后再次 `DISPATCH review` → 第 2 轮 `NEEDS_FIX` → 审核返工 2 次超限 → `ticket.auto-decision: BLOCK：审核返工 2 次仍未通过，需要人工介入`，Ticket 终态 `BLOCKED`，plan 第三步 `FAILED`，`reviews` 两条（round 1/2，targetKind=requirement） |
| 真实 Profile 启动 | test Profile（3094）安装 0.1.2 包后打开工作台 | 看板正常加载、历史 Ticket 可见、不再出现 `stored version 1 != expected 2`；`--dump-config` 确认 `requirement-reviewer` / `code-reviewer` 两个 preset 已挂载 |
| 存储版本约束 | `@deepseek-ai/dsh-storage-domain` README 与后端行为 | 后端 open 严格比对版本号、不认 `compatibleVersions`；因此保持 `version: 1`，只做“加表 + 加可选字段”的兼容演进 |

已覆盖的真实运行范围：需求阶段的「执行 → Eval → 派发审核 → 审核驳回 → 返工 → 再审核 → 超限阻断」全链路（SA-20261104-008，见上表）。审核会话在只读 ceiling 下工作，两次驳回均给出可追溯的 findings（MAJOR/MINOR 分级、引用文件与行号），并明确说明「修复需改写需求正文，与本 Ticket 只读权限冲突，故给 NEEDS_FIX 并升级人工」——这正是 16.2 期望的独立审核行为。

尚未完成的验证：开发/交付阶段的真实运行（代码审核 → 测试 → 交付门禁 → push/merge 拦截）需要带 Git 仓库的项目；以及第十七章场景 4（环境异常）、5（Merge 审批）、7（需求变更）的逐条演练。这些场景目前由单测覆盖（`tests/loop.test.ts`、`tests/promotion.test.ts`、`tests/review.test.ts`）与上述真实运行间接验证，尚未在 test Profile 中用具体任务逐条走一遍。已确认不能凭主控会话的自然语言回执判断建单成功，必须核对存储或看板。

### 9.1 真实运行发现与处置（2026-11-05）

| # | 发现 | 证据 | 处置 |
|---|---|---|---|
| D1 | `research` 模板含需求阶段，而只读调研无法产出需求资产，需求审核必然 `NEEDS_FIX`；返工 2 次后只能 `BLOCK`，形成“注定失败”的工单 | SA-20261104-008 两次 `NEEDS_FIX` → `BLOCK`；主控会话亦独立指出同一问题 | 已修：`stagesFor('research')` 改为 `['analysis']`，`docs/modules/superagent.md` 3.1 补全 8 类 kind 模板表与“调研不续接需求阶段”硬约束；`tests/kind.test.ts` 同步；真实建单 SA-20261105-001 验证 plan 仅 `step-analysis`（随即 `CANCELLED`） |
| D2 | 需求审核结论不校验 `artifactId` 是否来自本次交付 | `eval` 的 `requirement-review` 只校验 PASS + 非空 artifactId；审核 Agent 可以用别的需求 ID 或凭空 ID 换一个 PASS | 已修：`submitReview` 在 `targetKind="requirement"` 时要求 `artifactId` 命中本 Ticket `deliverables` 中 `assetKind="requirement"` 的 `assetId`，并拒绝非 `requirement` 的 `artifactKind`；`tests/review.test.ts` 补“外部资产被拒 / 本单资产通过”用例；规格 16.2 补校验条款 |
| D3 | 需求审核不绑 Commit（只有代码审核绑 HEAD） | `code-review-commit` 仅对 `targetKind='code'` 生效 | 已接受：需求阶段通常没有 Commit 可绑，用 artifactRevision 代替；文档已说明 |
| D4 | 审核返工计数耗尽即 `BLOCK`，缺少“同一问题重复出现”的早停判据 | SA-20261104-008 两轮 findings 完全一致（F1 未变） | 已修：`autonomy.findingsFingerprint` 归一化阻断级 findings，`repeatedFindings` 比对同阶段最近两轮 `NEEDS_FIX`；指纹相同直接 `BLOCK`（“同一批阻断问题连续两轮未修复”），不再消耗返工轮次；规格 16.3 补该分支；`tests/review.test.ts` 补指纹与决策用例 |
| D5 | 归档主控会话后再打开 SuperAgent，会话目录把该会话过滤掉，入口落到一个看不见的会话；主控会话也不在项目分组顶部 | 用户实测反馈；宿主 `workspaceRegistry.archivedSessionIds` 参与会话列表过滤，而客户端入口原来只 `sessions.create` + `openSession` | 已修：`client/session.ts` 的 `enterProject` 在归档时先 `unarchiveSession` 再建会话/打开，随后 `pinSession` 置顶（已置顶跳过）；`client/index.ts` 接线 `sessionState`/`unarchiveSession`/`pinSession`；规格 11.1 补两条；`tests/session.test.ts` 3 用例 + test Profile 真实回归通过 |

UI 证据：`tmp/dev-workbench/artifacts/sa008-ticket-detail.png`（任务详情「证据」tab 渲染「审核检查」逐项结论、未解决项、通过项，以及「审核记录 2 次」与按 severity 分组的 findings）。

确定性建单入口（2026-11-05 核对）：test Profile 的 Remote 以 HTTP RPC 暴露，`POST http://127.0.0.1:3094/api/superagent/<method>`，体为 `{type:"client-request", rpcId, method:"superagent/<method>", payload:{args:{...}}}`；`createTicket` 的 args 为 `{input: CreateTicketInput}`。借此可绕开主控自然语言回执，直接建单并读回 Ticket 状态。
