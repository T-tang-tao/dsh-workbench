---
title: dsh-workbench
type: project-readme
created: 2026-10-29
updated: 2026-10-29
status: active
---

# dsh-workbench

开发工作台项目的独立仓库。仓库根是**项目根目录**，下分 `code/` 与 `workspace/`。

## 目录

| 目录 | 作用 |
|---|---|
| `code/` | DSH 插件源码工程，发布单元 `dsh-dev-workbench`。规格见 `code/docs/modules/workbench.md`。 |
| `workspace/` | 资产工作区：需求、方案、功能用例、pytest 用例与数据、测试环境、报告与证据。 |

在 dsh-base 脚手架中，本仓库位于 `project/dsh-workbench/`，并由工作区清单 `project/DEV_WORKSPACE.yaml` 登记为 `path: dsh-workbench/workspace`。

## 常用命令

在 `code/` 下执行：

```powershell
pnpm install
pnpm verify          # typecheck + test + build + check-client
pnpm pack:plugin     # 产出 tmp/<task-id>/artifacts/dsh-dev-workbench.tgz
node tools/check-package.mjs
```

资产自检（Python runtime CLI）：

```powershell
python code/packages/dev-workbench/runtime/cli.py assets --workspace <dsh-base>/project --project dsh-workbench --json
python code/packages/dev-workbench/runtime/cli.py audit --workspace <dsh-base>/project --project dsh-workbench --json
```

## 安装到 test Profile

```powershell
dsh plugin --profile test remove
dsh plugin --profile test add <tgz 路径>
dsh --profile test --port 3094 --no-open
```

DSH 进程的工作目录应设为 dsh-base 仓库根，使默认工作区根 `project`（相对路径）解析到 `<dsh-base>/project`。

## 规则

见 [AGENTS.md](AGENTS.md)、[code/AGENTS.md](code/AGENTS.md)、[workspace/AGENTS.md](workspace/AGENTS.md)。
