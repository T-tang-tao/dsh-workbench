# dsh-workbench

开发工作台：把需求、方案、测试执行与交付串成一条可追溯闭环的 DeepSeek Harness（DSH）Web 插件。

资产留在项目自己的目录里——需求、产品文档、功能用例、接口与场景、测试环境与报告都是普通文件。插件读取这些文件、执行 pytest、调度 Agent，并把结果呈现在页面上，不另存一份权威副本。

当前版本：`0.1.6`（以 `code/packages/dev-workbench/package.json` 为准）；正式包见 [GitHub Releases](https://github.com/T-tang-tao/dsh-workbench/releases)。

## 整体架构

一个插件包 `dsh-dev-workbench` 内含三块业务：Workbench（项目资产与测试）、Work（统一工作与验收闭环）、SuperAgent（Agent 任务编排）。三者各有独立存储与状态机，通过 shared ports / InternalRegistry 协作，不互相改写对方状态。

```mermaid
flowchart TB
    subgraph UI["浏览器 · DSH Web"]
        C1["Workbench 页面<br/>驾驶舱 / 需求 / 方案 / 测试 / 交付"]
        C2["工作任务<br/>Work 列表与详情"]
        C3["智能任务<br/>看板 / Run Center"]
    end
    subgraph HOST["Cordis Host（lib/host.js）"]
        H1["testWorkbench Remote<br/>任务管理 · 工具注册 · Python 调用"]
        H2["Work Service（同属 testWorkbench Remote）<br/>CAS · 完成门禁 · Run 适配"]
        H3["superagent Remote<br/>Ticket · Dispatch · Eval · Policy"]
        CTX["Context 服务<br/>项目上下文 · Context Manifest"]
        REG["shared ports + InternalRegistry"]
    end
    subgraph RT["Python runtime"]
        PY["资产读取 · collect/run · 报告 · audit"]
    end
    subgraph DATA["持久化"]
        S1[("dev_workbench<br/>任务 · 反馈流 · Issues 同步")]
        S2[("dev_workbench_works")]
        S3[("dev_workbench_superagent")]
        WS[["项目工作区文件<br/>requirements.yaml · 产品文档 · 用例 · reports/"]]
    end
    AG["DSH 原生 Agent 会话<br/>8 个 Preset + Skills"]

    C1 --> H1
    C2 --> H2
    C3 --> H3
    H1 --> PY --> WS
    H1 --> S1
    H2 --> S2
    H3 --> S3
    H2 & H3 --> CTX --> REG --> H1
    H2 -.->|"Run 适配（只投影）"| H3
    H3 --> AG
    C1 -.->|"交接任务"| AG
```

## 工作流

### 需求交付链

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
```

方案与开发、功能用例是并行分支，写不写代码都不阻塞用例设计。执行结果与版本计划不在驾驶舱项目资产快照里，执行与验收阶段没有有效证据时显示待确认。

跨项目或独立目标从「工作任务」创建为统一 Work，可不关联 Project，也可关联一个或多个 Project；Work 详情跟踪 Plan、Step、Run、Artifact 与验收。Work 状态独立于 SuperAgent Ticket、Session、Workbench Task 和测试 Run；Work 完成不自动改变需求、缺陷或项目阶段。

### Work 执行闭环

```mermaid
flowchart LR
    subgraph LIFE["Work 状态"]
        direction LR
        dr[draft] --> rd[ready] --> ip[in_progress]
        ip --> wh[waiting_human] --> ip
        ip --> bl[blocked] --> ip
        ip --> fl[failed] --> rd
        ip --> cp([completed])
        dr & rd & ip & wh & bl --> cc([canceled])
    end
    subgraph LOOP["Plan → Step → Run → Artifact"]
        direction LR
        P["Plan v1..n<br/>接受需 Decision"] --> S["Step（DAG）"]
        S --> R["Run<br/>Agent / Task / Python 适配"]
        R -->|"Context Manifest + Evidence"| V{"显式验收<br/>最新成功 Run"}
        V -->|通过| A["Artifact 版本<br/>评审 Decision"]
        A -->|"批准的 Promotion"| PA["正式资产<br/>需求草稿 / 方案 / 缺陷"]
        V -->|失败| R
    end
    LOOP -->|"服务端重算完成门禁"| cp
```

完成门禁由服务端重算：最新 Plan 已接受且完成、每个 Step 成功（或带理由跳过）并绑定最新成功 Run、测试 Run 有完整归档与有效通过、没有待决 Decision 或未成功 Promotion。细节见 [Work 规格](code/docs/modules/work.md)。

## SuperAgent 架构

SuperAgent 是单插件内的任务编排模块：主控创建和规划 Ticket，Worker 按阶段执行，Host 负责 Eval、独立审核、授权、排队、恢复和执行隔离。全局 Worker 槽位可配置，默认 1；手动启动、审核、重试与队列派发共用槽位预留，达到上限时 Ticket 排队。执行隔离按规范化项目根协调租约：同一项目的写执行互斥，读执行可共享；Git 项目优先使用独立 Worktree，非 Git 项目使用隔离目录，无法建立独立写工作区时不会回退到共享写入。停止流程先撤销 Session 写入授权，再请求 Runtime 停止；只有收到可判定的停止确认才释放隔离。停止超时、失败或状态未知时进入 quarantine，保留隔离并继续占用 Worker 槽位，避免旧执行与新执行并发写入。Host 启动恢复会核验旧 Session 的底层执行状态，不能仅凭账本终态释放租约。当前支持只读 Capability Catalog、Run Center 和迁移对账演练；演练不执行真实迁移，也不切换数据真相源。SuperAgent Ticket 与 Work 是独立业务实体，Run/Session 结束不代表 Work 完成。当前不提供动态 Agent、定时或外部事件触发，以及自动推送、合并和部署。Git 推送与合并必须走受控 Git 流程并经逐次人工审批。

![SuperAgent 架构与任务流转](code/docs/images/dsh-superagent-architecture-zh.svg)

Ticket 状态流转（权威定义见 [SuperAgent 规格 §4](code/docs/modules/superagent.md)）：

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> PLANNING: 主控规划
    PLANNING --> READY: 计划确认
    READY --> ASSIGNED: 槽位空闲 / 人工启动
    ASSIGNED --> IN_PROGRESS: Worker 收到
    IN_PROGRESS --> REVIEW: Report → Eval 通过
    REVIEW --> COMPLETED: PASS 且全部阶段完成
    REVIEW --> READY: PASS 并继续下一阶段
    REVIEW --> PAUSED: 仅通过
    REVIEW --> BLOCKED: FAIL / INCOMPLETE
    IN_PROGRESS --> BLOCKED: 失败 / 缺证据 / 待审批
    BLOCKED --> READY: 重试（≤ maxAttempts）
    PAUSED --> READY: 继续
    BLOCKED --> FAILED: 人工终止
    READY --> CANCELLED: 取消
    BLOCKED --> CANCELLED: 取消
    COMPLETED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

## 发布流程

```mermaid
flowchart LR
    W["work/* 分支"] -->|"PR"| D["dev"]
    D -->|"push"| CI["GitHub Actions<br/>pnpm verify → pack:plugin → check-package"]
    CI --> AR["Actions Artifact<br/>dsh-dev-workbench-&lt;ver&gt;.tgz"]
    D -->|"验收后合入"| M["master"]
    M -->|"tag v&lt;ver&gt;"| CI2["同一流水线 + 版本一致性校验"]
    CI2 --> REL["GitHub Release<br/>tgz + SHA256SUMS.txt"]
```

构建产物不提交进仓库；详见 [CI/CD 说明](code/docs/ci-cd.md)。

## 能做什么

- **工作首页**：查看跨项目风险、待办和 Agent 执行概况，并下钻到项目生命线、共同资产与工作任务。
- **工作任务**：创建与管理统一 Work；Work 可无项目启动或关联多个项目，按版本化 Plan/Step 组织执行，以 Run、Artifact、Decision 留下来源、证据与验收。它与 SuperAgent Ticket、Workbench Task 和 Python 测试 Run 各自保持独立状态。
- **需求**：需求、产品文档、项目资料、问题。需求先写草稿，人工评审后才进基线。
- **方案**：技术方案、开发任务。
- **测试**：测试用例、测试分析、接口与场景、测试执行、缺陷。
- **交付**：代码变更与评审。
- **智能任务**：SuperAgent 主控与 Worker 编排，具有独立审核和授权门禁、执行隔离、运行诊断；它读取项目能力目录与上下文，不接管 Work 或 Workbench 资产的真相源。
- **工作台配置 · 项目配置 / Agent 中心 · 执行记录**：设置项目数据与 Python 解释器，查看 Agent 执行记录。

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
| `.github/workflows/` | CI/CD：`dev` push 构建 Artifact，`v*.*.*` tag 发布 Release。 |
| `code/` | 插件工程：`packages/dev-workbench`（唯一插件包）、`docs/` 工程文档、`scripts/` 构建、`tools/` 校验与打包、`tests/python` runtime 测试。 |
| `workspace/` | 工作台自己的 dogfood 资产：需求、产品文档、功能用例、测试环境与报告。 |

插件包 `code/packages/dev-workbench/` 内部：

| 路径 | 职责 |
|---|---|
| `src/client/` | Workbench 与工作任务页面（React） |
| `src/host/` | Cordis Host：`testWorkbench` Remote、任务、工具、Python 调用 |
| `src/work/` | Work 领域：模型、仓储、服务、门禁、旧 Ticket/Plan 与 Run 适配器 |
| `src/context/` | 项目上下文读取与 Context Manifest |
| `src/superagent/` | SuperAgent：`client/` 看板与 Run Center、`host/` 调度/评估/治理/隔离、`shared/` 契约 |
| `src/shared/` | Host 与客户端共享的 API、错误、ports 与 InternalRegistry |
| `runtime/` | Python runtime（CLI、collect/run、报告、audit） |
| `cordis.patch.yml`、`skills/`、`templates/` | 8 个 Agent Preset、随包 Skills、新项目模板 |

## 开发

```powershell
cd code
pnpm install
pnpm verify          # typecheck + test + build + check-client / check-theme-tokens / check-docs / check-content / lint:content
pnpm verify:full     # verify + Python runtime pytest，交付前必跑
pnpm pack:plugin
```

分支规则：从最新 `dev` 切 `work/<task-id>-<name>`，PR 目标固定为 `dev`；`master` 只接收 `dev` 上已验收的整体合入。完整规则见 [仓库规则](AGENTS.md)。

## 文档

- [文档地图](code/docs/README.md)：唯一工程文档索引与真相源矩阵。
- [Workbench 规格](code/docs/modules/workbench.md) · [SuperAgent 规格](code/docs/modules/superagent.md) · [Work 规格](code/docs/modules/work.md) · [Work 数据模型](code/docs/work-data-model.md)：当前行为与数据契约。
- [工程架构](code/docs/architecture.md) · [CI/CD 与发布](code/docs/ci-cd.md) · [归档索引](code/docs/archive/README.md)：代码边界、发布与历史材料入口。
- [工程说明](code/README.md)：开发、构建、打包、安装与回滚。
- [仓库规则](AGENTS.md) · [工程规则](code/AGENTS.md) · [资产规则](workspace/AGENTS.md)：按作用域执行。
