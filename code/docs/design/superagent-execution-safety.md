---
title: SuperAgent 安全停止与原子预留设计
type: design
status: superseded
created: 2026-12-06
updated: 2026-12-06
issues: 102,103,104,105,106
scope: SuperAgent Host 执行安全（停止协议、恢复、隔离预留、Worker 槽位、Retry）
---

# SuperAgent 安全停止与原子预留设计

> **状态边界**：本设计覆盖的 #102–#106 已实施。本文保留问题背景、设计约束与决策记录；当前生效的行为、字段和状态契约以 [SuperAgent 规格](../modules/superagent.md) 及其实现为准。若本文与现行规格冲突，以现行规格为准。
>
> **覆盖范围**：GitHub issues #102–#106。五条问题共享同一组执行安全不变量，按“统一停止协议 → 恢复核验 → 隔离预留 → 槽位预留 → Retry 失败关闭”的顺序实施。

## 1. 问题与目标

### 1.1 已确认的现状缺陷

| Issue | 现状事实 | 直接风险 |
|---|---|---|
| #102 | `cancelTicket()` 先释放隔离再请求取消；`runtime.cancel()` 吞掉取消异常；超时路径先释放隔离、后取消；`failDispatch()` 忽略取消失败 | 逻辑终态被误当成 Agent 已停止，旧 Agent 仍可写项目目录 |
| #103 | 启动恢复用 Session 的 `STARTING/RUNNING` 台账状态构建活动集合；`isolation.reconcile()` 对不在集合内的租约直接释放，不查询 Runtime | 跨 Host 重启仍存活的 Agent 可能失去隔离保护 |
| #104 | `isolation.acquire()` 先扫描冲突、再 `await mkdir`、最后落库；检查与创建之间不是原子操作 | 两个并发写请求可同时通过检查，突破同项目写互斥 |
| #105 | `Dispatcher.relaunch()` 用 `.catch(() => undefined)` 忽略旧隔离释放失败，随后创建新 Session；没有请求旧 Runtime 停止 | 旧执行未停止时启动新执行，新旧 Agent 竞争同一工作区 |
| #106 | `startTicket()`、`dispatchReview()`、`retryTicket()`、`drainWorkerQueue()` 都是“先读活动 Worker 数、再派发” | 并发启动可同时看到剩余容量，突破 `maxConcurrentWorkers` |

### 1.2 目标

- 建立统一的 stop/revoke 协议，供 Cancel、Pause、Timeout、Dispatch Failure、Report、Retry、Recovery 复用。
- 先撤销写入授权，再请求 Runtime 停止；只有收到可判定的停止确认后才释放隔离与 Worker 槽位。
- 同项目写执行使用原子预留；所有派发入口共享同一套 Worker 槽位预留。
- 无法确认停止、无法连接 Runtime、预留失败时一律 fail-closed，并留下可诊断、可人工解除的 quarantine 记录。
- 整个协议幂等；重复 Cancel/Stop/Retry/Recovery 不破坏状态，进程中途崩溃后再次启动仍能收敛。

### 1.3 非目标

- 不引入跨 Host 的分布式锁；本轮只保证单个 Host 进程内的原子预留。
- 不自动杀死 Host 进程之外的孤儿操作系统进程；停止确认的边界见 §4.4。
- 不改变 Ticket 主状态机；`stop-pending`、`quarantined` 作为执行控制面状态存在，不塞进 `TicketStatus`。
- 不在本设计中修改工作台产品文档或需求台账；产品行为变更在实施 PR 中按仓库规则同步。

## 2. 术语与不变量

| 术语 | 定义 |
|---|---|
| 逻辑终态 | Ticket/Assignment/Session 台账已经写入 `CANCELLED`、`ENDED`、`INTERRUPTED` 等状态 |
| 停止确认 | Runtime 返回可判定的“该 Session 不再持有活动 Agent，且不会再执行工具调用”的结果 |
| stop-pending | 已撤销授权并发出停止请求，但尚未获得停止确认 |
| quarantined | 停止无法确认，隔离、文件和槽位继续保留，等待再次停止或人工释放 |
| 项目预留 | 同一 `projectRoot` 上的写执行互斥；由持久化隔离租约承担 |
| Worker 槽位 | 全局 `maxConcurrentWorkers` 的执行名额；由活动 Assignment 与未解除的 quarantine 占用 |

设计必须满足以下不变量：

1. **I1 先撤销、后停止**：任何终止路径先撤销 Session 的写入授权，再请求 Runtime 停止。
2. **I2 逻辑终态不等于物理停止**：允许先写 Ticket/Assignment 终态以保持接口响应，但隔离与槽位必须保留到停止确认。
3. **I3 未确认不释放**：没有停止确认时，不得释放隔离、不得清理工作树、不得释放 Worker 槽位。
4. **I4 写执行统一预留**：手动派发、自动派发、队列 drain、Retry、独立审核都必须经过同一项目预留入口。
5. **I5 槽位统一预留**：所有派发入口都必须经过同一 Worker 槽位入口；不得各自读计数后派发。
6. **I6 Retry 失败关闭**：旧执行未确认停止或旧隔离未释放时，不得创建新 Session，不得覆盖 Assignment/Ticket 所有权。
7. **I7 Recovery 不信任台账**：Recovery 不把 Session 的逻辑终态等价为 Agent 已停止；状态未知时默认保留隔离。
8. **I8 全链路幂等**：重复 Stop、Cancel、Retry、Recovery 返回一致结果，不重复释放、不重复占用、不重复告警。

## 3. 统一 Stop/Revoke 协议

### 3.1 控制面状态与持久化字段

不新增持久化枚举值，统一用可选控制字段表达停止状态。这样旧版本代码可以忽略新字段，回滚不依赖数据迁移；同时避免出现 `CANCELLED + 仍在运行` 这类非法状态组合。

```ts
type StopState = 'stop-pending' | 'stop-confirmed' | 'quarantined'

interface StopRecord {
  state: StopState
  requestedAt: string
  confirmedAt?: string
  reason: string
  requestedBy: 'cancel' | 'pause' | 'timeout' | 'dispatch-failure' | 'report' | 'retry' | 'recovery' | 'manual'
  observation?: StopObservation
}
```

| 载体 | 新增字段 | 说明 |
|---|---|---|
| `AssignmentRecord` | `stop?: StopRecord` | Assignment 已经结束但停止未确认时，继续占用 Worker 槽位 |
| `SessionRecord` | `stop?: StopRecord`、`hostEpoch?: string` | `hostEpoch` 用于判断停止观察是否来自当前 Host 进程 |
| `IsolationRecord` | `stop?: StopRecord` | 隔离租约仍为 `leased`，但控制面标记为 stop-pending/quarantined |
| `TicketRecord` | `quarantine?: QuarantineSummary` | 面向 Run Center 的汇总，指向 Assignment、Session、Isolation 与原因 |

`IsolationRecord.status` 保持 `leased | released | failed` 不变。隔离是否可释放由 `stop.state` 决定，而不是由新的 status 枚举决定。这样回滚后旧代码仍能看到 `leased` 并按其原有恢复逻辑处理，不会留下永久无法识别的租约。

`QuarantineSummary`：

```ts
interface QuarantineSummary {
  state: 'stop-pending' | 'quarantined'
  assignmentId: string
  sessionId: string
  isolationId?: string
  reason: string
  since: string
  lastObservation?: StopObservation
}
```

### 3.2 协议步骤

`StopCoordinator.stop(input)` 是唯一停止入口，输入至少包含 `assignmentId`、`sessionId`、`reason`、`requestedBy`，以及调用方希望的终态（Session 终态、Assignment `endReason`）。

1. **幂等短路**
   - 同一 `sessionId` 的停止已在执行中：返回同一个 Promise，不重复发请求。
   - 已 `stop-confirmed`：直接返回 confirmed。
   - 已 `quarantined`：返回 quarantined；仅 `retryStop` 允许再次尝试。
2. **撤销授权（先于 Runtime 停止）**
   - `PolicyEngine.unregister(sessionId)`，使 `assertLiveAuthority()` 立即拒绝该 Session 的 report、deliverable、Git 与 Ticket 控制操作。
   - 写 Session/Assignment 的 `stop.state = 'stop-pending'`。
   - 若存在隔离租约，写 `IsolationRecord.stop.state = 'stop-pending'`。
   - 追加事件 `execution.stop-requested`。
3. **请求 Runtime 停止**
   - 调用 `Runtime.stop(sessionId, { timeoutMs, pollMs, reason })`，返回 §4 定义的可判定结果。
   - 不把 `cancel()` 的 Promise 是否 resolve 当作唯一确认依据；确认规则见 §4.2。
4. **确认停止**
   - Session 写入调用方指定的终态，`stop.state = 'stop-confirmed'`。
   - Assignment 写入 `ENDED` 与 `endReason`，`stop.state = 'stop-confirmed'`。
   - Isolation 写入 `stop.state = 'stop-confirmed'`，随后执行释放：清理工作树、端口锁与租约目录，写 `released`。
   - 追加事件 `execution.stop-confirmed`、`isolation.released`。
   - 释放 Worker 槽位。
5. **未确认停止**
   - Session/Assignment/Isolation 的 `stop.state` 写为 `quarantined`。
   - Ticket 写入 `quarantine` 汇总，若 Ticket 仍是活动状态则转 `BLOCKED`；若已经是 `CANCELLED` 等终态则保持终态，但 quarantine 记录继续存在。
   - 追加事件 `execution.quarantined`，携带最后一次观察结果。
   - 不释放隔离、不释放槽位；同项目新的写执行会被该租约阻止。
6. **写入失败**
   - 任一步持久化失败立即停止后续释放动作，保留上一份可读状态，best-effort 追加 `execution.stop-failed`。
   - 由 Recovery 在下次启动时重新收敛；不得在失败路径上继续清理。

### 3.3 执行控制面状态机

```mermaid
stateDiagram-v2
    [*] --> none: 执行中
    none --> stop_pending: 撤销授权 + 发出停止请求
    stop_pending --> stop_confirmed: Runtime 返回 stopped/absent
    stop_pending --> quarantined: timeout / failed / unsupported
    quarantined --> stop_pending: retryStop
    quarantined --> stop_confirmed: 人工确认已停止 / 后续观察确认
    stop_confirmed --> [*]: 释放隔离与槽位
```

`stop_pending` 与 `quarantined` 不改变 Ticket 主状态；界面从控制面字段派生展示。释放动作只允许从 `stop_confirmed` 进入，唯一例外是带理由、带操作者、写入审计事件的 `forceRelease`。

### 3.4 调用方矩阵

| 调用方 | 台账终态写入 | 是否等待停止 | 未确认时 |
|---|---|---|---|
| Cancel | Ticket `CANCELLED`、Assignment `ENDED` 立即写 | 否，异步停止 | 进入 quarantine；Ticket 保持 `CANCELLED`，槽位与隔离保留 |
| Pause | Ticket `PAUSED`、Assignment `ENDED` 立即写 | 否，异步停止 | 同上，Ticket 保持 `PAUSED` |
| Timeout | Assignment `ENDED`、Session `TIMED_OUT`、Ticket `BLOCKED` 立即写 | 否，异步停止 | 同上，阻止同项目新写执行 |
| Dispatch Failure | Ticket 回退 `BLOCKED`，Assignment 收口 | 是，受停止超时约束 | Ticket `BLOCKED`，隔离保留 |
| Report（ready/blocked/failed） | Session/Assignment 终态立即写 | 否，异步停止 | 报告仍入库；隔离保留，Ticket 可进入 REVIEW/BLOCKED，槽位保留 |
| Retry | 不写新 Session、不覆盖所有权 | 是，必须先确认 | Retry 直接失败，Ticket 保持原状态并记录阻塞原因 |
| Recovery | 只写恢复诊断与 `BLOCKED` | 是，逐步收敛 | 未知即 quarantine，保留隔离 |

“异步停止”指接口返回后由 `StopCoordinator` 继续执行；进程内 Promise 不悬空，必须有超时、事件与最终状态落库。

## 4. Runtime 停止确认契约

### 4.1 端口定义

在 `runtime.ts` 扩展可选的停止观察能力；实现必须兼容只有 `cancel()` 的旧 Runtime。

```ts
type StopObservationState = 'running' | 'stopping' | 'stopped' | 'absent' | 'unknown'

interface StopObservation {
  state: StopObservationState
  source: 'session-controller' | 'agents' | 'cancel-ack'
  status?: string
  epoch: string
  at: string
}

type StopOutcome =
  | { kind: 'confirmed'; observation: StopObservation }
  | { kind: 'timeout'; observation?: StopObservation }
  | { kind: 'failed'; error: string; observation?: StopObservation }
  | { kind: 'unsupported'; reason: string }

interface SessionControllerPort {
  // 现有方法保持不变
  inspect?(sessionId: string): Promise<{ state: StopObservationState; status?: string; epoch?: string }>
  // cancel 的返回值允许携带显式停止确认；旧实现返回 undefined 仍兼容
  cancel(request: Record<string, unknown>): Promise<unknown | { stopped: true; at?: string }>
}
```

`Runtime.stop(sessionId, options)` 的职责：

1. 记录当前 `hostEpoch`。
2. 发起 `sessionController.cancel({ sessionId })`，但不无限等待；Promise 的 resolve/reject 只作为一种证据来源。
3. 在 `timeoutMs` 内按 `pollMs` 轮询观察：
   - 优先 `sessionController.inspect(sessionId)`；
   - 其次 `agents.get(sessionId)` 的 `AgentHandle.status`；
   - 两者都没有时返回 `unsupported`。
4. 轮询期间任一观察为 `stopped` 或“可判定的 `absent`”即返回 `confirmed`。
5. 超时返回 `timeout`；观察调用抛错返回 `failed`；不向调用方抛异常，强制调用方处理四类结果。

默认值：`timeoutMs = 15_000`、`pollMs = 250`。超时值进入 Host 配置，测试可注入更小值。

### 4.2 观察值映射

`AgentHandle.status` 是可选字符串，不允许把未知字符串当成已停止。适配层只认以下白名单：

| 观察 | 判定 | 前提 |
|---|---|---|
| `inspect` 返回 `stopped` | 已停止 | 无 |
| `inspect` 返回 `absent` 且 epoch 为当前 Host | 已停止 | 无 |
| `inspect` 返回 `absent` 且 epoch 为旧 Host | 未知 | 除非平台声明 Session 随 Host 进程结束 |
| `agents.get()` 返回 `undefined`，Session 属于当前 epoch | 已停止 | 该 Host 的 Agent 注册表是权威 |
| `agents.get()` 返回 `undefined`，Session 属于旧 epoch | 未知 | 默认 fail-closed |
| `status` 为 `running`、`waiting`、`starting` | 未停止 | 无 |
| `status` 为 `idle`、`ended`、`stopped`、`failed`、`cancelled` | 已停止 | 必须先完成授权撤销；`idle` 只表示当前回合空闲，不等于进程消失 |
| 其他字符串或非字符串 | 未知 | 不得猜测 |
| `cancel()` resolve 且返回值含 `stopped: true` | 已停止 | 显式确认 |
| `cancel()` resolve 但无显式确认 | 不作为确认 | 继续观察 |
| `cancel()` reject | 失败证据 | 若同时观察为已停止，以已停止为准 |

`idle` 被接受为“已停止”的依据是授权已经撤销：该 Agent 即使还活着，也无法再通过 report、deliverable、Git 或 Ticket 工具产生写入。它仍可能持有已启动的 shell 子进程；这一残余风险由隔离工作区与 quarantine 保留策略兜底，见 §4.4。

### 4.3 跨重启语义

- 每次 Host 启动生成新的 `hostEpoch`，并在派发时写入 `SessionRecord.hostEpoch`。
- 同一 epoch 内，Agent 注册表缺失即视为停止：当前 Host 没有该 Agent，无法再执行工具调用。
- 跨 epoch 时，`absent` 默认视为未知，因为无法证明旧 Host 进程或旧 Agent 已经退出。
- 若平台明确声明“Agent Session 与 Host 进程同生命周期”，Host 配置可开启 `sessionsProcessScoped = true`，此时旧 epoch 的 `absent` 可判为已停止。该配置默认关闭。
- 没有 `inspect`、没有 `agents`、或 `inspect` 持续返回 `unknown` 时，一律 `unsupported`/`timeout`，进入 quarantine，不做乐观释放。

### 4.4 停止确认证明什么、不证明什么

证明：

- 当前 Runtime 不再持有该 Session 的活动 Agent；
- 该 Session 的写入授权已经撤销，后续 report、deliverable、Git、Ticket 操作会被 `assertLiveAuthority()` 拒绝；
- 隔离工作树/副本可以被安全回收。

不证明：

- 不存在 Host 之外启动的孤儿操作系统进程；
- 不存在 Agent 在授权撤销前已经发出的、尚未完成的 shell 命令。

因此：

- 写执行始终在独立 worktree/目录副本中运行，不直接写项目根；
- quarantine 期间保留隔离目录，不做清理，便于人工检查；
- 若发现孤儿进程，由人工在处理 quarantine 时终止，Host 不伪造“已清理”。

## 5. 取消立即返回与隔离延后释放

### 5.1 取舍

现有产品行为要求取消快速返回，`cancel.test.ts` 已锁定“会话中止挂住时仍然立即返回 CANCELLED”。本设计保留这一行为，但把“逻辑取消”和“物理清理”拆开：

1. `cancelTicket()` 先持久化 Ticket `CANCELLED`、Assignment `ENDED`、Session `stop-pending`，撤销授权，然后触发异步停止并立即返回。
2. 隔离租约保持 `leased`，`stop.state = 'stop-pending'`；工作树、端口锁与租约目录都不删除。
3. 停止确认后，后台释放隔离并写 `stop-confirmed`；未确认则写 `quarantined`，在 Run Center 与 Ticket 详情中显示“待清理”。
4. 同项目的新的写执行在 `stop-pending`/`quarantined` 租约存在时被拒绝，直到确认释放或人工强制释放。

这样同时满足：

- 用户点击取消后接口快速返回；
- Agent 未停止前隔离不会消失；
- 待清理项对用户可见，而不是静默泄漏。

### 5.2 对现有测试的影响

- `cancel.test.ts` 的“立即返回”断言保留。
- 该测试中 Assignment 仍为 `ENDED`、Ticket 仍为 `CANCELLED`，但新增断言：隔离没有被释放，`stop.state` 为 `stop-pending`（注入 fake Isolation 后观察）。
- 新增“停止确认后隔离才释放”“停止挂起时进入 quarantine”“重复取消幂等”用例。
- `queue.test.ts` 的超时用例保留“结束记录、阻塞 Ticket、取消 Session、队列补位”，新增“隔离保留到确认”断言；队列补位只能使用剩余槽位，不能因为旧 Slot 被 quarantine 占用而超发。

## 6. 隔离预留（#104）

### 6.1 进程内原子预留

`ExecutionIsolationManager` 增加按规范化 `projectRoot` 分键的异步互斥：

```ts
private readonly projectLocks = new Map<string, Promise<void>>()

private async withProjectLock<T>(projectRoot: string, action: () => Promise<T>): Promise<T>
```

`acquire()` 的“扫描冲突 → 检查同 ID 租约 → 创建租约目录 → 写 lease.json → 落库”整体进入临界区。临界区只覆盖创建阶段，不覆盖 Agent 执行阶段；不同项目使用不同键，不互相串行。锁在 `finally` 中释放，进程崩溃时随内存消失，不会形成永久死锁。

### 6.2 是否需要持久化预留

不新增独立 reservation 表。`IsolationRecord` 本身就是持久化预留：

- `status = 'leased'` 表示项目写执行占用；
- `stop.state = 'stop-pending' | 'quarantined'` 表示占用仍未解除；
- `releasedAt`、`releaseReason` 保留释放证据；
- 启动恢复通过扫描隔离记录与租约目录重建状态。

独立 reservation 表会与隔离记录产生双写和漂移，收益不足。跨进程场景本轮不支持；若未来需要多 Host，再在同一临界区外层增加文件锁（`leases/.project.lock`），不改变上层语义。

### 6.3 崩溃恢复与孤儿目录

- 启动时扫描每个项目 bucket 的 `leases/*`：
  - 有记录且 `status = 'leased'`：按 §7 的 Recovery 规则处理，不直接删除；
  - 有记录但已 `released`/`failed`：核对持久化报告与数据路径，只移除明确归属的空目录；保留失败留存、产出、工作树及未知内容；
  - 无本 Store 记录的目录：可能属于其他 Host/配置或正在创建，保留待核验，不将未知视为可删除。
- 删除前校验路径仍在隔离根内，复用 `assertPathWithin()`。
- 孤儿清理可重复执行，结果一致。

### 6.4 读/写兼容矩阵

| 已有租约 \ 新请求 | read | write | test | 已 quarantine 的写租约 |
|---|---|---|---|---|
| 无租约 | 允许 | 允许 | 允许 | — |
| read | 允许 | 允许 | 允许 | — |
| write | 允许 | 拒绝 | 拒绝 | 拒绝新的 write/test |
| test | 允许 | 拒绝 | 拒绝 | 拒绝新的 write/test |
| stop-pending/quarantined | 允许 read | 拒绝 | 拒绝 | 拒绝 |

说明：

- write/test 执行在独立 worktree 或目录副本中进行，不直接写项目根；read 使用 `shared-readonly`，因此 read 与 write/test 可以共存。
- write 与 test 之间互斥，避免同一仓库的 Git 元数据与测试端口冲突。
- quarantine 表示停止未确认，宁可拒绝新的写执行，也不与未知状态的旧 Agent 并行。

矩阵必须由测试固定；任何调整先改本表与测试，再改实现。

## 7. Worker 槽位预留（#106）

### 7.1 槽位判定

槽位不再由调用方各自读计数，而是由 `WorkerSlotManager` 统一判定。占用条件：

```text
(assignment.status ∈ {DISPATCHING, RUNNING}
  且 ticket.status ∈ {ASSIGNED, IN_PROGRESS, REVIEW})
或 assignment.stop.state ∈ {stop-pending, quarantined}
```

第二条保证：即使 Ticket 已经 `CANCELLED` 或 Assignment 已经 `ENDED`，只要停止未确认，槽位仍被占用，队列不会补位到超发。

### 7.2 预留与归还

- `reserve(ticketId, entrypoint)`：在全局互斥内重新计算占用数，未达上限则返回预留令牌；达到上限返回 `WORKER_CAPACITY_EXHAUSTED`，调用方写 `queuedAt` 与 `ticket.queued` 事件。
- 预留临界区覆盖“容量检查 → Assignment `DISPATCHING` 落库”。Assignment 落库后释放互斥，继续创建 Session 与投递；这样槽位在持久化层可见，进程崩溃后可由台账恢复。
- 所有入口必须经过 `reserve()`：`startTicket()`、`dispatchReview()`、`retryTicket()`、`drainWorkerQueue()`、自动派发与审批恢复。
- `release(assignmentId)`：仅当 `stop.state = 'stop-confirmed'` 或 Assignment 从未创建 Runtime Session 时归还；重复调用幂等。
- `quarantine` 不归还槽位；人工 `forceRelease` 才归还，并记录操作者与理由。
- `drainWorkerQueue()` 增加单飞 Promise，避免两个 drain 同时挑中同一 Ticket；即使并发，`reserve()` 仍会再次校验。

### 7.3 重启恢复

- 槽位是台账派生值，不持久化计数。
- Host 重启后，`DISPATCHING/RUNNING` 与 `stop-pending/quarantined` 的 Assignment 继续占位；已确认结束的 Assignment 不占位。
- Recovery 完成前不得 drain 队列，避免把“尚未核验停止”的旧执行当成已释放。
- 槽位释放顺序固定：先确认停止，再释放隔离，最后释放槽位；任一步失败都保持占位。

## 8. 失败关闭规则（#105）

### 8.1 Retry 前置条件

`Dispatcher.relaunch()` 执行前必须满足：

1. 旧 Assignment 没有 `DISPATCHING`/`RUNNING` 的活动 Session；
2. 旧 Assignment 的 `stop.state` 为 `stop-confirmed`，或旧 Assignment 从未创建 Runtime Session；
3. 旧 Assignment 没有 `leased`、`stop-pending`、`quarantined` 的隔离租约；`leased` 且 `stop.state = 'stop-confirmed'` 表示“已确认停止但释放失败”，同样不得 Retry，必须先完成释放。
4. Ticket 仍由该 Assignment 持有，且没有其他 Assignment 接管。

任一条不满足：

- 不创建新 Session；
- 不覆盖 Assignment/Ticket 所有权；
- 不修改旧执行终态；
- 写 Ticket `BLOCKED`，`blockedReason` 包含 `RETRY_STOP_UNCONFIRMED` 与最后一次观察；
- 追加 `execution.retry-blocked` 事件；
- 允许调用 `retryStop` 清理旧执行后再次 Retry。

### 8.2 旧执行停止流程

`relaunch()` 先调用 `StopCoordinator.stop({ requestedBy: 'retry' })`，等待结果：

- `confirmed`：继续创建新 Session；
- `timeout`/`failed`/`unsupported`：直接失败关闭，不进入新 Session 创建；
- 旧隔离释放失败：同样失败关闭，不吞异常；
- 同一 Assignment 重复 Retry：第一次进入 stop-pending 后，第二次返回同一停止结果，不重复创建 Session。

### 8.3 迟到写入

授权撤销后：

- `report()`、`addDeliverable()`、`git()`、`controlTicket()` 通过 `assertLiveAuthority()` 统一拒绝；
- Git 执行根不得回退到 `ticket.projectRoot`：若存在隔离记录但租约不在活动状态，直接拒绝，而不是使用项目根；
- 迟到写入返回稳定错误码 `SESSION_AUTHORITY_REVOKED`，并追加 `authority.revoked-write` 事件。

## 9. 错误码与事件

### 9.1 错误码

错误对象增加稳定 `code` 字段；人类可读消息保持中文，测试与界面按 `code` 判断。

| 错误码 | 触发场景 | 调用方行为 |
|---|---|---|
| `EXECUTION_STOP_UNCONFIRMED` | Runtime 超时、失败或 unsupported | 进入 quarantine，保留隔离与槽位 |
| `EXECUTION_QUARANTINED` | 操作命中已有 quarantine | 返回可诊断结果，不重复释放 |
| `RETRY_STOP_UNCONFIRMED` | Retry 前旧执行未确认停止 | 不创建新 Session，Ticket `BLOCKED` |
| `ISOLATION_WRITE_CONFLICT` | 同项目存在活动或 quarantine 写租约 | 拒绝 acquire，排队或报错 |
| `ISOLATION_RESERVATION_FAILED` | 预留持久化或目录创建失败 | 派发失败关闭，不创建 Session |
| `WORKER_CAPACITY_EXHAUSTED` | 槽位已满 | 写 `queuedAt`，排队 |
| `WORKER_SLOT_HELD_BY_QUARANTINE` | 槽位被未确认停止占用 | 排队并提示待清理 |
| `RECOVERY_RUNTIME_UNKNOWN` | 恢复时 Runtime 状态未知 | 保留隔离，进入人工恢复队列 |
| `STOP_UNSUPPORTED` | Runtime 没有可用的停止观察能力 | 进入 quarantine，不乐观释放 |
| `FORCE_RELEASE_REQUIRES_CONFIRMATION` | 强制释放缺少确认或理由 | 拒绝操作 |
| `SESSION_AUTHORITY_REVOKED` | 迟到 Session 尝试写入 | 拒绝，记录审计 |

### 9.2 事件

| 事件 | 级别 | 内容 |
|---|---|---|
| `execution.stop-requested` | info | Assignment、Session、隔离 ID、原因、请求者 |
| `execution.stop-confirmed` | info | 观察来源、状态、耗时 |
| `execution.stop-failed` | error | 失败原因、最后一次观察 |
| `execution.quarantined` | error | 隔离 ID、保留原因、待人工动作 |
| `execution.quarantine-retried` | info | 再次停止的结果 |
| `execution.quarantine-released` | info | 人工强制释放的操作者、理由、确认方式 |
| `execution.retry-blocked` | warning | 被阻塞的 Retry、旧 Assignment、观察结果 |
| `isolation.reserved` | info | 项目、隔离 ID、意图、入口 |
| `isolation.reservation-rejected` | warning | 冲突租约、请求入口 |
| `isolation.orphan-cleaned` | warning | 被清理的无记录目录 |
| `worker.slot-reserved` | info | Assignment、入口、当前占用 |
| `worker.slot-released` | info | Assignment、释放原因 |
| `worker.slot-held` | warning | quarantine 占用槽位 |
| `recovery.runtime-unknown` | error | 旧 Session、保留隔离、人工恢复提示 |
| `authority.revoked-write` | warning | 迟到写入被拒绝的 Session 与操作类型 |

### 9.3 Run Center 投影

- 新增诊断：`STOP_PENDING`（warning）、`QUARANTINED`（error）、`RUNTIME_UNKNOWN`（error）、`CAPACITY_HELD_BY_QUARANTINE`（warning）。
- 新增动作：`retry-stop`、`force-release`。`force-release` 必须带理由并要求二次确认，记录操作者；默认只对人工主控开放。
- Ticket 详情展示隔离路径、最后观察、保留时长与下一步动作；不得把 `CANCELLED` 显示成“资源已释放”。

## 10. 数据模型与迁移

### 10.1 Schema 变更

| 类型 | 变更 | 兼容性 |
|---|---|---|
| `assignmentSchema` | 增加可选 `stop` | 旧记录缺省视为无停止控制状态 |
| `sessionSchema` | 增加可选 `stop`、`hostEpoch` | 旧记录缺省；恢复时按旧 epoch 处理 |
| `isolationSchema` | 增加可选 `stop` | `status` 枚举不变 |
| `ticketSchema` | 增加可选 `quarantine` | 旧记录缺省 |
| Host 配置 | 增加 `executionSafety.stopTimeoutMs`、`pollMs`、`sessionsProcessScoped` | 全部有默认值 |

不新增 `TicketStatus`、`AssignmentStatus`、`SessionStatus`、`IsolationStatus` 枚举值。展示态由控制字段派生，避免旧代码解析失败。

### 10.2 迁移步骤

1. 先合并 schema 可选字段与默认配置；旧代码不读取新字段，行为不变。
2. 合并 StopCoordinator 与 Runtime 契约；新代码开始写 `stop` 字段。
3. 第一次启用 Recovery 核验时，对存量 `leased` 租约逐条执行一次停止观察：
   - 能确认停止：释放；
   - 无法确认：进入 quarantine，并在 Run Center 可见；
   - 没有对应 Session 记录或无法证明 Session 从未创建 Runtime 时，按无法确认处理，进入 quarantine，不做乐观释放。
4. 存量 `DISPATCHING/RUNNING` Assignment 由 Recovery 统一收口；不批量改写历史终态。
5. 迁移不做破坏性字段删除；不重命名既有 ID；不修改已有事件。

### 10.3 回滚兼容

- 因为所有新状态都是可选控制字段，回滚某一 PR 后旧代码会忽略它们。
- 隔离 `status` 仍为 `leased`，旧恢复逻辑能够识别并按其原有规则处理，不会出现永久无法释放的租约。
- 回滚顺序与实施顺序相反；每次回滚后跑一次启动恢复，确认没有遗留 quarantine 租约。若存在，先人工确认停止再释放。

## 11. 实施顺序、验收点与回滚边界

固定顺序：**#102 → #103 → #104/#106 → #105**。每一步独立分支、独立 PR、独立验证；前一步合并后再开下一步分支。

### 步骤 1：#102 统一停止协议

**范围**：`runtime.ts` 停止观察契约；新增 `StopCoordinator`；接入 Cancel、Pause、Timeout、Dispatch Failure、Report；可选控制字段与事件。

**验收点**：

- Cancel 在 Runtime 取消挂起时仍立即返回，Ticket `CANCELLED`、Assignment `ENDED`。
- 停止确认前隔离不释放；确认后才释放。
- Runtime 超时/失败/unsupported 时进入 quarantine，Ticket 可见待清理项。
- 迟到 report、deliverable、Git、Ticket 操作被拒绝。
- 重复 Cancel/Stop 幂等。
- 故障注入覆盖：取消挂起、取消抛错、观察 unknown、持久化中途失败。

**回滚边界**：回滚该 PR 即恢复旧取消路径；新增字段被旧代码忽略，不需要数据迁移。回滚后必须人工检查 `stop-pending` 租约并按旧恢复流程释放。

### 步骤 2：#103 Recovery 核验

**范围**：`recovery.ts`、`initialize()`、`isolation.reconcile()`；Recovery 对每个 stale Session/租约调用 StopCoordinator；未知即 quarantine；孤儿目录清理。

**验收点**：

- Session 逻辑终态不再直接等价为 Agent 已停止。
- Runtime 状态未知时保留隔离并写 `recovery.runtime-unknown`。
- 确认停止后才释放旧租约。
- Recovery 中途失败后再次启动能收敛；重复执行不重复告警。
- 迟到 Agent 事件被拒绝。
- Run Center 能解释隔离为何被保留以及如何解除。

**回滚边界**：回滚该 PR 恢复旧的 Session 集合重建逻辑；保留的 `leased` 租约可由旧恢复流程处理。回滚期间不得自动 force-release。

### 步骤 3：#104 原子隔离预留

**范围**：`ExecutionIsolationManager` 按项目互斥；孤儿目录扫描；兼容矩阵测试。

**验收点**：

- 两个并发 `acquire()` 请求同一项目写隔离，最多一个成功。
- 不同项目的 acquire 不被不必要串行化。
- read/read、read/write、write/write、quarantine 组合与 §6.4 矩阵一致。
- 预留失败或进程异常退出后，恢复机制不遗留永久死锁。
- 并发测试覆盖不同 Assignment、不同 Ticket 指向同一 projectRoot。

**回滚边界**：回滚该 PR 恢复旧的检查-创建流程；无新增持久化结构，无需迁移。

### 步骤 4：#106 Worker 槽位原子预留

**范围**：`WorkerSlotManager`、`countActiveWorkers()`、`startTicket()`、`dispatchReview()`、`retryTicket()`、`drainWorkerQueue()`；槽位占用与归还；队列单飞。

**验收点**：

- 并发触发多个 `startTicket()`，活动 Worker 数始终不超过 `maxConcurrentWorkers`。
- 所有派发入口共用预留入口。
- 派发失败、取消、超时后，只有停止确认才归还槽位；quarantine 继续占位。
- Host 重启后槽位状态可从台账恢复。
- 并发压力与故障注入测试通过。

**回滚边界**：回滚该 PR 恢复旧的计数检查；台账字段不变，无需迁移。回滚后接受旧的并发超发风险，仅作为紧急手段。

### 步骤 5：#105 Retry 失败关闭

**范围**：`Dispatcher.relaunch()`；旧执行停止、隔离释放、所有权校验；幂等与竞争测试。

**验收点**：

- `releaseForAssignment` 失败时不创建新 Session。
- Runtime stop 未确认时不启动下一次执行。
- Retry 准备失败时 Assignment/Ticket 状态保持一致且可恢复。
- 同一 Assignment 重复 Retry 幂等。
- 覆盖旧 Agent 迟到写入与新 Session 启动之间的竞争。

**回滚边界**：回滚该 PR 恢复旧 Retry 路径；停止控制字段被忽略。回滚后 Retry 暂时接受“未确认停止”的旧风险，需人工避免对 quarantine 中的 Ticket 重试。

## 12. 并发与故障注入测试计划

### 12.1 单元测试

| 模块 | 用例 |
|---|---|
| `runtime.test.ts` | 观察值映射、显式 cancel ack、跨 epoch absent、unsupported、超时、cancel 抛错但观察确认 |
| 新增 `stop.test.ts` | 协议步骤顺序、授权先撤销、确认后释放、quarantine、幂等、持久化失败 fail-closed |
| `recovery.test.ts` | stale Session + Runtime running/unknown、重复恢复、孤儿目录、旧 epoch 语义 |
| `isolation.test.ts` | 并发 acquire、不同项目并行、兼容矩阵、release guard、孤儿扫描 |
| 新增 `slots.test.ts` | 并发 start/review/retry/drain、槽位归还、quarantine 占位、重启恢复计数 |
| `dispatchFailure.test.ts` | Retry 前停止失败、释放失败、所有权变化、重复 Retry |
| `cancel.test.ts` | 立即返回、隔离延后释放、重复取消、迟到写入 |
| `queue.test.ts` | 超时停止、槽位保持、队列不超发 |

### 12.2 并发用例

- `Promise.all` 同时 acquire 同一项目写隔离 → 恰好一个成功，另一个收到 `ISOLATION_WRITE_CONFLICT`。
- `Promise.all` 同时启动 `maxConcurrentWorkers + 2` 个 Ticket → 活动 Worker 数不超过上限，其余排队。
- 手动启动与 drain 同时发生 → 不重复占用同一 Ticket。
- Retry 与旧 Session 迟到 report 同时发生 → report 被拒绝，Retry 只在停止确认后继续。
- Cancel 与 Report 同时发生 → 先持久化的一方决定终态，另一方幂等返回，不产生双终态。

### 12.3 故障注入

| 注入点 | 期望 |
|---|---|
| `sessionController.cancel` 永不 resolve | 超时 → quarantine，槽位与隔离保留 |
| `sessionController.cancel` reject | failed → quarantine；若观察已确认则 confirmed |
| `inspect` 抛错 | failed → quarantine，事件包含错误摘要 |
| `agents.get` 返回未知 status | unknown → quarantine |
| 旧 epoch 且 `absent` | unknown → quarantine；开启 `sessionsProcessScoped` 后才 confirmed |
| 停止请求后 `updateSession` 失败 | 不释放隔离，保留可读状态，事件 `execution.stop-failed` |
| 确认停止后 `release` 失败 | 隔离标 `failed`，槽位不归还，事件保留 |
| acquire 创建目录后落库失败 | 清理目录；若清理失败，启动时孤儿扫描处理 |
| 两个 acquire 并发交错 | 只有一个通过；失败方不留下记录 |
| 两个 drain 并发 | 单飞；无重复派发 |
| 进程在 stop-pending 中崩溃 | 下次启动重新停止；确认则释放，未知则继续 quarantine |
| 人工强制释放缺少确认 | 拒绝并记录 `FORCE_RELEASE_REQUIRES_CONFIRMATION` |

### 12.4 验收命令

```bash
cd code
pnpm verify
```

每一步合并前必须绿；涉及真实 Runtime 行为的场景在 test Profile 做一次手工验证，记录证据但不把在线结果写成自动化通过。

## 13. 待平台确认

以下问题不阻塞设计定稿，但决定停止确认能否从 quarantine 降级为自动释放：

1. DSH `sessionController` 是否提供 `inspect(sessionId)` 或等价的停止状态查询。
2. `AgentHandle.status` 的稳定取值集合，以及 `idle` 是否保证不再执行工具调用。
3. Agent Session 是否与插件 Host 进程同生命周期；这决定旧 epoch 的 `absent` 能否判为已停止。
4. `cancel()` 是否能返回显式停止确认；若不能，只能依赖观察。
5. 是否需要多 Host 并发写同一项目；本轮按单 Host 设计，若需要则补文件锁。
6. `force-release` 的授权主体与 UI 二次确认文案。

在这些问题确认前，默认行为是 fail-closed：无法确认即 quarantine，不自动释放。

## 14. 核心决策摘要

| 编号 | 决策 | 理由 |
|---|---|---|
| D1 | 逻辑终态与物理停止分离，隔离/槽位保留到停止确认 | 解决 #102/#103 的核心风险，同时保持取消快速返回 |
| D2 | Cancel/Pause/Timeout/Report 采用“先落终态与 stop-pending，再异步停止” | 保留现有产品体验，待清理项可见 |
| D3 | 停止确认以 inspect/Agent 状态白名单为准，cancel resolve 单独不算确认 | 避免把“调用返回”误当成“Agent 已停止” |
| D4 | 跨 Host epoch 的 absent 默认未知，未知即 quarantine | 无法证明旧 Agent 已退出时不乐观释放 |
| D5 | `stop-pending`/`quarantined` 用可选控制字段表达，不新增持久化枚举值 | 旧代码可忽略，回滚无需数据迁移 |
| D6 | 隔离预留用进程内按项目互斥，`IsolationRecord` 即持久化预留 | 单 Host 足够，避免双表漂移；跨进程留扩展点 |
| D7 | 读/读、读/写允许，写/写与写/test 互斥，quarantine 阻止新写 | 写执行在独立工作区，读不产生写；quarantine 宁可拒绝 |
| D8 | Worker 槽位由台账派生，quarantine 继续占位，所有入口共用预留 | 解决 #106，并保证停止未确认时队列不超发 |
| D9 | Retry 必须等待旧执行停止确认，否则失败关闭 | 解决 #105，避免新旧执行并行 |
| D10 | 每一步独立 PR，按 #102 → #103 → #104/#106 → #105 顺序合并 | 依赖关系清晰，任一步可独立回滚 |
