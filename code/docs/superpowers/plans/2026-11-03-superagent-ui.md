---
title: SuperAgent 页面交互优化方案
type: implementation-plan
created: 2026-11-03
status: draft
tags: [superagent, ui, ux, information-architecture]
---

> 用户反馈原话：「需要看一下这个具体怎么去优化，么去优化，目前这个操作流程UI特别是Ssupeer agents这个页面尤其需要去看一下怎么去优化，可以参考一下Ds-bot 还有superpowers等项目」

## 一、结论

1. 当前问题不是配色，是信息架构：三栏台账把「当前任务是什么、该我做什么」压到中栏第三层，右栏又把同一批事实重复一遍。
2. 两套 UI 并行还没有收口：`SuperagentWorkbench` 全仓无引用，仍保留约 160 行死代码；状态词表、`statusClass()`、`time()` 在两个文件各写一份，`design` 阶段一边写「设计」一边写「方案」。
3. 流程图的表达力不足：单列纵向节点树，6 阶段任务要滚一屏半；阶段不能折叠，产物 chip 不可点击，连线只写「分派/汇报/重试」。
4. 缺「为什么停在这里」的解释层：`nextAction` 为 `none|wait` 时只把按钮置灰，`blockedReason` 只在 Ticket 详情里出现。
5. 推荐方案 B：中栏改成单列「一句话状态 → 下一步 → 阶段轨道（可折叠）→ 最近发生」，右栏内容并入中栏，宽度让给流程轨道；左栏降级为待办列表 + 任务切换器。

## 二、代码诊断（证据）

| # | 问题 | 证据 |
|---|---|---|
| 1 | 未引用的整页 UI 与重复词表 | `code/packages/superagent/src/client/Workbench.tsx:58` `export function SuperagentWorkbench` 全仓无引用（仅 `Workbench.tsx:221` 的 `TicketModal` 被 `BoardPanel.tsx:8` 使用）；`STATUS_LABEL` 在 `BoardPanel.tsx:13`、`Workbench.tsx:40` 各一份；`statusClass()` 在 `BoardPanel.tsx:28`、`Workbench.tsx:50` 各一份 |
| 2 | 同阶段两套中文 | `Workbench.tsx:27` `design: '设计'`；`BoardPanel.tsx:11` `design: '方案'` |
| 3 | 轮询策略与规格不符 | `BoardPanel.tsx:83-85` 2s、`Workbench.tsx:71-73` 4s，均为无条件 `setInterval`；`code/docs/modules/superagent.md:139` 要求「页面轮询只在可见时进行」；实时通道已在 `client/index.ts:44-54` 建立 |
| 4 | CSS 同名类冲突 | `styles.css:398` `.sa-rail{display:flex}`（横排 chip）与 `styles.css:999` `.sa-rail{display:block}`（右栏容器）同名，靠层叠顺序生效，前者的 `gap/overflow-x` 泄漏到右栏 |
| 5 | 进度条无阶段语义 | `BoardPanel.tsx:208-215` 用 `progress.total` 渲染等宽方块，`aria-hidden="true"`，无阶段名、不区分 PASS/FAIL；`superagent.md:583` 要求「分段进度条显示各阶段通过情况」 |
| 6 | 产物不可跳转 | `WorkflowNode.artifacts: TicketLink[]`（`shared/api.ts:86`、`:153`）数据齐全，但 superagent 包不依赖 dev-workbench，dev-workbench 的 `navigate` 是 `packages/dev-workbench/src/client/index.ts:38` 的闭包内部函数，未对外暴露 |
| 7 | 任务选择三重入口 | `BoardPanel.tsx:145` 顶部任务下拉、`:172` 左栏 `TaskList`、`:257` 右栏「当前任务」 |
| 8 | 验收动作重复且语义不等价 | `Workbench.tsx:295` 头部「验收通过」直接 `decide(...,'PASS')`；`:373-380` 同一页另有「通过/需要人工复核/不完整退回/不通过」四态，前一处绕过备注与四态 |
| 9 | 右栏与中栏重复 | `BoardPanel.tsx:201-204` 已展示流程/步骤/阶段/尝试，`:257-263` 再列流程/阶段/进度/上下文 |
| 10 | 空态薄、首屏不可控 | `BoardPanel.tsx:184-189` 仅一句说明；`Home.tsx` 进入即 `enterProject` 自动跳转，没有项目列表与首次引导 |
| 11 | 无全局时间线 | `TaskWorkflow.lastEvent` 仅一条（`shared/api.ts:108`），完整事件在 `TicketModal` 第 5 个 tab |

## 三、参考项目（GitHub 已核对，2026-11-03）

| 项目 | 核对到的事实 | 可借用 |
|---|---|---|
| [Fei2411/DS-Bot](https://github.com/Fei2411/DS-Bot) | 5,238★，Apache-2.0，默认分支 `main`，最新提交 `5c514ad`（2026-11-02）「Merge pull request #837 from Fei2411/fix/hot-group-sessions」；自述「A team of long-lived bots for DeepSeek Harness, with main bots, bot-to-bot messages and group chats」；前端在 `ds-bot/src/client/` 约 18,000 行 JS（React `createElement` 写法），构建产物 `ds-bot/client.js` 21,540 行 | 状态措辞、待办胶囊、决策留痕、折叠参数 |
| [obra/superpowers](https://github.com/obra/superpowers) | 311,601★，MIT；`skills/` 下 16 个技能，含 `writing-plans`、`executing-plans`、`verification-before-completion`、`subagent-driven-development`、`dispatching-parallel-agents` | 阶段产物必须可审阅、完成前必须验证 |

DS-Bot 可抄的细节（已 clone 到 `F:/AgentWork/tmp/ds-bot` 逐行核过，路径相对该 clone）：

1. **状态是第三人称短句，不是状态码。** `ds-bot/src/client/member-status.js:50` 的 `summaryText()` 产出 `{name} · {正在做什么}… +N` 或 `{name} is waiting for your approval`；`ds-bot/src/client/cells.js:837` 的 `workPhrase()` 优先用模型自述（`said`/`note`），否则查 `cells.js:801` 的 `toolActivity()` 动作表（`Asking {name}`、`Creating {name}`、`Reading {name}`、`Checking the team`、`Saving to memory`），再退到 `Thinking about it` / `On it`。→ 中栏第一行照此写「产品经理正在验收 · 第 2 次尝试」，而不是 `REVIEW` + 状态 pill。
2. **只在有活时出现的胶囊，挂在输入框上方。** `member-status.js:105` 的 `MemberDock`：`FACES_MAX=3` 头像堆叠 + 状态点，`DOCK_EXIT_MS=160` 迟滞退出防闪烁，宽度用弹簧动画按内容测量。→ 左栏待办组复用「有事才出现、多了折 +N、消失有迟滞」的密度策略。
3. **决策留在被问的地方。** `questions.js:219` 的 `AnsweredCell` 把已答问题连同答案原地保留；`questions.js:182` 的 `PendingQuestion` 用 `busyRef` 防重复提交，请求失败时不擦除已选项与输入。→ 验收/审批在阶段轨道节点内就地完成并留痕，取消「头部验收通过」与「四态面板」两套入口。
4. **折叠是常量化的。** `fold.js:7` `FOLD_AT{chars:1500,lines:25}`、`FOLD_HUGE{chars:20000,lines:Infinity}`、`PREVIEW_LINES=10`、`PREVIEW_CHARS=600`；流式（`live`）不折叠；只有部分历史时给 `loading` 与 `Showing the first N characters`；按钮文案 `Show all · {count} characters` / `Show less`。→ 节点 summary 与事件行先用这套数字打底，别再各自拍脑袋。
5. **「正在做什么」只用一行。** `activity-row.js:9-12`：transcript 尾部一条带微光的短语 + Bot 标记，回复开始流式时让位，工具开始后保留。→ 中栏「最近发生」压到 3 条以内，细节进详情抽屉，不铺 5 个 tab。

落到里程碑的增量：
- M1 追加：`client/labels.ts` 除词表外再提供 `statusPhrase()`（第三人称动作句），中栏第一行改用它；`statusPhrase` 的兜底链与 `workPhrase()` 同构（自述 → 动作表 → 通用句）。
- M2 追加：折叠常量集中到 `client/fold.ts`（借上表数字）；验收四态只在轨道节点内出现，头部按钮改为「打开验收」。

## 四、候选方案

| 方案 | 做法 | 改动面 | 首屏回答「该我做什么」 | 风险 |
|---|---|---|---|---|
| A 保守增量 | 保留三栏，只修重复、词表、折叠 | 小 | 仍要读三栏 | 低，但层级问题留着 |
| B 单列任务副驾（推荐） | 中栏重排为四级信息；右栏并入中栏；左栏待办化 | 中 | 一句话 + 一个按钮 | 中，需同步规格第 11 章 |
| C 会话优先 | 面板退化为状态卡，操作全部回主控会话 | 大 | 要切会话 | 高，现有页面资产浪费 |

## 五、推荐方案 B 的具体改法

### 5.1 信息架构

```
┌ 头部：项目 ▾ · 任务切换器(搜索/待办计数) · ↻ · 打开主控会话 ┐
├ 左 240px 待办        ├ 中 自适应                          ┤
│ 待处理(1)            │ ⚠ 阻塞：缺 2 条验收证据   ← 一句话状态
│ 进行中(2)            │ 下一步：补充上下文 → [补充上下文]  ← 唯一主动作
│ 阻塞(1)              │ 阶段轨道 ●━●━◐━○━○━○  ← 6 段，可点开折叠
│ ─ 已完成(12) 折叠     │   └ 当前阶段节点详情（默认展开）
│                      │ 最近发生 3 条（事件/汇报/审批合并）
└ [自动执行 ▾]          └ [完整记录]                          ┘
```

- 头部只留项目选择与任务切换器，去掉左栏与右栏的第三、第四处任务入口。
- 待办列表按「待处理 / 进行中 / 阻塞」三组，卡片显示 `nextAction.label`（等你做什么）而不是状态点；已完成折叠。
- 右栏 `sa-rail` 删除，事实并入 `sa-task-head` 的 meta chip，上下文来源并入 `ContextStrip`，最近事件并入流程轨道尾部。

### 5.2 阶段轨道（替代单列长树）

- 顶部横向 6 段（`analysis/requirements/design/development/testing/delivery`），每段显示状态色 + 尝试次数 + 产物数；点击展开该阶段节点。
- 默认只展开「当前阶段」，历史阶段折叠成一行：`需求 ✓ · 2 次尝试 · 3 个产物 · 12 分钟`。
- 节点内产物 chip 改为可点（见 M3），不可跳时 hover 显示 `kind + id` 与「复制引用」。
- 连线标签改动作短语：`分派给 开发工程师`、`汇报 PASS`、`第 2 次重试`。

### 5.3 下一步与解释层

- `nextAction` 增加 `reason: string`（host `workflow.ts` 计算），前端在按钮下方显示原因链：`状态 待验收 · gate PASS · 待人工验收`。
- `BLOCKED` 时头部一句话状态直接引用 `blockedReason`，并列出缺失 AC 与建议动作（补充证据 / 重试 / 打开会话）。
- `none|wait` 不再只有灰按钮，必须给出「等谁、等什么」。

### 5.4 最近发生

- `TaskWorkflow` 增加 `recentEvents: { at, type, message }[]`（最多 3 条），合并事件流、汇报与审批；「完整记录」仍进 5 tab 详情。

### 5.5 空态与首屏

- `Home` 保留自动进入，但首次进入在面板顶部给三步引导条（说目标 → 主控建单 → 你验收），可关闭。
- 无任务时给 3 个目标模板：`修一个缺陷`、`做一条需求`、`跑一轮验收`，点击填入主控会话输入框。

### 5.6 视觉与可访问性

- 合并 `styles.css:398` 与 `:999` 的 `.sa-rail`，chip 条改名 `sa-chiprail`。
- 图标按钮补 `aria-label`（刷新、打开主控会话）；任务列表支持 ↑↓ 选择、Enter 打开会话；状态不只靠颜色，pill 内保留中文。
- 进度条改 `role="progressbar"`，带 `aria-valuenow` 与阶段名 tooltip。
- 自主度文案「自动执行」改「无人值守推进（高风险仍停）」，并支持任务级覆盖。

## 六、里程碑

| 里程碑 | 内容 | 预估 | 可独立提交 |
|---|---|---|---|
| M1 清理与归一 | 删 `SuperagentWorkbench` 死代码；新建 `client/labels.ts` 统一词表与 `statusClass`/`time`；词表对齐（`design` 统一「方案」，与 host 阶段名一致）；轮询按 `visibilityState` 收敛；右栏事实并入中栏；`aria-label` 补齐 | 0.5–1 天 | 是 |
| M2 轨道与时间线 | 阶段轨道 + 折叠节点；`recentEvents`；空态模板与首次引导；任务切换器 | 1.5–2 天 | 是 |
| M3 深链与解释层 | dev-workbench 暴露 `navigate` 服务（superagent 可选注入，缺失降级只读 chip）；`nextAction.reason`；任务级自主度；键盘导航 | 1.5–2 天 | 是 |

## 七、验收口径

- `pnpm verify` 通过；不新增 Host 工具；`code/docs/modules/superagent.md` 第 11 章同步改写。
- 截图基线：容器宽度 ≥1100 / 760–1100 / <760 三档各一张，M1、M2、M3 前后对比。
- 首屏判定：不滚动即可看到「当前状态一句话、下一步按钮、停在这里的原因」。
- 可访问性：Tab 可达全部按钮；图标按钮有 `aria-label`；状态有文字不只颜色。

## 八、待确认

1. ~~用户所指「Ds-bot」的具体仓库~~ → 已核对为 [Fei2411/DS-Bot](https://github.com/Fei2411/DS-Bot)，本机 clone 在 `F:/AgentWork/tmp/ds-bot`（临时目录，不纳入本仓）。
2. 是否允许扩展只读视图字段（`nextAction.reason`、`recentEvents`），不新增工具、不改状态机。
3. dev-workbench 是否愿意对外暴露 `navigate` 服务；若不愿意，M3 产物深链退化为「复制引用」。

## 九、实施记录

### M1 清理与归一（已完成，2026-11-04）

- 删除 `packages/superagent/src/client/Workbench.tsx`（`SuperagentWorkbench` 死代码 + `SessionOpener`），活代码整体迁入新建 `packages/superagent/src/client/TicketModal.tsx`。
- 新建 `packages/superagent/src/client/labels.ts`：`STAGE_LABEL`（design＝方案）、`STAGE_ORDER`、`STATUS_LABEL`（11 态）、`NODE_STATUS_LABEL`、`KIND_LABEL`、`REPORT_LABEL`、`statusClass()`、`statusPhrase()`、`time()`/`clock()`/`duration()`；`BoardPanel.tsx` 与 `TicketModal.tsx` 改为引用它，不再各写一份。
- `BoardPanel.tsx` 改两栏：删除 `<aside class="sa-rail">` 与 `RailSection`，事实并入头部与上下文条，最近事件改为中栏底部「最近发生」；中栏第一行加 `statusPhrase()` 第三人称状态句，`BLOCKED` 追加阻塞原因；元信息补百分比与上下文状态；进度条改 `role="progressbar"` + `aria-valuenow`；图标按钮补 `aria-label`；上下文条显示已导入阶段名与来源标题。
- `styles.css`：栅格改 `288px minmax(0,1fr)`，容器查询只隐藏 `.sa-side`，删除两处 `.sa-rail` 定义，新增 `.sa-task-phrase`/`.sa-task-blocked`/`.sa-recent`/`.sa-recent-actions`。
- 新增 `packages/superagent/tests/labels.test.ts`（13 例）。
- 验证：`cd code && pnpm verify` 全绿（50 个测试文件 / 508 个测试，构建与 check-client 双包通过）；规格 `docs/modules/superagent.md` 第 11 章已同步。
- 遗留：styles.css 仍有约 41 个无引用的 `.sa-*` 类（旧 Workbench 页、旧看板、旧流程块），本轮不批量剪枝，留作独立任务。

### M2 轨道与时间线（已完成，2026-11-04）

- 新建 `packages/superagent/src/client/fold.ts`（折叠阈值与截断常量：`FOLD_AT`、`PREVIEW_LINES`、`PREVIEW_CHARS`、`RECENT_MAX`、`clip()`、`isLong()`）与 `packages/superagent/src/client/model.ts`（`buildStageRail()` 六段轨道取数、`recentItems()` 合并时间线）。
- `BoardPanel.tsx`：分段进度条换成 `StageRail` 六段轨道（每段状态色 + 状态词，点击就地展开该阶段节点：角色、尝试、消息/工具/耗时、产物 chip、打开会话/任务详情；历史阶段一行摘要）；「最近发生」改 `recentItems()` 合并最多 3 条（阻塞 → 待审批 → 上下文 → 等待 → 最后事件）；顶部加可关闭的 `BoardGuide` 三步引导与三个目标模板；左栏改为「待办」列表（搜索、待处理/进行中/阻塞/已完成四分组、已完成默认折叠、卡片显示 `nextAction.label`）；空态改为引导式文案 + 打开主控会话；连线标签改动作短语（分派给 <角色> / 第 N 次重试 / 汇报 / 导入）。
- `TicketModal.tsx`：详情头部 REVIEW 态「验收通过」改为「去验收」，滚到四态决策区，验收只保留一个入口。
- `styles.css`：新增轨道、引导、待办列表、时间线四组样式，删除已无用的 `.sa-progress`。
- 可达性修正：`role="progressbar"` 从轨道容器摘出，改为轨道内不可见 `.sa-sr-only` 元素承载 `aria-valuenow/max`；轨道本身是 `aria-label="阶段轨道"` 的按钮组，避免读屏把可聚焦按钮当纯展示后代。
- 死 CSS 清理（原 M1 遗留的约 41 个类）：用脚本按「选择器里所有 `.sa-*` 类都无源码引用」的规则删顶层规则与 `@media`/`@container` 内规则，`styles.css` 1407 → 1071 行，剩余未引用类 0；`tools/packages.mjs` 的 superagent 样式表 marker 由 `.sa-page` 改为常驻根类 `.sa-hub`（原 marker 类随死代码一起删除）。
- 新增 `packages/superagent/tests/model.test.ts`（12 例）。
- 验证：`cd code && pnpm verify` 退出码 0（51 个测试文件 / 520 个测试）；规格 `docs/modules/superagent.md` 第 11 章已同步（11.2 待办、11.3 阶段轨道、11.5 时间线、新增 11.6 空态与首屏）。
- 未做：段内直接验收按钮、`nextAction.reason`、`recentEvents` 扩展字段与深链（依赖第八节 2、3 拍板，属 M3）。

### M1 复验（test Profile，2026-11-04）

- 7 个验收点全部符合：两栏且 `.sa-detail` DOM 计数 0；阻塞态状态句「方案阶段被阻塞，需要你处理」＋阻塞原因与 `blockedReason` 一字不差；元信息「第 3/6 步 · 33% 上下文完整」与投影 `progress` 一致；`.sa-hub` 文本里「设计」0 次、「方案」11 次；`[role=progressbar]` 的 min 0 / max 6 / now 2；上下文条显示已导入阶段名与来源标题；轮询 visible 6s 10 次、hidden 0 次、恢复 9 次。
- 网络与控制台：刷新 `POST /api/superagent/workflow` 200；整页加载＋数轮轮询 0 error、0 warning。宿主日志里 `superagent: realtime channel unavailable {… forwarded Remote event source is already registered}` 是既知问题（已记录在 `workspace/reports/2026-11-03-superagent-p1/验收报告.md` 第 68 行），依赖轮询兜底。
- 截图与完整报告：`tmp/sa-ui-m1/artifacts/screenshots/`（1263、1919、951、631 四档）、`tmp/sa-ui-m1/artifacts/m1-verify-report.md`。

### M2 复验（test Profile，Chief，2026-11-04）

- 12 条里 10 条符合：无 `.sa-rail`/`.sa-detail`；状态句「方案阶段被阻塞，需要你处理」+ 阻塞原因与 `blockedReason` 一致；六段轨道顺序与状态色（ok rgb(26,127,55) / bad rgb(198,40,40)）、当前段高亮、`role=progressbar` 只在 `.sa-sr-only` 上（now 2 / max 6）、每段 `aria-expanded`；「最近 2 条」+ 三个入口；左栏搜索 401→1、006→1、README→3，分组「进行中 2 / 阻塞 1 / 已完成 3 折叠」；引导条三步 + 三模板，`localStorage['dsh.superagent.board.guide.v1']=hidden` 后刷新不复现；页面「设计」0 次「方案」20 次；图标按钮 `aria-label` 与 Tab 顺序齐全；空项目空态 + 打开主控会话；hidden 轮询 visible 7s 23 次 → hidden 7s 0 次 → 恢复 29 次。
- 不符合 2 条：① 展开未开始阶段仍列出占位节点（「0 消息 · 0 工具 · —」），没有「这个阶段还没有执行记录。」；② `<760` 左栏消失且任务/项目下拉都被压到 112px，截断成「联调：401」。
- 小问题 2 条：轨道按钮 `title` 在无元信息时状态词重复（「分析 · 已完成 · 已完成」）；`<760` 项目下拉同样截断。
- 截图 6 张与报告：`tmp/sa-ui-m2/artifacts/screenshots/`、`tmp/sa-ui-m2/artifacts/m2-verify-report.md`。
- 第 3 条按新口径复核（`36996ecb` 版）判符合：轨道是 `aria-label="阶段轨道"` 的按钮组，六段各带 `aria-expanded`；`role=progressbar` 只存在于 `.sa-sr-only`（now 2 / max 6）；按钮内部 progressbar 计数 0，旧结构已不存在。装后 superagent `lib/client.js` = `71B54F83E313209EEDF8635C7ECC4FCFD38788B110A36879CAD378A44A2E96D5`。

### M2.1 已修（2026-11-04）

- `packages/superagent/src/client/model.ts`：`summary` 不再回退到状态词（没有尝试/产物/耗时就留空）；新增导出 `activeNodes(nodes)`，只保留有消息、有工具、有产物、有摘要或历史导入的节点。
- `packages/superagent/src/client/BoardPanel.tsx`：展开段改用 `activeNodes()`，占位节点被过滤后显示「这个阶段还没有执行记录。」；详情头部摘要为空时不渲染。
- `packages/superagent/src/client/styles.css`：`@container sa (max-width: 760px)` 头部改两行（`flex-wrap: wrap`，工具条 `flex: 1 1 100%`），任务下拉 `flex: 1 1 auto; max-width: none`，项目下拉限宽 118px，不再截断到租户前缀。
- 测试：`model.test.ts` 摘要留空断言改为期望空串 + 新增 3 条 `activeNodes` 用例；`pnpm verify` 全绿（51 个测试文件 / 523 个测试）。
- 待复验：item 4 空段文案、item 11 窄档两个下拉、轨道 `title` 不再重复状态词。
- 未做：「补充或调整上下文」等文字按钮无 `aria-label`（有可见文字，可达，随 M3 键盘导航一起补）；会话标签带 stage key（「联调：401 鉴权门禁缺口 · design」）属宿主侧会话命名，另记。
