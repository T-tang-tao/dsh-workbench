# Git 管理页实施计划（DEV_WORKBENCH-COLLAB-008）

## Context

项目初始化从 GitHub 克隆时，工作台看到的只有「很慢」或「卡住」：本机系统代理开着，但 git 没有任何代理来源；gh 是否安装、登录的是哪个账号、scopes 是否够用，也只能回终端自查。需求 `DEV_WORKBENCH-COLLAB-008`（draft）要求在工作空间顶部导航新增「Git 管理」页，一处看清 git/gh/系统代理/git 生效代理/登录态，完成 gh 登录与 git 代理写入，并在已登录时列出账号可访问的 GitHub 项目。

需求与产品文档已落盘，口径不再改：
- [模块需求](../workspace/docs/功能模块/工作空间/README.md)
- [产品文档](../workspace/docs/功能模块/工作空间/产品文档.md)

本次只做实现、测试与实施记录，不改需求正文与产品文档结论。

## 关键技术决策

**放在 TypeScript 宿主层，不新增 Python CLI operation。** 理由：
1. `gh auth login --web` 需要在浏览器授权期间持续运行，而 Python CLI 是短生命周期进程，宿主在查询结束时会回收整棵进程树；把登录进程放在宿主（Node）才能跨多次页面请求等待与轮询。
2. 已有 [github-repos.ts](../../code/packages/dev-workbench/src/host/github-repos.ts) 证明「可注入 runner 的宿主服务 + vitest 单测」是本机命令读取的既有模式。
3. 页面是工作区级、不依赖项目与 `DEV_WORKSPACE.yaml`；走 CLI 反而要伪造 workspace 参数。

**页面不向 Agent 暴露。** git/gh 检测、登录与代理写入都是本机页面操作，和 `environmentHealth` 一样加入 [tools.ts](../../code/packages/dev-workbench/src/host/tools.ts) 的 `AGENT_EXCLUDED`，不提供 `dsh_dev_*` 描述符。

## 改动文件

### 1. 类型：`code/packages/dev-workbench/src/shared/api.ts`

在 `GithubRepository` 附近新增纯 JSON 类型（无 class、无 Date、无 undefined）：

- `GitEnvToolInfo { installed; version; path; error }`
- `GitEnvSystemProxy { supported; enabled; server; bypass; error }`
- `GitEnvProxySource { key; value; origin; selected }`
- `GitEnvProxy { effective; source; sources; noProxy; error }`
- `GitEnvAccount { host; account; protocol; scopes: string[]; tokenMasked; active }`
- `GitEnvLogin { installed; loggedIn; accounts: GitEnvAccount[]; error }`
- `GitEnvSnapshot { checkedAt; durationMs; platform; git; gh; systemProxy; gitProxy; login; mismatch; proxyCommand }`
- `GitEnvLoginState { status: 'idle' | 'waiting' | 'logged-in' | 'failed'; message; startedAt }`
- `GitEnvRepository { nameWithOwner; owner; isPrivate; defaultBranch; updatedAt }`
- `GitEnvRepositoryList { loggedIn; repositories: GitEnvRepository[]; error }`
- `GitEnvProxyRequest { action: 'set' | 'clear'; key; scope: 'global' | 'system'; value }`
- `GitEnvProxyResult { ok; key; scope; before; after; verified; errorCode; message; output }`

### 2. 宿主服务：新建 `code/packages/dev-workbench/src/host/git-environment.ts`

`GitEnvironmentService`，构造参数可注入（便于单测）：
- `run(command, args, timeoutMs)`：默认 `execFile`，`windowsHide: true`、`maxBuffer`、超时；解析失败返回 `{ code, stdout, stderr }` 而不抛。
- `startLogin()` / `killLogin()`：默认 `spawn('gh', [...])`，返回可控句柄；测试注入假实现。
- `record(entry)`：追加操作记录，默认写状态目录 JSONL；测试注空实现。

核心纯函数（导出、单测覆盖）：
- `maskToken(text)`：`gho_****` / 星号化；任何日志与返回值只出现掩码。
- `parseProxyEnabled(stdout)`、`parseProxyServer(stdout)`、`parseProxyOverride(stdout)`：解析 `reg query` 的 `REG_DWORD` / `REG_SZ`。
- `normalizeProxyServer(raw)`：`127.0.0.1:7897` → `http://127.0.0.1:7897`；`http=...;https=...` 取 https。
- `resolveGitProxy({ configUrlScoped, configGlobal, envHttps, envAll, noProxy })`：按 git 实际优先级 `http.<url>.proxy` > `http.proxy` > `HTTPS_PROXY` > `ALL_PROXY` 返回生效值与来源，其余标 `selected:false`。
- `parseGhAuthJson(stdout)` / `parseGhAuthText(stdout)`：优先 `gh auth status --json hosts`，失败回退文本；文本中的 `Token:` 一律掩码。
- `parseGitEnvRepositories(stdout)`：解析 `nameWithOwner,isPrivate,defaultBranchRef,updatedAt`，按 `updatedAt` 倒序，owner 取名字前半段。
- `buildProxyCommand(key, value)`：生成可复制的 `git config --global <key> <value>`。
- `validateProxyValue(value)`：允许 http/https/socks5/socks5h 地址或空串（清除），禁止空白、引号、分号。

方法：
- `check(signal?)`：并发执行 git 版本/路径、gh 版本/路径、系统代理、git 代理配置、gh 登录态；每项单独超时（5s），单项失败只写该项 `error`，整体不抛。`mismatch = systemProxy.enabled && !gitProxy.effective`。60s 内复用结果；`refresh` 参数强制重跑。
- `login(action)`：
  - `start`：未安装 → `failed` + 手动安装指引；已在等待 → 原状态；否则起 `gh auth login --hostname github.com --git-protocol https --web`，返回 `waiting`，退出码 0 → `logged-in`，非 0 → `failed` + 脱敏 stderr 摘要，超时 5 分钟自动终止并回 `failed`。
  - `status`：进程未结束时 `waiting`；结束后按退出码。
  - `cancel`：终止进程，回 `idle` + 「已取消」。
  - 动作写操作记录（动作、旧值、新值、结果；无 token）。
- `repositories(limit=100)`：未登录直接返回 `loggedIn:false, repositories:[], error:'未登录'`，**不执行** `gh repo list`；已登录执行 `gh repo list --limit <bounded> --json nameWithOwner,isPrivate,defaultBranchRef,updatedAt`；空数组与失败分开。
- `proxy(request)`：
  - 键白名单：`http.https://github.com.proxy`、`http.proxy`；作用域 `global`（`system` 允许但页面不提供）。
  - 读 before（`git config <scope> --get <key>`）；执行 set/clear；回读 after；`verified = after === 目标值`。
  - 失败返回结构化 `ok:false`，`errorCode:'GIT_PROXY_WRITE_FAILED'`，识别 `.lock` 占用给重试提示，`output` 为脱敏 stderr 摘要（限长）。
  - 读取 before/after 时若读到形似凭据的 URL，仅保留 `maskToken` 结果。

系统代理只读 Windows：`reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable|ProxyServer|ProxyOverride`；非 Windows 或读取失败 → `supported/ enabled` 明确降级 + `error`，不抛。

### 3. 宿主注册：`code/packages/dev-workbench/src/host/index.ts`

- 引入 `GitEnvironmentService` 与新增类型。
- 新增字段：`private readonly gitEnvironment = new GitEnvironmentService(undefined, undefined, entry => this.appendGitEnvRecord(entry))`；`appendGitEnvRecord` 写到 `this.stateRoot()` 下的 `git-env-operations.jsonl`（`mkdirSync` + `appendFileSync`，失败不影响主操作）。
- 新增 `@Remote`（均为页面操作）：
  - `gitEnvCheck(refresh: boolean)` → `GitEnvSnapshot`
  - `gitEnvLogin(action: 'start' | 'status' | 'cancel')` → `GitEnvLoginState`
  - `gitEnvRepositories(request: { limit?: number })` → `GitEnvRepositoryList`
  - `gitEnvProxy(request: GitEnvProxyRequest)` → `GitEnvProxyResult`
- 在已有 `stop()` / 卸载路径中调用 `this.gitEnvironment.dispose()`，避免登录子进程泄漏（若现有生命周期只有 `closing` 标记，则在 `stop` 内补一行）。

### 4. Agent 工具排除：`code/packages/dev-workbench/src/host/tools.ts`

把 `gitEnvCheck`、`gitEnvLogin`、`gitEnvRepositories`、`gitEnvProxy` 加入 `AGENT_EXCLUDED`，并在注释中说明「本机命令与登录/代理写入仅限页面」。

### 5. 客户端接口：`code/packages/dev-workbench/src/client/api.ts`

`WorkbenchRemote` 增加四个方法，参数按 Remote 位置参数精确：
- `gitEnvCheck(refresh: boolean)`
- `gitEnvLogin(action: 'start' | 'status' | 'cancel')`
- `gitEnvRepositories(request: { limit?: number })`
- `gitEnvProxy(request: GitEnvProxyRequest)`

### 6. 页面：新建 `code/packages/dev-workbench/src/client/modules/GitEnvironment.tsx`

- 挂载即 `gitEnvCheck(true?)`；首屏显示加载；页内「重新检测」走 `gitEnvCheck(true)`。
- 卡片（复用 `Card` / `Badge` / `Field` / `Empty` / `Loading` / `Hint`，不新增样式）：
  1. **环境总览**：git、gh 两行，版本、路径、可用状态；gh 未安装显示 Windows 手动安装指引（`winget install --id GitHub.cli` 与 `https://cli.github.com/`），明确「不代装」。
  2. **代理**：并列系统代理（开关、地址、bypass、不可读原因）与 git 生效代理（值、来源、被覆盖来源）；`mismatch` 时红色提示「系统代理已开启，但 git 未使用系统代理」，展示 `proxyCommand` 与复制按钮。
  3. **GitHub 登录**：未登录 → 「登录 GitHub」；等待 → 等待授权 + 「取消」；已登录 → 账号、host、protocol、scopes、掩码 token；失败 → 原因 + 重试。
  4. **账号项目**：仅已登录时请求；列表显示名称、owner、private、默认分支、更新时间；空列表显示「该账号没有可访问项目」；失败显示原因 + 「重试」，不把失败渲染成空列表。
- 登录后 3 秒轮询 `gitEnvLogin('status')`，成功后刷新 `gitEnvCheck(true)` 与项目列表；组件卸载或取消时停止轮询。
- 代理写入弹窗：展示配置键、作用域、改动前值（来自快照 sources / `git config`）、改动后值，二次确认后调用 `gitEnvProxy`；结果按 `verified` 显示成功或「回读不一致」；提供「清除代理」动作，同样确认。
- 所有错误用 `store.fail` / 卡片内联，不允许整页空白；凭据只显示后端已掩码的字符串。

### 7. 导航与路由

`code/packages/dev-workbench/src/client/navigation.ts`：
- `SectionId` 增加 `'git-env'`。
- `mineSections` 在 `cockpit` 后增加 `{ id: 'git-env', label: 'Git 管理', description: '检查本机 Git、GitHub CLI、系统代理与登录状态。', group: 'mine' }`。
- `isWorkspaceWide` 加入 `'git-env'`。
- `sectionIcons` 增加 `'git-env': GitBranch`（已导入）。

`code/packages/dev-workbench/src/client/Workbench.tsx`：
- `sections` 映射增加 `'git-env': props => <GitEnvironment {...props} />`。
- 内容渲染分支把 `activeSection === 'git-env'` 放在 `!state.workspace` / `!connected` 之前，保证未配置工作区的新机器也能打开该页。
- 不加入 `refreshableSections` / `assetPollingSections`（页面自带检测与刷新）。

### 8. 测试

- 新建 `code/packages/dev-workbench/tests/host/git-environment.test.ts`：
  - 代理优先级：url 级 > http.proxy > HTTPS_PROXY > ALL_PROXY，覆盖来源标记。
  - `mismatch`：系统代理开且 git 无来源 → true；系统代理关 → false。
  - 系统代理解析：`REG_DWORD 0x1`、`REG_SZ 127.0.0.1:7897`、不可读降级。
  - gh 登录解析：JSON 正常、文本回退、token 掩码、未登录。
  - 仓库列表：解析与倒序、坏 JSON 报错、未登录不调用 runner。
  - 代理写入：before/after 回读一致、写失败带错误码、`.lock` 提示、非法值拒绝。
  - 单项失败隔离：git 成功 + gh 缺失时 snapshot 仍完整返回。
- 更新 `tests/client/navigation.test.ts`：「我的工作」标签含「Git 管理」，`isWorkspaceWide('git-env')` 为 true，`needsProject('git-env')` 为 false。
- 更新 `tests/host/tools.test.ts`（如需）断言四个 `gitEnv*` 端点被明确排除。

### 9. 实施记录

在 `code/docs/implementation-progress.md` 末尾追加一行实施记录（任务、日期、范围、验证命令与结果），不写过程流水。

## 验证

在 `code/` 下依次执行：

1. `pnpm typecheck`
2. `pnpm test`（重点看 `tests/host/git-environment.test.ts` 与 `tests/client/navigation.test.ts`）
3. `pnpm build`（确认 typert 重新生成 `lib/typert.remote-client.js`，包含四个新端点）
4. `node tools/check-docs.mjs`、`node tools/check-client.mjs`、`node tools/check-theme-tokens.mjs`
5. `pnpm verify`（完整链路）
6. 文档侧（无工作台 CLI 参数时按已知方式直接调用）：
   - `PYTHONPATH=packages\dev-workbench\runtime;packages\dev-workbench\runtime\core` 后调用 `dev_workbench.product_docs.product_doc_report`，errors 为空。
   - `workbench.catalog.audit(workspace)` 的 errors 为空。

环境注意：
- PATH 无 `python` / `node`，按已知绝对路径调用；`pnpm` 不可用时用 `node scripts/build.mjs` 与 `npx vitest run` 等价替代。
- 不执行 `pnpm dev:sync`（当前在 `work/collab-008-git-env` 分支，规则要求只在 dev 自动同步）。
- 不 commit、不 push。

## 边界

- 不代装 gh、不管理代理软件、不写仓库、不 push、不切换分支。
- 不接收、不回显、不落盘 token 与密码；操作记录只存动作、旧值、新值、结果（值经掩码）。
- 非 Windows：系统代理显示不可读，git 配置与环境变量照常检测，并给出等价命令。
- 首版只支持默认键 `http.https://github.com.proxy` 与 `global` 作用域；仓库级作用域与连通性测速保持产品文档 Q-01 / Q-02 的待确认状态，不在本期实现。
