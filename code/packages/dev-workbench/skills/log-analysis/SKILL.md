---
title: 日志分析（log-analysis）
name: log-analysis
description: Use when analyzing test logs or result.json to identify failure causes and classify them as environment, script, product defect, or data.
---

# 日志分析（log-analysis）

在 DSH 中读取 `dsh_dev_get_task`、`dsh_dev_get_logs` 和 `dsh_dev_get_artifact`；日志 cursor 只使用返回的 nextCursor。任务终态与归档完整性、有效通过分开表达。

## 1. 何时使用

满足任一条件即触发：
- `result.json` 中 `fail > 0` 或 `error > 0`；
- 运行过程中直接抛异常（未产出报告）；
- 用户明确要求"排查 / 分析 / 为什么失败"；
- 自动化任务检测到连续失败。

## 2. 输入

| 输入 | 说明 | 必需 |
|---|---|---|
| `result.json` | runner 标准输出，含 `cases[].log_data` | 是（二选一） |
| 原始日志文件 | `<project>/reports/<run_id>/` 下日志与附件 | 是（二选一） |
| 历史失败记录 | 上次报告与原始归档 | 否，有则比对 |

## 3. 分析步骤（SOP）

### Step 1：快速分层扫描
按优先级提取以下模式（正则），先看**最早出现**的错误——后续错误多为级联：

| 优先级 | 模式 | 典型含义 |
|---|---|---|
| 1 | `Traceback (most recent call last)` | Python 异常，看最后一帧 |
| 2 | `AssertionError`、`assert_result.*fail` | 断言失败，进入 Step 3 |
| 3 | `ConnectionError\|Timeout\|ECONNREFUSED\|502\|503\|504` | 环境/网络问题 |
| 4 | `NoSuchElementException\|TimeoutException`（UI） | 定位失败/页面未加载 |
| 5 | `KeyError\|TypeError\|AttributeError` | 脚本缺陷或响应结构变化 |
| 6 | `401\|403\|token.*expired` | 鉴权失效 |

### Step 2：失败四分类归因
按证据归因；四类是最终判定目标，证据不足保留“待确认”，不得把自动 failure_class 或异常名称当已确认根因：

| 分类 | 判定特征 | 后续动作 |
|---|---|---|
| **环境问题** | 连接超时/拒绝、5xx 集中爆发、依赖服务不可达、多用例同刻批量失败 | 转 `env-check` 复核；可重试 → 转 `error-retry` |
| **脚本问题** | 脚本自身异常（KeyError 等）、定位符过期、等待不足、数据文件缺失 | 修脚本 → 重跑验证 |
| **产品缺陷** | 环境正常 + 脚本正常 + 断言明确失败，期望值有需求依据 | 输出缺陷报告要素（复现步骤/期望/实际/证据） |
| **数据问题** | 测试账号失效、前置数据被污染、余额/库存不足、唯一键冲突 | 修数据/清理 → 重跑验证 |

**判定顺序强制为：环境 → 脚本 → 数据 → 产品缺陷。** 只有排除前三类才允许定性为产品缺陷（尤其超时类失败，先查环境再谈缺陷）。

### Step 3：断言失败深挖
- 对比期望值与实际值的**类型**（`"200"` vs `200` 是脚本问题，不是缺陷）；
- 检查接口版本与已确认契约：响应变化可能是产品违约，也可能是契约已变更，不能一律判为脚本问题；
- DB 断言失败时确认查询的环境与执行环境一致。

### Step 4：横向关联
- 同一模块多用例失败且错误一致 → 合并归因，报告中标注"共因失败 N 条"；
- 与上次执行比对：新增失败（本次引入）/ 持续失败（遗留）/ 恢复（已修复），分别标注。

## 4. 常见坑

- **不要用最后一条错误定因**——级联错误的根因在最早一条。
- **超时 ≠ 缺陷**：先看是否环境抖动（单次偶发 + 重试通过 = 环境问题）。
- **批量失败先怀疑公共依赖**（登录态、网关、DB 连接池），不要逐条分析浪费时间。
- 截图/HTML 快照（UI 用例）是一级证据，日志是二级证据，优先看截图。

## 5. 输出格式（强制）

```markdown
### 失败归因表
| 用例 | 失败类型 | 根因归类 | 根因描述 | 证据 | 建议动作 |
|---|---|---|---|---|---|
| pay_order_create_right_01 | AssertionError | 产品缺陷 | 金额为0时未返回400 | log L142; resp body: {...} | 提缺陷单 |
| pay_order_cancel_right_01 | Timeout | 环境问题 | 网关502集中爆发(18:02-18:05) | log L233; 同刻失败共5条 | 环境恢复后重跑 |

### 归因统计
环境 X 条 | 脚本 X 条 | 产品缺陷 X 条 | 数据 X 条
### 与上次比对
新增失败 X | 持续失败 X | 已恢复 X
```

## 6. 与其他技能的衔接

- 归因为**环境问题** → 调用 `env-check` 复核 → 可恢复则 `error-retry` 重跑；
- 归因为**脚本/数据问题** → 修复后重跑该用例 + 同模块 P0；
- 归因与待确认项 → 调用 `report-template` 汇总，并保留本次验证范围。
