---
title: 追踪与覆盖审计
name: traceability
description: Use when linking requirements and acceptance criteria to test specifications, automated cases, execution evidence, defects, and regression.
---

# 追踪与覆盖审计

在 DSH 中用 `dsh_dev_audit_project({projectId})` 读取审计结果；登记需求、用例和缺陷使用原生文件工具更新项目资产。

| 对象 | 权威位置与关联 |
|---|---|
| 需求 / AC | 项目清单 assets.requirements 指向的文件；定义稳定 ID、状态和来源 |
| 设计规格 | 模块 02-用例管理 的 CSV 功能用例表及配套说明，或 assets.designs 指定资产；以 case_id 关联需求/AC、业务步骤和评审依据 |
| 自动化身份与数据 | 清单 assets.cases 指向的 YAML；requirement_ids、acceptance_criteria、automation.implementation |
| 执行证据 | result.json 保留同一 case_id、需求/AC 与实现摘要；联合 env-check/run-manifest 校验 |
| 缺陷与回归 | 清单 assets.defects；requirement_ids、case_ids、discovered_in、证据与 regression_case_ids |

一个 case_id 贯穿这些资产，不为手工/自动化分别编号。改标题、文件或函数名保持 ID 稳定；修改实现或数据后旧执行摘要可能过期，历史证据保留，不冒充当前验证。

设计评审后、正式执行前及发布评估时运行：

```powershell
& <pythonExecutable> <runtimeRoot>/cli.py audit --workspace <workspaceRoot> --project <project-id>
```

traceability 阈值只由 requirements.yaml 的 traceability 段拥有；不复制到 quality-gates.yaml，不为让检查通过修改分母或阈值。audit 验证机器关联与覆盖，不证明规格获业务批准、自动化断言充分或真实环境已测试。设计/整理任务可以保留 audit 阻塞并交付资产；正式执行与发布评估调用 `test-workflow` 处理。

## 缺陷闭环

调用 `log-analysis` 核实产品失败后登记标题、严重级、复现、期望/实际、证据、需求、case 和 run_id；外部地址可写 external_url，授权边界沿用当前任务。

修复后执行受影响用例与约定回归，通过独立 run 证明恢复，再记录 regression_case_ids 和验证证据；已有场景沿用原 ID，新增缺陷场景才新增 ID。只有缺陷需要的验证完成才能 closed，证据不足或产品原因未确定保持待确认。
