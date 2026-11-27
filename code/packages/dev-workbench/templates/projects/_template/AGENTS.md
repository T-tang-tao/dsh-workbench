---
title: {{PROJECT_NAME}} 项目规则
type: agent-guide
status: active
updated: {{TODAY}}
---

# {{PROJECT_NAME}} 项目规则

项目 ID `{{PROJECT_ID}}`，资产工作区 `{{ASSETS_DIR}}/`。完整的项目约定（目录分工、文档归档、自检清单）见 [README.md](README.md)；本文件是给 Agent 的硬规则，同源、更短、命令化。

## 一、目录与归档

- `code/` 只放源码与工程动作；`workspace/` 只放需求、方案、用例、证据。不混。
- 需求台账 `{{ASSETS_DIR}}/docs/功能模块/requirements.yaml`、模块正文 `{{ASSETS_DIR}}/docs/功能模块/<module_id>/README.md`、产品文档同目录 `产品文档.md`、功能用例同目录 `功能用例.csv`。
- 资产路径一律相对 `workspace/` 写；不放构建产物、缓存、日志与依赖目录。

## 二、需求

- 新需求一律 `status: draft`，正文写进所属模块 `README.md` 的八段；评审表行（评审人 / 日期 / 结论 / 依据）缺一不可。
- 验收标准写「给定…当…则…」，判据落到状态码、字段值、阈值、时长或错误码；禁用「友好 / 合理 / 尽量 / 等等 / 若干 / 尽快」。
- `active` 之后正文冻结；改状态只能由人通过工作台页面完成，**不得自行激活，也不得声称「已评审通过」**。

## 三、产品文档

- 每模块一份 `<模块目录>/产品文档.md`，12 章固定骨架（`## <序号>. <标题>`），骨架见 `{{ASSETS_DIR}}/docs/产品文档模板.md`。
- 第 8 章必须是 A/B/C 三张权限表，且都有数据行；单用户也要显式写结论。
- 每条 `F-xx` / `BR-xx` / `PERM-xx` 带「来源需求」列，值必须是台账里存在的需求 ID。
- 只写已经成立的行为。**不写需求阶段的分析**：痛点推导、方案取舍、优先级、评审过程、排期、进度、台账统计数字都不进正文（第 12 章除外）。
- 改产品文档同时递增 `version`、更新 `updated`、在第 12 章变更流水追加一行。

## 四、测试资产

先读取 [项目上下文](docs/PROJECT.md) 和 [项目清单](TEST_PROJECT.yaml)，补全本项目的业务规则、账号策略、前置数据和清理约定。

先设计业务步骤与可观察预期，再实现 Python 测试与 YAML 数据。测试资产由原生文件工具维护，正式运行由测试工作台共享工具管理。环境位于 `test_data/env-*.yaml`；运行参数显式传入，不维护独立运行配置。性能测试放 `testcases/<模块>/perf`，使用 `perf` fixture；驱动缺失时显式套件启动前失败，`all` 下跳过并标未验证。

模块 ID 与模块目录一律使用中文业务名，支持用 `/` 分层（如 `网关`、`项目管理`、`项目管理/需求管理`）。模块 ID 只用中文业务名与 `/`，不带数字序号前缀；目录为 `docs/功能模块/<module_id 的路径段>`，末段必须逐段等于 `module_id`；`name` 是人读短名，页面与文档标题用它。功能用例 CSV 的「所属模块」列与 `testcases/*/data/*.yaml` 的 `meta.module` 同步写完整模块路径；用例 ID 的模块段保持小写 ASCII，因为 ID 受正则约束。

设计评审、自动化状态、执行状态分别记录。planned 示例的实现会明确失败，不可作为产品通过证据。归档、日志与附件保存在项目配置目录，保留首次失败，不覆盖或修改原始结果。

## 五、自检与边界

- 交付前跑：`python -m dev_workbench.cli product-docs --workspace <工作区根> --project {{PROJECT_ID}} --json` 与 `python -m dev_workbench.cli audit --workspace <工作区根> --project {{PROJECT_ID}}`（没有工作台时按 [README.md](README.md) 第五节逐条人工核对）。
- 不自动 `git commit` / `git push`；不覆盖他人已写内容；不把凭据写进文档、日志或对话。
