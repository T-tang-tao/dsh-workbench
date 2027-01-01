---
title: 开发工作台（DSH 插件）
type: project-readme
created: 2026-10-21
updated: 2026-11-22
status: active
---

# 开发工作台（DSH 插件）

产品定位为开发工作台：需求 → 设计 → 自动化 → 执行 → 证据 → 缺陷闭环，测试是其中一个板块。显示名改版不影响技术标识——包名 `dsh-dev-workbench`、preset id `dev-workbench`、资产项目 id 与前缀 `DEV_WORKBENCH` 均保持不变。

在 `project/` 下开发业务功能，或维护需求、方案、功能用例、接口/业务测试资产时，Agent（codex 或 dsh）必须先读 dsh-base 脚手架根的 `development-workbench` Skill（`.agents/skills/development-workbench/SKILL.md`）。本工程代码级单元测试使用本工程的测试工具链（`pnpm verify`）；被测 Python 项目的测试用例与数据按对应资产项目的 `AGENTS.md` 存放和执行。

独立的 DSH Web 插件：页面、Agent 和终端使用同一套参数化测试入口。Python runner/workbench 随包交付，测试资产与环境信息留在外部工作区。执行无需 run.yaml。

本工程不属于脚手架根 pnpm workspace。工程只发布一个插件包 `dsh-dev-workbench`：TestWorkbench（工作台本体）与 SuperAgent（智能任务编排业务模块）在同一包内构建、打包与启停，对外只有一个 tgz、一个产品入口；内部按模块组织，通过 shared ports + InternalRegistry 协作，两个 Remote namespace（`testWorkbench`、`superagent`）保持不变。功能与行为的权威规格见 [功能规格](docs/modules/workbench.md)，实施与实测证据见 [实施记录](docs/implementation-progress.md)。本 README 负责上手、常用操作与维护命令；完整文档入口见[文档地图](docs/README.md)；若功能说明与规格冲突，以功能规格为准，实施记录只证明其中明确记录的历史执行，不替代当前规格。

## 本地开发

在本工程目录安装依赖并执行 `pnpm verify`（typecheck + test + build + check-client + check-theme-tokens + check-docs + check-content + lint:content，不含 Python 测试）；Python runtime 测试由 `pnpm verify:full` 追加执行（`python -m pytest tests/python -q`），使用已安装 pytest、requests、PyYAML、jsonschema 的解释器，HTML/Allure 和数据库能力按 [Python 依赖](packages/dev-workbench/runtime/requirements.txt) 准备。基础验证不连接业务服务。

```powershell
pnpm install --frozen-lockfile
python -m pip install -r packages/dev-workbench/runtime/requirements.txt
pnpm verify
pnpm pack:plugin
node tools/check-package.mjs
```

Typert 生成器版本固定为 `package.json` 中 `@deepseek-ai/dsh-typert-generator` 的版本。构建时从已安装的同版本协议声明生成仅供编译使用的镜像，运行时仍引用官方协议；镜像不进入发布包。

### 构建与发布流水线

```mermaid
flowchart LR
    SRC["src/ · runtime/"] --> TC["typecheck"] --> UT["vitest + pytest"] --> BD["build → lib/"]
    BD --> CK["check-client / theme / docs / content / lint"]
    CK --> PK["pack:plugin → tmp/&lt;task-id&gt;/artifacts/dsh-dev-workbench.tgz"]
    PK --> CP["check-package（文件清单 + 逐文件 SHA256）"]
    CP --> LOCAL["本地：指定实例安装与验收"]
    CP --> CI["CI：dev → Actions Artifact；v* tag → GitHub Release"]
```

本地与 CI 使用同一组命令；CI 细节与发版步骤见 [CI/CD 说明](docs/ci-cd.md)。

## 使用

在侧栏「项目配置」页指定 Python 解释器和包含 `DEV_WORKSPACE.yaml` 的资产工作区（工作区根支持相对路径 `project`，相对 DSH 进程启动目录解析，页面回显解析后的绝对路径），同一页维护默认项目、默认项目目录与存量项目迁移；插件不再单设 DSH 设置分区。Workbench 侧栏固定为五个业务域：工作驾驶舱、需求、方案、测试、交付；「项目配置」与「Agent 执行记录」是页头入口，不占业务域位次。「工作中心」管理跨项目的统一 Work（Plan/Step/Run/Artifact 与完成门禁，见 [Work 规格](docs/modules/work.md)）。SuperAgent 是单插件内的业务模块，提供「智能任务」入口（看板与 Run Center），不计入 Workbench 五个业务域。工作驾驶舱支持全部项目与单项目范围；其余业务页按当前项目工作。项目菜单提供新建、接入和移除；切换项目后恢复该项目的页签与筛选，并清除旧执行选择和响应。详细导航、数据口径与交互约束以 [功能规格](docs/modules/workbench.md) 为准。

驾驶舱展示跨项目概览、风险、项目状态、待处理事项与 Agent 执行概况；切换「总览范围」可查看全部项目或单个项目。需求域包含需求列表、产品文档、项目资料与问题；方案域包含技术方案与开发任务；测试域包含测试用例、测试分析、接口与场景、测试执行和缺陷管理；交付域包含代码变更与评审。功能模块支持 `/` 分层（如 `项目管理/需求管理`）：方案审阅让 Agent 针对需求或反馈判定「新增模块」还是「迭代现有模块」，先给方案草稿，用户确认后落盘到 `docs/功能模块/proposals.yaml`（`status: draft`），方案不进入覆盖率分母。用例中心分别显示 CSV 功能设计、YAML 自动化资产和真实 pytest 执行项，不把设计完成当成已执行。缺陷管理读取项目台账并关联回归用例。

需求、方案、测试与交付页面按当前项目工作；环境选择只在需要环境的测试操作中出现。文件保存在项目 documents/uploads/，支持多文件上传、上传前修改待传文件名、搜索、文本预览、下载和确认删除；单文件上限 20 MiB，分块校验完整性，同名拒绝覆盖。选定资料后可交给 Agent 生成带来源的需求草稿，再由工程师审阅。上传资料不参与用例扫描；移除项目仅取消登记，原文件继续保留。

自动化测试在测试域的「接口与场景」中管理接口定义与业务场景。先维护 API 定义，再创建单接口 CASE，或从接口目录选择 API 编排业务步骤，配置请求覆盖、响应变量提取、后续引用及断言。OpenAPI 导入先预览差异，再确认写入；冲突或无效引用会阻止保存。可视化资产仍由 pytest Provider 收集和执行，既有 Python 测试保持可用。API Schema 校验在请求发送前及响应解码后执行；未声明的响应状态码需通过断言限制。

代码变更中为项目保存远端 HTTP/HTTPS Git URL、分支及路径映射；独立令牌通过本机系统凭据库加密保存，绑定项目与仓库，无法写入时不回退明文。切换仓库后需重新选择对应凭据。可手动分析，也可打开每日扫描（默认本地 09:00）。Host 激活期间扫描，停止期间错过的提交在下次启动后补扫；浏览器标签关闭不停止 Host。分析只 fetch/读取远端提交，不执行被测仓库代码。首次默认比较分支 HEAD 的父提交，也可指定基线；历史异常阻止生成计划。

影响分析生成版本测试计划草稿，未映射项可交给 Agent 提出带依据的建议。工程师审阅计划后，再委托 Agent 更新脚本；正式测试由工程师手动启动。各模块可准备带项目、环境、对象身份与产物要求的 Agent 任务，使用测试工程师 Preset 打开原生会话；任务被接受与任务完成分别判断。Agent 修改资产后使用“刷新资产”更新视图。

选项目、环境、套件和优先级，收集真实 pytest 项后勾选执行；也可执行筛选后的全部项或重跑历史失败项。页面可复制含实际解释器、入口与参数的命令。筛选草稿变化后旧收集快照标为过期，重新收集后才可执行。

自动化测试顶部依次为项目、当前环境、接口测试、业务测试，右侧环境管理打开当前项目的环境抽屉。环境继续来自 test_data/env-*.yaml，支持新建、复制、默认和删除，以及变量、HTTP、数据库和完整 YAML 编辑。表单保留未知配置与变量占位符，密码等原值按用户配置保存。损坏 YAML 可从原文修复；保存采用版本检查，执行、收集和探活期间禁止写入。保存不会自动探活或执行测试，历史环境已删除时禁止改用其他环境重跑。

JSON 基础证据始终生成，HTML/Allure 按选项生成。界面分别显示任务状态、报告完整性与质量结论。停止操作等待受管进程树退出；重启后不会自动重跑。

测试预设的 Skills 组织需求分析、设计、自动化和分析报告；文件修改使用 DSH 原生工具，正式运行通过共享测试服务。

需求预设（`requirement-engineer`）与 `requirement-writing` skill 负责写需求：需求页「写需求」把项目、模块、写作模式、输出契约和已有需求 ID 组装成任务，交给需求分析师会话；Agent 只写 `status: draft` 条目，落盘 `requirements.yaml` 与模块 README，完成后必须审计通过。

已评审的需求可分别发起「需求开发」和「设计功能用例」，两者互不等待。开发预设（`development-engineer`）先检查项目规则、工程文档与代码，提出包含实现、测试和风险的计划；经用户确认后通过工作台创建关联需求的方案草稿、读取核对计划，再等待用户明确指示开始开发。确认顺序由 Agent 指令约束，不是服务端强制门禁；方案草稿本身不表示开发或测试已完成。功能用例设计面向人工阅读，不自动开始正式测试。

功能设计 CSV 可在清单 `assets.designs` 指定单文件、目录或路径数组；未指定时按既有 `docs/测试用例`、模块 `02-用例管理` 等约定定位。CSV 保留中文模板的 `case_id`、操作步骤与预期结果。需求和缺陷分别遵循 `assets.requirements`、`assets.defects`，页面只读这些权威资产，编辑交给原生 Agent 工具。

终端从本工程目录使用下列入口；将 workspace、project 和环境替换为实际资产值。`--case`、`--nodeid` 可重复传入，参数化测试的 nodeid 包括方括号内的实例标识。关键词是 pytest 的 `-k` 表达式，与精确选择共同过滤。

```powershell
python packages/dev-workbench/runtime/cli.py collect --workspace D:\valut\test\test-workflow --project oams-xj --env test --suite api --level all --json
python packages/dev-workbench/runtime/cli.py run --workspace D:\valut\test\test-workflow --project oams-xj --env test --suite api --case oams_auth_login_right_01 --report html --json
python packages/dev-workbench/runtime/cli.py assets --workspace D:\valut\test\test-workflow --project oams-xj --json
python packages/dev-workbench/runtime/cli.py history-page --workspace D:\valut\test\test-workflow --project oams-xj --offset 0 --limit 20 --json
```

也可以用 `python -m pip install ./packages/dev-workbench/runtime` 安装独立 Python 包，再执行 `python -m dev_workbench collect ...` 或 `python -m dev_workbench run ...`。Python 版本要求见 `packages/dev-workbench/runtime/pyproject.toml` 的 `requires-python`。`check --probe` 才会探活；`collect` 只收集，不建立运行归档。

测试引擎 `testrunner` 随插件包交付，位于 `runtime/testrunner/`。API 用例无需额外依赖；性能驱动是可选依赖，安装到「项目配置」里指定的同一 Python 解释器：

```powershell
python -m pip install -e "packages/dev-workbench/runtime[perf]"      # 开发态
python packages/dev-workbench/runtime/cli.py engines --workspace <workspaceRoot> --json
python packages/dev-workbench/runtime/cli.py run --workspace <workspaceRoot> --project <project-id> --env <env> --suite perf --json
```

已安装插件时，直接对同一解释器执行 `python -m pip install locust`。显式 `perf` 套件缺驱动时 runner 启动前失败；`--suite all` 跳过相应用例并标未验证，不伪造通过。引擎契约见[测试引擎规格](docs/modules/test-engine.md)。

默认输出为项目 `reports/<runId>`。指定 `--output` 时应使用项目报告根目录下尚不存在的目录；同名目录拒绝覆盖。`--rerun-failed <runId>` 从完整历史证据提取失败项，与显式 `--case/--nodeid` 互斥。环境失败、零执行、P0 跳过、证据不完整均不能当作通过。

## 安装与回滚

安装不预设目标。未指定时仅构建和校验，不安装、不重启。桌面端由 Electron 应用管理，使用应用内插件入口。下方命令仅示范明确选择 `test` 时的操作。安装包有两种来源：GitHub Release 的已构建附件（推荐，插件版本以 `packages/dev-workbench/package.json` 为准；附件为唯一的 `dsh-dev-workbench-*.tgz` 与 `SHA256SUMS.txt` 校验清单，下载后用 `Get-FileHash -Algorithm SHA256` 核对），或本地 `pnpm verify` + `pnpm pack:plugin` 构建并 `node tools/check-package.mjs` 检查通过。首次创建时执行以下命令；`--from-default-profile` 会重建 Profile，只能在首次创建时使用，不可用于日常启动或更新。

```powershell
# 仅首次创建，启动后退出，再安装插件
dsh --profile test --from-default-profile web --port 3094 --no-open

# 安装或更新：先退出旧 test 实例，避免 Windows 文件占用
# 替换为已检查的唯一 tgz 包绝对路径；TestWorkbench 与 SuperAgent 都在同一个包内
dsh plugin --profile test add <插件包绝对路径>

# 日常启动；更新插件后重新执行此命令
dsh --profile test --port 3094 --no-open
```

Profile 目录为 `%USERPROFILE%\.dsh\profiles\test`，页面地址为 `http://127.0.0.1:3094/`；首次认证使用启动日志打印的完整地址。首次打开且未配置项目数据目录时会直接弹出设置窗口，默认路径为当前用户目录下的 `.dsh/dsh-workbench/project`，确认后继续；也可在侧栏「项目配置」页修改资产目录与 Python 解释器（插件不单设 DSH 设置分区）。外部工作区和历史报告保持原路径。Python CLI 也支持独立使用，执行 `python packages/dev-workbench/runtime/cli.py --help` 查看参数。

仅在获准同步并重启 test 实例时使用以下流程：`pnpm verify` → `pnpm pack:plugin` → `node tools/check-package.mjs` → 停旧实例 → `dsh plugin --profile test remove` 再 `add <tgz>` → 重启；上述流程已收敛为 `pnpm dev:sync`（`--skip-verify` 可跳过验证，`--force` 可强制重装），并可用 `pnpm hooks:install` 安装 `post-merge` / `post-checkout` 钩子，在 `dev` 更新后后台自动同步。安装后核对 `lib/host.js`、`lib/client.js`、`lib/client.css` 与源码构建 SHA256 一致。默认包路径为仓库根 `tmp/dev-workbench/artifacts/dsh-dev-workbench.tgz`；需要区分任务时先设置 `DSH_TASK_ID`，build、pack 和 check 会共用同一任务目录。构建缓存写入 `tmp/<task-id>/cache/`，日志、截图、隔离 Profile 和中间副本也放在 `tmp/<task-id>/`，收尾只删除自己的 `tmp/<task-id>/` 精确目录，其它任务目录必须保留。

安装后启动 Web 实例，检查插件、测试 Preset 和工具，再验收页面与真实测试。安装成功不代表 Agent 和 UI 已通过验收，具体层次以 [实现进度](docs/implementation-progress.md) 中的实测记录为准。

卸载使用 `dsh plugin --profile test remove dsh-dev-workbench`，并重启对应 test 实例；保留项目历史报告和外部资产。运行期间先停止测试并确认进程清理。由旧安装迁移时，先验证 test 实例，再执行 `dsh plugin --profile web remove dsh-dev-workbench`，移除 web 中对应配置项并重启 Web 实例。迁移和清理其它实例需另行指定。
