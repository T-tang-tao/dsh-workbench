---
title: Workbench 引擎边界与首轮演进决策
type: design
status: draft
updated: 2026-12-07
issues: 128
---

# Workbench 引擎边界与首轮演进决策

本页记录 #128 的静态代码边界及逐步演进决策，外部对标按源码、测试或公开文档区分证据，不宣称已跑上游套件、完成真实验收或交付通用引擎。维护约束看[工程架构](../architecture.md)，实际业务行为看对应模块规格。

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


## 外部对标：证据分级，不引入运行依赖

| 对象与来源 | 可以确认 | Workbench 对应、取舍与待验证 |
|---|---|---|
| Codex：[提交处理与关闭](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/handlers.rs) / [压缩、续接与分支测试](https://github.com/openai/codex/blob/main/codex-rs/core/tests/suite/compact_resume_fork.rs) | 会话关闭停止接收并清理执行；测试检查压缩后续接/分支的模型可见历史 | 借鉴恢复前后的可见事实对照；现有 `recovery.ts` 负责隔离与状态对账，不能假设 DSH 支持同类历史分支 |
| Claude Code：[工作方式](https://code.claude.com/docs/en/how-claude-code-works) / [设置优先级](https://code.claude.com/docs/en/settings) | 官方可见行为区分子代理上下文、按需能力与权限；未核验内部实现 | 保留现有 Skills／Preset／Host 权限分层；不把 Prompt 优先级当成权限，也不引入新执行宿主 |
| OpenHands：[远端对话](https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-sdk/openhands/sdk/conversation/impl/remote_conversation.py) / [工作区执行](https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-sdk/openhands/sdk/workspace/remote/base.py) / [集成场景](https://github.com/OpenHands/software-agent-sdk/blob/main/tests/integration/README.md) | 对话事件流处理重连，远端工作区另外管理命令开始、停止和释放；交互行为有独立集成入口 | 借鉴把“重连成功”和“执行已停止”分开对账；保留当前 `Runtime`/停止协议，先用故障场景验证，不拆远端服务 |
| Aider：[RepoMap](https://github.com/Aider-AI/aider/blob/main/aider/repomap.py) / [覆盖与刷新测试](https://github.com/Aider-AI/aider/blob/main/tests/basic/test_repomap.py) | 根据代码结构和对话相关性选择摘要，并为缓存刷新与多语言输出留回归用例 | Workbench 已有 Context Manifest；可对比最低成本的代码索引与现有来源排序，暂不引入解析器或复制源码 |
| SWE-agent：[执行与重试](https://github.com/SWE-agent/SWE-agent/blob/main/sweagent/agent/agents.py) / [工具契约](https://github.com/SWE-agent/SWE-agent/blob/main/sweagent/tools/tools.py) / [批跑入口](https://github.com/SWE-agent/SWE-agent/blob/main/sweagent/run/run_batch.py) | 区分动作解析、工具观察、重试与批量基准样例；此轮没有执行它的套件 | 借鉴独立记录失败原因与正交的基准任务；用现有 Report／Eval／Review 与本仓库验收资产，不复制通用执行循环 |
| GitHub Copilot：[治理限制](https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/risks-and-mitigations) / [审核产物](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/review-copilot-output) | 官方文档把 Agent 产出 PR、CI 权限及人工合并分开；未核验不可见实现 | Workbench 延续显式审批、版本绑定与独立审核；不把 GitHub 状态当 Work 状态，也不把某供应商的规则当本地契约 |

代码和测试链接是阅读证据，不代表在本项目运行过；两项闭源产品只采用官方可见行为。正式技术选型前还应固定上游版本，并对相关失败模式做对照，不以功能清单代替实测。

## 下一步和验收边界

1. [#123](https://github.com/T-tang-tao/dsh-workbench/issues/123) 保留 Prompt 追溯；[#121](https://github.com/T-tang-tao/dsh-workbench/issues/121) 负责流程、依赖与交付闭环；[#122](https://github.com/T-tang-tao/dsh-workbench/issues/122) 负责工程审视强度及证据契约。#128 不重复造状态机。
2. 固定小改动、返工、无产物三类基准任务，首先记录提交/资产版本、执行和审核身份、证据缺失及耗时；按 Profile 与任务类型分开，不把缺失当零。
3. 对重要外部路径补固定版本与失败样例，再分开补异常恢复和真实 dogfood 证据，再决定是否抽出可跨领域复用的契约。当前不推断主控之外的自主能力已经落地。
