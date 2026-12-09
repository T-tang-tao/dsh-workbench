---
title: 测试环境准备与核验
name: env-check
description: Use when preparing a project test run or investigating a possible environment-related failure.
---

# 测试环境准备与核验

在 DSH 中优先使用 `dsh_dev_check_environment({projectId,env,probe:false})`，需要实际只读探活时传 probe:true。项目规则继续决定正式执行门禁，插件不增加单独权限/审批层。

仅设计、评审规格或整理自动化资产时可列出环境依赖，不要求连接服务。正式执行前，根据已选用例和环境核验下表；配置唯一来源是项目 `test_data/env-<env>.yaml`，凭据遵循项目注入约定。

## 检查范围

| 类别 | 核验内容 | 当前执行与证据边界 |
|---|---|---|
| 配置 | 文件可解析、变量非空、地址与环境相符、账号别名可解析 | check/runner 检查配置和必要变量；账号别名与业务前置由测试人员或项目 fixture 核验 |
| 依赖 | 所需 Python 包、数据库驱动；性能场景的 Locust | check 检查已配置驱动；`dsh_dev_list_test_engines`/`engines` 给出 Locust 是否可用；具体版本需按项目核验，不声称存在统一 lock |
| 服务 | HTTP 只读探活；有 DB 配置时 SELECT 1；SSH 按环境策略 | check `--probe` / runner env fixture 产生实际探活证据；默认 check 只做静态检查 |
| 账号与权限 | 当前账号有效、状态/权限满足本轮场景 | 普通业务测试按需使用 auth fixture；登录接口测试用 anonymous 客户端，不在预检中先调用待测登录接口 |
| 前置数据与清理 | 数据存在、未被污染、必要的初始化和清理可执行 | 项目数据 fixture/人工证据；通用探活不会自动证明业务数据就绪 |

先做配置/驱动/变量静态检查，再探活，最后核验本轮账号和业务数据。只检查实际需要的依赖；不需要的项写 N/A 及原因，不能用全项 PASS 代替未验证。

## 门禁与证据

```powershell
& <pythonExecutable> <runtimeRoot>/cli.py check --workspace <workspaceRoot> --project <project-id> --env <env>
& <pythonExecutable> <runtimeRoot>/cli.py check --workspace <workspaceRoot> --project <project-id> --env <env> --probe
```

check 静态通过不等于环境可达。`utils.readiness` 的状态为 blocked/ready/unverified；未探活仍是 unverified。连接失败区分 configuration、driver、credential、service，禁止把缺驱动归因为账号错误。

任一正式执行所需项 FAIL 则阻断；WARN 和人工未验证项进入报告风险。runner 的环境证据自动写入 `reports/<run_id>/env-check.json`，不得人工覆写或声称它已经包含账号权限/业务数据核验。额外核验记录随项目报告保存，并注明来源、时间、检查范围和结论。

生产环境的检查与写操作遵循项目策略和当前任务已有授权。性能驱动缺失属于 driver 类问题，不归因为账号错误；显式 `--suite perf` 启动前失败，`--suite all` 跳过并保留未验证结论。测试环境的补数、刷新鉴权或清理也必须满足既有授权与幂等条件；复核次数调用 `error-retry` 控制。配置与探活由包内运行时实现；先读取工作区和环境检查返回的实际路径与证据。
