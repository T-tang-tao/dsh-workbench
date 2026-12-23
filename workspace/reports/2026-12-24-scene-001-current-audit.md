---
title: SCENE-001 当前源码边界复核
type: report
status: draft
updated: 2026-12-24
issues: 170, 171
---

# SCENE-001 当前源码边界复核（#170）

状态：静态证据增量，待独立审阅及对应动态验收。基线 `57932b0b`；后续 `14fb469c` 仅隔离回收、回收 UI 与测试调整，不改变场景/Remote 清单。原设计/历史证据保留，不复活已退役场景分支。本轮不改 DSH 原生入口、资产权威或场景行为。

## 可复查证据与覆盖

- `pnpm check:scenarios`：176 Workbench Remote（76 Tool、100 明确排除），50 SuperAgent Remote（47 wrapper、3 direct、12 Tool），183 客户端源码按业务归属全部分类，退出 0。生成器 `code/tools/report-scenario-callgraph.mjs` 可逐方法导出 226 条 Remote 的直接调用参数、相同类静态可达方法和精确源码行号。输出是源代码静态关系而非执行或权限证明。
- `src/scenarios/builtins.ts` 只注册六个内置场景；`registry.ts` 的启用依赖闭包、`composition.ts` 的版本化作用域与 `preferences.ts` 的个人显示偏好独立。`entry-card.ts` 的完整功能研发入口为跨场景公共例外；六大场景直接 `launch` 与入口卡供主控选择，不是执行授权。场景导航归属、工具权威及动态权限分开判断。
- `cordis.patch.yml` 声明 8 个 preset：project-init、requirement-engineer、development-engineer、dev-workbench、workbench-orchestrator、requirement-reviewer、code-reviewer、uiux-design-engineer。11 个通用 Skills（assertion-check、env-check、error-retry、log-analysis、product-doc-writing、report-template、requirement-writing、role-definition、test-design、test-workflow、traceability）与 4 个 UI Skills（ui-design-brief、ui-impact-triage、ui-product-ux、ui-prototype）。声明与实际加载、已授权、真实调用不得混同。

| 场景/公共域 | 页面与入口 | 业务权威与关键调用 |
| --- | --- | --- |
| 需求 | requirements / feedback / docs；requirement-design | Host `requirementVersionCreateDraft`、`requirementVersionActivate` → `payload('requirement-versions')` → Python 不可变版本与兼容读投影；#219 修订基线、AC 字段、跨需求隔离已补证；不得通过场景开关启用审批权限。 |
| UI设计 | ui-design-assets；专业 launch | `registerUiDesignVersion` → `uiDesignService().registerVersion`，设计基线与快照由原服务持有，不复制成果库。 |
| 开发 | proposals/tasks；专业 launch | `createProposal` → `ledgerWrite('create-proposal')`；Work 计划/任务、SuperAgent execution 与 Git 隔离分别持有权威。 |
| 测试 | cases/automation/environments/execution/analysis/defects；test-design、automation-dev、test-execution | Host `start`/`stop` → startTask/manager.stop；正式 Python Run 与准备步骤分离，#220 检查同源归档；#223 停止、回执和资源回收三件事分开。 |
| 审核 | changes；change-analysis | Host impact/analyzeChanges → Python 源码影响服务，独立 Reviewer 在 SuperAgent 权限域中执行；不能继承被审核 Worker 的写入权限。 |
| 发布 | releases；专业 launch | `pushBranch`/`createPr`/`prMerge` 走 Host 原 payload；未授权发布/部署不放行。#168 的版本/分支约束本轮仍需逐条件验收。 |
| 公共 | project, work-center, agent-center, config、full-feature | `createWork` → WorkService；`startWorkAgentRun` → Work Run/关联 Ticket 同步；`startWorkTestRun` → Work Run/真实测试管理器。SuperAgent `decideTicket`、`runCenter`、`savePrompts` → `run` → Human Remote 边界/领域服务。 |

## 共用门禁与渐进验收

`host/call-session.ts::assertAgentRemoteCall` 拒绝 Agent 直接调用 Work Remote；Host `payload` 经 ready/projectOperation/query 并按 workspace/project cache scope 失效。SuperAgent `host/index.ts::assertHumanRemote` 经 `hostRemoteDenial` 校验 session/policy，wrapper `run` 统一处理。Work、SuperAgent、Runtime、UI Design 仍按 `workbench-engine-boundary.md` 独立持久化；唯一共享是明确引用与内部端口。静态存在与声明绝不替代运行测试、人工授权或真正评审。

顺序：先沿需求纵向试点（反馈→草稿→审批→启用→共享资产）重新验证，继而 UI设计、开发、测试、审核、发布，然后多场景 G5/G6/G7、真实 UI G8。兼容重点为旧深链、旧个人偏好、跨 Profile 数据保留、未知场景诊断、缺失运行证据、版本与回退。既有 #182/#202 的 47 条验收逐项保留。当前 TT 隔离安装烟测在 57932b0b：877 文件精确 hash，0.3.0-rc.4 启动、Runtime ready，五入口可用、零 JS 异常、同包重装与卸载保留合成 marker；不等于旧版本迁移或用户实际桌面验收。动态回调语义、实际完整工具调用及权限、真实六场景执行/独立审核仍待，#170 不提前关闭。
