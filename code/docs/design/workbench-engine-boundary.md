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

## 三层边界（逻辑划分，不要求拆包）

| 层 | 输入 → 输出 | 仍由谁写入 |
|---|---|---|
| Workbench Engine | 工作目标与约束、Context 引用、已授权的执行请求 → 派发、运行引用、证据摘要与决策 | Work 管目标和验收；SuperAgent 管 Ticket/Assignment/Session/Policy；Runtime 管进程与正式运行。跨层通过内部端口，不直接写另一个账本。 |
| Software Development Domain | 模块、需求、方案、测试与发布配置 → 软件开发计划、交付物及验收判断 | Workbench 和 UI Design 继续维护专属资产、schema 和版本；每次派发和复核只消费已绑定的资产版本。 |
| Software Development Template（候选） | 领域字段、流程强度、能力与角色、证据门禁配置 → 对领域和引擎契约的配置 | 暂保留在现有工作流路由、Preset、Prompt Pack 与 Policy；不新增另一份模板数据库、状态机或运行期插件机制。 |

模型 Provider 与 DSH/Cordis 适配器只提供宿主、会话和模型能力，不拥有业务状态，不决定验收。第三方 Agent 框架只作研究参考；未来若引入须另写 ADR，记录退出与迁移方案。

## 决策：保留单包，收紧跨域投影

- **采用**：单包内复用已有服务和 `shared/ports.ts`。先强制 Work Run 与 Ticket／Assignment 证据同源；数据暂未到达时保持当前状态，刷新后再处理，以免一次缺项覆盖掉状态及证据归属。
- **不采用**：把 Work、Ticket、产品资产合入万能实体，或提前拆成多进程服务。已有数据权威、事务和权限范围不同，迁移会增加耦合和回滚成本。
- **暂缓**：独立 Harness 服务、模板市场、自动改写生产策略。外部项目只做设计参考，不作为运行依赖。第二专业场景成立前，不抽离抽象模板运行时。
- **兼容与回滚**：Work 投影不修改原始 Ticket 账本；各域可加兼容的可选证据字段，不补写旧运行的 Commit、Prompt 版本或来源。回退先备份该域数据并核对读旧记录，按 PR 回退行为和投影；不迁移或合并原始状态。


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
2. [基准 v1](workflow-benchmark.md) 固定小修、功能和暂停后恢复三类案例；已有脱敏快照和离线比较，真实运行、质量、回归、人工介入和成本数据仍缺。按案例、重复序号、环境、模型和策略配对，不把缺失当零。
3. 对重要外部路径补固定版本与失败样例。先用真实的软件开发场景复核异常恢复与独立验收，再评估一次第二领域的只读模板映射（不得搬迁领域资产）。没有验证第二场景前，不抽出通用运行时。

## 受控演进账本

- **观察**：沿用正式 Run、Work Evidence、SuperAgent Report/Eval/Review、发布与版本反馈。证据必须带可复核 ID 或版本；运行耗时、交付耗时与模型成本分别记录。
- **形成假设**：为同一瓶颈保存基线 Commit、fixture、观测条件、成功判据和可撤销调整。缺真实数据时只记录假设，不把推测写成收益。
- **比较**：在独立 Profile 用相同任务和配置对照；错误、拒绝、恢复和缺证样本都纳入。结果由不同执行者复核；达不到门槛保留原策略。
- **授权与回退**：生产规则改变另建任务，由维护者确认影响、版本与回退条件。审批、日志和基准工具只供决策，不自动修改策略，也不自动发布。
