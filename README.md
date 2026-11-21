# dsh-workbench

开发工作台：把需求、方案、测试执行与交付串成一条可追溯闭环的 DeepSeek Harness（DSH）Web 插件。

资产留在项目自己的目录里——需求、产品文档、功能用例、接口与场景、测试环境与报告都是普通文件。插件读取这些文件、执行 pytest、调度 Agent，并把结果呈现在页面上，不另存一份权威副本。

## 方向 C 重构计划（当前范围已收尾）

方向 C 当前登记的 31 项实现任务（DC-P1-001～DC-P6-006）已合入本地 `dev`。最新 `dev` 已完成全量验证、打包、`test` Profile（3094）安装、关键产物 SHA256 核对和 Work / Project / Artifact 浏览器验收；P6-007/P7 暂不启动。历史设计、状态和派单资料已归档到 [方向 C 计划归档](code/docs/archive/plans/2026-11-direction-c/README.md)。后续若恢复开发，应从最新 `dev` 创建专属分支并通过 PR 合入 `dev`。

## 工作流

一条需求在工作台里的主流程：每步只有一个出口，其他需求还是草稿、方案未定稿都不阻塞已启用需求的并行分支。

```mermaid
flowchart TD
    A["S1 需求起草<br/>需求列表写 draft"] --> B["S2 需求基线<br/>评审通过 → active，计入覆盖率"]
    B --> C["S3 方案与开发<br/>技术方案 / 开发任务 / 代码变更"]
    B --> D["S4 功能用例<br/>功能用例与接口场景，评审后作为验收依据"]
    C --> E["S5 执行与验收<br/>pytest 执行，证据归档到 reports/"]
    D --> E
    E --> F{"未关闭缺陷 > 0 ?"}
    F -- 是 --> G["缺陷管理<br/>修复后重跑回归"]
    G --> E
    F -- 否 --> H["S6 缺陷闭环完成<br/>可以交付"]
    C -.->|"需求 code_impact 为 none 或项目研发模式为 none"| E
```

工作驾驶舱按同一份项目资产快照显示主流程停在哪一步以及质量门禁状态；执行结果与版本计划不在快照里，S5 之后不给通过结论，没有证据的阶段显示待确认。研发模式为「不需要开发」时整段跳过方案与开发，不影响用例设计。

## SuperAgent 架构

SuperAgent 负责把主控会话中的目标转成可跟踪任务，由编排层调度 Worker 执行，并通过评估、决策与人工审批形成闭环。支持 Worker 槽位排队、执行重试和消息持久投递；首期边界为单 Worker、阶段串行。

![SuperAgent 架构与任务流转](code/docs/images/dsh-superagent-architecture-zh.svg)

## 能做什么

- **工作驾驶舱**：跨项目汇总需求、用例、接口与场景、计划与缺陷数量，可下钻到单个项目。
- **需求**：需求列表、产品文档、项目资料、Issues。需求先写草稿，人工评审后才进基线。
- **方案**：技术方案、开发任务。
- **测试**：测试用例、测试分析、接口与场景、测试执行、缺陷管理。
- **交付**：代码变更与评审。
- **项目配置 / Agent 执行记录**：页头入口，管理项目与 Python 解释器，查看 Agent 执行的任务。

测试结论分层显示：任务状态、证据完整性、质量结论都通过才算通过；零执行、证据缺失或 P0 跳过都不算。

## 安装

前置：DSH 版本以 `code/packages/dev-workbench/package.json` 的 `peerDependencies` 为准，Python 版本以 `code/packages/dev-workbench/runtime/pyproject.toml` 的 `requires-python` 为准；从源码构建另需 pnpm（版本见 `code/package.json` 的 `packageManager`）。示例为 Windows PowerShell。

### 从 Release 安装（推荐）

插件版本以 `code/packages/dev-workbench/package.json` 为准。Release 附件只有一个插件包与校验清单：TestWorkbench 与 SuperAgent 同在这一个包里。

| 附件 | 内容 |
|---|---|
| `dsh-dev-workbench-*.tgz` | 工作台（含智能任务编排），必需 |
| `SHA256SUMS.txt` | 插件包的 SHA256 |

```powershell
# 1. 下载附件到同一目录；用通配符定位插件包，并核对 SHA256 与 SHA256SUMS.txt 一致
$tgz = (Get-Item .\dsh-dev-workbench-*.tgz).FullName
Get-FileHash $tgz -Algorithm SHA256

# 2. 首次准备 test Profile，只需一次（--from-default-profile 会重建该 Profile）
dsh --profile test --from-default-profile web --port 3094 --no-open

# 3. 安装并启动
dsh plugin --profile test add $tgz
dsh --profile test --port 3094 --no-open
```

Release 列表见 <https://github.com/T-tang-tao/dsh-workbench/releases>。

### 从源码构建

```powershell
cd code
pnpm install --frozen-lockfile
python -m pip install -r packages/dev-workbench/runtime/requirements.txt
pnpm verify
pnpm pack:plugin                     # 产物在仓库根 tmp/dev-workbench/artifacts/
```

- `pnpm pack:plugin` 只产出一个包 `dsh-dev-workbench.tgz`（TestWorkbench 与 SuperAgent 在同一包内），默认落在仓库根 `tmp/dev-workbench/artifacts/`；安装步骤同上。
- 打开 `http://127.0.0.1:3094/`，首次认证用启动日志第一行的完整地址；进入后先到「项目配置」选择资产目录与 Python 解释器。
- 更新时先停掉 test 实例，`dsh plugin --profile test remove dsh-dev-workbench` 再重新 `add`；首次建 Profile、迁移与卸载的完整说明见 [code/README.md 安装与回滚](code/README.md#安装与回滚)。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `code/` | 插件工程：`packages/dev-workbench`（唯一插件包，含 TestWorkbench 页面、SuperAgent 业务模块、Python runtime、Agent 预设与 Skills）、`docs/` 工程文档、构建与校验脚本。 |
| `workspace/` | 工作台自己的资产：需求、产品文档、功能用例、测试环境与报告。 |

## 开发

```powershell
cd code
pnpm install
pnpm verify          # typecheck + test + build + check-client / check-theme-tokens / check-docs / check-content / lint:content
pnpm pack:plugin
```

## 文档

- [文档地图](code/docs/README.md)：文档分层、唯一真相源与归档规则，从这里进入全部工程文档。
- [Workbench 规格](code/docs/modules/workbench.md) · [SuperAgent 规格](code/docs/modules/superagent.md)：当前业务行为的权威来源。
- [架构图](code/docs/images/dsh-superagent-architecture-zh.svg) · [工程架构](code/docs/architecture.md)：任务编排图与代码导航。
- [工程说明](code/README.md)：开发、构建、打包、安装与回滚。
- [仓库规则](AGENTS.md) · [工程规则](code/AGENTS.md) · [资产规则](workspace/AGENTS.md)：按作用域执行。
