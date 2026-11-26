---
title: Workbench 与 SuperAgent 数据模型导航
type: data-model
created: 2026-11-22
updated: 2026-11-22
status: active
audience: 维护者与 AI coding agents
---

# 数据模型导航

## 当前权威数据载体

| 数据域 | 当前权威载体 | 边界 |
|---|---|---|
| Project 工作区注册 | `DEV_WORKSPACE.yaml` 与项目 `TEST_PROJECT.yaml` | 路径按工作区清单解析；当前项目访问由 Host/Runtime 校验 |
| 需求 | `requirements.yaml` 与模块 `README.md`；启用版本服务的项目另以 `.state/requirement-versions.json` 保存版本事实 | 具体读写和生命周期以 Workbench 规格、Runtime 与需求服务为准 |
| 反馈、方案、缺陷 | `TEST_PROJECT.yaml` 的 `assets` 配置所指项目 YAML 台账 | 各由对应服务维护，不存在统一 SQLite 业务表 |
| 功能用例、自动化 | 项目 CSV 和 automation YAML | 设计用例、自动化定义与执行实例彼此区分 |
| SuperAgent 编排 | DSH Storage Domain，当前 domain version 为 1；执行材料位于项目 `.dev-workbench/superagent/` | Ticket/Assignment/Session/Report/Eval/Review/Policy/Mandate/Approval 保持 SuperAgent 权威；当前未迁到 SQLite |
| Work | 独立 DSH Storage Domain `dev_workbench_works` | 聚合、关系、CAS、幂等及 Artifact 晋升见 [Work 数据模型](work-data-model.md) |
| Workbench 测试运行 | Python Runtime 项目报告归档及 Host Task 元数据 | Task 终态与报告完整性、测试质量结论分开；有效通过需有完整 Runtime 证据 |
| 环境与健康检测 | `test_data/env-<id>.yaml` 的 `http`/`db`/`accounts`/`variables`/`checks`；放行与版本留痕在 `run-manifest.json` 顶层 `environment_override`/`env_revision` | 检测结果不写报告目录；Host 仅保留 60 秒缓存，环境 revision 变化即失效 |

## 当前约束

- Work 字段和数据不变量以 [Work 数据模型](work-data-model.md) 为准；Workbench 与 SuperAgent 各自数据边界以[文档地图](README.md)链接的现行模块规格为准。
- 项目 YAML、需求版本状态和运行归档由各自服务按 manifest、revision、锁、原子写或版本服务协议维护；不得依据历史设计自行增加统一表、旁路工具或迁移步骤。
- 当前没有已落地的跨域 SQLite 读模型，也没有 Work 与 SuperAgent 的物理数据合并。历史设计案卷已移入 [`archive/plans/2026-11-06-data-model-proposal.md`](archive/plans/2026-11-06-data-model-proposal.md)，仅供查阅，不是现行契约。
