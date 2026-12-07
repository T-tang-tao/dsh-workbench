---
title: 开发工作台工程架构
type: architecture
status: active
---

# 开发工作台工程架构

本文是开发者和开发 Agent 的代码导航，不替代[功能规格](modules/workbench.md)。完整文档入口见[文档地图](README.md)。业务规则与实现不一致时按项目规则停止并报告；历史实施记录见[实施进度](implementation-progress.md)。

## 项目边界

项目根包含独立插件工程 `code/` 和 dogfood 资产区 `workspace/`。项目清单 `workspace/TEST_PROJECT.yaml` 的 `project.root` 指向项目根，`source.repo` 指向 `code/`；资产路径相对 `workspace/`。需求、方案、功能用例和报告不以本工程文档为权威来源。

## 代码组成

| 位置 | 职责 |
| --- | --- |
| `packages/dev-workbench/src/client/` | React 页面、导航、客户端状态、Agent 任务载荷和原生会话交接。 |
| `packages/dev-workbench/src/superagent/` | DSH Workbench 单插件内的 SuperAgent 业务模块：Ticket/Assignment/Session/Eval/Policy 账本、主控与 Worker 原生会话编排、智能任务页面；对外 Remote namespace 仍为 `superagent`。 |
| `packages/dev-workbench/src/host/` | Cordis Host 服务、Remote 接口、工具注册、任务管理与 Python runtime 调用；唯一的 host `apply` 中 TestWorkbench 先于 SuperAgent 注册。 |
| `packages/dev-workbench/src/shared/` | Host 与客户端共用的 API 契约、错误类型、内部服务端口与 InternalRegistry；TestWorkbench 与 SuperAgent 通过内部接口协作，不经 `ctx.get('testWorkbench')`。 |
| `packages/dev-workbench/src/work/` | 独立 Work Domain 的模型、CAS 服务、只读旧 Ticket/Plan 适配、Run 执行器适配与完成门禁；不拥有 Ticket、Workbench Task、Python 报告或项目资产正文。当前行为见[Work 规格](modules/work.md)，字段与持久化见[Work 数据模型](work-data-model.md)。 |
| `packages/dev-workbench/src/context/` | 项目上下文读取（`project-context-service`）与 Run 执行前的 Context Manifest 构建（来源、revision、checksum、新鲜度），不复制资产正文。 |
| `packages/dev-workbench/src/ui-design/` | UI 设计对象、原型快照存储、Manifest 校验、静态证据读取与 Work 基线服务；不拥有 Ticket、Work 或审批状态，不写生产源码。 |
| `packages/dev-workbench/runtime/` | Python 项目资产、环境、测试收集与执行、报告和审计；`core/` 为执行内核，`testrunner/` 为测试作者可见的引擎（api/perf 与 fixtures）。 |
| `packages/dev-workbench/cordis.patch.yml`、`skills/` | 插件注册的 Agent 预设及随包技能。 |
| `packages/dev-workbench/templates/` | 初始化项目和文档所用模板；渲染规则以功能规格与初始化代码为准。 |
| `scripts/`、`tools/` | 构建、校验和打包工具；`.github/workflows/plugin-release.yml` 复用同一组命令做 CI 与发布（见 [CI/CD](ci-cd.md)）。 |

```mermaid
flowchart LR
    UI["client/ · superagent/client/"] --> TW["testWorkbench Remote<br/>host/ + work/ + context/"]
    UI --> SA["superagent Remote<br/>superagent/host/"]
    SA -->|"registry.require('workbench')"| TW
    TW --> PY["runtime/（Python）"] --> FS[["项目工作区文件"]]
    TW --> D1[("dev_workbench* / dev_workbench_works")]
    SA --> D2[("dev_workbench_superagent")]
    SA --> AG["DSH 原生 Agent 会话"]
```

页面经共享 API 调用 Host；Host 负责受管任务及调用 Python runtime；runtime 读取项目清单指定的外部资产。Agent 交接使用原生会话，任务被接受不代表执行或验收完成。正式测试结果需结合任务状态、归档完整性与实际结论判断。

TestWorkbench 与 SuperAgent 同属唯一发布包 `dsh-dev-workbench`（一个 tgz、一个产品入口、一份 `cordis.patch.yml`），共享仓库级构建/打包脚本。两者保留各自的 storage domain 与 Remote namespace（`testWorkbench`、`superagent`），页面、导航与入口 order/图标零改动；模块间通过 shared ports 与 InternalRegistry 注入协作，TestWorkbench 在唯一 host apply 中先注册，SuperAgent 经 `registry.require('workbench')` 取内部只读接口，不再使用 `ctx.get('testWorkbench')`。`ctx.get` 只用于 DSH 平台服务（storageDomain/tools/sessionController 等）。项目上下文与 Manifest 已有实现；独立 Quality port 并非现行 Eval 真相源。长期分层和迁移边界见[工作台引擎边界](design/workbench-engine-boundary.md)。SuperAgent 的行为与边界见[规格](modules/superagent.md)。

## 开发与验证

先读[工程规则](../AGENTS.md)及[功能规格](modules/workbench.md)，改行为先改规格。命令与打包说明以[工程说明](../README.md)和 `package.json` 为准；在 `code/` 内运行 `pnpm verify`。Python 环境按 `packages/dev-workbench/runtime/requirements.txt` 准备。离线检查不替代真实 Host、Agent 和页面验收；生成的 `lib/` 不手改。构建每次先清理 `lib/types` 与 `lib/types-client` 再编译，并在编译后校验输出都能对应到现存 `src/` 源文件：删除源文件后不得残留旧声明或旧 JS；陈旧产物视为构建失败而不是可忽略噪声。`node tools/check-package.mjs` 除文件清单外还逐文件比对 tgz 内容与工作树 SHA256：打包早于源码改动（机检全绿但装旧逻辑）属于打包失败。

`docs/archive/plans/`（一次性计划落地后的归档处，索引见 `docs/archive/README.md`）和[实施记录](implementation-progress.md)保留历史方案与证据，不将历史计划当作当前业务规格或现行开发任务。
