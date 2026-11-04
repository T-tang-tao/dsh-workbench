---
title: 项目管理 / Issues
type: module-spec
created: 2026-10-26
updated: 2026-11-04
status: draft
---

# 项目管理 / Issues

模块 ID `项目管理/问题反馈`（保留历史 ID，不改路径与台账字段），状态 draft。本子模块把使用中遇到的问题、痛点和改进建议登记为 Issues，按严重程度分级，用三种状态跟踪，并把确认要做的 Issue 交给主控生成需求任务；Issue 不进入覆盖率分母。

机器台账见 [requirements.yaml](../../requirements.yaml)，模块总览见 [项目管理 README](../README.md)，
写作规范见 [功能模块 README](../../README.md)。

## 需求索引

| 需求 ID | 标题 | 风险 | 状态 |
|---|---|---|---|
| DEV_WORKBENCH-PM-004 | Issues 可登记、分级与跟踪 | high | draft |
| DEV_WORKBENCH-PM-005 | Issues 转需求必须留痕且不得伪造 | high | draft |

---

## DEV_WORKBENCH-PM-004 Issues 可登记、分级与跟踪

### 1. 背景与问题

使用中的问题如果只留在聊天记录或 TODO 注释里，无法统计、无法跟踪，也无法转成需求。
需要一个项目级台账，把「哪里不好用」变成可分级、可流转的 Issue。Issue 不是缺陷，也不是需求：不进入缺陷台账，不进入覆盖率分母。

### 2. 目标与非目标

目标：Issue 可登记、分级、筛选，状态收敛为 open、converted、closed，并保留历史状态读取兼容。

非目标：不做客服工单、通知、SLA 与跨项目汇总；不把 Issue 计入覆盖率分母；本期不连接 GitHub Issues，只保留页面入口占位。

### 3. 用户与场景

角色：产品负责人、需求分析师、测试工程师、开发工程师。
触发：使用中遇到问题、评审中发现痛点、确认某条 Issue 要做或不做。

### 4. 行为规则

- R1 标题至少 4 字、描述至少 10 字，缺一项不得保存。
- R2 严重程度只允许 low/medium/high，默认 medium。
- R3 状态只允许 open/converted/closed；旧 analyzing 读取时按 open 展示，保存时不得再写 analyzing。
- R4 列表可按状态、严重度、模块筛选，单页 30 条，按创建日期倒序。
- R5 页面提供 GitHub Issues 占位入口，说明本期不连接、不请求、不同步。
- R6 已 converted 或 closed 的 Issue 不再显示转需求入口。

### 5. 验收标准

| AC | 判据 | 验证层次 |
|---|---|---|
| DEV_WORKBENCH-PM-004-AC-001 | 缺标题或描述时保存失败并提示 | ui + api |
| DEV_WORKBENCH-PM-004-AC-002 | 列表字段齐全，筛选结果符合条件 | ui |
| DEV_WORKBENCH-PM-004-AC-003 | 非法状态被拒绝；旧 analyzing 读取按 open 展示 | api |

### 6. 边界与异常

超长描述、空模块、非法严重度、台账文件损坏、并发写入：返回可读错误，不丢已有 Issue。
历史 analyzing 条目只读兼容，不能通过页面或接口写回 analyzing。

### 7. 非功能

可用性：登记表单只要求标题与描述，模块/严重度/来源可留空。
一致性：Issue 历史只增不改，状态变更单独保存。
安全：Issue 内容不保存凭据与令牌。

### 8. 依赖、风险与待确认

依赖：feedback.yaml、项目资产读取。
风险：Issue 与缺陷概念混用；页面明确「Issue 不是缺陷，也不是需求」。
待确认：是否需要通知/提醒（当前不做）；GitHub 实际接入时间（本期只做占位）。

---

## DEV_WORKBENCH-PM-005 Issues 转需求必须留痕且不得伪造

### 1. 背景与问题

Issue 转需求是 Issue 台账到需求台账的唯一正式通道。没有留痕时，Agent 可能改写 Issue 原意，
或者把还没落盘的 Issue 提前标成 converted，导致台账失真。转需求入口只对状态为 open 且未关联需求的 Issue 开放。

### 2. 目标与非目标

目标：转需求带 Issue 上下文；由主控生成任务卡，用户确认后才创建需求任务；需求落盘后由使用者更新 Issue 状态；未落盘不得提前转换。

非目标：不自动评审、不自动把需求改 active；不在 Issues 页面提供独立方案审阅；不自动回填关联需求 ID。

### 3. 用户与场景

角色：需求分析师、Agent、Issue 提出人。
触发：点击「转为需求任务」、需求落盘成功或失败、使用者修改 Issue 状态。

### 4. 行为规则

- R1 任务上下文包含 Issue ID、标题、描述、模块、严重程度与来源。
- R2 需求 source 注明「Issue <feedback_id>: <title>」。
- R3 转需求只发起主控任务卡，不直接写需求、不自动改 Issue 状态、不自动回填 linked_requirement_id。
- R4 需求落盘后由使用者把 Issue 状态改为 converted；需求落盘失败或尚未落盘时 Issue 保持 open，不得提前转换。
- R5 新需求初始状态必须是 draft。
- R6 已 converted 或 closed、或已有关联需求 ID 的 Issue，不再显示转需求入口。

### 5. 验收标准

| AC | 判据 | 验证层次 |
|---|---|---|
| DEV_WORKBENCH-PM-005-AC-001 | 任务上下文与 source 含 Issue ID/标题/描述/模块/严重度 | manual（会话轨迹） |
| DEV_WORKBENCH-PM-005-AC-002 | 转需求只发起任务卡，不自动改状态；需求落盘后人工改为 converted；未落盘保持 open | api + ui |
| DEV_WORKBENCH-PM-005-AC-003 | 新需求为 draft，背景引用 Issue 原文 | manual（评审） |

### 6. 边界与异常

Issue 已 converted/closed 再次点击、需求落盘失败、Agent 中断、关联 ID 不存在、并发更新：
返回可读错误或保持原状态，不得重复转换，不得把失败当成 converted。

### 7. 非功能

可追溯：Issue 与需求的关联只增不改。
安全：Issue 内容不保存凭据。
一致性：转需求入口条件以 status 与 linked_requirement_id 共同判断。

### 8. 依赖、风险与待确认

依赖：feedback.yaml、requirements.yaml、主控 Agent 与需求 Agent 任务；SuperAgent 未启用时退回领域 Agent 会话。
风险：Agent 改写 Issue 原意；用「source 引用 Issue + 背景必须引用原文」约束。
风险：使用者忘记把状态改为 converted，导致「已落盘但台账仍 open」；由页面提示与人工检查兜底。
待确认：是否允许一个 Issue 转多条需求（当前一对一）；是否把状态回填自动化（当前人工）。

---

## 评审表

| 需求 ID | 评审人 | 日期 | 结论 | 依据 | 遗留项 |
|---|---|---|---|---|---|
| DEV_WORKBENCH-PM-004 | 待定 | — | 待评审 | — | — |
| DEV_WORKBENCH-PM-005 | 待定 | — | 待评审 | — | — |

评审清单（逐项打勾）：目标单一 ☐　非目标明确 ☐　规则无冲突 ☐　术语一致 ☐　可测 ☐　风险已评 ☐　依赖已列 ☐　开放问题有负责人 ☐
