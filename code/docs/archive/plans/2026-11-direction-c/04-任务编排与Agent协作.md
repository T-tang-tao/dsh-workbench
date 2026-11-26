---
title: 方向 C 历史计划归档
type: archive-plan
status: archived
archived: 2026-11-22
---

# 04｜任务编排与 Agent 协作

> **文档状态：草案待审查**｜**基线分支：`dev`**｜**实现状态：待开始**
> 本状态只描述文档确认程度，不代表对应功能已实现。状态推进及分支/验收规则见本目录 `README.md`。

> **单文件推进约定（本文件可独立作为一轮对话的唯一需求输入）**
> 产品基线：采用方向 C——Work 与 Project 双中心。Work 是独立的工作主体；Project 是可选的项目上下文与正式资产空间；从全局入口或项目入口创建的都是同一种 Work。Work 可以不关联项目，也可以关联一个或多个项目。Agent、工具、测试引擎和人工都可以作为执行能力；Plan/Step 组织执行，Run 记录实际尝试，Artifact 保存成果，Decision 负责审批/验收。Agent 回复或 Run 成功不等于 Work 完成；草稿 Artifact 不自动成为正式 Project Asset。现有能力优先渐进复用，不以概念统一为由推倒重写。
> **本轮范围：** 本文件只处理主控职责、Plan/Step 编排、Capability 选择、Agent/工具协作、重试、并发与人工介入。
> 本轮只审查、完善或实施本文件负责的主题；无需把整个文档包或其他编号文件上传到当前对话。若发现跨域冲突，记录冲突和建议，不擅自扩大本轮范围。

## 1. 编排目标

编排层负责把 Work 转为可执行的 Plan/Step，并选择 Agent、工具或专业引擎执行。它负责流程推进和状态一致性，但不垄断专业业务规则，也不替代测试、Git 等执行系统。

## 2. 主控定位

主控（Orchestrator）是 Work 的协调者，不是所有工作的实际执行者。

职责：

- 理解用户目标，判断是否需要创建 Work。
- 识别范围、风险、缺失信息和相关 Project。
- 生成初始 Plan 和 Step。
- 选择具备能力且权限满足的 Capability。
- 管理依赖、队列、超时和重试。
- 汇总 Worker Report、Artifact 和 Eval。
- 在必要时请求 Decision。
- 根据执行证据推进 Step 和 Work 状态。

主控不得：

- 将自己的回复视为工作完成证据。
- 绕过权限服务直接执行写入/命令/外部副作用。
- 未经批准修改正式项目资产。
- 把未验证的 Agent 自述改成测试通过或交付完成。
- 将所有用户对话自动创建成 Ticket/Work。

主控会话可以按用户、项目或 Work 组织为 UI 会话，但会话不是 Work 主键，也不拥有 Work 生命周期。

## 3. 计划生成

Plan 可由模板初始化，也可由主控基于用户目标生成。生成时需要考虑：目标、验收标准、任务类型、关联项目、上下文、能力清单、权限、风险、依赖、交付物和用户自动化偏好。

计划至少包含：

- 目标与非目标；
- Step 顺序与依赖；
- 每步输入和来源；
- 所需能力与备选能力；
- 预期 Artifact；
- 可观测验收标准；
- 超时和重试策略；
- 权限声明；
- 人工审批点。

计划质量检查：无环依赖、所有必需 Step 可达、每个 Step 有明确目标、写操作有权限声明、需要验收的 Step 有验收条件、关键输入有来源。

计划批准策略：

- 低风险只读分析可按项目策略自动开始。
- 影响正式资产、修改代码、运行有副作用命令、访问敏感数据、推送/合并/部署必须按权限策略批准。
- 计划变更涉及范围、权限、成本或交付目标时，必须生成新 Plan 版本或明确修订记录。

## 4. Capability Registry

### 4.1 能力注册

能力注册信息至少包括名称、类型、用途、输入输出 Schema、适用任务、权限要求、支持项目范围、并发类别、版本、健康状态和所有者。

### 4.2 选择策略

选择 Capability 时按以下顺序过滤：

1. 能力可用、健康状态满足要求；
2. 输入输出契约匹配；
3. 所需权限已获得；
4. 允许访问关联项目和执行环境；
5. 满足任务能力要求；
6. 再按质量、成本、延迟和用户偏好排序。

不能只根据 Agent 名称或 prompt 描述选择能力。Capability 不匹配时应阻塞并说明原因，不得静默挑选权限更大的 Agent。

### 4.3 Agent / Skill / Tool 分工

- Agent：处理需要推理、理解、创造或综合判断的任务。
- Skill：提供可复用方法、模板、领域知识和操作规范。
- Tool：提供有明确输入输出和权限边界的动作。
- Professional Engine：测试、构建、代码分析等确定性执行系统。
- Human：承担产品决策、风险批准、专业评审和例外处理。

## 5. 执行生命周期

```mermaid
sequenceDiagram
  participant U as 用户
  participant O as 主控
  participant W as Work服务
  participant P as Plan引擎
  participant C as 能力注册中心
  participant X as Agent/工具/引擎
  participant V as 验收器
  U->>O: 提出目标
  O->>W: 创建/续接 Work
  O->>P: 生成 Plan
  P-->>U: 展示计划及风险
  U->>P: 批准/调整
  P->>C: 选择 Capability
  C-->>P: 能力、权限和健康校验
  P->>X: 创建 Assignment 并启动 Run
  X-->>P: Report / Artifact / 执行状态
  P->>V: 验证验收条件
  V-->>P: 通过/失败/待人工
  P-->>U: 更新 Step 与下一步
```

一次执行必须先创建 Assignment，再启动 Run。启动失败也要留下明确 Run/Assignment 结束原因或启动事件，避免“任务卡显示执行中但没有实际会话”。

## 6. 重试与恢复

- 重试必须创建新的 Run，保留旧 Run。
- 重试原因必须记录：瞬时故障、环境失败、Agent 输出不合格、上下文过期、用户修改计划等。
- 不可重试错误（权限拒绝、输入 Schema 错误、项目不可访问）不得自动无限重试。
- 超时后先确认执行器真实终止状态，再释放并发槽位。
- 系统重启后，无法确认执行状态的 Run 标记 `interrupted`，不得自动重放具有副作用的命令。
- 恢复必须重新校验 Policy、Mandate、项目权限和输入快照有效性。

## 7. 并行与依赖

Plan/Step 数据模型可表达并行，但并发执行是否开启由执行环境能力决定。

P1/P2 可以先采用单 Worker 串行，确保语义正确。开放并发前必须具备：

- 不同 Work 的执行目录隔离；
- 同项目多个写任务的冲突控制；
- Git worktree 或等效工作区隔离；
- 测试环境与端口/数据隔离；
- 文件写入锁和 revision/CAS；
- 队列公平性与取消处理；
- 并发资源上限和可观测指标。

同一项目可只读并行；写入同一代码分支或同一资产文件时必须有冲突防护。不得把“Worker 槽数配置从 1 改为 N”作为并行能力已经完成的依据。

## 8. 人工介入

以下场景必须支持转人工：

- 目标或验收标准存在实质歧义；
- 计划修改范围或高风险动作需要批准；
- 能力不足或项目上下文不可访问；
- Agent 多次无法满足验收要求；
- 测试结果冲突或存在不可忽略的风险；
- 正式资产需要产品/测试/安全负责人确认。

人工介入请求必须包含：问题、影响范围、已尝试事项、可选决策、推荐项、截止时间（可选）和拒绝/超时后果。

## 9. 执行报告与评估

Worker Report 是执行者对一次 Assignment 的汇报，不是权威验收结论。Report 至少包含：完成内容、产物引用、未完成项、错误、风险、建议下一步和执行证据。

Eval 应独立检查：

- 输入是否按要求处理；
- 目标是否满足；
- 产物是否存在且可读取；
- 验收条件是否可验证；
- 是否有越权写入或未声明副作用；
- 证据是否与本次 Run 对应。

独立 Review 与 Eval 可以并存：Eval 是机器/规则门禁，Review 是独立角色或人工的质量审查，不可互相冒充。

## 10. 编排需求清单

| ID | 需求 | 验收条件 |
|---|---|---|
| ORCH-001 | 主控判断建单 | 普通咨询不强制建 Work；明确执行目标可创建 Work |
| ORCH-002 | 计划可编辑与版本化 | 用户接受计划后冻结版本；后续变更可追溯 |
| ORCH-003 | Step 依赖调度 | 前置未完成不能启动后续步骤 |
| ORCH-004 | 能力匹配 | 不匹配、不可用或无权限时阻塞并给出原因 |
| ORCH-005 | 执行前授权校验 | 每次执行都校验项目、用户、Capability、Mandate 和 Policy |
| ORCH-006 | Run 独立记录 | 每次重试独立保存日志、状态、耗时、结果和产物 |
| ORCH-007 | 报告不等于验收 | Worker Report 不能直接让 Step/Work 成功 |
| ORCH-008 | 失败恢复 | 超时、重启、中断和取消不会产生错误成功状态 |
| ORCH-009 | 人工介入 | 可创建待处理 Decision 并在原 Work 详情完成处理 |
| ORCH-010 | 并发安全 | 并发启用前必须通过隔离、冲突、取消和资源上限测试 |
| ORCH-011 | 审核独立性 | Reviewer 不得以执行 Agent 自己的自评代替独立审核 |
| ORCH-012 | 计划模板 | 任务类型可以提供模板，但允许按任务调整步骤和验收点 |


---

## 11. 与当前 SuperAgent 编排模型的衔接

当前 Ticket 是 SuperAgent 的编排聚合，包含 project、stage/stages、plan、acceptance、activeAssignmentId、activeStepId、latestEvalId 等字段；Plan/Step 尚非独立持久化表。重构期按以下方式适配：

- Work 负责用户目标与业务状态；Ticket 保留为 Agent 编排子系统的兼容执行单元，允许一个 Work 关联多个 Ticket（例如主控拆出的子任务）。
- Plan/Step 成为上层计划实体；旧 Ticket.plan / stages 通过 Adapter 转换为只读 LegacyPlan/LegacyStep 投影，迁移完成前不得双向无约束写入。
- Assignment 继续记录 dispatch，Session 记录 DSH 原生会话，Run 记录真实 attempt。启动失败、取消、超时和 Host 恢复必须形成一致的终止记录。
- 当前 failTicket 静态路径未见同方法显式结束活动 Assignment/Session 或调用 runtime.cancel。DC-P0-003 必须用故障测试覆盖并先修复或加防护，再把 Ticket 适配为稳定执行器。
- Report / Eval / Review 作为三个独立输入参与门禁。Review 绑定 Reviewer、当前 Ticket/Assignment/Session/Step 和被评对象版本；Eval PASS 不能自动绕过人类审批或资产验收。
- 先复用现有 Agent / Preset / Skill / Tool 与 DSH Session。Capability Registry 先做适配层和只读目录，不应在第一阶段另起一套 Agent 运行时。

### 11.1 首期调度约束

Workbench TaskManager 当前只有一个 active slot；SuperAgent maxConcurrentWorkers 是独立上限（默认配置为 1），二者不能合并成一个全局并发额度。首期继续串行和保守调度。开放并发前必须完成 Worktree、项目资产写锁、测试数据/端口隔离、跨进程锁和取消恢复验证。
