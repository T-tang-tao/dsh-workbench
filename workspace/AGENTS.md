---
title: 开发工作台项目规则
type: agent-guide
created: 2026-10-23
updated: 2026-11-10
status: active
---

# 开发工作台（自测项目）规则

本项目的被测系统就是开发工作台自身（test Profile 的 Web 实例）。
先读 [项目上下文](docs/PROJECT.md)、[项目清单](TEST_PROJECT.yaml) 与
[仓库规则](../AGENTS.md)。

## 资产

| 资产 | 位置 |
|---|---|
| 需求与验收标准 | [requirements.yaml](docs/%E5%8A%9F%E8%83%BD%E6%A8%A1%E5%9D%97/requirements.yaml) |
| 需求写作规范 | [功能模块 README](docs/%E5%8A%9F%E8%83%BD%E6%A8%A1%E5%9D%97/README.md) |
| 产品文档 | `docs/功能模块/<模块目录>/产品文档.md`（12 章固定骨架） |
| 产品文档模板 | [产品文档模板.md](docs/产品文档模板.md)（由插件包 `templates/docs/product-document.md` 派生，可照抄） |
| 术语表 | [GLOSSARY.md](docs/GLOSSARY.md) |
| 功能设计 | `docs/功能模块/<模块>/功能用例.csv` |
| pytest 用例与数据 | `testcases/<模块>/{api_case,business_case,perf,data}/` |
| 环境 | `test_data/env-*.yaml` |
| 报告与证据 | `reports/<runId>/` |

## 规则

1. 需求只写 `docs/功能模块/requirements.yaml`，人读正文写对应模块 `README.md`；不改 active 需求。模块 ID 与目录名用中文，支持用 `/` 分层（如 `网关`、`项目管理/需求管理`）；顶层目录为 `NN-<中文模块名>`，子模块目录名等于路径段，去掉顶层数字前缀后的相对路径必须等于完整模块 ID。
2. 写需求前先读 [写作规范](docs/%E5%8A%9F%E8%83%BD%E6%A8%A1%E5%9D%97/README.md)，按八段结构与可观测 AC 写。
3. 写完必须跑 `audit`，`errors` 为空；评审结论登记在模块 README 的评审表。
4. 功能设计先于自动化：CSV 描述业务步骤与可观察结果，YAML/pytest 承载机器身份与断言。
5. 正式执行只通过工作台共享服务或参数化 CLI；不生成 `run.yaml`，不自动重跑。
6. 设计评审、自动化状态、执行状态分别记录；未执行就是未执行。
7. 报告与证据只增不改，保留首次失败。
8. 当前页面导航与模块入口以源码工程的 [开发工作台功能规格](../../code/docs/modules/workbench.md) 为准。若功能规格与现有 draft 需求的模块归属不一致，不要直接改写 `requirements.yaml` 或重命名稳定需求/用例 ID；先通过工作台走需求变更与评审，再同步模块索引、README、CSV 和自动化 `meta.module`。
9. **按任务类型读取上下文**：写需求先读项目上下文、需求写作规范、模块索引、现有需求与反馈；方案审阅先读模块 README、需求和关联反馈，默认只读；产品文档先读 active 需求、现有产品文档、模板与功能用例；功能用例设计先读已确认需求、产品文档和既有 CSV。上述任务不得默认先走读源码。只有开发实现、代码分析或需要核实实现差异时，才按目标读取工程规格与相关源码；开发必须先完成计划确认，并等待用户明确开始指令后才能改代码。
10. **工作台交接边界**：专业 Agent 会话按页面任务 prompt 和专业 Preset 执行；跨阶段或需要交付验收的任务走 SuperAgent 主控，先在对话里给分析结论（不显示任务卡），用户确认后再建单启动。SuperAgent 的阶段上下文缺失或过期时先补充/重新导入；Worker 通过 Report 汇报，不能直接修改 Ticket 状态或验收结论。需求、方案、用例、报告等仍归 Workbench 资产流程管理。
11. 产品文档按 `<模块目录>/产品文档.md` 的固定 12 章模板写（frontmatter 齐全、第 8 章 A/B/C 三张权限表都有数据行、功能/规则/权限逐条带来源需求、不写需求阶段的分析与台账统计即 PD11），骨架照抄 [产品文档模板.md](docs/产品文档模板.md)，通过产品文档页的 Agent 交接生成与更新，不手写随意的产品说明；需求进基线后必须同步该模块的产品文档。机检：`python -m dev_workbench.cli product-docs --workspace … --project … --json` 与 `python tools/lint-product-docs.py`（在 `code/` 内跑）。
12. **引用代码不写「文件:行号」**：需求正文、产品文档、功能用例、方案与评审记录里引用实现，只写到「文件 + 符号」（如 `eval.ts` 的 check 名、`promptBook.ts` 的 `MAX_SECTION_CHARS`），不写 `文件:行号`。需求正文比规格活得更久，行号腐烂更快：同一文件被无关改动挪过一次，引用就永远错，而且没人会回头改已 active 的需求正文。产品文档的「来源需求」「实现依据」与方案的影响范围用同一条口径——来源需求写需求 ID，实现依据写文件与符号，不写行号，不为这两类载体另立规则。**边界**：需求 ID、AC ID、功能用例 ID、章节标题与规则号（`R12`、`PD3` 这类稳定标识）不是行号，照常引用；本规则只禁「文件 + 行号」。既有需求正文里的行号，在改到该需求时顺手清掉，不为此单独提交。**已有机检**：在 `code/` 内跑 `node tools/check-docs.mjs`（已并入 `pnpm verify`），扫 `code/docs` 与 `workspace/docs` 两处活文档，命中即报 `error`（不是 WARN），正则为 `[\w./-]+\.(?:py|ts|tsx|mjs|js|json|yaml|yml):\d+`（七种扩展名，含 `json|yaml|yml`），两处 `archive/` 豁免；同一循环还要求文档文件末尾有换行。局限：只抓「文件:行号」；用裸行号指代上一句同一文件（如「（:211-214）」）抓不到——直接匹配 `:\d` 会误伤 `12:30` 与 `127.0.0.1:8080`，这是取舍不是遗漏，裸行号仍要靠人看。
