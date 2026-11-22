# dsh-workbench

开发工作台：把需求、方案、测试执行与交付串成一条可追溯闭环的 DeepSeek Harness（DSH）Web 插件。

资产留在项目自己的目录里——需求、产品文档、功能用例、接口与场景、测试环境与报告都是普通文件。插件读取这些文件、执行 pytest、调度 Agent，并把结果呈现在页面上，不另存一份权威副本。

## 工作流

需求交付链展示需求从基线进入方案、用例、测试与缺陷闭环的路径；它不是所有 Work 的生命周期。项目驾驶舱按资产快照展示此交付链的阶段与质量门禁，不从缺失证据推断通过。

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
    C -.->|"项目研发模式为 none"| E
```

项目研发模式为「不需要开发」时，需求交付链跳过方案与开发，不影响用例设计。执行结果与版本计划不在驾驶舱项目资产快照里，执行与验收阶段没有有效证据时显示待确认。

跨项目或独立目标从「工作中心」创建为统一 Work，可不关联 Project，也可关联一个或多个 Project；Work 详情跟踪 Plan、Step、Run、Artifact 与验收。Work 状态独立于 SuperAgent Ticket、Session、Workbench Task 和测试 Run；Work 完成不自动改变需求、缺陷或项目阶段。

## SuperAgent 架构

SuperAgent 是单插件内的任务编排模块：主控创建和规划 Ticket，Worker 按阶段执行，Host 负责 Eval、独立审核、授权、排队、恢复和执行隔离。全局 Worker 槽位可配置，默认 1；槽满时 Ticket 排队。当前支持只读 Capability Catalog、Run Center 和迁移对账演练；演练不执行真实迁移，也不切换数据真相源。SuperAgent Ticket 与 Work 是独立业务实体，Run/Session 结束不代表 Work 完成。当前不支持多 Worker 并发执行、动态 Agent、定时或外部事件触发，以及自动推送、合并和部署。Git 推送与合并必须走受控 Git 流程并经逐次人工审批。

![SuperAgent 架构与任务流转](code/docs/images/dsh-superagent-architecture-zh.svg)

## 能做什么

- **工作驾驶舱**：查看跨项目风险、待办和 Agent 执行概况，并下钻到项目生命线、共同资产与工作任务。
- **工作中心**：创建与管理统一 Work；Work 可无项目启动或关联多个项目，按版本化 Plan/Step 组织执行，以 Run、Artifact、Decision 留下来源、证据与验收。它与 SuperAgent Ticket、Workbench Task 和 Python 测试 Run 各自保持独立状态。
- **需求**：需求列表、产品文档、项目资料、Issues。需求先写草稿，人工评审后才进基线。
- **方案**：技术方案、开发任务。
- **测试**：测试用例、测试分析、接口与场景、测试执行、缺陷管理。
- **交付**：代码变更与评审。
- **智能任务**：SuperAgent 主控与 Worker 编排，具有独立审核和授权门禁、执行隔离、运行诊断；它读取项目能力目录与上下文，不接管 Work 或 Workbench 资产的真相源。
- **项目配置 / Agent 执行记录**：页头入口，管理项目与 Python 解释器，查看 Agent 执行的任务。

执行结果采用分层结论：Work/任务状态、运行证据完整性、测试质量结论分别判定；测试只有在有效归档和质量检查通过时才能作为通过证据。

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

- [文档地图](code/docs/README.md)：唯一工程文档索引与真相源矩阵。
- [Workbench 规格](code/docs/modules/workbench.md) · [SuperAgent 规格](code/docs/modules/superagent.md) · [Work 规格](code/docs/modules/work.md) · [Work 数据模型](code/docs/work-data-model.md)：当前行为与数据契约。
- [工程架构](code/docs/architecture.md) · [归档索引](code/docs/archive/README.md)：代码边界与历史材料入口。
- [工程说明](code/README.md)：开发、构建、打包、安装与回滚。
- [仓库规则](AGENTS.md) · [工程规则](code/AGENTS.md) · [资产规则](workspace/AGENTS.md)：按作用域执行。
