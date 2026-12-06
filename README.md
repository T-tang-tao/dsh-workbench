# DSH Workbench

<p align="center">
  <strong>把需求、设计、执行、证据与交付放进同一条可追溯的研发工作流。</strong>
</p>

<p align="center">
  <a href="https://github.com/T-tang-tao/dsh-workbench/releases"><img src="https://img.shields.io/github/v/release/T-tang-tao/dsh-workbench?display_name=tag" alt="Latest release"></a>
  <a href="https://github.com/T-tang-tao/dsh-workbench/actions/workflows/plugin-release.yml"><img src="https://img.shields.io/github/actions/workflow/status/T-tang-tao/dsh-workbench/plugin-release.yml?branch=dev" alt="Build status"></a>
  <img src="https://img.shields.io/badge/platform-DSH%20Web-5865F2" alt="DSH Web">
  <img src="https://img.shields.io/badge/license-see%20repository-lightgrey" alt="License">
</p>

DSH Workbench 是一个面向研发团队的 DSH Web 插件。它把项目资料、需求与方案、测试资产、执行结果和交付记录组织起来，并提供独立的 Work 工作域与 SuperAgent 任务编排能力。

**它不是单纯的测试报告页面，也不是一个会自动替你发布代码的 Agent。** 它的重点是让研发过程中的对象、状态、证据和人工决策彼此关联，同时保留清晰的责任边界。

> 当前插件版本：**0.1.6**（唯一版本来源：[`package.json`](code/packages/dev-workbench/package.json)）。

---

## 你可以用它做什么

| 工作区域 | 解决的问题 | 主要内容 |
| --- | --- | --- |
| **工作驾驶舱** | 当前项目进展与风险在哪里？ | 跨项目概览、项目状态、待处理事项、Agent 执行概况 |
| **需求** | 要解决什么问题？ | 需求基线、产品文档、项目资料、反馈与问题 |
| **方案** | 准备如何实现？ | 技术方案、开发任务 |
| **测试** | 如何证明行为正确？ | 功能用例、接口与场景、测试执行、缺陷与回归 |
| **交付** | 变更是否经过检查？ | 代码变更与评审 |
| **工作任务（Work）** | 一个跨领域目标如何推进和验收？ | Plan、Step、Run、Artifact、Decision |
| **智能任务（SuperAgent）** | 如何把任务交给 Agent 分阶段执行？ | 主控、Ticket、Worker、独立评估、授权与运行记录 |

## 工作方式

从需求到交付是一条可追溯路径，而不是要求每个项目都机械地经过相同步骤。方案与用例可以并行准备；测试结果必须有有效执行证据；缺陷修复后可重新回归。

<p align="center">
  <img src="code/docs/images/workbench-flow.svg" alt="从需求基线到方案、用例、执行、缺陷回归和交付的工作流" width="100%">
</p>

### 三个领域，各自负责

| 领域 | 拥有什么 | 不负责什么 |
| --- | --- | --- |
| **Workbench** | 项目、需求、方案、测试资产、Python 测试执行与项目证据 | 不拥有 Work 或 SuperAgent Ticket 的生命周期 |
| **Work** | 跨项目目标、版本化 Plan/Step、Run、Artifact、Decision 与完成门禁 | 不替代项目需求、缺陷或测试报告的权威数据 |
| **SuperAgent** | Ticket、Assignment、Session、Report、Eval、Policy 与执行审计 | 不直接接管 Workbench 资产，也不把 Session 结束等同于交付完成 |

<p align="center">
  <img src="code/docs/images/dsh-superagent-architecture-zh.svg" alt="Workbench、Work、SuperAgent、DSH Agent 与项目资产之间的系统关系" width="100%">
</p>

**关键原则**

- 项目需求、方案、用例和测试证据保存在项目工作区；它们仍是项目资产的权威来源。
- Work 有独立的状态和验收闭环，可关联零个或多个项目。
- SuperAgent 负责组织 Agent 执行；评估、授权和状态变更由 Host 控制。
- Git 推送与合并必须走受控流程并逐次人工审批；插件不自动部署。

## 安装与运行

### 方式一：安装正式 Release

1. 打开 [GitHub Releases](https://github.com/T-tang-tao/dsh-workbench/releases)，下载对应版本的 `dsh-dev-workbench-*.tgz` 和 `SHA256SUMS.txt`。
2. 在运行 DSH 的机器上校验下载包 SHA256。
3. 安装到 DSH Profile。以下以 Windows PowerShell 的 `test` Profile 为例：

```powershell
# 首次使用时创建独立测试 Profile（只需执行一次）
dsh --profile test --from-default-profile web --port 3094 --no-open

# 安装插件包
dsh plugin --profile test add .\dsh-dev-workbench-0.1.6.tgz

# 启动
dsh --profile test --port 3094 --no-open
```

首次认证请使用启动日志中打印的完整访问地址。进入工作台后，先在「项目配置」中选择项目资产目录和 Python 解释器。

### 方式二：从源码构建

环境要求：Node.js、pnpm（版本以 `code/package.json` 的 `packageManager` 为准）、Python（版本以 runtime 的 `pyproject.toml` 为准）及可用的 DSH 环境。

```powershell
cd code
pnpm install --frozen-lockfile
python -m pip install -r packages/dev-workbench/runtime/requirements.txt

# 类型检查、测试、构建与文档/内容检查
pnpm verify

# 打包单一插件
pnpm pack:plugin
```

构建产物位于仓库根目录的 `tmp/dev-workbench/artifacts/`。TestWorkbench 与 SuperAgent 在同一个插件包内，不需要分别安装。

### 本地更新 test Profile

在 `dev` 分支开发并需要同步本地测试实例时：

```powershell
cd code
pnpm dev:sync
```

该命令按项目脚本执行验证、打包、安装与实例同步。具体前置条件、备份和失败恢复方式见 [CI/CD 与本地同步说明](code/docs/ci-cd.md)。

## SuperAgent 执行安全

SuperAgent 的执行不是“启动一个 Agent 就算完成”。Host 管理 Worker 槽位、执行隔离、授权和停止确认：

1. 派发前检查并预留 Worker 槽位与项目执行隔离。
2. 执行期间通过 Session 绑定身份与写入权限。
3. 取消、失败或恢复时先撤销写入授权，再请求 Runtime 停止。
4. **只有底层执行停止得到确认，才释放执行隔离。**
5. 停止结果未知或失败时进入 quarantine，保留隔离并占用槽位，避免旧执行与新执行并发写入。

Worker 并发上限由 Host 配置控制，默认值为 1。槽位繁忙时任务排队；同一项目的冲突写执行由隔离租约阻止。具体状态、权限与恢复契约以 [SuperAgent 规格](code/docs/modules/superagent.md) 和实际实现为准。

## 项目结构

```text
dsh-workbench/
├── .github/workflows/       # GitHub Actions：验证、构建与 Release
├── code/                    # 插件源码工程与工程文档
│   ├── packages/
│   │   └── dev-workbench/   # 唯一插件包 dsh-dev-workbench
│   │       ├── src/
│   │       │   ├── client/  # 页面与交互
│   │       │   ├── host/    # Host 服务与工具
│   │       │   ├── work/    # Work 领域与完成门禁
│   │       │   ├── context/ # 项目上下文与 Context Manifest
│   │       │   ├── shared/  # 共享 API、服务端口与内部注册表
│   │       │   ├── ui-design/ # UI 设计对象与原型基线
│   │       │   └── superagent/ # Agent 编排与治理（client / host）
│   │       └── runtime/     # Python 测试与资产运行时
│   ├── docs/                # 工程架构、模块规格、数据模型
│   ├── scripts/             # 构建脚本
│   ├── tests/               # TypeScript 与 Python 测试
│   └── tools/               # 校验、打包与本地同步工具
└── workspace/               # 本仓库 dogfood 项目的资产工作区
```

## 开发与验证

在 `code/` 目录执行：

| 命令 | 用途 |
| --- | --- |
| `pnpm verify` | TypeScript 类型检查、测试、构建及客户端、文档、内容检查 |
| `pnpm verify:full` | 在 verify 基础上追加 Python runtime pytest |
| `pnpm pack:plugin` | 构建单一插件包 |
| `node tools/check-package.mjs` | 检查打包文件清单与包内容 |

建议从最新 `dev` 创建 `work/<task-id>-<name>` 分支，PR 目标为 `dev`。`master` 用于已验收内容的发布集成。构建产物不提交到仓库。

## 文档入口

需要深入了解时，从这里进入对应的权威文档：

- [工程文档地图](code/docs/README.md) — 文档索引与各领域权威来源。
- [工程架构](code/docs/architecture.md) — 代码模块、依赖边界与运行结构。
- [Workbench 规格](code/docs/modules/workbench.md) — 项目资产、页面与业务行为。
- [Work 规格](code/docs/modules/work.md) · [Work 数据模型](code/docs/work-data-model.md) — Work 生命周期、字段与持久化。
- [SuperAgent 规格](code/docs/modules/superagent.md) — Ticket、Worker、Eval、Policy 与授权边界。
- [CI/CD 说明](code/docs/ci-cd.md) — 开发包、正式 Release 与本地同步。
- [工程开发说明](code/README.md) — 本地开发、构建、安装与回滚。
- [仓库协作规则](AGENTS.md) · [工程规则](code/AGENTS.md) — 分支、目录与贡献约束。

---

<p align="center">
  <sub>DSH Workbench · 一个插件包，三个清晰的业务领域，一条可追溯的研发工作流。</sub>
</p>
