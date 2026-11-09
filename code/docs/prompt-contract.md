---
title: Agent 提示词契约
type: specification
created: 2026-11-10
updated: 2026-11-10
status: active
audience: 维护者与 AI coding agents
---

# Agent 提示词契约

## 定位

本文件是**提示词的结构、预算与可测性**的唯一真相源：一个 Agent 会话里能看到的每一句话，属于哪一层、由谁生成、能不能随 Ticket 变化、超长怎么办、由什么检查保证它和机检一致。业务规则、状态机与校验口径仍以 [Workbench 规格](modules/workbench.md) 与 [SuperAgent 规格](modules/superagent.md) 为准；数据载体与字段契约以 [数据模型](data-model.md) 为准。三者不一致时停下报告，不自行择一覆盖。

## 1. 分层

| 层 | 放什么 | 谁生成、何时生成 | 随 Ticket / 阶段变化 |
|---|---|---|---|
| 静态角色段 | 身份、长期红线（只处理本 Ticket、不启动正式测试、Git 只走受控工具、不做部署） | `rolePrompt()`，Session 首次创建时写入 system prompt（section `dsh-workbench-superagent`，order 92），之后不再重写 | 否 |
| 动态事实段 | Ticket 标识、目标、当前阶段、权限预设、验收标准逐条、来源摘要、已导入历史、最近汇报、工作目录 | `buildWorkerPrompt()`，每次派发生成，作为派发消息正文 | 是 |
| 阶段规则段 | 本阶段该做什么、不该做什么 | `STAGE_INSTRUCTIONS[stage]`，每次派发 | 只随阶段 |
| 验收契约段 | 判定门实际会检查什么 | 与 `eval.ts` 的 check 名集合同源，每次派发 | 只随机检版本 |
| 工具与汇报契约段 | 工具语义、`report` / `review` 参数形状、失败与 unresolved 口径 | 工具 schema 常驻 + 提示末尾契约块 | 否 |

层间职责固定：静态段不写任何随 Ticket 变化的事实；动态段不复述阶段规则；阶段段不复述验收契约；验收契约不复述工具参数形状。**任何一条规则只允许在一个层里定义**，其他层出现时只能引用，不得复制措辞。

## 2. 验收契约必须出现在 Worker 提示词里

判定门实现是 `code/packages/superagent/src/host/eval.ts`，共 16 个 check：`report-ready`、`assignment-match`、`acceptance-evidence`、`deliverables`、`unresolved`、`stage-sequence`、`approvals`、`session`、`policy-version`、`formal-test`、`requirement-review`、`code-review`、`code-review-commit`、`integration-review`、`integration-coverage`、`integration-commit`。

- 提示词里的验收契约必须**逐条列出同名 check 及它的可执行口径**（例：`formal-test` → 测试类声明必须给出 `run:<taskId>`，且该 run 的 `archiveComplete && effectivePass` 为真；`code-review-commit` → 审核结论的 `commit` 必须等于当前 HEAD）。
- **两侧集合必须一一对应**：新增、删除、改名 check 必须同批改提示词；提示词里出现 `eval.ts` 不存在的 check 名，或 `eval.ts` 有提示词未声明的 check，均视为缺陷。
- 契约的内容只在 `eval.ts` 定义一处，提示词由它派生；不允许多人手工维护两份清单。

## 3. 去重

同一段正文在一条派发提示里只允许出现一次。续接已有需求/方案时，动态段只放**摘要**（≤ 300 字符），完整正文留在台账与 `prompt.md`；当前实现在「目标」与「本阶段指令」两处各注入一份正文，实测重复 2,229 字符、占一条 11,827 字符提示的 18.8%，属缺陷。

## 4. 长度预算

| 对象 | 上限 | 依据 |
|---|---|---|
| 单份派发提示 | ≤ 12,000 字符 | 现网最大实测样本 11,827 字符（另有三份 10,551 / 10,984 / 3,448），取整留余量 |
| 最近汇报块 | ≤ 1,500 字符（只保留最后 1 条 + 各 AC 结论） | 单条 ready 汇报实测 2,444 字符、两条累计 37.4%；汇报随 AC 数线性膨胀，与「本阶段该干什么」无关，完整报告已在 Ticket 与 `prompt.md` 可查 |
| 阶段规则单段 | ≤ 400 字符 | 现状 requirements 段 559 字符，已超；阶段规则的目的是给方向，不是写手册 |
| 主控提示词 | ≤ 1,200 字符 | 现状约 900 字符，留余量；主控靠工具与图形界面承担流程，不靠长文 |
| 团队规则单段 | ≤ 4,000 字符 | 既有实现 `promptBook.MAX_SECTION_CHARS`，运行时拒绝超限 |
| 单个技能正文 | ≤ 8,000 字符 | 现状最大 8,143 字符（`product-doc-writing`），正文按需加载，超限只警告不阻塞 |

预算是上限不是指标：**不能为了通过预算删除规则或验收口径**；超额时先做去重与压缩，压缩不掉才拆层或请求预算调整。

## 5. 「靠模型自觉」的规则不算规则

任何一条规则必须可归入下列三类之一，并在定义处写明归属：

1. **进提示词 + 有机检**：提示词说明口径，`eval.ts` 或 `tools/lint-*.py` 判定。例：逐 AC 证据、formal-test、代码审核绑 commit。
2. **只进机检**：模型不需要知道，但违反即拦。例：`policy-version`、`session`、`stage-sequence`。
3. **人工项**：只能由人判断，写进人评清单并指定负责人。例：目标单一、非目标明确、规则无冲突。

只写在提示词里、既不进机检也不标人工项的条目，按缺陷处理：要么补机检，要么补人工项，要么删除。README 与规格中可标注「暂无机检」，但必须同时写明计划中的检查名。

## 6. 检查映射

| 规则 | 现状检查 | 目标检查 |
|---|---|---|
| 分层归属、静态段不含 Ticket 事实 | 暂无机检 | `prompts.spec.ts` 断言静态段不含动态字段名 |
| 验收契约与 `eval.ts` 集合一致 | 暂无机检 | `prompts.spec.ts` 断言两侧 check 名集合相等 |
| 派发提示无重复正文 | 暂无机检 | `assertNoDuplicateBlocks`：提示内不存在两段 ≥ 200 字符的相同文本 |
| 四类长度预算 | 暂无机检（团队规则除外，运行时拒绝） | 单测报「块名 + 实际字符 + 上限」 |
| 规则三选一 | 人工规格评审 | 人工项，规格变更时逐条核对 |

## 7. 不做什么

- 不做提示词的图形化编排与可视化流程配置；分层是固定结构，不是用户可拖拽的画布。
- 不把规则从提示词搬到「另一个约定文件」再指望模型自己找；文件只允许减少重复，不新增第二真相源。
- 不靠提示词拦截动作：需要在任何决策下都成立的拦截（正式测试启动、Git 写操作、越界路径）由工具层与 guard 拒绝，不由措辞劝阻。
- 不以「模型读起来更清楚」作为改动理由；没有检查或指标的一律不改。

## 8. 待确认

1. 验收契约是全量常驻六个阶段，还是按阶段裁剪（推荐按阶段裁剪：requirements 阶段出现 code review 绑 HEAD 只会稀释注意力；代价是要维护一张阶段→check 映射表）。
2. 本文件是否上升为 Workbench 与 SuperAgent 共用的跨模块规格（现挂在 `code/docs/` 顶层，两个模块都引用它）。
