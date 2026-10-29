---
title: 受控重跑
name: error-retry
description: Use when deciding whether a project test failure is transient and whether a safe, controlled rerun is justified.
---

# 受控重跑

在 DSH 中用 `dsh_dev_list_runs` 检查原归档，再以 selection:"rerun-failed"、rerunFailed:<原 run ID> 调用 `dsh_dev_preview_run` 和 `dsh_dev_start_run`；其余必填字段与原范围一致。等待任务终态，不用原生 shell 旁路宿主管理执行。

先保留首次归档、调用 `log-analysis` 判定原因，调用 `env-check` 复核恢复，再决定重跑。连接超时、502/503/504 等只是瞬时故障候选，不能仅凭状态码判定可重试；写接口超时可能已经产生副作用。

| 情况 | 动作 |
|---|---|
| 已证实瞬时网络/服务问题且恢复，场景可安全重复 | 按项目策略重跑失败用例 |
| 401 且证实凭据过期 | 核对预期；非鉴权负向场景按既有授权刷新，不对所有 401 自动刷新 |
| 断言失败、明确业务拒绝、脚本异常或数据问题 | 先复核/修复原因，再做验证，不盲目重试 |
| 写操作结果未知、重复会污染数据、环境尚未恢复 | 停止并保留阻塞 |

项目 PROJECT 中的重跑策略优先；没有策略时默认最多追加一次受控重跑，仍失败则停止。共享底层客户端可能有请求级重试，不能把请求重试与用例重跑混为一谈；技能策略不是 runner 自动参数。

```powershell
& <pythonExecutable> <runtimeRoot>/cli.py run --workspace <workspaceRoot> --project <project-id> --env <env> --suite api --level P0 --rerun-failed <original_run_id> --report json
```

先确认原归档完整且存在失败用例，参数范围与原运行一致；runner 新建 run_id，保留原失败。P0 skip、零执行、缺失归档不能靠 rerun-failed 恢复成通过，需修复原因后正常启动新轮次。

记录原 run、重跑 run、原因、次数、隔离/清理和结果。重跑成功在报告中标“首次失败后重跑通过”及 flaky 风险；不修改原 result，也不声称新 run 自动写 pass_flaky。脚本/数据修复后执行受影响用例与约定模块回归。批量同因故障先恢复公共依赖；UI 优先用确定条件的等待，不用多定位兜底掩盖页面回归。
