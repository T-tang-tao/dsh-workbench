---
title: 研发场景包架构契约
type: design
status: draft
updated: 2026-12-08
issues: 171
---

# 研发场景包架构契约（SCENE-002）

## 目标与决策

DSH Workbench 保持单一 dsh-dev-workbench 插件，DeepSeek Harness 提供原生运行底座。场景是可选择的业务 UI 和能力组合，不是新的运行进程、数据库、权限系统或 Agent 框架。仅软件研发产品；不涉及 AI Trading OS。

比较：A 集中页面映射（当前，新增场景修改多个中央列表）；B 单插件内类型化静态场景贡献（采用，兼容现有打包、可静态测试）；C 独立运行期安装/卸载插件（暂缓，生命周期、信任、兼容和依赖成本未证明）。首期 B 不加载外部代码，不重做 DSH 注册机制。

## 结构与接口

建议 src/scenarios/ 内分离纯数据契约与客户端贡献。每个内置场景持有稳定 id、版本、显示名称、描述、顺序、页面入口、角色/能力/工作流引用；页面 id 保持旧值。共享 shell 拥有项目、Work、Agent 中心、设置、Git 公共入口与跨场景生命周期；不依赖专业页面组件。客户端贡献通过静态 import 装配，声明 section、render、refreshable、assetPolling 等行为，不引入 React 到 Host 共享契约。先允许现有 navigation 类型与旧链接映射作为迁移兼容层，最终由贡献生成业务映射。场景包新增时只在显式组合根注册一次，不需逐处添加中央页面映射。

| ID | 页面归属（现有 section ID） | 角色引用 |
| --- | --- | --- |
| requirements | requirements, feedback, docs | agent-product, agent-requirement-reviewer |
| ui-design | ui-design-assets | agent-uiux |
| development | proposals, tasks | agent-architect, agent-developer |
| testing | cases, automation, environments, execution, analysis, defects | agent-tester |
| review | changes | agent-code-reviewer |
| release | releases | agent-developer, agent-code-reviewer |

项目资料 files 与公共 assets 保持共享；需求审核与代码审核分别保留原规则；跨场景入口 full-feature 仍走 Work/SuperAgent。场景版本独立于插件发布版本，但首期随同一插件发布；版本为正整数，变更契约须提升版本，不要求独立发布。

## 注册、状态与兼容

- registry 校验重复场景 ID、重复页面归属、空页面、未知依赖、自依赖/循环、非法版本及入口不属于场景；解析失败有诊断且安全失败。场景之间默认无硬安装依赖；业务前置资产由现有服务检查。
- 默认全部启用；选择一个场景或全部场景只改变视图，不影响正在运行的任务。用户显式禁用是业务入口可见性配置，不是 ACL；首期不注销 DSH preset 或服务、不删除资产、不阻止已有任务完成。
- 旧项目无新字段即保持原行为；未知/已移除场景配置保留诊断并安全回退；持久化只保存 UI 偏好及版本化的启用状态，按工作区隔离，不保存正文/凭据。禁止让空配置误解为全部禁用；合法空启用集合展示管理入口。
- 保留旧 section/domain/group/panel alias、默认项目、环境约束、路由链接和导航排序；若禁用场景的历史链接被访问，明确提示并可重新启用或返回公共入口，不能悄悄路由到无关页面。
- 禁用/切换不改变 Host 授权、Work/Ticket/Run/Artifact 状态、Agent.enabled 或 Reviewer 选人。现有进行中任务、独立审核、权限审批均照常运作。

## 能力与数据权威

场景引用现有 Agent ID、preset ID、Skill ID、Prompt fragment ID、工作流 kind、工具 ID，不复制正文、hash、schema 或权限声明。多场景可引用同一能力；引用校验失败应可诊断，不能授权。保留 cordis.patch.yml、Prompt manifest、skill catalog、AGENT_SEEDS、workflow-route、PolicyEngine、Eval、Remote 与工具注册现有权威；仅逐步提取业务贡献。Agent 不得通过新 UI/Remote 绕过已有工具策略。修复审计所见 listWorkRunsPage 缺失 this.ctx，并验证同类端点。

项目资产由既有 Workbench/Python 服务持有；Work/Artifact、UI design、Ticket/Assignment/Session/Eval 各有权威服务。跨场景交换稳定 ID、revision、checksum、locator、权限决定与 evidence，不复制资产正文、不新建状态机。共享端口使用现有 shared/ports 与 InternalRegistry，不新增服务容器。场景未启用不影响已有引用读取或历史记录。

## 实施与验收

#172 registry + 配置状态及负向测试；#173 导航贡献及场景入口；#174 能力引用契约；#175 需求纵向试点（入口→页面→专业会话/主控→原资产服务→反馈及版本审核）；试点通过再迁移 #176–179；#180/181 跨场景、管理；#182 全量回归、包检查、真实 test Profile、冻结版本候选。不得以新增目录或纯隐藏页面宣称全部场景化完成。

单元测试：唯一 ID、依赖错误、入口/页面归属、共享能力、禁用/恢复、旧 alias、默认配置、合法空配置、未知配置。集成测试：原权限负向用例、场景切换时任务持续、资产引用和旧路由、打包资源、跨场景流程。真实测试：需求→设计→开发→测试→审核→交付，以及独立场景与组合场景。执行 pnpm verify、verify:full、包检查；未运行项不计通过。回滚通过版本分支 revert，保留旧资产和配置读取兼容，不删除用户数据。

本文为设计契约，尚未证明运行实现。参见 [静态审计](scenario-packages-audit.md)、[既有引擎边界](workbench-engine-boundary.md)及对应模块规格。

## 场景工作入口与主控接线

六个场景声明工作目标提示、期望产物及执行约束。聚焦场景使用自身标题、页面页签及工作入口；创建走现有 WorkCreateRequest，origin.kind=scenario、entry=稳定场景 ID、sourceType=project、sourceId=当前项目。Host 按现有 Project 关联授权检查；创建后打开同一 Work，不直接建 Ticket 或执行 Agent。重试沿用 WorkCreateIntent。主控端口从 Work origin 取得场景 ID，提示词由已登记场景定义解析，而不是把客户端声明当成授权。未知场景按旧 Work 行为降级。场景角色与任务类型仅为计划参考；technical-audit 仍须用户通过原入口确认，不允许主控自行发起。UI 设计基线通过原 Work ID 回到同一任务。上述改动尚未运行完整构建及真实 DSH 测试。

## 配置与专业入口兼容

项目可显式设置场景启用集合或继承工作区默认。专业入口卡归属场景定义，共享完整研发卡保持公共；Work origin.entry 兼容 sceneId 与 sceneId:entryId。主控从登记的入口卡解析建议阶段，用户输入的目标与环境不作为执行授权。未启用的场景只影响入口可见性，不改变已有 Work 的来源或运行。验证链在编译前执行 Remote 静态归属及 guard 检查，见 [Remote 清单](scenario-remote-inventory.md)。

## 显式跨场景续接

需求、方案、缺陷、测试报告沿用 project_asset origin/sourceRef/sourceRevision，可选下一业务场景；其 entry 为 scenario:<id>，旧通用续接 entry 保持不变。按来源类型和项目可见配置过滤目标建议，Host 再按已登记目标与来源类型解释上下文。源项目必须仍在 Work 关联项目内；目标场景不授予执行、发布或读取权限。不同目标的续接请求使用独立幂等键，避免覆盖原 Work。UI 设计基线继续引用原 Work/Artifact，而非扩展现有 Work sourceRef 枚举或复制基线。测试任务入口必须选择当前项目已登记的环境，环境配置页内也能选择，正式运行仍受既有门禁约束。

## 导航装配与隐藏页恢复

客户端组合根使用通用 composeScenarioPages 校验场景注册、贡献唯一性及页面完整性；新场景只新增定义与贡献注册，不在 Workbench 增加业务页面映射。导航组和图标引用必须来自现有 shell 支持的集合，场景页不得与公共页或旧 section alias 重名；渲染贡献必须提供真实函数、布尔刷新及轮询声明，装配后冻结快照。聚焦、禁用和历史链接恢复由同一纯函数推导；隐藏页仍保留明确恢复入口，点击高亮的回退分区应实际进入公共页而非只滚动。无场景启用时公共页仍可用。既有测试覆盖旧路由与排序，新测试使用独立注册器模拟扩展及错误输入。


## 场景配置升级与回退兼容

有效配置中的 requested ID 集合与当前版本可显示的 enabled 集合分开。旧版本不认识的场景 ID 仍保留在持久化集合中，继续显示诊断，普通开关或历史页面恢复不会丢失它们，也不会启用未知场景。项目首次覆盖继承配置时保留未知 ID，但不改写工作区默认。用户明确恢复全部或恢复继承时允许替换原配置。仍使用 schemaVersion 1，无资产迁移，无权限变更。


## 既有页面的 Agent 交接契约

开发场景拥有 proposal-review 与 development-task 两个 clientHandoffs 引用，原 proposalTask / devTask 直接读取同一声明（requirement-engineer、既有 client Prompt catalog ID）。Host Prompt manifest 与 browser Prompt catalog 分开校验；只引用、不复制正文。保留需求工程师的只读派生与人工确认边界，不因开发场景改用写代码角色，不改变 SuperAgent 派发或 ACL。场景能力面板显示实际交接引用。

## 设计基线的项目与版本追溯

项目设计资产仅投影具有该项目 metadata 的已批准原型；Work 同时关联多个项目不代表设计资产可跨项目读取。QA 必须对应相同项目、设计 ID/版本、基线 Artifact ID 与 Artifact version 来源引用；不同基线各用独立 QA Artifact，旧版记录不污染新版。晋升状态绑定项目和 Artifact version。交接与 QA 请求允许指定已批准 designVersion；旧调用省略时仍选当前项目最新已批准版本。设计交接核对 manifest 的 Work、项目及已登记 checksum，保留原 Artifact 来源引用。manifest 校验不等价于完整来源需求新鲜度检查，仍保留 unverified。现有持久化 Work schema 不变。
