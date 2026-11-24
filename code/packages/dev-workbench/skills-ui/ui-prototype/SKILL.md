---
title: 隔离原型与 Mock
name: ui-prototype
description: 生成或更新隔离原型、Manifest、Screen Spec 与 Mock 场景时使用；Use when building a runnable prototype in the project prototype store with manifest, screens, mock scenarios and screenshot evidence.
---

# 隔离原型与 Mock

生成可运行、可复现、可登记的设计版本。原型不是生产页面，也不是一张截图。

## 目录与版本

- 项目根 `.dsh-workbench/ui-prototypes/<designId>/v<version>/`；首次创建前由用户确认。
- 在 SuperAgent 隔离执行中，「项目根」指**当前执行工作区（隔离 Worktree）根**；产物只能写该根下的 `.dsh-workbench/...`，禁止写主仓库绝对路径或会话外路径。读取参考文件可以读主仓库，但 prototype/manifest/screenshot 必须落在当前工作区。
- 需求正文、模块 README、产品文档等来源资产从 `dsh_dev_get_workspace` 返回的 `workspaceRoot` 读取；不要要求这些未提交资产出现在隔离 Worktree，也不要因此把产物写到主仓库。
- 每个版本必须包含 `manifest.yaml`、`src/`、`screens/`、`mocks/scenarios/` 与 `evidence/`（截图放这里）。
- 已登记版本不可覆盖；修改创建新版本目录，version 连续递增。
- 不写 `workspace/`、生产源码目录、真实 API 或数据库。

## Manifest 至少包含

`schemaVersion`、`designId`、`workId`、`projectId`、`version`、`previousVersion`、`prototypePath`、`prototypeCommit`（如启用）、`entryRoute`、`screens[]`、`mockScenarios[]`、`viewports[]`、`evidence[]`、`sourceRefs[]`、`toolchain`、`createdAt`、`createdBy`。

每个 screen 至少包含：`screenId`、`name`、`route`、`purpose`、`screens 的 reachableStates[]`、`mockScenarioRefs[]`、`viewports[]`、`stableNodeIds[]`。可编辑元素使用 `data-dsh-ui-id`，同一 Manifest 内唯一。

## Mock

- 所有数据经 PrototypeDataAdapter 或项目等价适配层；组件不得直接 import fixture 或请求真实业务 API。
- 至少覆盖 `normal` 与适用的 `empty`、`loading`、`error`、`permission`；每个场景记录 `dataSource`（schema-derived / constraint-derived / synthetic / redacted / unknown）。
- 未匹配请求默认失败；不用改 fixture 掩盖功能缺陷；fixture 不含密钥、Cookie 或真实个人信息。

## 截图证据

- 每个关键 screen × viewport × scenario 至少一张截图；无法截图时明确写 `unverified`，不伪造。
- 截图写入 `evidence/`，并在 Manifest 的 `evidence[]` 中登记 screen/viewport/scenario/path/mediaType。

## 报告

用 `dsh_superagent_report` 汇报：manifest 路径、designId/version、checksum、覆盖的屏幕/场景/视口、截图数量、验证状态、未决问题。`deliverables` 非空，`artifacts` 至少包含 `kind=proposal`。

## 禁止

- 无响应按钮、假交互、「这里以后接接口」。
- 引用生产 API、真实主机或密钥。
- 依赖未安装时声称原型可运行；应返回 blocked 并保留静态产物。
- 用截图替代原型源码，或把浏览器 DOM 临时修改当最终资产。
