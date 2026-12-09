---
title: 软件研发工作流基准
type: design
status: active
updated: 2026-12-08
issues: 128
---

# 软件研发工作流基准（#128）

工具是只读采集与比较，不自动派工、运行测试、写台账或选择生产策略。目前没有真实实测基线。

## 任务集与采集

1. 根据 [v1 任务集](../../tools/benchmark-workflow-cases.json) 的固定输入和验收条件建立一个合成 fixture；保存其版本或内容哈希。Baseline 与候选分别从同一初始 fixture 开始，保持平台、资源、模型版本、规则与 Host 配置一致（除被比较变量外）。
2. 每个案例、每次重复分别新建 Ticket。记录案例 ID、重复序号和实际 Ticket ID；不要复用同一 Ticket 代表多个试次。未完成的 Ticket 也保留，不挑成功样本。由维护者授权启动；在这次代码整理中没有运行任何案例。
3. 工作台「运行中心 → 研发指标 → 复制基准快照」，保存为本地 JSON。导出只有编号、状态与可用的运行用时，不含文件路径、对话、提示词、报告正文或环境变量。清单另填运行的完整源码 SHA，不把采集时间猜成源码版本。

清单格式（值为示例，正式比较需覆盖三个案例和同一组重复序号）：

```json
{
  "suiteVersion": 1,
  "commit": "0000000000000000000000000000000000000000",
  "fixture": "fixture-v1-hash",
  "environment": "test-profile/platform/resources-v1",
  "model": "provider/model/version",
  "policy": "policy-revision/prompt-pack/worker-limit",
  "samples": [{"caseId":"DEV-QUICK-FIX","repeat":1,"ticketId":"SA-example"}]
}
```

从 `code/` 执行：

```sh
node tools/benchmark-workflow.mjs snapshot.json manifest.json
node tools/benchmark-workflow.mjs candidate.json candidate-manifest.json --against baseline.json baseline-manifest.json
```

## 判读

- 只读既有运行记录。每个案例/重复对应一张 Ticket，终态分开统计成功、失败、取消；未找到和仍在途不作为失败。比较必须有相同且完整的任务集、重复序号和环境标签，所有配对 Ticket 已结束。
- 记录运行用时为每个 Ticket 中已经结束且有有效耗时的 Assignment 投影之和；缺任一耗时的整张 Ticket 不纳入时长样本。不等于端到端交付时间，也不是总计算时间：同一 Assignment 中上一会话耗时可能未被记录。少于 3 个样本不显示中位数；若基线与候选时长样本位置不同，不计算差值。
- 已完成不等于独立审核或质量通过。质量、回归、人工介入、实际成本与是否满足案例验收目前由维护者另存真实证据，不由此命令推断。CPU、模型、策略或样本条件发生变化时单独记录，不宣称固定倍率提升，不自动改策略。
