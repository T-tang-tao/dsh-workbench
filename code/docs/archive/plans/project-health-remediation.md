---
title: dsh-workbench 体检问题修复计划
type: remediation-plan
created: 2026-11-05
updated: 2026-11-05
status: proposed
---

# dsh-workbench 体检问题修复计划

## 1. 范围与当前基线

本计划覆盖上一轮体检确认的 SuperAgent 授权、并发与取消风险，EffectQueue 重启恢复，以及文档与资产偏差。此文件只规划，不代表问题已修复。

计划基线 HEAD 为 `c1b2e45`。制定计划时工作树已有未提交改动，涉及根 `AGENTS.md`、文档地图、SuperAgent/Workbench 规格、`code/package.json`、需求与产品资产等。执行前必须分别审阅 staged 和 unstaged diff；把这些改动当作现存输入，不回退、不覆盖、不代替用户提交。

当前复核基线：

- `product-docs`：15 份产品文档均为 `draft`；PD6 有 3 条来源需求警告：`DEV_WORKBENCH-PM-004`、`DEV_WORKBENCH-PM-005`、`DEV_WORKBENCH-SA-001`。不手改台账机器字段、不擅自推进需求状态。
- `audit`：`PASS`，errors、warnings、notes 均为空。
- `node tools/check-docs.mjs`：当前失败，报告 `code/docs` 2,913/2,400 行、`workspace/docs` 6,184/5,400 行、`code/docs/modules/superagent.md` 910/820 行超预算，并发现禁止目录 `code/docs/superpowers/plans/`。这些是当前未提交状态的基线问题，须先处理；不得为满足预算删掉有效规则。
- 代码验证受环境权限阻塞：此前 `pnpm verify` 写入 `.typert-protocol/src/index.d.ts` 遇到 EPERM，独立 `pnpm test` 在 esbuild 子进程 `spawn EPERM` 失败。未修 ACL，也未获得当前源码测试结论。

## 2. 执行顺序

### 阶段 0：保护现有工作并建立基线

1. 记录当前 HEAD、`git status --short --branch`、staged 与 unstaged diff；不清理、不重置、不提交。
2. 重跑相关静态检查，确认哪些待办已被现有改动解决，避免对已编辑的文档或资产重复写入。
3. 对环境权限问题单独开阻塞项；只有获批后才修 ACL，否则换用能读写工作区并启动子进程的验证环境。

### 阶段 1：恢复文档门禁，先明确行为契约

1. 按根 `AGENTS.md` 先处理文档预算和归档位置：归档历史或重复内容，保留规则；移出 `code/docs/superpowers/plans/`，让计划文件只存放在 `code/docs/archive/plans/`。本计划与归档索引不计入活文档总预算。
2. SuperAgent 改码前，先在 `code/docs/modules/superagent.md` 写清三个契约：受控 Git 写操作按当前项目策略版本校验 Mandate；派发必须原子占用 Worker 槽并认领 Ticket；取消是终态且清除 `queuedAt` 与 `activeAssignmentId`。该文件当前超单文件预算，需先归档历史材料，再补充当前规则。
3. 对 Workbench 规格，以当前实现与测试为依据确认目标导航后再消除矛盾：当前 `code/docs/modules/workbench.md:544-564` 写两视图，`:755-801` 仍写六入口/三视图；`workspace/docs/功能模块/工作驾驶舱/产品文档.md:92-99` 仍描述范围控件与旧区块。先由维护者确认两视图为当前目标，再保留一份现行定义、把过时材料标成历史或归档，最后按 12 章模板同步产品文档并更新其版本、日期和变更记录。
4. 处理 PD6 时先核对三个来源需求的当前正文与状态，并按需求写作/工作台流程决定产品文档来源；需求保持 `draft`，状态只能由人推进，不手改 `requirements.yaml` 的机器字段。

### 阶段 2：修复旧策略 Mandate 仍可授权（P1）

1. 在 `authorizeGit` 的最终执行边界读取当前 Ticket/项目策略版本，拒绝已撤销、过期、scope 不匹配或 `policyVersion` 过期的 Mandate；不能只依赖派发时的 `revalidate`。
2. 策略版本变更应使旧 Mandate 立即不可用；若选择主动撤销，也保留执行前版本比较作为最后一道保护。push/merge 被拒绝时不得消耗或绕过重新审批。
3. 增加测试覆盖：有效版本的 once/session/ticket 授权、策略 bump 后仍运行 Worker 的 push/merge、重新审批后成功、过期或 scope 错误时不执行 Git 写操作。

### 阶段 3：串行化 Worker 槽位与队列认领（P1）

1. 为 `startTicket` 与 `drainWorkerQueue` 共用一个 Host 级原子认领机制（锁/事务或等价 CAS），在任何可交错的异步步骤前预留槽位并认领 Ticket；实现选择以当前 Store 能提供的原子语义为准。
2. 同一认领同时校验 Ticket 仍可派发、队列顺序和 `maxConcurrentWorkers`；失败、取消或派发异常时释放 reservation，成功后由 `DISPATCHING` Assignment 接管占用。
3. 用可控延迟/barrier 的并发测试同时触发多个 `startTicket` 与 drain：活跃 Worker 永不超过上限，一个 Ticket 不会生成重复 Assignment，队列不会漏项或乱序。

### 阶段 4：让取消与派发形成终态互斥（P1）

1. 派发在 `revalidate` 后、创建 Assignment 前再次确认 Ticket 状态/版本，并以条件写入完成 `READY → ASSIGNED`；取消与派发共用认领锁或 CAS，取消成功后不得被后续写回覆盖。
2. `cancelTicket` 原子写入 Ticket `CANCELLED`、清空 `queuedAt` 和 `activeAssignmentId`、结束关联 Assignment 并记录取消事件；会话中止与队列 drain 仍按规格后台处理，不让调用方等待。
3. 增加取消发生在 revalidate 中、Assignment 创建前和 Worker 已启动时的竞态测试；终态不得回到 `ASSIGNED`/`IN_PROGRESS`，也不得遗留槽位或活动关联。

### 阶段 5：恢复中断的 EffectQueue 工作（P2）

1. 逐个检查 effect handler 的副作用与幂等键，明确可重试边界；不能承诺 exactly-once。
2. Host 启动恢复时处理遗留 `running`：可安全重放的转回带退避的 `pending`，不可安全重放的转成可见失败/待人工恢复状态；恢复必须在 `drain` 前持久完成。
3. 测试进程分别在执行前、外部副作用后但写 `done` 前退出，验证无永久搁置且重复投递可幂等处理；覆盖 attempts/backoff 和重启多次场景。

### 阶段 6：补齐资产与运行证据

1. 按阶段 1 确认结果修正文档漂移；不得覆盖当前未提交文档改动。产品文档 15 份保持 draft，PD6 来源问题按维护者确认结果处理；`product-docs` errors 为空且 `audit` 继续 PASS。
2. 清理由仓库忽略的 `workspace/testcases/gateway/api/__pycache__/test_gateway.cpython-312-pytest-9.1.1.pyc` 缓存，仅在实施时再次确认目标是生成缓存；不触碰其它文件。
3. 权限问题解决后在 `code/` 跑 `pnpm verify`（包括新增的 `check-docs.mjs`），再执行 `pnpm pack:plugin` 和 `node tools/check-package.mjs`，核对 SHA256；按仓库规则安装到 test Profile（端口 3094），执行真实 UI/Agent E2E 并记录本次构建证据。旧报告不能替代本次验证。

## 3. 完成标准

- 策略版本过期的 Mandate 在受控 Git 写入边界被拒绝；有效 Mandate 行为不回退。
- 并发派发不超 `maxConcurrentWorkers`、同一 Ticket 不重复派发；取消后 Ticket 保持终态且元数据和槽位完整。
- 重启后不再有永久 `running` effect；重试行为由幂等策略与测试证明。
- Workbench 规格、驾驶舱产品文档和当前实现对齐；产品文档结构合规，需求状态未被自动推进。
- `check-docs.mjs`、`pnpm verify`、`product-docs`、`audit` 通过；打包 SHA256 一致，test Profile E2E 有当前构建报告。
- 实施完成时在 `code/docs/archive/README.md` 更新吸收提交；本计划阶段不创建提交。
