---
title: Workbench 引擎边界与首轮演进决策
type: design
status: draft
updated: 2026-12-07
issues: 128
---

# Workbench 引擎边界与首轮演进决策

本页记录 #128 的静态代码边界及逐步演进决策，不宣称完成外部源码对标、真实环境验证或通用引擎交付。维护约束看[工程架构](../architecture.md)，实际业务行为看对应模块规格。

## 当前权威与依赖

| 能力 | 现有入口与权威 | 观察与下一步 |
|---|---|---|
| 目标、计划、Run、Artifact、Decision | `work/service.ts` 的 WorkService 与 Work repository；领域规格见 [Work](../modules/work.md) | 保留独立 Work 生命周期；不从 Ticket 成功推断 Work 验收 |
| Agent 派发、取消、恢复 | `superagent/host/service.ts`、`dispatch.ts`、`runtime.ts`、`recovery.ts` | SuperAgent 持有 Ticket／Assignment／Session 投影事实；DSH 是宿主适配，不是领域状态权威 |
| Context | `context/context-manifest-service.ts` 的 buildContextManifest，来源由 `project-context-service.ts` 提供 | 已有来源、revision、checksum；跨阶段预算与恢复策略待测 |
| 工具与 Runtime | `host/index.ts` 组合 Cordis Remote、端口及 Python 调用；`host/runtime/manager.ts` 管理 Runtime | 避免让 Work 持有进程或项目资产；记录手动取消和异常退出的跨域证据 |
| 项目资产与设计 | 项目工作区／Python 业务服务；UI 原型快照由 `ui-design/service.ts` 与 store 所有 | 软件开发领域保有专属资产和生命周期；引擎只消费引用 |
| 授权与验证 | SuperAgent Policy/Host、并行隔离租约、Eval、独立 Reviewer；Work 完成由 Work 门禁判定 | 应保留执行、机检、独立审查与人工验收的区分 |
| 版本与可观测性 | SuperAgent 事件、报告及 Prompt Trace；Work Evidence 引用 | 限于已捕获的确定事实，不能因有记录而推断覆盖、成本或收益 |

## 决策：保留单包，收紧跨域投影

- **采用**：单包内复用已有服务和 `shared/ports.ts`。先强制 Work Run 与 Ticket／Assignment 证据同源；数据暂未到达时保持当前状态，刷新后再处理，以免一次缺项覆盖掉状态及证据归属。
- **不采用**：把 Work、Ticket、产品资产合入万能实体，或提前拆成多进程服务。已有数据权威、事务和权限范围不同，迁移会增加耦合和回滚成本。
- **暂缓**：独立 Harness 服务、模板市场、自动改写生产策略。外部项目只做设计参考，不作为运行依赖。第二专业场景成立前，不抽离抽象模板运行时。
- **兼容与回滚**：此轮不改数据 schema、不修改原始 Ticket 账本；按 PR 回退适配器即可。对已存在的旧数据不自动重写归属，缺项只保留原状。

## 下一步和验收边界

1. [#123](https://github.com/T-tang-tao/dsh-workbench/issues/123) 保留 Prompt 追溯；[ #121 ](https://github.com/T-tang-tao/dsh-workbench/issues/121) 负责流程、依赖与交付闭环；[ #122 ](https://github.com/T-tang-tao/dsh-workbench/issues/122) 负责工程审视强度及证据契约。#128 不重复造状态机。
2. 固定小改动、返工、无产物三类基准任务，首先记录提交/资产版本、执行和审核身份、证据缺失及耗时；按 Profile 与任务类型分开，不把缺失当零。
3. 分开补源码对标、异常恢复和真实 dogfood 证据，再决定是否抽出可跨领域复用的契约。当前不推断主控之外的自主能力已经落地。
