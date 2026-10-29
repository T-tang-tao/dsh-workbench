---
title: dsh-workbench 仓库说明
type: agent-guide
created: 2026-10-29
updated: 2026-10-29
status: active
audience: AI coding agents (进入 dsh-workbench 仓库时生效)
---

# dsh-workbench 仓库规则

本仓库是「开发工作台」项目的独立仓库，声明自身优先于 dsh-base 脚手架的 `AGENTS.md`；脚手架规则只在本仓库未规定时兜底（工具链通用约定）。

## 一、目录结构

```text
dsh-workbench/
├── AGENTS.md          ← 本文件
├── README.md          ← 人读说明
├── code/              ← 插件源码工程（DSH 插件 dsh-dev-workbench）
└── workspace/         ← 资产工作区（需求 / 方案 / 用例 / 测试资产 / 报告）
```

| 目录 | 放什么 |
|---|---|
| `code/` | 插件源码、构建配置、代码级单测、插件规格文档（`code/docs/modules/workbench.md`） |
| `workspace/` | 需求、方案、功能用例、pytest 用例与数据、测试环境、报告与证据 |

- **项目根目录** = 仓库根目录（本目录），即 `code` 与 `workspace` 的父目录。
- **资产工作区** = `workspace/`；`workspace/TEST_PROJECT.yaml` 的 `project.root` 为 `".."`，即仓库根。
- 本仓库在 dsh-base 脚手架中的位置是 `project/dsh-workbench/`；工作区清单登记项为 `path: dsh-workbench/workspace`。

## 二、路由

| 我要做什么 | 先读 | 验证 |
|---|---|---|
| 改插件行为 / 源码 | [code/AGENTS.md](code/AGENTS.md)、[code/docs/modules/workbench.md](code/docs/modules/workbench.md) | `code/` 内 `pnpm verify` |
| 改需求 / 方案 / 用例 / 资产 | [workspace/AGENTS.md](workspace/AGENTS.md) | 工作台页面 + `audit` |
| 打包与安装插件 | [code/README.md](code/README.md) | `pnpm pack:plugin` + SHA256 核对 |

## 三、硬约束

1. 业务规则单一真相源是 `code/docs/modules/workbench.md`；改行为先改规格再改代码。
2. 需求、方案、功能用例、测试资产一律走工作台页面提交，不手写资产 YAML 正文。
3. `code/` 不纳入 dsh-base 根 pnpm workspace；在 `code/` 内自行 `pnpm install` / `pnpm verify`。
4. 临时产物写本仓库 `tmp/<task-id>/{artifacts,cache,logs,profiles,scratch}/`；收尾只清理自己的任务目录。
5. 插件安装到 `test` Profile（端口 3094），不部署 desktop。
6. 资产路径始终相对 `workspace/`；代码与资产的分离由 `workspace/TEST_PROJECT.yaml` 的 `source.repo` / `assets.*` 承担。

## 四、冲突处理

文档与代码不一致时停下报告，不要猜；不要为了让两边一致而直接改写已稳定的资产正文。
