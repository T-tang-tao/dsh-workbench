---
title: 开发工作台数据模型与存储设计
type: data-model
created: 2026-11-06
updated: 2026-11-10
status: draft
audience: 维护者与 AI coding agents
---

# 数据模型与存储设计

本文描述当时的项目资产与测试执行数据设想；当前数据事实见活文档[数据模型导航](../../data-model.md)，Work 行为和字段分别见[Work 规格](../../modules/work.md)与[Work 数据模型](../../work-data-model.md)。本提案其余章节仅为历史设计，不代表当前实现或待办路线。

## 1. 当前已实现数据事实

| 数据域 | 当前权威载体 | 当前边界 |
|---|---|---|
| Project 工作区注册 | `DEV_WORKSPACE.yaml`、项目自己的 `TEST_PROJECT.yaml` | 相对路径按工作区清单解析；ProjectContext 与 Host 对已登记项目和访问范围做校验 |
| 需求 | `requirements.yaml` 与模块 `README.md`；已接入版本服务的项目以 `.state/requirement-versions.json` 保存不可变版本事实 | README 与台账均为项目资产；Draft、评审和 Active 生命周期不得被通用数据表假设取代 |
| 反馈 / 方案 / 缺陷 | 项目 `assets` 配置指向的 YAML 台账 | 各自领域服务负责校验与更新，不假设已有统一 SQLite 表 |
| 功能用例 / 自动化 | CSV 与项目 automation YAML | 人工设计用例、自动化定义与执行实例不是同一数据类型 |
| SuperAgent | DSH Storage Domain（Ticket、Assignment、Session、Report、Eval、Review、Policy、Approval 等表）与 `.dev-workbench/superagent/` 执行材料 | 现行 domain version 为 1；兼容扩展以 `superagent.md` 规格为准，不宣称已迁 SQLite |
| Work | 独立 DSH Storage Domain `dev_workbench_works` | 聚合字段、CAS、幂等和跨域晋升见 [Work 数据模型](../../work-data-model.md) |
| Workbench 测试运行 | Python Runtime 的项目报告归档和 Workbench Task 元数据 | Task 生命周期与报告完整性、测试质量结论分开；有效测试结果必须回到 Runtime 报告核实 |


## 2. 历史设计背景与目标（非现状）

### 2.1 历史目标（非现状）

| 目标 | 现状问题 | 设计要达成的验收口径 |
|---|---|---|
| **可写** | 四本台账经 `packages/dev-workbench/runtime/workbench/io.py` 的 `write_yaml` → `path.write_text` 整份重写，无锁、无 revision、非原子 | 按实体写一行；并发写不丢数据（冲突返回 409 并带当前 revision） |
| **可查** | `packages/dev-workbench/runtime/dev_workbench/assets.py` 的 `asset_view()` 全量投影，单次解析 4 本台账，实测 1.86–2.09s；`requirements.yaml` 单次调用被解析 7 次 | 按条件 + 字段 + 分页取数；单实体查询 p95 < 200ms |
| **稳定** | 归档只增不改靠约定；崩溃/半写无保护；冷数据与活数据同文件 | 归档不可变、索引可重建、逐行可对账 |

### 2.2 五条历史设计约束

1. **零新依赖**：Python 侧只用 `sqlite3`（3.12 自带 3.49.1）；TS 侧不引入 SQLite 第三方包，跨端共享的是**文件**而不是数据库。
2. **真相源仍是可审阅文件**：现有 6 处 locator 以路径字符串引用报告；需求及 AC 的版本事实以 `.state/requirement-versions.json` 为唯一权威，`requirements.yaml` 是兼容读投影；git review 同时审阅状态 JSON 与投影 diff。
3. **二进制不进 git**：SQLite 库、日志、截图、大证据一律不入库。
4. **双端可读**：Python runtime 与 TS host 都能读写台账；不允许出现只有一端能解析的格式。
5. **重建确定性**：同一份输入两次重建，输出必须逐字节一致（可断言 sha256）。

### 2.3 历史非目标（非当前承诺）

多写者分布式一致性、引入外部检索引擎、把 AC 编号口径搬进数据库、替换现有页面与 Agent 工具语义、改造执行引擎。

## 3. 历史设计：五层模型（非现状）

| 层 | 内容 | 载体 | 进 git | 可重建 | 写者 |
|---|---|---|---|---|---|
| **L0 真相层** | 需求/反馈/方案/缺陷台账、产品文档、模块 README、实施与验收报告 | yaml / md | 是 | 否 | Agent + 人，经 service 校验 |
| **L1 流水层** | 运行索引、任务事件流、审计流水 | jsonl | 是 | 否（只追加） | 机器 |
| **L2 派生层** | 跨域查询读模型、覆盖率矩阵、驾驶舱缓存 | sqlite / 内存 | 否 | **是** | 机器，只读消费 L0/L1 |
| **L3 证据层** | 单次运行归档目录 | json + md + log | 仅 md 汇总 | 否（不可变） | 执行引擎 |
| **L4 二进制层** | 截图、大型日志、压缩证据包 | 任意 | 否 | 否 | 执行引擎 |

**层间唯一允许的方向**：L0/L1 → L2。反向写一律禁止：任何写请求必须落到 L0/L1 并经过对应 service，不得直写 L2。

## 4. 历史数据域快照与目标契约（非现状）

本节内容为 2026-11-06 设计盘点及拟议目标，域数量、接口和字段未按当前源码重新核验。实际权威载体见本文开头“当前已实现数据事实”；不可将下面的规模数字或 `目标层` 当作当前快照。

| 域 | 载体 | 主键 | 关键字段 | 量级 | 写入口 | 目标层 |
|---|---|---|---|---|---|---|
| 需求 | `.state/requirement-versions.json` 权威状态 + `requirements.yaml` 兼容投影 + 各模块 `README.md` | `requirement_id` / `requirement_version_id` | 不可变内容快照、生命周期事件、审批、启用、执行资格事实、幂等与需求级 CAS | 44 需求 / 251 AC / 75 changes / 15 模块 | `requirementVersions.*`；`requirement-create` / `requirement-update` 经服务转发，通用 patch 拒绝 | L0 |
| 反馈 | `feedback.yaml` | `feedback_id` | title/description/module/severity/status/source/linked_requirement_id/created | 87 条 | `createFeedback` / `updateFeedback` | L0 |
| 方案 | `proposals.yaml` | `proposal_id` | kind/plan/impact/linked_requirement_ids[]/linked_feedback_ids[]/revisions[] | 17 条 | `createProposal` / `updateProposal` / `reviseProposal` | L0 |
| 缺陷 | `defects.yaml` | `defect_id` | module_id/severity/requirement_ids[]/case_ids[]/expected/actual/evidence[] | 3 条 | `createDefect` / `updateDefect` | L0 |
| 功能用例 | 各模块 `功能用例.csv` | `case_id` | 12 列固定表头，含所属模块/需求 ID/评审状态 | 15 文件 / 174 行 | `reviewFunctionalCases` | L0 |
| 产品文档 | 各模块 `产品文档.md` | `doc_id`（`PD-<module_id>`-001） | frontmatter + 固定 12 章 | 15 篇 | Agent 写正文，确认记录走 `review_confirmations` | L0 |
| 执行运行 | `workspace/reports/run-*/` | `run_id` | identity/state/archive_complete/artifacts/pytest_exit_code | 6 个 run 归档 / 17 个子目录 | `startRun` / `stopRun` | L3 |
| 机器记录 | `workspace/reports/需求机检/` | 观测 ID + 时间戳 | 机检原始结果 | 2 篇 | CLI 生成 | L0/L3 |
| 任务编排 | `~/.dsh/storages/dev_workbench_superagent.json`（20 张表） | 各表自定 | tickets/assignments/sessions/reports/evals/reviews/events/… | 249KB，tickets 3 / events 82 | 44 个 Remote + 10 个工具 | L0→L2（迁 SQLite） |
| 会话产物 | `.dev-workbench/superagent/<ticketId>/` | 路径 | task.md/context.json/prompt.md/reviews/*.md | 按 ticket | Host 写 | L3 |

### 3.1 写入口全景（谁在写）

上面的域表回答「有什么数据」，这里回答「谁写、走哪条通道」，否则协议一定漏。现有 14 条写通道：

| # | 通道 | 写者 | 写什么 | 现状保护 | 目标层 |
|---|---|---|---|---|---|
| 1 | `write` / `edit` 工具直接改文件 | Agent | 台账 YAML、模块 README、产品文档、用例 CSV、`code/docs`、源码 | **无**（最常走的通道） | L0 |
| 2 | `dsh_dev_create/update_*` 工具 | Agent | 反馈、方案、缺陷、自动化资产、环境、设置、上传 | 工具侧有 revision，落盘不一定原子 | L0 |
| 3 | `runtime/workbench/io.py` | Python runtime | 四本台账 | **非原子、无 revision** | L0 |
| 4 | `automation.py` 的 `_atomic_write` 与 `save_asset` | Python runtime | `workspace/automation/*.yaml` | 原子 + `expected_revision` ✓ | L0 |
| 5 | `review_confirmations.py` | Python runtime | `docs/功能模块/product-doc-confirmations.json` | 原子 + 文件锁 + 指纹 ✓ | L1 |
| 6 | `overview.py`、`impact.py` | Python runtime | `test_data/functional-reviews.json`、`test_data/impact.json` | 原子，无 revision | L1 |
| 7 | `files.py` | Python runtime | `documents/uploads/*`、`.dev-workbench/file-transfers/*` | 原子记录 ✓ | L4 |
| 8 | `artifacts.py`、`core/runner/artifacts.py` | Python runtime | run 归档、`report-manifest.json`、`latest.json` | manifest + sha256 ✓ | L3 |
| 9 | `cli.py`、`result_builder.py` | Python runtime | `metadata.json`、`result.json`、`env-check.json` | 原子 ✓ | L3 |
| 10 | `projects.py`、`environments.py`、`project_settings.py` | Python runtime | `DEV_WORKSPACE.yaml`、环境 YAML、`TEST_PROJECT.yaml` | 原子 + revision ✓ | L0 |
| 11 | `tasks.ts` | Host | `.dev-workbench/logs/<taskId>.log` | 追加写 | L4 |
| 12 | `service.ts`、`git.ts` | SuperAgent | `.dev-workbench/superagent/**`（`task.md`、`context.json`、`prompt.md`、来源快照、`reviews/*.md`） | 直接 `writeFile`，**无 manifest** | L1 |
| 13 | `store.ts` 单文件 KV | SuperAgent | `~/.dsh/storages/dev_workbench_superagent.json`（20 表） | **无事务、无 revision** | L0（在项目外） |
| 14 | 外部插件 | dsh-connect-workbuddy | `.workbuddy/memory/*.md` | 不受本仓库控制 | 视为 L4 |

结论：14 条里只有 6 条具备原子写或校验，**第 1 条（Agent 直接改文件）恰恰是最高频通道，且零保护**。这决定了 7.8 的设计方向：保护只能加在收口处。

## 5. 历史通用契约提案（非现行规则）

### 4.1 标识

- 需求：`^[A-Z][A-Z0-9_]{1,15}-[A-Z][A-Z0-9-]*-\d+$`（`packages/dev-workbench/runtime/dev_workbench/catalog.py`）。
- 验收标准：`<requirement_id>-AC-<三位序号>`，序号在需求内连续、不复用。
- 其余实体：`<前缀>-YYYYMMDD-NNN`（如 `DFT-20261106-001`），序号在当日单调递增。
- 目录与文件名用 slug：**不带 `.md` / `.json` 等技术后缀**。现有 4 个形如 `test-run-api-20261102.json/` 的目录是反例，迁移时改名。

### 4.2 每个可变实体必须有

| 字段 | 类型 | 语义 |
|---|---|---|
| `revision` | int | 从 1 开始，每次成功写入 +1；写入方必须带 `expected_revision`，不匹配即冲突 |
| `updated` | string | 本行最后修改时间，UTC ISO8601 秒级 |
| `updated_by` | string | 写入者标识（agent 名 / 用户名 / `system`） |
| `status` | string | 状态枚举值，取值由 4.4 唯一定义 |

AC、changes、revisions 等子结构随父实体一起递增父级 `revision`，不单独维护。

### 4.3 时间与数字

- 一律存 UTC ISO8601 秒级字符串（`2026-11-06T12:00:00Z`），展示层再转本地时区。
- **禁止依赖 YAML 隐式类型**：`2026-11-05` 会被解析成 `date` 对象（现有 `changes[].date` 即是），跨端序列化不一致。写入前必须强制转字符串。
- 统计类数值用整数或定点字符串，浮点只用于展示（`pass_rate` 除外，保留两位小数）。

### 4.4 枚举单一来源

状态集、严重程度、优先级统一在 `runtime/workbench/schema.py` 声明，机检与 TS 侧从同一份导出比对；任何一处新增枚举必须同时更新机检，否则 `audit` 报错。

### 4.5 文本与编码规范

| 规则 | 说明 |
|---|---|
| 编码 | 一律 UTF-8，**不带 BOM**；CSV 现有 15 个文件已验证合规，禁止用 Excel 回存 |
| 换行 | LF，文件末尾保留一个换行 |
| YAML | 多行正文用块标量（`|`）；缩进 2 空格；禁止 Tab |
| JSON | 2 空格缩进、键序稳定、`ensure_ascii=False`；机器产物允许排序键 |
| 单文件上限 | 人读 md ≤ 300KB；台账单文件 ≤ 400KB（超了先按 5.1 拆冷数据） |

## 6. 历史各域字段提案（非现状）

### 5.1 需求（版本状态与兼容投影）

`.state/requirement-versions.json` 保存不可变快照、生命周期事件、审批、启用、幂等与需求级 CAS，是需求版本事实的唯一权威。`requirements.yaml` 保留 `modules` / `changes` / `requirements` / `traceability` 四个顶层键，其中 `requirements` 和 `changes` 是可从权威状态重建的兼容投影。

| 键 | 内容 | 变更要求 |
|---|---|---|
| `modules[]` | `module_id / name / docs / status` | 只增不改名 |
| `requirements[]` | 见下表 | 每条带 `revision`/`updated`/`updated_by` |
| `changes[]` | `date / requirement_id / actor / action / from / to / summary / source` | **冷数据，迁出到独立文件** |
| `traceability` | 覆盖率阈值与门禁开关 | 只由人改 |

需求条目投影字段：`requirement_id / title / module_id / priority / risk / status / source / description / acceptance_criteria[]{ac_id,text,status} / revision / updated / updated_by`。`revision` 是并发控制号；版本内容由独立 `requirement_version_id` 标识。快照内容只含标题、模块、优先级、风险、来源、正文和 AC 的 `ac_id`、`text`，排除需求 ID、版本 ID、时间和生命周期字段。

**changes 拆分**：`changes[]` 现占 588 行、约 35% 体积，且只追加不改。拆为 `workspace/docs/功能模块/changes/changes-<YYYY>.yaml`，`requirements.yaml` 仅保留 `changes_index` 引用（年份 → 文件路径）。读取侧合并视图，机检口径不变。

### 5.2—5.4 反馈 / 方案 / 缺陷

字段沿用现有键集，只**追加** 4.2 三字段，不重命名、不删除既有字段：

- 反馈：`feedback_id / title / description / module / severity / status / source / linked_requirement_id / created`
- 方案：`proposal_id / title / description / module / kind / status / plan / impact / source / linked_requirement_ids[] / linked_feedback_ids[] / revisions[] / created / updated_at`
- 缺陷：`defect_id / title / module_id / severity / status / requirement_ids[] / case_ids[] / regression_case_ids[] / expected / actual / evidence[] / external_url / discovered_in / created`

约束：`required` 字段缺失时写入必须失败（现状允许写空 `linked_requirement_id`，使 87 条只有 2 条可追溯）。

### 5.5 功能用例（CSV）

12 列固定表头（见[资产规则](../../../../workspace/AGENTS.md)）。

**消除两套真相**：评审状态现在同时存在 CSV 的 `评审状态` 列与 `workspace/test_data/functional-reviews.json` sidecar（`packages/dev-workbench/runtime/dev_workbench/overview.py`）。以 CSV 列为准，新增 `评审人` / `评审日期` 两列，sidecar 一次性迁移后废弃。

**回写口径**：`reviewFunctionalCases` 只改目标行的三列，其余字节保持原样——行尾沿用源文件（CRLF 或 LF；混合行尾按多数派归一，1:1 与无换行取 CRLF），编码 UTF-8 无 BOM，引号策略 `QUOTE_MINIMAL`。`.gitattributes` 的 `*.csv text eol=crlf` 保证 clone 出来的工作区是 CRLF，仓库内 blob 仍为 LF。

### 5.6 产品文档

frontmatter 契约：`title / type: product-document / doc_id / module_id / status / version / updated / owner / requirements[]`；正文 12 章标题文字与顺序固定。评审确认记录继续用 `review_confirmations` 指纹机制（`packages/dev-workbench/runtime/dev_workbench/review_confirmations.py`），不另建真相源。

### 5.7 执行运行（L3 证据层）

目录命名统一为 `workspace/reports/run-<YYYYMMDDTHHMMSSZ>-<8 位随机>/`，替代现有 4 种并存的命名。

| 文件 | 说明 |
|---|---|
| `run-manifest.json` | `schema_version / identity{run_id,project,suite,env} / state / archive_complete / history[] / artifacts{} / pytest_exit_code`，可选 `plan_id` |
| `result.json` | `schema_version / state / attempt / run_id / project / suite / env / level / start / end / summary{} / cases[] / environment_passed / quality_gate{}` |
| `env-check.json` `metadata.json` `run.log` | 环境探测、执行参数、原始日志 |

新增两个 manifest 字段：`source_fingerprint`（采集时的项目指纹）、`git_commit`（HEAD sha），使「哪个版本的代码产出了这份证据」可回溯。归档只增不改，任何 rewrite 由 `publish_report` 以新目录发布，不覆盖旧目录。

### 5.8 机器记录（需求机检等）

原始输出存 `.json`（`workspace/reports/需求机检/<subject>-<YYYYMMDDTHHMMSSZ>.json`），同目录 `.md` 只写**结论摘要**（不超过 20 行），不把 JSON 整段粘进代码块。这是唯一必须从 md 拆出去的归档类型。

已落地（P1b）：`code/tools/lint-requirements.py` 支持三种输出方式，退出码语义不变（有 FAIL 为 1）：

```text
python code/tools/lint-requirements.py <项目目录>                      # 人读文本（默认，保持原样）
python code/tools/lint-requirements.py <项目目录> --json               # 机器读：schema_version/tool/generated_at/project/summary/failures/warnings
python code/tools/lint-requirements.py <项目目录> --report-dir <目录> --subject <名称>
                                                                      # 落 <目录>/<名称>-<ts>.json + <名称>-<ts>.md（摘要 ≤20 行）
```

约束：stdout 统一 UTF-8（调用 `sys.stdout.reconfigure`），不看终端代码页；摘要 md 不出现 ``` 代码块、不复制 JSON；文件名时间戳取 UTC `<YYYYMMDDTHHMMSSZ>`，与 run 目录口径一致。

### 5.9 任务编排（SuperAgent 20 表）

按用途分四组，迁 SQLite 后同库不同前缀表：

| 组 | 表 | 说明 |
|---|---|---|
| 核心 | tickets / assignments / sessions / reports / evals / reviews / deliverables | 有状态机，需事务 |
| 治理 | agents / policies / mandates / approvals | 审批与授权留痕，只追加 |
| 消息 | events / messages / notifications / sources / triggers / effects / threads | 高频追加，append-only |
| 配置 | config / idempotency | 幂等键必须有唯一索引 |

迁移要求：`PRAGMA journal_mode=WAL`、`PRAGMA foreign_keys=ON`、`tickets` 增加 `revision` 列并在 `updateTicket` 强制比对、跨表写放进同一事务（现状跨表写失败不回滚）。

`ProjectPolicy` 存于 config `project-policy:<projectId>`，带 `revision` CAS；Assignment 带可选 `deadlineAt` 与 `endReason`。Workspace 投影带 `maxConcurrentWorkers` 与 `WorkspaceCapabilities`，UI 只能按实际能力与健康数据展示模型、推送、合并和项目并发，不能从策略布尔值推断能力已接入。

### 5.10 会话产物

`.dev-workbench/superagent/<ticketId>/` 增加 `manifest.json`（列出该 ticket 目录下的文件与角色：task/context/prompt/review/snapshot），使「表里有行但磁盘无目录」这类不一致可被机检发现。

### 5.11 工程文档、源码与工程配置

- `code/**` 与 `code/docs/**` 由 Agent 直接写，进 git，由代码评审与 `check-docs.mjs` 兜底；**不进 L2 读模型**，只在检索索引里存标题与摘要（可选能力），避免把受预算约束的规则再复制一份。
- 实施流水归档（`code/docs/implementation-progress.md` → `workspace/reports/实施记录/<年-月>/`）必须走 7.8 的归档工具，禁止 Agent 手拼 frontmatter 与命名；索引行留在 `implementation-progress.md`（≤160 行）。
- 归档文件的 `git_commit` 由工具从 `git rev-parse HEAD` 取，不由 Agent 自报。

### 5.12 附件、日志与状态目录

- **附件**：`workspace/documents/uploads/` 是二进制（L4），读模型只存 `path/size/sha256/uploader/uploaded`；`.dev-workbench/file-transfers/<uploadId>/*.json` 是传输记录，属于协议产物，不索引。
- **日志**：`reports/<run>/run.log` 与 `.dev-workbench/logs/<taskId>.log` 是 L4，读模型只存路径与字节数，禁止把正文读进库（体积与泄密双向风险）。
- **锁文件**：`.dev-workbench/project-locks/`、`.dev-workbench-automation.lock`、`test_data/*.lock`、`impact.json.lock` 是协议产物，不是数据；`.gitignore` 已覆盖，读模型不索引、不校验。
- **状态目录** `TSTWB_STATE_DIR`（git 缓存、impact 扫描游标）：可随时删除、不影响真相源；`projectFingerprint` 已排除 `.dev-workbench` 与 `reports`，**状态目录的写入不得触发缓存失效**，这是契约而非巧合。

### 5.13 工作区清单 `DEV_WORKSPACE.yaml`

- `projects.<id>` 是对象 `{path, enabled}`（历史清单允许写成裸字符串路径）；`path` 相对工作区清单所在目录，缺 `enabled` 视为启用。
- `path` 必须是**字符串**：自托管布局（资产工作区根就是 `<项目根>/workspace`）登记的是工作区根本身，写入固定为 `./`，**不得写裸 `.`**——YAML 1.1 把裸 `.` 解析成非字符串（本仓库 yaml@2.8.1 为 `NaN`，部分解析器为 `null`；Host `fingerprint.ts` 用 `parse(text,{version:'1.1'})` 读同一份文件），Python 与 Node 会得到不同类型的值，登记在页面上「看得见、取不到」。
- 读取侧只做兼容不做归一：`path` 键存在但值为 `null` 或 `NaN`（历史清单里的裸 `.`）按 `.`（工作区根）处理；键缺失或为空串仍判「未登记该项目」。写入侧永远归一化为 `./`，因此下次登记/保存即把历史形态收敛掉。

## 7. 历史目标存储布局（未作为现状契约）

```text
workspace/
├── docs/功能模块/
│   ├── requirements.yaml          ← 需求兼容读投影（由版本状态重建）
│   ├── changes/changes-2026.yaml  ← 冷数据（新增）
│   ├── .state/requirement-versions.json ← 需求版本、事件、审批、幂等与 CAS 唯一事实源
│   ├── feedback.yaml proposals.yaml defects.yaml
│   └── <模块>/{README.md,产品文档.md,功能用例.csv}
├── reports/
│   ├── run-<ts>-<hex>/            ← 执行归档（不可变）
│   ├── 需求机检/<subject>-<ts>.json + .md
│   ├── 实施记录/<YYYY-MM>/*.md
│   └── <验收报告>.md              ← 只入库人读报告
├── test_data/                     ← 测试数据与锁文件
└── .index/                        ← L2 派生层，不入库
    ├── workbench.db
    ├── run-index.jsonl
    └── ticket-links.json          ← Ticket → 资产反向索引（只存映射，可从 Ticket 侧重建）
```

三条命名禁令：目录名不带技术后缀；`reports/` 根层散落 md 不超过 4 个（超出按主题建子目录）；同一内容不得同时存在 md 与 json 两份正文。

`ticket-links.json` 只存 Ticket 的 `origin` 与 `links` 到资产的映射，不存 Ticket 状态（状态恒以 Ticket 为准）；缺失或损坏时由 Ticket 侧一次本地存储读取重建——不经主控会话、不需网络，工作台侧只读该文件、不自行拼装。

## 8. 历史统一写协议提案（非现行入口）

### 7.1 原子写

`tmp 同目录临时文件 → flush → os.fsync → os.replace`，任一步失败不留半文件。台账、CSV、jsonl、manifest 全部适用；`io.py` 是唯一入口。

### 7.2 行级 CAS

请求体带 `expected_revision`；实际 `revision` 不等于它时返回 `409 CONFLICT`，响应体带当前 `revision` 与 `updated_by`，由调用方重新读取后决定重试。缺省不传视为「强制覆盖」只在人工修复通道允许。

### 7.3 幂等

写请求带 `idempotency_key`（实体 ID + 操作 + 请求摘要 sha256）。相同 key 的重复请求返回首次结果，不产生第二次变更。解决 Agent 重试导致的重复建单。

需求版本保存另用 `.state/requirement-versions.json` 保存幂等索引，索引必须包含操作、规范化请求摘要和首次成功结果。同 Key、同摘要返回原 Version；同 Key、不同摘要返回 `IDEMPOTENCY_CONFLICT`。需求版本事实与幂等记录在同一状态提交中可见，兼容 journal 不能替代该索引。

### 7.4 单写者

台账写者唯一：Python runtime。Host 只转发，不直接写文件。跨进程互斥用锁文件（`workspace/test_data/*.lock` 已有约定），拿到锁超时返回 `423 LOCKED`。

### 7.5 事务边界

单文件内的业务事实必须在同一原子替换中提交。需求版本操作先提交 `.state/requirement-versions.json` 中的快照、事件、审批、幂等和 CAS，再更新兼容投影；投影失败只把该需求标记为待重建，不能反向覆盖权威状态。跨插件写请求使用持久化事件、幂等消费和补偿，不宣称跨账本原子事务。

### 7.6 YAML 往返保真

`yaml.safe_dump` 默认会把块标量降级成单行、并丢失注释。现有 `requirements.yaml` 有 **28 行注释、44 处块标量**，首次回写会造成整份文件重排。措施：

1. 注册自定义 representer：含换行的字符串一律输出 `style='|'`；
2. 首次启用新写入路径时，单独做一次「无逻辑变更的归一化提交」，与后续真实改动分开，避免 diff 噪声混进业务变更；
3. 台账不再新增行内注释（需要说明的写进 `description` 或文档）；
4. 文件头注释块属于台账契约：首行必须是 `# ` 注释，注释块后恰好一个空行，空行后紧接 `modules:`（或早期只有 `requirements:` 的台账）。所有写入口经 `dump_ledger_text(data, original)` 保留原头块，写后不变量发现丢失即回滚；`audit` 与 `product-docs` 对缺失或畸形头块报 error，新建项目用 `DEFAULT_LEDGER_HEADER` 播种。

### 7.7 写后自检

写入成功后立即回读并校验：能 `safe_load`、必填字段齐全、枚举合法、ID 格式匹配、`revision` 自增正确。任一失败则回滚到写前内容并报错，不允许「写坏了才发现」。

### 7.8 写工具集（唯一写入口）

原则：**保护只能加在收口处**。Agent 用 `write` 直接改文件时，CAS、幂等、事务全部失效；因此把写收敛成工具，是 P0 的前置条件，而不是可选项。首批 9 个：

| 工具 | 用途 | 关键校验与失败行为 |
|---|---|---|
| `requirement_create` / `requirement_update` | 创建需求或一个完整 Draft 版本，并更新兼容投影 | ID 正则、模块存在、AC 至少 1 条；必须带 expected revision，旧值 → `CONFLICT`；内容修改不改写 Active，生命周期必须走审批与启用服务 |
| `module_create` | 在 `requirements.yaml` 的 `modules` 段声明功能模块（新项目建第一条需求的前置） | 模块 ID 非空且不以 `/` 开头或结尾、状态限 `draft/active/deferred`、同 ID 重复 → `VALIDATION/duplicate`；模块没有 revision，写锁与 journal 照常记录 |
| `entity_patch` | 按字段改一条非需求实体（反馈/方案/缺陷/用例） | 必带 `expected_revision`；需求域由版本服务接管，旁路命中 → `REQUIREMENT_VERSION_REQUIRED` |
| `doc_section_write` | 按章节标题替换 md 段落（模块 README 八段、产品文档 12 章、实施记录） | 章节必须已存在；`active` 需求正文禁改；多余章节拒绝 |
| `batch_update` | 批量小改（如给 174 行用例补列），先 `dry_run` | 全成或全不成；返回逐行 diff；超过 500 行强制分批 |
| `write_preview` | 写前把「将要变成什么」给 Agent 看 | 只读；输出统一 diff（含 YAML 往返后的真实结果） |
| `validate_entity` | 写前自检：schema、枚举、ID、引用完整性 | 结构化错误码 + 定位到字段，不回异常栈 |
| `revert_entity` | 按 journal 回滚单个实体到上一版本 | 只允许回滚最近 20 个版本；跨实体依赖不自动回滚 |
| `archive_write` | 生成实施记录 / 机检摘要 / 验收报告骨架 | 命名规则、frontmatter、`git_commit` 全自动；禁止手拼 |

配套两条硬规则：
1. **全部写工具是唯一的台账写入口**；`io.py` 的裸 `write_yaml` 降级为内部实现，不再被工具以外的代码调用。
2. 工具失败一律返回可操作的结构化结果（`409` 带当前 revision 与 diff、`403` 带冻结原因、`422` 带字段路径），Agent 才能自我纠正而非覆盖重试。

### 7.9 写前预览与撤销（journal）

- 每次被接受的写，追加一行到 `workspace/.index/writes.jsonl`（L1，可选进 git）：`{ts, actor, tool, entity, id, from_revision, to_revision, sha256_before, sha256_after, summary}`。
- `sha256_before` 指向 `.index/objects/<sha256>` 的内容寻址副本（只存被写的实体片段，不存整份台账），`revert_entity` 据此回写；`.index/` 不进 git，丢了不影响真相源，只失去撤销能力。
- 为什么不靠 git 回滚：YAML 整文件重写会让 `git blame` 与 `git log -p` 失效（一次回写重排全文），journal 才是行级历史的载体。

## 9. 历史统一读协议提案（非现行接口）

### 8.1 查询接口

Python 与 TS 同构签名，落地为一个新 Agent 工具（`dsh_dev_query`）与两个 Remote：

```text
query({ entity, where?, fields?, order?, limit?, cursor? })
  → { rows[], next_cursor?, total? }
```

`entity` 白名单：requirement / acceptance_criteria / feedback / proposal / defect / functional_case / run / ticket / ticket_event。
`where` 只支持等值、`in`、`contains`、范围四类，字段走白名单，不接受表达式拼接。
`fields` 缺省返回核心字段集，不返回 `description` 等长文本。

### 8.2 分页

keyset 游标（`order` 键 + 主键复合），不用 offset；默认 50，上限 500。

### 8.3 反向索引

`requirement_id → { feedback[], proposals[], cases[], defects[], tickets[], runs[] }` 由 L2 维护，替代现在每次 `filter` 全扫 4 台账 + 15 CSV 的现算（`packages/dev-workbench/src/host/index.ts`）。

### 8.4 缓存

缓存键从「整项目指纹」改为「文件 sha256 + 实体表名」。`packages/dev-workbench/src/host/fingerprint.ts` 的整树 stat 只在项目级操作（建项、审计全量）使用；行级读不进这条路径。

### 8.5 全文检索

SQLite FTS5 必须用 `tokenize='trigram'`：`unicode61` 不切分中文，等于不可用。

## 10. 历史读模型 DDL（未部署）

```sql
PRAGMA journal_mode=WAL;
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);            -- schema_version / built_at / source_fingerprint
CREATE TABLE source_file(path TEXT PRIMARY KEY, sha256 TEXT, size INTEGER, parsed_at TEXT);
CREATE TABLE module(module_id TEXT PRIMARY KEY, name TEXT, docs TEXT, status TEXT);
CREATE TABLE requirement(requirement_id TEXT PRIMARY KEY, title TEXT, module_id TEXT, priority TEXT,
  risk TEXT, status TEXT, source TEXT, description TEXT, revision INTEGER, updated TEXT, source_sha256 TEXT);
CREATE TABLE acceptance_criteria(ac_id TEXT PRIMARY KEY, requirement_id TEXT NOT NULL, seq INTEGER, text TEXT, status TEXT);
CREATE TABLE requirement_change(id INTEGER PRIMARY KEY, date TEXT, requirement_id TEXT, actor TEXT,
  action TEXT, from_status TEXT, to_status TEXT, summary TEXT, source TEXT);
CREATE TABLE feedback(feedback_id TEXT PRIMARY KEY, title TEXT, module TEXT, severity TEXT, status TEXT,
  source TEXT, linked_requirement_id TEXT, description TEXT, created TEXT, revision INTEGER, updated TEXT);
CREATE TABLE proposal(proposal_id TEXT PRIMARY KEY, title TEXT, module TEXT, kind TEXT, status TEXT,
  plan TEXT, impact TEXT, created TEXT, revision INTEGER, updated TEXT);
CREATE TABLE defect(defect_id TEXT PRIMARY KEY, title TEXT, module_id TEXT, severity TEXT, status TEXT,
  expected TEXT, actual TEXT, created TEXT, revision INTEGER, updated TEXT);
CREATE TABLE functional_case(case_id TEXT PRIMARY KEY, module_id TEXT, requirement_ids TEXT,
  reviewed INTEGER, reviewer TEXT, reviewed_at TEXT, source_file TEXT, line INTEGER);
CREATE TABLE document(doc_id TEXT PRIMARY KEY, kind TEXT, module_id TEXT, path TEXT, status TEXT,
  version TEXT, updated TEXT);
CREATE TABLE run(run_id TEXT PRIMARY KEY, project TEXT, suite TEXT, env TEXT, level TEXT, start TEXT,
  end TEXT, state TEXT, archive_complete INTEGER, executed INTEGER, success INTEGER, fail INTEGER,
  error INTEGER, skipped INTEGER, pass_rate REAL, gate_status TEXT, dir TEXT, git_commit TEXT);
CREATE TABLE run_case(run_id TEXT, case_id TEXT, nodeid TEXT, status TEXT, duration REAL,
  PRIMARY KEY(run_id, case_id));
CREATE TABLE artifact(id INTEGER PRIMARY KEY, run_id TEXT, name TEXT, path TEXT, sha256 TEXT, size INTEGER);
CREATE TABLE ticket(ticket_id TEXT PRIMARY KEY, project_id TEXT, title TEXT, kind TEXT, status TEXT,
  origin_kind TEXT, origin_id TEXT, assigned_agent TEXT, attempt INTEGER, max_attempts INTEGER,
  created TEXT, updated TEXT, revision INTEGER);
CREATE TABLE ticket_event(id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id TEXT, at TEXT, type TEXT, message TEXT);
CREATE INDEX idx_req_module ON requirement(module_id, status);
CREATE INDEX idx_ac_req ON acceptance_criteria(requirement_id);
CREATE INDEX idx_fb_req ON feedback(linked_requirement_id);
CREATE INDEX idx_case_req ON functional_case(requirement_ids);
CREATE INDEX idx_run_start ON run(project, suite, start DESC);
CREATE INDEX idx_artifact_run ON artifact(run_id);
CREATE VIRTUAL TABLE search USING fts5(entity, entity_id, title, body, tokenize='trigram');
```

红线：库内**不存**图片、日志正文、完整 md 正文；长文本只存 `description`，完整正文永远回源文件读。

## 11. 历史稳定性方案（需按当前实现复核）

### 10.1 失败模式与处置

| 失败 | 现状后果 | 设计处置 |
|---|---|---|
| 两个 Agent 同时写同一台账 | 后写覆盖先写，**不报错** | 行级 CAS → 409；锁文件兜底 |
| 写入中途崩溃/断电 | 文件被截断，台账整体不可用 | 原子写（tmp + replace） |
| 跨文件写只成功一半 | 需求与 README 不一致 | 事务边界：全成或全不成 |
| Agent 重试同一写请求 | 重复建单/重复追加 | 幂等键去重 |
| L2 库与源文件漂移 | 查询结果与文件不符 | `source_file.sha256` 对账 + `readmodel verify` |
| 重建中断 | 库处于半新半旧 | `meta.built_at` 未写即视为无效；重建先写临时库再替换 |

### 10.2 确定性重建

`readmodel rebuild` 必须：按固定顺序遍历、稳定排序、不写入当前时间/绝对路径/进程随机 ID、不依赖 rowid 分配顺序。同一输入两次重建的 `workbench.db` sha256 必须一致，作为 CI 断言。

### 10.3 校验矩阵

| 校验 | 时机 | 失败行为 |
|---|---|---|
| ID 格式与必填字段 | 每次写入后回读 | 回滚 + 报错 |
| 枚举合法性 | 每次写入 + `audit` | 回滚 + 报错 |
| 台账 ↔ 模块 README 成对 | `audit` / 提交前 | 报错 |
| 归档 manifest 与 artifact 摘要 | 读历史时 | 标记 `archive_complete=false` |
| L2 与源文件 sha256 | `readmodel verify` | 提示重建 |
| 预算与落位规则 | `node tools/check-docs.mjs` | 阻止提交 |

## 12. 历史迁移规划（非当前路线）

按稳定性收益排序，每个规划阶段在历史方案中设为独立验收与回滚候选项。

| 阶段 | 内容 | 验收点 | 回滚 |
|---|---|---|---|
| **P0** | 原子写、行级 CAS、幂等键、写后自检、YAML 往返保真、需求写工具 | 20 并发写同台账仅 1 次成功其余 409；崩溃注入后台账可读；首次回写 diff 只含业务变更 | 关开关回旧 `write_yaml` |
| **P1** | 消双真相：CSV 评审列为准、sidecar 迁移；需求机检 md→json + 摘要 | `audit` 无 errors；sidecar 文件删除后页面数据不变 | 恢复 sidecar 文件 |
| **P2** | L2 读模型：DDL、`readmodel rebuild/verify`、`dsh_dev_query`、反向索引 | `asset_view` p95 < 500ms；两次重建 sha256 一致；查询支持 5 类条件 + 分页 | 删 `.index/`，回落全量投影 |
| **P3** | 归档统一命名、`run-index.jsonl` 取代全树 rglob + 逐文件 sha256 | 1000 个 run 的 `history` < 200ms；旧目录可继续读 | 保留旧扫描路径开关 |
| **P4** | SuperAgent 20 表迁 SQLite（WAL + 事务 + revision + 备份） | 事件重放一致；备份恢复演练通过；跨表失败回滚 | 保留 JSON 存储适配层 |
| **P5** | changes 冷数据拆表、CSV 增评审人/日期列 | 机检口径不变、历史可查 | 合并回单文件 |

P0 之所以排第一：它不依赖数据库、不迁移任何存量数据，却直接消灭「并发丢数据」这个唯一会静默造成不可恢复损失的风险。

P0 内含两个独立可交付项：**(a) 写协议**（原子写、CAS、幂等、自检、YAML 保真）与 **(b) 写工具集**（7.8 的 `requirement_*` 与 `entity_patch`）。只做 (a) 不提供工具，Agent 仍会直改文件，(a) 就形同虚设；只做 (b) 不做 (a)，工具同样会整份重写并互相覆盖。两者必须同批验收。

## 13. 历史待确认事项

1. 是否允许降级为「重建期间短暂读旧值」（决定 rebuild 能否异步）。
2. CSV 评审列取代 sidecar 涉及 174 行历史数据，是否一次性迁移。
3. SuperAgent 迁 SQLite 需要迁移脚本与回滚演练，是否接受一次停机窗口。
4. `changes` 拆年文件是否影响现有 `audit` 口径（需先读机检实现确认）。
5. Agent 直改文件（通道 1）能否被禁止：靠提示词约束，还是加一道写后机检闸门（`audit` 不通过即阻断提交）。
