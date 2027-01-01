---
title: dsh-workbench 文档地图
type: doc-map
created: 2026-11-06
updated: 2026-12-07
status: active
audience: 维护者与 AI coding agents
---

# 文档地图

本页是仓库唯一文档索引。先判断内容属于工程、产品资产还是仓库规则，再到对应位置维护；不要另建平行文档目录。

## 目录边界

| 位置 | 负责内容 | 不放什么 |
|---|---|---|
| 仓库根目录 | [项目入口](../../README.md)、[仓库规则](../../AGENTS.md) | 详细规格、实施流水、项目资产 |
| `code/` | 插件源码、构建、测试、[工程说明](../README.md)、[工程规则](../AGENTS.md) | 需求正文、产品文档、项目测试证据 |
| `code/docs/` | 文档地图、业务规格、进行中设计、工程架构、实施索引、历史归档、架构图 | 项目需求、产品文档、测试报告 |
| `workspace/` | 当前仓库的 dogfood 资产：需求、方案、用例、环境、报告 | 插件源码、构建产物、缓存、运行日志 |
| `code/packages/dev-workbench/templates/` | 新项目初始化时复制或渲染的模板源文件 | 当前项目的真实需求与产品文档 |

**仓库根目录不再设置 `docs/`。** 工程文档统一放在 `code/docs/`；`workspace/docs/` 是项目资产目录，不是第二套工程文档。

## 唯一真相源

| 内容 | 权威位置 | 维护约定 |
|---|---|---|
| Workbench 业务规则、状态机、校验与页面行为 | [Workbench 规格](modules/workbench.md) 与 [导航、待我决定与项目档案页规格](modules/workbench-cockpit.md) | 改行为先改规格，再改代码；其他文档只引用 |
| SuperAgent 任务编排、Ticket 状态、Worker、评估与治理 | [SuperAgent 规格](modules/superagent.md) | 单插件内业务模块行为以本规格为准 |
| SuperAgent 执行安全设计（已实施） | [安全停止与原子预留设计](design/superagent-execution-safety.md) | 保留 #102–#106 的问题背景与设计决策；现行停止、恢复、隔离和槽位契约以 [SuperAgent 规格](modules/superagent.md) 为准 |
| Work 工作域产品行为、字段与存储契约 | [Work 规格](modules/work.md) 与 [Work 数据模型](work-data-model.md) | 现行 Work 生命周期与聚合结构；Ticket、Task 和 Python Run 仍归各自领域 |
| UI 设计工作台的对象、原型存储、预览降级与 Work 基线 | [UI 设计工作台规格](modules/ui-design-studio.md) | 设计流程、Artifact 子类型与预览能力边界；需求与 AC 引用 workspace 需求台账 |
| 协作可视化 REQ-003~007 的客户端投影契约 | [协作可视化工程规格](modules/collab-visualization.md) | 只写投影函数/组件/数据源；行为与 AC 引用需求正文 |
| 测试引擎的包边界、套件路由、fixtures、性能驱动与证据契约 | [测试引擎规格](modules/test-engine.md) | 只写引擎与测试作者契约；业务行为引用 Workbench 规格 |
| 资产与 SuperAgent 数据来源导航 | [数据模型导航](data-model.md) | 当前权威载体索引；早期迁移提案单独归档，不作为现行读写规则 |
| 代码结构与依赖边界 | [工程架构](architecture.md) | 只做代码导航，不复制业务规则 |
| Agent 提示词的分层、验收契约与长度预算（跨模块：Workbench 与 SuperAgent 共用） | [提示词契约](prompt-contract.md) | 只定义提示词结构与可测性；业务规则引用模块规格，判定口径以 `eval.ts` 为准 |
| Prompt 管理的目标架构、方案取舍、版本治理与试点回滚边界（#123） | [Prompt 架构决策](design/prompt-architecture.md) | Worker、主控、审核、preset 与客户端静态规则已迁移，Skills 已登记；实际注入边界和未验证项见 ADR |
| 直接开发与 Agent 交接 | [研发协作规则](development/collaboration.md)与[版本清单](development/versions.yml) | 不依赖工作台产品，按任务卡确定基线和 PR 目标 |
| 构建与发布 | [本地构建与发布](ci-cd.md) | 按授权手动验证、构建与发布，不运行 GitHub Actions |
| 界面上一级导航、页签、页面标题与实体名怎么对齐 | [界面命名规范](naming.md) | 只定命名；页面行为与权限看模块规格 |
| 工程审视模式与证据契约 | [Engineering Excellence](engineering-excellence.md) | 已支持显式深度开发、确定性证据门禁与只读审计；真实运行验收单独记录 |
| 一次性计划与已吸收设计 | [归档索引](archive/README.md) | 当前规则不在归档文档中维护 |
| 需求与验收标准 | `workspace/docs/功能模块/requirements.yaml` + 对应模块 `README.md` | 台账记录状态与 AC；模块正文记录需求与评审 |
| 产品行为说明 | `workspace/docs/功能模块/<模块>/产品文档.md` | 固定 12 章；来源需求必须可追溯 |
| 功能设计与自动化 | `workspace/docs/功能模块/<模块>/功能用例.csv`、`workspace/testcases/`、`workspace/automation/` | CSV 是人工用例；pytest 是可执行用例 |
| 项目上下文与术语 | [项目上下文](../../workspace/docs/PROJECT.md)、[术语表](../../workspace/docs/GLOSSARY.md) | 只保留项目级事实和统一术语 |
| 产品文档模板 | [产品文档模板](../../workspace/docs/产品文档模板.md)；新项目模板源在 `code/packages/dev-workbench/templates/` | 模板源与当前项目资产不要混写 |
| 需求写作、产品文档及资产操作规则 | [仓库规则](../../AGENTS.md)、[工程规则](../AGENTS.md)、[资产规则](../../workspace/AGENTS.md) | 按作用域维护，不在其他文档复制整套规则 |

## 进行中设计
- [V11 桌面重构评审稿](design/workbench-v11.md) · 原型对照、Client 与 Host 分工、实施和验收。
- [软件研发工作流基准](design/workflow-benchmark.md)：#128 的合成任务集、统计口径和只读比较工具；不代表已经运行真实基线。
- [SuperAgent 工作流现状审计](design/superagent-workflow-audit.md)：#121 的静态证据与差距，不代表真实环境已验收。 同时参见[研发场景包设计](design/scenario-packages.md)与[场景包审计](design/scenario-packages-audit.md)与[场景包统一验收](design/scenario-packages-acceptance.md)（#170–182、#193–202，产品验收未执行）。

## 架构图

![Workbench、Work 与 SuperAgent 系统总览](images/dsh-superagent-architecture-zh.svg)

图示展示 Workbench、Work 与 SuperAgent 的领域边界及主要依赖；具体业务行为以各模块规格为准。代码依赖图见[工程架构](architecture.md)，手动交付见[本地构建与发布](ci-cd.md)。SuperAgent 安全停止与原子预留的历史设计记录见[设计文档](design/superagent-execution-safety.md)，现行行为以模块规格为准。

## 归档与实施记录

- **当前规则**：开发中与收尾时把持续有效的行为、数据契约并入对应现行规格；不另建重复说明。
- **历史与证据**：归档计划只保留历史设计；实施记录/验收报告只记录实际执行和证据，不代替现行规格。归档内未实施或暂缓内容不代表当前能力。
- **Git 提交历史**：追溯代码变更，不把完整流水复制到规格文档。
- **运行产物**：JSON、截图、缓存和临时日志留在本机，不入库。

## 文档检查

```bash
cd code
node tools/check-docs.mjs
pnpm verify
```

检查预算、归档位置、模块文档成对关系、根目录文档边界，以及本页本地链接。预算分两层：单文件上限是硬约束（超了拆文件），总量是趋势指标（告警线报 WARN、拦截线报 error），两层都不要求写满，也都不允许为通过检查删除规则或验收口径。
**规格不写行号。** 引用代码只写到「文件 + 符号」（如 `lint-requirements.py` 的 `SECTION_TITLES`），不写 `文件:行号`：行号会随任何无关改动腐烂，而规格的生命周期比代码长。同理，规格不写「当前是零检查」「本轮应为 0 FAIL」这类依赖实现状态的时态判断——只写恒真口径（「若某常量为唯一来源，未被任何规则引用即属缺陷」）或带日期的实测值（「2026-11-09 实测 11,827 字符」）。**已有机检**：在 `code/` 内跑 `node tools/check-docs.mjs`（已并入 `pnpm verify`），扫 `code/docs` 与 `workspace/docs` 两处活文档，命中即报 `error`（不是 WARN），正则为 `[\w./-]+\.(?:py|ts|tsx|mjs|js|json|yaml|yml):\d+`（七种扩展名），两处 `archive/` 豁免（`workspace/docs/archive/` 目录尚未建立，建后自动获得同一豁免）。同一循环还要求每个文档**文件末尾有换行**，缺失同样报 `error`。局限：只抓「文件:行号」；用裸行号指代上一句同一文件（如「（:75-81）」）抓不到——直接匹配 `:\d` 会误伤 `12:30` 与 `127.0.0.1:8080`，这是取舍不是遗漏，裸行号仍要靠人看。
