---
title: 项目测试流程
name: test-workflow
description: Use when planning, designing, automating, executing, or reviewing testing for a registered project.
---

# 项目测试流程

从测试工程师的任务范围选择起点和终点。新功能按下表推进；已有用例的回归从第 6 步开始，并核对前序资产是否仍有效。仅做设计或自动化整理时，在对应产物完成后交付，不要求连接业务环境，也不把未执行写成通过。共享技能、模板和内核开发遵循仓库根开发规则。

## SOP：输入、动作与产物

| 步骤 | 动作与专项技能 | 产物 / 进入下一步的条件 |
|---|---|---|
| 1. 确认任务 | 读取工作空间注册表、项目 AGENTS、PROJECT 和 TEST_PROJECT；明确模块、版本、接口范围、测试目标，以及本次是设计、自动化建设还是执行 | 本次范围、排除项和完成标准；执行参数从项目默认值取，套件包括 api/workflow/perf/all |
| 2. 分析功能 | 阅读模块与业务流程、接口契约、源码（优先项目清单 `source.remote` 远程只读，本地克隆可选）或需求来源；维护需求和 AC；区分业务期望、源码行为和实测行为 | 可追踪的需求/AC、接口清单和风险；未知规则标待确认，draft 需求不冒充业务批准 |
| 3. 设计规格 | 用 [test-design](../test-design/SKILL.md) 先核对既有用例表，按系统/模块/业务场景编写 CSV 功能用例；步骤写用户操作，预期写可观察业务结果；同目录 README 补充依据、数据、清理与映射 | 保留用户表头和术语，每个场景有稳定 case_id；人工可照用例执行，接口技术检查不能替代功能目标 |
| 4. 评审与选型 | 按 CSV 逐例复核需求覆盖、业务预期依据、风险和隔离；记录真实评审结论及待确认项，回写所属资产并保存评审版本；决定手工、planned 或自动化 | 设计已评审或明确待评审；功能用例状态、执行状态与自动化状态分别表达，不为满足配比擅自扩充用例 |
| 5. 实现自动化 | 明确哪些功能步骤由 api/workflow/perf 自动化覆盖，再按 [test-design](../test-design/SKILL.md) 绑定 Python、YAML 和环境配置；用 [assertion-check](../assertion-check/SKILL.md) 评审断言 | 可定位实现、数据、账号引用和需求映射；部分覆盖明确列出；接口通过不等于完整功能用例通过 |
| 6. 准备与门禁 | 确认本轮 suite/env/level/过滤条件和非零候选用例；check 静态检查、[traceability](../traceability/SKILL.md) audit，再按 [env-check](../env-check/SKILL.md) 核验环境、账号和前置数据；perf 先用 `dsh_dev_list_test_engines` 确认驱动可用 | 正式执行所需门禁通过；FAIL 阻断本次正式测试，WARN 带入风险；显式 perf 缺驱动时启动前失败，不能把未执行写成通过；仅整理资产时保留阻塞，不妨碍资料设计 |
| 7. 正式执行 | 通过 runner 执行目标用例，再按约定跑受影响模块回归；过程记录请求、响应、断言、清理与异常；性能记录统计 CSV 与汇总 | 独立 run_id 及归档；零执行、P0 跳过、未完成均不算通过；保留失败现场 |
| 8. 分析与交付 | 联合核验 result/env-check/run-manifest；用 [log-analysis](../log-analysis/SKILL.md) 归因、[error-retry](../error-retry/SKILL.md) 控制重跑、traceability 登记缺陷和回归；按 [report-template](../report-template/SKILL.md) 出报告 | 本次范围内的结论、证据和遗留事项；产品缺陷有回归关联，未经验证不能关闭；单接口通过不等于整个模块或产品可发布 |

## DSH 共享服务与工具

先用 `dsh_dev_get_workspace` 读取配置和项目，`dsh_dev_get_project({projectId})` 读取环境和资产。资产编辑使用 DSH 原生文件、搜索、PowerShell 工具，不修改插件运行时或宿主源码。

`dsh_dev_get_assets({projectId})` 提供需求/AC、CSV 功能设计、完整缺陷台账、模块建设与覆盖快照。保持 requirement ID → AC → case ID → nodeid → run ID → defect/regression ID 的关联；功能设计、自动化实现、实际收集与正式执行分别报告。资产修改后用 `dsh_dev_refresh_assets({projectId})` 失效快照再读取；收集可传 `request.refresh: true` 强制发现。普通读取短时间复用成功快照；正式运行仍重新解析目标。

正式运行通过 `dsh_dev_collect_cases({request})` 发现真实 nodeid，`dsh_dev_preview_run({request})` 核对真实命令，`dsh_dev_start_run({request})` 启动宿主管理任务。request 的 projectId/env/suite/level/report 必填；selection 为 all、selected 或 rerun-failed；caseIds/nodeids 都是数组。selected 至少一个精确 case ID 或 nodeid，参数化单项优先传完整 nodeid；keyword 仅为交集过滤。rerun-failed 另传 rerunFailed。output 可省略，归档不可覆盖。

`dsh_dev_check_environment({projectId,env,probe})` 区分静态与实际探活；`dsh_dev_audit_project({projectId})` 检查追踪；`dsh_dev_list_test_engines()` 读取 pytest / Locust 性能驱动可用性，不可用时不假报支持。任务用 `dsh_dev_get_task({taskId})` 查询，日志通过 `dsh_dev_get_logs({taskId,cursor})` 增量读取并沿用 nextCursor；取消用 `dsh_dev_stop_run({taskId})`，等待终态后再启动下一项。Host 同时只接受一项正式运行，busy 返回后读取现有任务，不另开 shell 绕过执行槽。

历史与证据分别用 `dsh_dev_list_runs({projectId})`、`dsh_dev_get_artifact({projectId,runId,name})`。status、archiveComplete、effectivePass 分开报告。重启后的 interrupted 不自动重跑或补造归档；失败/取消保持原始证据。工具错误保留实际诊断，不把未执行写为通过。

较多历史优先使用 `dsh_dev_page_runs({request:{projectId,offset:0,limit:20}})` 分页读取；`total` 为归档目录数量，只有本页运行完成完整性核验。不要将本页统计当作全项目通过率。读取单个证据仅定位该 run，不要求核验其他运行。

## 执行入口

终端诊断使用包内参数化 CLI；`runtimeRoot`、`pythonExecutable`、`workspaceRoot` 从工作区工具结果取实际值。替换下列占位参数。check 默认只校验静态配置；`--probe` 才验证已配置的只读探活。runner 会核验运行环境和结果，不自动执行 check/audit，调用方与 CI 必须显式组织前置门禁。

```powershell
& <pythonExecutable> <runtimeRoot>/cli.py check --workspace <workspaceRoot> --project <project-id> --env <env>
& <pythonExecutable> <runtimeRoot>/cli.py audit --workspace <workspaceRoot> --project <project-id>
& <pythonExecutable> <runtimeRoot>/cli.py check --workspace <workspaceRoot> --project <project-id> --env <env> --probe
& <pythonExecutable> <runtimeRoot>/cli.py collect --workspace <workspaceRoot> --project <project-id> --env <env> --suite api --level P0 --json
& <pythonExecutable> <runtimeRoot>/cli.py run --workspace <workspaceRoot> --project <project-id> --env <env> --suite api --level P0 --case <canonical-case-id> --report json
```

涉及被测源码提交范围时，先读取项目 `assets.pretest` 的影响映射、基准与目标提交以及项目真实检查命令，用原生工具执行已配置的检查。未实际运行只能记 advisory，未映射的源码影响保留阻塞；没有提交范围时记 N/A。包内参数化 CLI 不代替项目源码检查，不编造不存在的操作；完整参数从对应入口的 `--help` 核对。

## 完成边界

- 设计交付：CSV 功能用例表符合用户模板，步骤与业务预期完整；必要的设计说明、需求追踪、版本、评审状态和待确认项可定位；已评审时有版本快照，环境未准备不等于设计失败。
- 自动化建设交付：数据绑定、实现评审和约定的验证有证据；未真实执行明确记“未验证真实环境”。
- 正式测试交付：门禁、runner 归档、执行计数、质量结论、失败归因和报告齐全。失败或阻塞也可交付完整报告，但不得称测试通过。
- 发布评估：仅在任务明确要求且约定的发布范围已覆盖时给发布建议；不以单接口或 mock 通过推出可发布。

生产环境遵循项目策略和当前任务已有授权；重试不覆盖首次证据，报告不得修改原始结果以标记 flaky。通用能力归插件运行时，项目逻辑与资产归项目，技能只组织流程。
