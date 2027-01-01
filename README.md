# DSH Workbench

<p align="center">
  <strong>让研发团队把需求、方案、测试、执行证据与交付记录连接成一条可追溯的工作流。</strong>
</p>

<p align="center">
  <a href="https://github.com/T-tang-tao/dsh-workbench/releases"><img src="https://img.shields.io/github/v/release/T-tang-tao/dsh-workbench?display_name=tag" alt="Latest release"></a>
  <a href="https://github.com/T-tang-tao/dsh-workbench/actions/workflows/plugin-release.yml"><img src="https://img.shields.io/github/actions/workflow/status/T-tang-tao/dsh-workbench/plugin-release.yml?branch=dev" alt="Build status"></a>
  <img src="https://img.shields.io/badge/platform-DSH%20Web-5865F2" alt="DSH Web">
  <img src="https://img.shields.io/badge/license-MIT-green" alt="License">
</p>

DSH Workbench 是一个面向研发团队的 **DSH Web / Desktop 插件**。它以项目为工作上下文，组织需求、技术方案、测试资产、执行结果、缺陷回归和交付评审；同时提供跨项目 Work 工作域，以及用于分阶段委派和治理 Agent 任务的 SuperAgent。

它解决的不是“再做一个看板”，而是让研发过程中的**工作对象、执行状态、证据和人工决策能够相互关联、持续追溯**。它不是独立的项目管理 SaaS，也不是会绕过审批自动发布代码的 Agent 平台。

> `dev` 当前开发候选版：**0.1.7-rc.3**，适配 DSH 0.3.0-rc.4。正式发布仍为 **0.1.6**（[Releases](https://github.com/T-tang-tao/dsh-workbench/releases)），候选版不等于正式发布。如需验收 RC3，请直接进入 [0.1.7-rc.3 预发布](https://github.com/T-tang-tao/dsh-workbench/releases/tag/v0.1.7-rc.3)，下载同一版本的插件包与校验清单；通用正式版下载不指向预发布。版本唯一来源是 [插件 package.json](code/packages/dev-workbench/package.json)。

## 适合什么场景

- 需要把需求、设计方案、测试用例和缺陷放在同一项目上下文中管理的研发团队。
- 需要运行 Python / pytest 自动化测试，并保留可核验执行结果和报告的团队。
- 需要跨项目跟踪目标、拆解步骤、收集产物并设置完成门禁的团队。
- 希望把 Agent 工作委派为有授权、有阶段、有独立评估和审计记录的任务，而不是只依赖一段聊天记录的团队。

Workbench 运行在 DSH Web 中，项目资料和测试资产保存在配置的外部工作区。它不是一个脱离 DSH 即可独立运行的 Web 应用。

## 能力概览

| 工作区域 | 你可以完成的工作 |
| --- | --- |
| **工作驾驶舱** | 查看跨项目进展、风险、待处理事项和 Agent 执行概况 |
| **需求** | 管理需求基线、产品文档、项目资料、反馈与问题 |
| **方案** | 维护技术方案和开发任务 |
| **测试** | 管理功能用例、接口与业务场景，执行自动化测试，跟踪缺陷与回归 |
| **交付** | 查看代码变更并开展评审 |
| **工作中心（Work）** | 将跨项目目标拆为 Plan / Step，关联 Run、Artifact、Decision，并按门禁验收 |
| **智能任务（SuperAgent）** | 将任务分阶段交给 Agent，由 Host 管理 Worker、授权、评估、审批和执行审计 |

### 从需求到交付

这是一条可追溯的参考工作流，不是要求每个项目机械地按固定顺序经过所有阶段。方案和用例可以并行准备；测试结论需要有效执行证据；缺陷修复后可以重新回归。

<p align="center">
  <img src="code/docs/images/workbench-flow.svg" alt="从需求基线到方案、用例、执行、缺陷回归和交付的参考工作流" width="100%">
</p>

## 安装和首次使用

### 安装前确认

你需要：

- 一个可正常启动的 **DSH Web** 环境，以及可用的 DSH CLI。
- 与插件包兼容的 DSH 版本。当前插件声明的 DSH 版本范围见 [插件 package.json](code/packages/dev-workbench/package.json) 的 `engines.dsh`。
- 能在 DSH 运行环境中访问的项目资产工作区。
- 无需预先安装 Python：首次启动会由 Workbench 自动下载、校验并准备隔离的 Python Runtime；失败可在页面查看诊断并手动重试。

### 1. 下载正式插件包

打开 [GitHub Releases](https://github.com/T-tang-tao/dsh-workbench/releases)，下载同一版本的：

- `dsh-dev-workbench-*.tgz`：插件安装包。
- `SHA256SUMS.txt`：对应安装包的 SHA256 校验清单。

不要把 GitHub Actions 中的开发构建 Artifact 当成正式 Release；两者用途不同。

### 2. 校验安装包

在 Windows PowerShell 中进入下载目录，执行：

```powershell
Get-FileHash .\dsh-dev-workbench-0.1.6.tgz -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

将命令输出的 SHA256 与清单中对应 `.tgz` 文件的值逐字符比对，一致后再安装。若版本不同，请将命令中的文件名替换为实际下载的文件名。

### 3. 创建专用 Profile 并安装

不预设部署目标。未指定时仅构建和校验。桌面端使用应用内插件入口。以下示例使用名为 `test` 的独立 Profile 和本机 3094 端口。首次创建 Profile 时才使用 `--from-default-profile`；它会从默认 Web Profile 创建配置，不要在日常启动时重复执行。

```powershell
# 仅首次创建 Profile
dsh --profile test --from-default-profile web --port 3094 --no-open

# 安装插件（替换为实际下载包的路径）
dsh plugin --profile test add .\dsh-dev-workbench-0.1.6.tgz

# 启动 DSH Web
dsh --profile test --port 3094 --no-open
```

首次认证请使用启动日志中打印的完整访问地址。更新插件时，先退出对应 DSH 实例，再对该 Profile 执行插件更新；不要重新创建 Profile。

### 4. 完成首次配置

进入 Workbench 后：

1. 打开侧栏中的「项目配置」。
2. 选择项目资产工作区目录。
3. 等待页面顶部显示的 Python Runtime 自动准备完成；失败时按提示重试或查看诊断。
4. 选择或接入一个项目，进入工作驾驶舱。
5. 从需求、方案、测试或交付区域开始维护项目工作。

工作区保存的是项目资料、需求、测试资产和报告等数据，不是插件源码目录。请为工作区选择稳定、可备份且 DSH 运行进程有读写权限的位置。

### 5. 开始日常工作

建议先从一个项目建立最小闭环：

1. 整理需求和项目资料，确认需求基线。
2. 根据需求准备技术方案和功能用例。
3. 在测试区域维护接口 / 场景资产，收集并执行真实测试项。
4. 根据执行证据跟踪缺陷并进行回归。
5. 在交付区域检查代码变更和评审记录。

需要推进跨项目目标时使用 Work；需要委派分阶段 Agent 任务时使用 SuperAgent。创建会话、接受任务或生成方案草稿都不等于业务交付完成。

## 关键边界与安全原则

Workbench、Work 和 SuperAgent 是三个独立业务领域，各自拥有明确的数据与生命周期边界：

| 领域 | 负责什么 | 不替代什么 |
| --- | --- | --- |
| **Workbench** | 项目、需求、方案、测试资产、Python 测试执行和项目证据 | 不拥有 Work 或 SuperAgent Ticket 的生命周期 |
| **Work** | 跨项目目标、版本化 Plan / Step、Run、Artifact、Decision 和完成门禁 | 不替代项目需求、缺陷或测试报告的权威数据 |
| **SuperAgent** | Ticket、Assignment、Session、Report、Eval、Policy 和执行审计 | 不接管 Workbench 项目资产，也不把 Session 结束视为交付完成 |

<p align="center">
  <img src="code/docs/images/dsh-superagent-architecture-zh.svg" alt="Workbench、Work、SuperAgent、DSH Agent 与项目资产之间的系统关系" width="100%">
</p>

需要特别注意：

- 项目需求、方案、用例和测试证据以项目工作区中的资产为准。
- Work 有独立的状态和验收闭环，可以关联零个或多个项目。
- SuperAgent 的授权、评估和状态流转由 Host 控制；Agent 不直接拥有这些治理权限。
- 取消或恢复任务时，只有底层执行停止得到确认，才会释放执行隔离；停止结果未知或失败时会保留隔离，避免旧执行与新执行发生冲突写入。
- Worker 并发上限由 Host 配置控制，默认值为 1；同一项目的冲突写执行受隔离租约约束。
- Git 推送与合并必须经过受控流程和逐次人工审批；插件不自动部署。

## 文档与深入阅读

| 想了解什么 | 从这里开始 |
| --- | --- |
| 快速了解工程、安装、构建与维护 | [工程开发说明](code/README.md) |
| 找到各领域的权威规格和数据模型 | [工程文档地图](code/docs/README.md) |
| 理解整体模块、依赖和运行结构 | [工程架构](code/docs/architecture.md) |
| 了解项目工作区、需求、测试和交付行为 | [Workbench 规格](code/docs/modules/workbench.md) |
| 了解跨项目 Work 生命周期与数据结构 | [Work 规格](code/docs/modules/work.md) · [Work 数据模型](code/docs/work-data-model.md) |
| 了解 Agent 任务编排、授权、评估和恢复 | [SuperAgent 规格](code/docs/modules/superagent.md) |
| 了解 CI、开发构建和正式发布 | [CI/CD 与发布说明](code/docs/ci-cd.md) |
| 了解仓库目录与贡献协作约束 | [仓库协作规则](AGENTS.md) · [工程规则](code/AGENTS.md) |

## 从源码构建

本节面向需要修改插件或参与开发的维护者。普通使用者应优先安装上面的正式 Release。

### 环境要求

- Node.js。
- pnpm **10.18.3**（版本由 `code/package.json` 的 `packageManager` 固定）。
- Python **3.12+**，用于 Python runtime 及完整验证。
- 可用的 DSH Web 环境，用于安装后的集成验收。

### 安装依赖、验证和打包

在仓库根目录执行：

```powershell
cd code
pnpm install --frozen-lockfile
python -m pip install -r packages/dev-workbench/runtime/requirements.txt

# 类型检查、单元测试、构建及文档/内容检查
pnpm verify

# 在基础验证上追加 Python runtime pytest
pnpm verify:full

# 打包单一 DSH 插件
pnpm pack:plugin
node tools/check-package.mjs
```

默认构建产物位于仓库根目录的 `tmp/dev-workbench/artifacts/`。TestWorkbench 和 SuperAgent 在同一个插件包中，不需要分别安装。

### 本地同步 test Profile

在 `dev` 分支开发并需要同步本地测试实例时：

```powershell
cd code
pnpm dev:sync
```

该命令执行验证、打包、包内容检查、test Profile 更新和安装结果核对。它面向维护者的本地测试环境，不是普通用户的安装方式。细节、备份和失败恢复方式见 [CI/CD 与本地同步说明](code/docs/ci-cd.md)。

## 项目结构

```text
dsh-workbench/
├── .github/workflows/       # GitHub Actions：验证、构建与 Release
├── code/                    # 插件源码、构建配置、测试与工程文档
│   ├── packages/
│   │   └── dev-workbench/   # 唯一插件包 dsh-dev-workbench
│   │       ├── src/         # client、host、work、context、shared、ui-design、superagent
│   │       └── runtime/     # Python 测试与资产运行时
│   ├── docs/                # 架构、模块规格、数据模型与工程指南
│   ├── scripts/             # 构建脚本
│   ├── tests/               # TypeScript 与 Python 测试
│   └── tools/               # 校验、打包与本地同步工具
└── workspace/               # 本仓库 dogfood 项目的资产工作区
```

## 贡献与验证

- 日常开发从最新 `dev` 创建 `work/<task-id>-<name>` 分支，PR 目标为 `dev`。
- 行为变化先核对并更新对应领域规格；不要把需求资产、测试报告或构建产物提交到源码目录。
- `pnpm verify` 是基础工程验证；`pnpm verify:full` 额外运行 Python runtime 测试。
- 离线构建通过不代表 DSH Web 页面、Agent 会话或真实项目测试已完成在线验收。

CI 在 `dev` 更新时运行验证并上传开发构建 Artifact；正式 GitHub Release 由版本 tag 触发。发布约定见 [CI/CD 说明](code/docs/ci-cd.md)。

---

<p align="center">
  <sub>DSH Workbench · 一个插件包，三个清晰的业务领域，一条可追溯的研发工作流。</sub>
</p>
