---
title: dsh-workbench 文档地图
type: doc-map
created: 2026-11-05
updated: 2026-11-05
status: active
audience: AI coding agents 与维护者（进入仓库先读这一页）
---

# 文档地图

这一页回答三件事：**什么内容写在哪里、哪些位置不该再写、超预算时怎么归档**。规则本身在根 [AGENTS.md](../AGENTS.md)，本文只做索引与判定依据。

## 一、唯一真相源矩阵

| 内容 | 唯一真相源 | 可以引用它 | 不要写在这里 |
|---|---|---|---|
| 工作台业务规则（状态机、校验、机检口径） | [code/docs/modules/workbench.md](../code/docs/modules/workbench.md) | 产品文档第 4 / 6 章、需求正文的行为规则 | 产品文档、模块 README 里复述同一条规则 |
| 主控 Agent 编排规则（TaskWorkflow / NextAction / 执行图） | [code/docs/modules/superagent.md](../code/docs/modules/superagent.md) | 主控页面文案、验收记录 | 采编流程流水、一次性设计稿 |
| 需求正文与评审表 | `workspace/docs/功能模块/<module>/README.md`（八段 + 评审表） | 产品文档「来源需求」 | 产品文档正文、实施记录 |
| 需求台账（机器字段、覆盖率分母） | `workspace/docs/功能模块/requirements.yaml` | 页面读取、audit | 任何文档手抄台账数字 |
| 产品行为（12 章骨架，机检） | `workspace/docs/功能模块/<module>/产品文档.md` | 需求正文的「目标与非目标」 | 需求阶段分析、排期、进度统计 |
| 功能用例与自动化 | `workspace/docs/功能模块/<module>/功能用例.csv`、`workspace/testcases/`、`workspace/automation/` | 报告引用用例 ID | 报告正文里复制用例表 |
| 实施记录（按日期归档） | `workspace/reports/实施记录/<年-月>/*.md` | [code/docs/implementation-progress.md](../code/docs/implementation-progress.md) 索引 | code/docs 里继续追加流水 |
| 一次性计划与设计稿 | `code/docs/archive/plans/`、`code/docs/archive/` | 归档索引 | code/docs 顶层 |
| 验收报告与证据 | `workspace/reports/*.md`（只入库人读报告） | 需求 / 缺陷 / 方案条目 | 运行产物 JSON、截图目录 |
| 插件项目模板 | `code/packages/dev-workbench/templates/` | 新建项目流程 | 与 templates 重复的参考副本 |
| 仓库规则 | 根 [AGENTS.md](../AGENTS.md)、`code/AGENTS.md`、`workspace/AGENTS.md` | — | 把规则抄进别的文档 |

事实层面的历史由 git 承担：`git log --oneline` 是「什么时候为什么改」的第一来源，实施记录只保留复盘价值高的条目。

## 二、三条禁止

1. **code/docs 里不写实施流水**：完成一次改动 → 写一条报告进 `workspace/reports/实施记录/`，`code/docs/implementation-progress.md` 只留索引（≤160 行）。
2. **workspace/ 不放机器产物**：运行产物、证据 JSON、临时报告、模板参考副本不进版本库（`.gitignore` 已覆盖 `workspace/reports/*` 与 `workspace/tmp/`）。
3. **计划文档落地即归档**：`code/docs/superpowers/plans/` 与 `code/docs` 顶层不允许出现日期型计划文档，落地后移入 `code/docs/archive/plans/` 并在 `code/docs/archive/README.md` 记一行结论。

## 三、预算

| 位置 | 预算 | 当前（2026-11-05 治理后） |
|---|---:|---:|
| `code/docs` 合计 | ≤ 2,400 行 | 待阶段 1 收尾 |
| `workspace/docs` 合计 | ≤ 5,400 行 | 待阶段 2 收尾 |
| 单份模块规格 `code/docs/modules/*.md` | ≤ 820 行 | — |
| 单个模块需求正文 `README.md` | ≤ 420 行 | — |
| 单个模块产品文档 | ≤ 340 行 | — |
| 实施记录索引 | ≤ 160 行 | — |

预算是「超过就归档」的触发器，不是写作目标：短文档更好读，但**不允许为了达标删规则**。

## 四、怎么检查

```bash
cd code
node tools/check-docs.mjs   # 文档预算、禁放位置、模块结构成对
pnpm verify                 # 已包含上一条
```

机检失败时的处置顺序：先把历史流水/一次性计划移进 `archive/` 或 `reports/实施记录/`，再考虑合并重复段落；规则与机检口径（README 八段、产品文档 12 章、AC/BR/PERM 编号）任何情况下不得删改。
