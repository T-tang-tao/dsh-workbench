---
title: 测试交付与报告
name: report-template
description: Use when delivering test design, automation construction, project execution results, or an explicitly requested release assessment.
---

# 测试交付与报告

先声明任务范围和交付类型，再给该范围的结论。设计/自动化整理不强制给发布结论，单接口或 mock 通过不代表模块/产品可发布。

## 设计或自动化建设交付

记录目标系统/模块/场景、CSV 功能用例表及必要的设计说明、设计版本、需求链接、评审状态、实现/数据/环境引用、已做的验证和待确认项。明确自动化覆盖的功能步骤及剩余人工检查，接口部分通过不能代替完整功能结论。已评审时链接独立快照与意见；版本归档由规格模板定义。结论使用“本次资产整理完成 / 待评审 / 阻塞”等符合实际的描述，未执行明确写“未执行”；无需虚构 run_id 或执行报告。

## 正式测试报告

报告写入项目 `reports/<run_id>/test-report.md`；跨 run 的汇总放独立时间目录并链接各 run，不修改原始 JSON。没有进入 runner 的门禁阻塞报告放项目独立时间目录，注明“未执行”，不虚构 runner 产物。

```markdown
---
title: 测试执行报告
type: test-report
---

# 测试执行报告

## 结论与范围
<范围内通过 / 有条件通过 / 阻塞>
项目、版本、模块/接口、套件、环境、级别、筛选条件。
本次验证目标、排除项、未覆盖项；离线模拟或真实环境。
设计评审、check/audit/pretest、额外环境/数据核验的结论与证据。

## 执行证据
| 项 | 值 |
|---|---|
| run_id / 开始结束 / 耗时 | 实际记录 |
| result / env-check / run-manifest | 可定位路径 |
| 归档校验 / quality_gate | 完整性与 PASS/FAIL 及原因 |
| selected / executed / skipped / incomplete | 原始计数；executed 与 skipped 可重叠 |
| success / fail / error / pass_flaky / p0_skipped | 原始计数 |
| 通过率 | 沿用 result.summary.pass_rate，不掩盖跳过与未完成 |
| 环境 | 实测状态、WARN 和额外核验，不把静态通过当探活通过 |
| 性能证据 | locust-stats.csv / locust-failures.csv / perf-summary.json；位于本次 run 的 artifacts/，日志按脱敏规则处理 |

## 失败与缺陷
case_id、级别、失败表现、环境/脚本/数据/产品/待确认归因、依据、证据和处理状态。性能失败引用阈值、统计 CSV 与失败样本。性能结论只描述本次场景、环境和负载，不推导容量上限或生产可用性。
产品缺陷链接 defects.yaml；修复后引用 regression_case_ids 和验证 run。

## 重跑与风险
原始失败 run、重跑 run、判定依据、次数、结果及 flaky 风险。
未执行、跳过、未完成、环境 WARN、评审/覆盖缺口分别列出。

## 后续动作
责任方、优先级、需要的确认/修复和回归范围。
```

## 判定规则

范围内通过要求本轮实际执行、完整归档、质量门禁通过和本次目标已验证。P0 失败或跳过、零执行、未完成、环境 FAIL、门禁 FAIL 或归档无法核验均保留阻塞；不能用通过率代替这些条件。

独立重跑的成功结果不自动变成原 run 的 pass_flaky。保留两次原始计数，在报告里标明首次失败后重跑通过及不稳定风险；只有原始结果已记录 pass_flaky 时才统计该状态。

发布评估仅在任务明确要求且发布验收范围已明确时增加“可发布 / 有条件可发布 / 阻塞”建议，列业务评审、覆盖与风险依据。CI 摘要可以压缩篇幅，但仍保留范围、门禁、执行计数、证据与阻塞项；产物上传或外部通知按已有授权处理。
