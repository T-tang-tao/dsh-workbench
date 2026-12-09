# GitHub 仓库直连初始化与初始化可恢复性 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把项目初始化改成「先克隆 → 只读分析 → 冻结计划 → 确认落地」，并补齐心跳/卡死判定、≤2 秒取消、attempt 历史、重做对账、GitHub 仓库直连入口、Git 拓扑展示与初始化任务账。

**Architecture:** Python 侧保留 `project_init.py` 作为事务编排器，新增 `project_init_store.py`（状态 v2、心跳判定、attempt 路径、对账投影，纯函数）与 `project_acquire.py`（可中断克隆、目录分析、移动合并）。Host 侧新增 `github-repos.ts`（`gh` 只读封装）与 `init-records.ts`（独立 storage domain）；前端在 `Projects.tsx` 的新建/接入弹层里加「从仓库开始」双槽位，在 `ProjectInitPanel.tsx` 展示 attempt/心跳/对账，项目配置页展示 Git 拓扑。

**Tech Stack:** Python 3.12（pytest）、TypeScript + React 19、`@deepseek-ai/dsh-storage-domain`、`gh` CLI、git、vitest。

**方案真相源：** `tmp/github-repo-init/design.md`（第 4–9 节为验收口径）。本计划只实现该设计，不新增范围。

---

## 执行前约束（本仓库硬规则）

- 从最新 `dev` 创建 `work/<task-id>-<name>` 分支，PR 目标 `dev`；不得直接在 `dev`/`master` 开发。
- **先改规格再改代码**：Task 0 必须先完成，`code/docs/modules/workbench.md` 是行为口径。
- **不自动 `git commit` / `git push`**。本计划里每个「检查点」只运行验证命令并等待用户确认后再提交；把 skill 模板中的 commit 步骤替换为该检查点。
- 临时产物只写 `tmp/github-repo-init/`；不把 tgz、日志、缓存放进仓库或 `workspace/`。
- 所有 Python 命令在 `code/` 目录执行；前端/宿主命令同样在 `code/`。

---

## Task 0：先更新初始化规格（阻塞后续代码）

**Files:**
- Modify: `code/docs/modules/workbench.md`（项目初始化章节；Agent 执行记录第 435–444 行口径）

- [ ] **Step 1: 在项目初始化章节追加「获取与可恢复性」口径**

在该章节末尾追加（保持现有标题层级，不新增日期型顶层文档）：

```markdown
### 仓库直连与初始化可恢复性（2026-11-26）

- **来源**：新建项目卡片提供四种来源——本地新建、接入已有项目、从仓库开始、让 Agent 判断。从仓库开始包含代码槽位与资产槽位，代码槽位支持 GitHub 账号选择、粘贴地址、本地已有目录、仅登记远端；资产槽位支持新建骨架、另一个仓库地址、本地已有目录、已有清单只登记。
- **先拉后判**：`prepare` 校验路径与 `gh` 登录态后，把源码克隆到 `<项目根>/.dev-workbench-acquire-<initId>`，对真实目录做只读分析，再冻结计划。克隆与分析阶段写心跳、可取消；用户确认前不移动、不合并、不登记。`prepare` 只允许写初始化状态目录与上述临时目录。
- **判定矩阵**：克隆结果含 `code/`+`workspace/` 时按项目根仓库原样保留；只有 `code/` 时补 `workspace/` 骨架；只有 `workspace/` 时补空 `code/` 并标注「代码目录为空」；两者都无时按纯代码仓库整体移入 `code/`（含 `.git`）；根下有 `TEST_PROJECT.yaml` 时校验后只登记。分析只读，不改写克隆内容。
- **状态 v2**：`status.json` 增加 `schemaVersion=2`、`attempt`、`pid`、`owner`、`heartbeatAt`；`state` 取值为 `prepared / running / completed / failed / cancelled / interrupted`。执行进程每 5 秒写心跳；`running` 且心跳超过 30 秒未更新时，状态读取、`prepare`、`execute` 统一判为 `interrupted` 并落盘，不依赖进程是否存在。
- **取消**：心跳新鲜时写 `cancelRequested`，长命令通过可中断执行器在 200ms 内终止进程树并回滚，状态落 `cancelled`；心跳过期时按 `pid` 终止进程树，状态落 `interrupted`，产物交对账；已终态时重复取消直接返回当前状态。
- **attempt 历史**：每次执行写入 `.dev-workbench/project-init/<initId>/attempts/<n>/{plan,status,result,analysis}.json` 与 `log.txt`，`attempts/index.json` 保存摘要，最多保留 20 条；历史只读，不参与执行判定。
- **重做对账**：只读投影 `recovery` 给出 `{attempt, terminalState, leftovers, recommended, reason}`；写操作 `project-init-resolve` 仅接受 `adopt`（已发布未登记且校验通过，只补登记）、`cleanup`（只删 attempt 记录内的产物）、`preserve`（无法判定，禁止执行并提示手工处理）。无法判定时不得自动 adopt/cleanup。
- **Git 拓扑**：卡片可选 `single / dual / preserve / skip`；单仓为项目根 `.git` 覆盖 `code/` 与 `workspace/`，双仓为两者各自仓库；同一仓库同时含 `code/` 与 `workspace/` 时强制单仓。初始化后项目配置页只读展示拓扑，并提供「初始化缺失仓库」「设置/修改远端」「打开目录」三项低风险动作，均需二次确认且路径必须在项目根内。
- **依赖**：仓库列表与登录态只认本机 `gh`；未安装、未登录、超时、输出不可解析都返回可读原因，不静默给空列表。克隆凭证由本机 `gh`/git credential helper 提供，不进入 draft、计划、日志或命令行。
- **初始化任务账**：初始化记录写入独立存储域 `dev_workbench_project_init_records`，同一次初始化每个 attempt 一条，最多保留 200 条；字段含 `recordId(initId:attempt)`、项目、状态、阶段、起止时间、错误与 `sessionId`。记录与测试任务并列展示在同一「Agent 任务」任务账区块，但不占用测试运行执行槽、不影响 `isBusy()`。宿主启动时仍为 `running` 且心跳过期的记录标 `interrupted`；写任务账失败不阻断初始化，页面单独显示。
```

- [ ] **Step 2: 修正第 435–444 行的旧口径**

把「每次用户确认执行的项目初始化写入同一任务账」改为「写入同一任务账区块（独立存储域 `dev_workbench_project_init_records`，与测试运行任务分域存储）」，并在「状态与失败」条目补上 `interrupted` 由心跳判定、与 `status.json` 同口径。其余条目不动。

- [ ] **Step 3: 机检**

Run: `cd code; node tools/check-docs.mjs`
Expected: 通过；`workbench.md` 行数仍 ≤ 820。

- [ ] **Step 4: 检查点**

Run: `cd code; pnpm verify`
Expected: 通过。等待用户确认后再提交，不自动 commit。

---

## Task 1：status.json v2 + 心跳 + 卡死判定

**Files:**
- Create: `code/packages/dev-workbench/runtime/dev_workbench/project_init_store.py`
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_init.py`（`_status_payload`、`get_project_init_status`、`prepare_project_init`、`execute_project_init`）
- Test: `code/tests/python/test_project_init.py`

- [ ] **Step 1: 写失败测试（加到 `test_project_init.py` 末尾）**

```python
def test_stale_running_status_is_reported_interrupted(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-stale"
    state.mkdir(parents=True)
    old = "2026-01-01T00:00:00+00:00"
    (state / "status.json").write_text(json.dumps({
        "initId": "init-stale", "state": "running", "stage": "publishing",
        "stages": ["publishing"], "updatedAt": old, "error": "",
    }), encoding="utf-8")

    status = get_project_init_status(workspace, {"initId": "init-stale"})

    assert status["state"] == "interrupted"
    assert status["inferredState"] == "interrupted"
    assert status["heartbeatAt"] == old
    saved = json.loads((state / "status.json").read_text(encoding="utf-8"))
    assert saved["state"] == "interrupted"


def test_heartbeat_stays_fresh_while_execution_runs(workspace: Path, tmp_path: Path):
    remote = make_remote(tmp_path)
    prepared = prepare(workspace, "init-heartbeat", mode="unified",
                       acquisition="clone", remoteUrl=str(remote), projectGit="skip")
    with project_init.Heartbeat(project_init._state_dir(workspace, "init-heartbeat")) as beat:
        beat.touch()
        execute(workspace, prepared)
    status = get_project_init_status(workspace, {"initId": "init-heartbeat"})
    assert status["state"] == "completed"
    assert status["attempt"] == 1
    assert status["heartbeatAt"]
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "stale_running or heartbeat_stays"`
Expected: FAIL，`project_init.Heartbeat` 不存在或 `inferredState` 缺失。

- [ ] **Step 3: 新建 `project_init_store.py`（纯函数，不做 I/O）**

```python
"""Initialization status v2: schema normalization, stale detection and attempt paths."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

STATUS_SCHEMA_VERSION = 2
HEARTBEAT_TIMEOUT_SECONDS = 30
HEARTBEAT_INTERVAL_SECONDS = 5
ATTEMPT_LIMIT = 20
PROGRESS_STAGES = (
    "validating-source", "acquiring-source", "analyzing-source", "freezing-plan",
    "preparing-staging", "creating-workspace", "handling-git",
    "validating", "publishing", "registering", "completed",
)


def parse_moment(value: str) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def normalize_status(raw: dict, init_id: str) -> dict:
    """Read v1 status without migration; v2 fields get safe defaults."""
    status = dict(raw)
    if not status.get("schemaVersion"):
        status["schemaVersion"] = 1
        status["attempt"] = 1
        status["heartbeatAt"] = status.get("heartbeatAt") or status.get("updatedAt", "")
    status.setdefault("stages", list(PROGRESS_STAGES))
    status.setdefault("pid", 0)
    status.setdefault("owner", "")
    status.setdefault("startedAt", status.get("updatedAt", ""))
    status.setdefault("finishedAt", "")
    status.setdefault("cancelRequested", False)
    status.setdefault("error", "")
    status["initId"] = init_id
    return status


def infer_interrupted(status: dict, *, now: datetime | None = None) -> bool:
    """A running attempt whose heartbeat is older than the timeout is interrupted."""
    if status.get("state") != "running":
        return False
    heartbeat = parse_moment(status.get("heartbeatAt") or status.get("updatedAt", ""))
    if heartbeat is None:
        return True
    moment = now or datetime.now(timezone.utc)
    return (moment - heartbeat).total_seconds() > HEARTBEAT_TIMEOUT_SECONDS


def attempt_dir(state_dir: Path, attempt: int) -> Path:
    return state_dir / "attempts" / str(attempt)


def attempt_paths(state_dir: Path, attempt: int) -> dict[str, Path]:
    base = attempt_dir(state_dir, attempt)
    return {
        "dir": base,
        "plan": base / "plan.json",
        "status": base / "status.json",
        "result": base / "result.json",
        "analysis": base / "analysis.json",
        "log": base / "log.txt",
        "index": state_dir / "attempts" / "index.json",
    }
```

- [ ] **Step 4: 在 `project_init.py` 接入 v2 与心跳线程**

在 import 区加入：

```python
from dev_workbench import project_init_store as init_store
```

新增线程类（放在 `InitCancelled` 之后）：

```python
class Heartbeat:
    """Writes heartbeatAt every 5 seconds so a slow clone is not mistaken for a dead run."""

    def __init__(self, state_dir: Path, interval: float = init_store.HEARTBEAT_INTERVAL_SECONDS):
        self.path = Path(state_dir) / "status.json"
        self.interval = interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def touch(self) -> None:
        if not self.path.exists():
            return
        try:
            status = _read_json(self.path, "Initialization status")
        except ValueError:
            return
        status["heartbeatAt"] = _now()
        if status.get("state") == "running":
            status["updatedAt"] = status["heartbeatAt"]
        try:
            _write_json(self.path, status)
        except OSError:
            pass

    def start(self) -> "Heartbeat":
        self._thread = threading.Thread(target=self._loop, name="project-init-heartbeat", daemon=True)
        self._thread.start()
        return self

    def _loop(self) -> None:
        while not self._stop.wait(self.interval):
            self.touch()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1)

    def __enter__(self) -> "Heartbeat":
        return self.start()

    def __exit__(self, *_) -> None:
        self.stop()
```

需要 `import threading`。把 `prepare` 写状态与 `advance()` 都改为写 v2 字段：

```python
def _write_status(state_dir: Path, status: dict) -> dict:
    status = dict(status)
    status["schemaVersion"] = init_store.STATUS_SCHEMA_VERSION
    status["stages"] = list(init_store.PROGRESS_STAGES)
    status["pid"] = status.get("pid") or os.getpid()
    status["owner"] = status.get("owner") or f"host:{os.getpid()}"
    status.setdefault("heartbeatAt", _now())
    status.setdefault("startedAt", _now())
    status.setdefault("finishedAt", "")
    _write_json(Path(state_dir) / "status.json", status)
    return status
```

`prepare` 写状态处替换为：

```python
    _write_status(state, {
        "initId": init_id, "state": "prepared", "stage": "validating-plan",
        "planDigest": digest, "expectedRevision": revision,
        "updatedAt": _now(), "error": "", "cancelRequested": False,
        "attempt": previous_status.get("attempt", 0),
    })
```

`advance(stage_name)` 内改为：

```python
    def advance(stage_name: str) -> None:
        current = _read_json(status_path, "Initialization status")
        status["state"] = "running"
        status["stage"] = stage_name
        status["heartbeatAt"] = _now()
        status["updatedAt"] = status["heartbeatAt"]
        if current.get("cancelRequested"):
            status["cancelRequested"] = True
        _write_status(state, status)
        if status.get("cancelRequested"):
            raise InitCancelled("用户取消了初始化")
```

`_status_payload` 改为：

```python
def _status_payload(state_dir: Path, init_id: str) -> dict:
    status_path = state_dir / "status.json"
    if not status_path.exists():
        raise ValueError(f"初始化 {init_id} 尚未准备")
    status = init_store.normalize_status(_read_json(status_path, "Initialization status"), init_id)
    interrupted = init_store.infer_interrupted(status)
    if interrupted:
        status["state"] = "interrupted"
        status["stage"] = status.get("stage") or "interrupted"
        status["updatedAt"] = _now()
        status["finishedAt"] = status["updatedAt"]
        status["error"] = status.get("error") or "初始化进程已停止响应（心跳超时），可对账后重做"
        status.setdefault("heartbeatAt", status["updatedAt"])
        try:
            _write_status(state_dir, status)
        except OSError:
            pass
    status["inferredState"] = "interrupted" if interrupted else status["state"]
    result_path = state_dir / "result.json"
    if result_path.exists():
        status["result"] = _read_json(result_path, "Initialization result")
    plan_path = state_dir / "plan.json"
    if plan_path.exists():
        # 面板靠状态轮询拿计划；计划只在这里读，不参与执行判定。
        status["plan"] = _read_json(plan_path, "Initialization plan")
    return status
```

同时 `prepare` 的拒绝条件保留 `{"running", "completed"}`（心跳过期时先按 v2 判定再判断，见 Task 2）。

- [ ] **Step 5: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "stale_running or heartbeat_stays"`
Expected: PASS。

- [ ] **Step 6: 检查点**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q`
Expected: 全绿或仅剩本计划后续任务要改的失败项（记录在交付说明里）。等待用户确认提交。

## Task 2：可中断执行器与取消语义

**Files:**
- Create: `code/packages/dev-workbench/runtime/dev_workbench/project_acquire.py`
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_init.py`（`cancel_project_init`、`_clone_code`、执行期长操作）
- Test: `code/tests/python/test_project_init.py`

- [ ] **Step 1: 写失败测试**

```python
import dev_workbench.project_acquire as project_acquire


def test_interruptible_runner_stops_within_two_seconds(tmp_path: Path):
    cancelled = threading.Event()

    def probe() -> bool:
        return cancelled.is_set()

    timer = threading.Timer(0.3, cancelled.set)
    timer.start()
    started = time.monotonic()
    with pytest.raises(project_init.InitCancelled):
        project_acquire.run_interruptible(
            ["python", "-c", "import time; time.sleep(30)"],
            cwd=tmp_path, cancel_probe=probe, timeout=60,
        )
    assert time.monotonic() - started <= 2.0


def test_cancel_on_stale_running_attempt_marks_interrupted(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-dead"
    state.mkdir(parents=True)
    (state / "status.json").write_text(json.dumps({
        "schemaVersion": 2, "initId": "init-dead", "attempt": 1, "state": "running",
        "stage": "acquiring-source", "pid": 0,
        "updatedAt": "2026-01-01T00:00:00+00:00", "heartbeatAt": "2026-01-01T00:00:00+00:00",
    }), encoding="utf-8")

    status = cancel_project_init(workspace, {"initId": "init-dead"})

    assert status["state"] == "interrupted"
    assert "心跳" in status["error"] or "响应" in status["error"]
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "interruptible_runner or stale_running_attempt"`
Expected: FAIL，`project_acquire` 不存在。

- [ ] **Step 3: 新建 `project_acquire.py`（可中断进程 + 克隆占位）**

```python
"""Interruptible acquisition primitives: run a child process and stop its tree on cancel."""
from __future__ import annotations

import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time

POLL_SECONDS = 0.2


def _terminate_tree(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True, check=False,
        )
    else:
        try:
            os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            process.kill()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()


def run_interruptible(
    command: list[str], *, cwd: Path, cancel_probe, timeout: float = 900,
    log_path: Path | None = None,
) -> subprocess.CompletedProcess:
    """Run a command, polling cancel_probe every 200ms and killing the whole tree."""
    from dev_workbench.project_init import InitCancelled

    log_stream = None
    if log_path is not None:
        Path(log_path).parent.mkdir(parents=True, exist_ok=True)
        log_stream = open(log_path, "a", encoding="utf-8")
    else:
        log_stream = tempfile.TemporaryFile(mode="w+", encoding="utf-8")
    started = time.monotonic()
    process = subprocess.Popen(
        command, cwd=str(cwd), stdout=log_stream, stderr=subprocess.STDOUT,
        text=True, start_new_session=(os.name != "nt"),
    )
    try:
        while True:
            if cancel_probe():
                _terminate_tree(process)
                raise InitCancelled("用户取消了初始化")
            code = process.poll()
            if code is not None:
                break
            if time.monotonic() - started > timeout:
                _terminate_tree(process)
                raise ValueError(f"命令执行超过 {int(timeout)} 秒被终止：{' '.join(command[:3])}")
            time.sleep(POLL_SECONDS)
    finally:
        log_stream.flush()
        if log_path is None:
            log_stream.seek(0)
            output = log_stream.read()
            log_stream.close()
        else:
            log_stream.close()
            output = Path(log_path).read_text(encoding="utf-8", errors="replace")
    return subprocess.CompletedProcess(command, process.returncode, output, "")
```

- [ ] **Step 4: 让 `_clone_code` 走可中断执行器**

在 `project_init.py` 顶部加 `from dev_workbench import project_acquire`，把 `_clone_code` 的实现替换为：

```python
def _clone_code(url: str, branch: str, target: Path, *, label: str = "代码",
                state_dir: Path | None = None) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    log_path = None
    if state_dir is not None:
        log_path = state_dir / "attempts" / f"clone-{label}.log"
    cancel_probe = (lambda: _cancel_requested(state_dir)) if state_dir is not None else (lambda: False)
    command = ["git", "clone", "--branch", branch, "--single-branch", url, str(target)]
    result = project_acquire.run_interruptible(
        command, cwd=target.parent, cancel_probe=cancel_probe, timeout=900, log_path=log_path,
    )
    if result.returncode != 0:
        raise ValueError(f"{label}克隆失败：{(result.stdout or '').strip()[-400:]}")
```

新增 `_cancel_requested`（读状态文件，读不到返回 False）：

```python
def _cancel_requested(state_dir: Path | None) -> bool:
    if state_dir is None:
        return False
    try:
        return bool(_read_json(Path(state_dir) / "status.json", "status").get("cancelRequested"))
    except ValueError:
        return False
```

`_clone_code` 的现有调用点补传 `state_dir=state`（`_stage_publish`/`_stage_merge` 需要新增同名可选参数并透传）。

- [ ] **Step 5: 重写 `cancel_project_init`**

`status.json` 不存在时的分支保持现有实现（补写 `cancelled` 终态并返回），把其后的逻辑替换为：

```python
TERMINAL_STATES = {"completed", "failed", "cancelled", "interrupted"}


def cancel_project_init(workspace, payload):
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    root, _, _, _ = _workspace_context(workspace)
    state = _state_dir(root, init_id)
    status_path = state / "status.json"
    if not status_path.is_file():
        return _cancel_without_status(root, init_id)

    status = init_store.normalize_status(_read_json(status_path, "Initialization status"), init_id)
    if status.get("state") in TERMINAL_STATES:
        return status

    if init_store.infer_interrupted(status):
        pid = int(status.get("pid") or 0)
        if pid > 0:
            _terminate_pid(pid)
        status["state"] = "interrupted"
        status["stage"] = "interrupted"
        status["finishedAt"] = _now()
        status["updatedAt"] = status["finishedAt"]
        status["error"] = "初始化进程已停止响应（心跳超时），已强制结束；残留产物请先对账"
        _write_status(state, status)
        return status

    status["cancelRequested"] = True
    status["updatedAt"] = _now()
    if status.get("state") == "prepared":
        status["state"] = "cancelled"
        status["stage"] = "cancelled"
        status["cancelledAt"] = status["updatedAt"]
        status["finishedAt"] = status["updatedAt"]
        status["error"] = "用户在执行前取消了初始化，未创建或修改任何项目文件"
    _write_status(state, status)
    return status


def _terminate_pid(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, check=False)
    else:
        try:
            os.kill(pid, 9)
        except (ProcessLookupError, PermissionError):
            pass
```

把现有 `not status_path.is_file()` 分支的代码原样提取为 `_cancel_without_status(root, init_id)`，行为不变（写 cancelled 终态并返回）。

`execute_project_init` 在拿到 status 后先做 `infer_interrupted` 判定，过期则落 `interrupted` 并抛「请先对账」错误，不再命中 `running` 的笼统拒绝。

- [ ] **Step 4b: 锁繁忙时返回占用方**

`execution_lock` 超时分支不再只抛通用错误，改为扫描状态目录给出占用方：

```python
def _busy_detail(workspace_root: Path) -> str:
    base = _project_init_base(workspace_root)
    for status_path in sorted(base.glob("*/status.json")):
        try:
            value = init_store.normalize_status(_read_json(status_path, "status"), status_path.parent.name)
        except ValueError:
            continue
        if value.get("state") == "running" and not init_store.infer_interrupted(value):
            return f"初始化 {value['initId']} 正在 {value.get('stage', '')}（心跳 {value.get('heartbeatAt', '')}）"
    return "另一个初始化正在执行"
```

`execution_lock` 捕获超时后 `raise ValueError(f"工作区初始化繁忙：{_busy_detail(root)}")`；`prepare` 的克隆阶段仍不取这把锁（与 4.6 一致）。

- [ ] **Step 6: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "interruptible_runner or stale_running_attempt or cancel"`
Expected: PASS。

- [ ] **Step 7: 检查点**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q`
Expected: 通过（含既有取消用例）。等待用户确认提交。

---

## Task 3：attempt 历史（目录、索引、20 条淘汰）

**Files:**
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_init.py`
- Test: `code/tests/python/test_project_init.py`

- [ ] **Step 1: 写失败测试**

```python
def test_each_execution_creates_an_attempt_record(workspace: Path, tmp_path: Path):
    remote = make_remote(tmp_path)
    prepared = prepare(workspace, "init-attempt", mode="unified",
                       acquisition="clone", remoteUrl=str(remote), projectGit="skip")
    execute(workspace, prepared)
    base = workspace / ".dev-workbench" / "project-init" / "init-attempt"
    assert (base / "attempts" / "1" / "plan.json").is_file()
    assert (base / "attempts" / "1" / "result.json").is_file()
    index = json.loads((base / "attempts" / "index.json").read_text(encoding="utf-8"))
    assert index[0]["attempt"] == 1
    assert index[0]["state"] == "completed"


def test_attempt_index_keeps_only_twenty_summaries(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-many"
    (state / "attempts").mkdir(parents=True)
    old = [{"attempt": number, "state": "failed"} for number in range(1, 21)]
    (state / "attempts" / "index.json").write_text(json.dumps(old), encoding="utf-8")

    project_init._record_attempt_index(state, {"attempt": 21, "state": "failed"})

    index = json.loads((state / "attempts" / "index.json").read_text(encoding="utf-8"))
    assert len(index) == 20
    assert index[-1]["attempt"] == 21
    assert index[0]["attempt"] == 2
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "attempt_record or twenty_summaries"`
Expected: FAIL。

- [ ] **Step 3: 实现 attempt 读写**

在 `project_init.py` 增加：

```python
def _record_attempt_index(state: Path, summary: dict) -> None:
    path = state / "attempts" / "index.json"
    entries: list[dict] = []
    if path.exists():
        value = _read_json(path, "attempt index")
        if isinstance(value.get("attempts"), list):
            entries = [item for item in value["attempts"] if isinstance(item, dict)]
    entries.append(summary)
    entries = entries[-init_store.ATTEMPT_LIMIT:]
    _write_json(path, {"attempts": entries})


def _begin_attempt(state: Path, init_id: str, plan: dict, status: dict) -> tuple[int, dict]:
    attempt = int(status.get("attempt") or 0) + 1
    paths = init_store.attempt_paths(state, attempt)
    paths["dir"].mkdir(parents=True, exist_ok=True)
    attempt_status = {
        **status, "attempt": attempt, "state": "running",
        "stage": "validating-plan", "startedAt": _now(), "finishedAt": "",
        "heartbeatAt": _now(), "updatedAt": _now(),
        "pid": os.getpid(), "owner": f"host:{os.getpid()}",
        "schemaVersion": init_store.STATUS_SCHEMA_VERSION,
        "stages": list(init_store.PROGRESS_STAGES),
    }
    _write_json(paths["plan"], plan)
    _write_json(paths["status"], attempt_status)
    paths["log"].touch(exist_ok=True)
    _record_attempt_index(state, {
        "attempt": attempt, "state": "running", "stage": "validating-plan",
        "startedAt": attempt_status["startedAt"], "finishedAt": "", "error": "",
        "created": 0,
    })
    return attempt, attempt_status


def _finish_attempt(state: Path, attempt: int, status: dict, result: dict) -> None:
    paths = init_store.attempt_paths(state, attempt)
    paths["dir"].mkdir(parents=True, exist_ok=True)
    _write_json(paths["status"], status)
    _write_json(paths["result"], result)
    _record_attempt_index(state, {
        "attempt": attempt, "state": result.get("state", status.get("state", "")),
        "stage": status.get("stage", ""),
        "startedAt": status.get("startedAt", ""),
        "finishedAt": result.get("finishedAt", ""),
        "error": (result.get("errors") or [""])[0],
        "created": len(result.get("createdFiles") or []),
    })
```

`prepare` 写状态时不要把 attempt 提前加一，改为保留当前值：

```python
        "attempt": previous_status.get("attempt", 0),
```

`execute_project_init` 在读取 plan 后调用 `_begin_attempt`，把返回的 attempt 写入 `status`，并在成功、取消、失败三个出口调用 `_finish_attempt(state, attempt, status, result)`。`result_payload` 增加 `"published": published_new` 与 `"attempt": attempt` 两个字段，供对账与任务账使用。

- [ ] **Step 4: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "attempt_record or twenty_summaries"`
Expected: PASS。

- [ ] **Step 5: 检查点**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q`
Expected: 通过。等待用户确认提交。

---

## Task 4：重做对账（recovery / adopt / cleanup / preserve）

**Files:**
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_init.py`
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/cli.py`
- Test: `code/tests/python/test_project_init.py`

- [ ] **Step 1: 写失败测试**

```python
def test_recovery_recommends_cleanup_for_recorded_leftovers(workspace: Path, tmp_path: Path):
    remote = tmp_path / "missing-branch-source"
    remote.mkdir()
    git(remote, "init", "-b", "main")
    git(remote, "config", "user.email", "init@example.test")
    git(remote, "config", "user.name", "Init")
    (remote / "a.txt").write_text("x\n", encoding="utf-8")
    git(remote, "add", "a.txt")
    git(remote, "commit", "-m", "init")
    prepared = prepare(workspace, "init-recovery", mode="unified", acquisition="clone",
                       remoteUrl=str(remote), branch="nope", projectGit="skip")
    with pytest.raises(ValueError):
        execute(workspace, prepared)

    recovery = project_init.inspect_project_init_recovery(workspace, {"initId": "init-recovery"})

    assert recovery["recommended"] == "cleanup"
    assert recovery["terminalState"] == "failed"


def test_recovery_preserves_when_attempt_record_is_missing(workspace: Path):
    state = workspace / ".dev-workbench" / "project-init" / "init-lost"
    state.mkdir(parents=True)
    (state / "status.json").write_text(json.dumps({
        "initId": "init-lost", "state": "interrupted", "stage": "publishing",
        "updatedAt": "2026-01-01T00:00:00+00:00",
    }), encoding="utf-8")

    recovery = project_init.inspect_project_init_recovery(workspace, {"initId": "init-lost"})

    assert recovery["recommended"] == "preserve"


def test_resolve_cleanup_removes_only_recorded_paths(workspace: Path):
    prepared = prepare(workspace, "init-cleanup", mode="unified", acquisition="empty",
                       projectGit="skip")
    project_root = Path(prepared["draft"]["projectRoot"])
    project_root.mkdir(parents=True)
    (project_root / "user.txt").write_text("keep\n", encoding="utf-8")
    (project_root / "README.md").write_text("generated\n", encoding="utf-8")
    state = workspace / ".dev-workbench" / "project-init" / "init-cleanup"
    attempt_dir = state / "attempts" / "1"
    attempt_dir.mkdir(parents=True)
    (attempt_dir / "plan.json").write_text(json.dumps(prepared["plan"]), encoding="utf-8")
    (attempt_dir / "result.json").write_text(json.dumps({
        "state": "failed", "published": False, "registered": False,
        "projectRoot": str(project_root), "createdFiles": ["README.md"],
    }), encoding="utf-8")
    (state / "status.json").write_text(json.dumps({
        "schemaVersion": 2, "initId": "init-cleanup", "attempt": 1,
        "state": "failed", "stage": "registering", "updatedAt": project_init._now(),
    }), encoding="utf-8")

    project_init.resolve_project_init_recovery(
        workspace, {"initId": "init-cleanup", "action": "cleanup"},
    )

    assert not (project_root / "README.md").exists()
    assert (project_root / "user.txt").is_file()
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "recovery_"`
Expected: FAIL。

- [ ] **Step 3: 实现对账投影与写操作**

```python
def inspect_project_init_recovery(workspace, payload):
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    root, _, _, _ = _workspace_context(workspace)
    state = _state_dir(root, init_id)
    status = init_store.normalize_status(_read_json(state / "status.json", "status"), init_id)
    attempted = int(status.get("attempt") or 0)
    result = {}
    if attempted:
        result_path = init_store.attempt_paths(state, attempted)["result"]
        if result_path.exists():
            result = _read_json(result_path, "result")
    created = list(result.get("createdFiles") or [])
    project_root = Path(result.get("projectRoot") or "")
    plan_path = init_store.attempt_paths(state, attempted)["plan"] if attempted else state / "plan.json"
    plan = _read_json(plan_path, "plan") if plan_path.exists() else {}
    leftovers = [item for item in created if project_root and (project_root / item).exists()]
    recommended, reason = _recommend_recovery(status, result, plan, leftovers)
    return {
        "initId": init_id, "attempt": attempted,
        "terminalState": result.get("state") or status.get("state") or "",
        "leftovers": leftovers, "recommended": recommended, "reason": reason,
    }


def _recommend_recovery(status: dict, result: dict, plan: dict, leftovers: list[str]) -> tuple[str, str]:
    if status.get("state") == "completed":
        return "none", "初始化已完成，无需对账"
    if not result or not plan:
        return "preserve", "缺少 attempt 记录，无法判定残留归属，请手工处理"
    if result.get("published") and not result.get("registered"):
        return "adopt", "上次已发布但未登记；目标目录符合计划，可只补登记"
    if leftovers:
        return "cleanup", "attempt 记录了本次创建的产物，可只删除这些文件后重做"
    return "preserve", "没有可安全清理的记录，请手工核对"


def resolve_project_init_recovery(workspace, payload):
    payload = _object(payload, "payload")
    init_id = _safe_init_id(payload.get("initId"))
    action = _text(payload.get("action"), "action", maximum=20, required=True)
    if action not in {"adopt", "cleanup", "preserve"}:
        raise ValueError("对账动作只能是 adopt、cleanup 或 preserve")
    root, manifest_path, data, revision = _workspace_context(workspace)
    with execution_lock(root):
        recovery = inspect_project_init_recovery(workspace, {"initId": init_id})
        if action != recovery["recommended"] or action == "preserve":
            if action == "preserve":
                raise ValueError(recovery["reason"])
            raise ValueError(f"当前建议的对账动作是 {recovery['recommended']}，不能执行 {action}")
        if action == "adopt":
            return _adopt_published(workspace, root, manifest_path, data, revision, init_id)
        return _cleanup_published(root, init_id, recovery)
```

`_adopt_published` 读取 attempt 的 plan/draft，复用 `_revalidate_execution_draft`、`projects._preview`、`projects._add` 完成登记，并写 `completed` 状态与 result（把 `registered` 置 true）。
`_cleanup_published` 从 attempt 的 `result.json` 读取 `projectRoot`，对 `recovery["leftovers"]` 逐条 `ensure_within` 后删除文件或空目录；记录缺失或越界时拒绝执行。

- [ ] **Step 4: 注册 CLI 操作**

`cli.py` 的 `PROJECT_INIT_OPERATIONS` 增加：

```python
    "project-init-recovery": "inspect_project_init_recovery",
    "project-init-resolve": "resolve_project_init_recovery",
```

- [ ] **Step 5: `prepare` 增加残留阻塞**

在 `prepare_project_init` 写计划前：

```python
    previous_state = previous_status.get("state", "")
    if previous_state in {"failed", "cancelled", "interrupted"}:
        recovery = inspect_project_init_recovery(workspace, {"initId": init_id})
        if recovery["recommended"] in {"adopt", "cleanup"}:
            raise ValueError(
                f"上次初始化仍有残留（{recovery['reason']}），请先对账：{recovery['recommended']}"
            )
```

- [ ] **Step 6: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "recovery_ or resolve_"`
Expected: PASS。

- [ ] **Step 7: 检查点**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q`
Expected: 通过。等待用户确认提交。

## Task 5：prepare 阶段先克隆再分析

**Files:**
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_acquire.py`
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_init.py`（`prepare_project_init`、`_plan_actions`、`_plan_warnings`、`_plan_detection`）
- Test: `code/tests/python/test_project_init.py`

- [ ] **Step 1: 写失败测试（判定矩阵四形态 + 取消）**

```python
def test_clone_analysis_detects_pure_code_repository(workspace: Path, tmp_path: Path):
    remote = make_remote(tmp_path)  # 根下只有 app.txt，无 code/ 与 workspace/
    prepared = prepare(workspace, "init-pure", mode="unified", acquisition="clone",
                       remoteUrl=str(remote), projectGit="skip")
    analysis = prepared["plan"]["analysis"]
    assert analysis["layout"] == "pure-code"
    assert analysis["hasGit"] is True


def test_clone_analysis_detects_monorepo(workspace: Path, tmp_path: Path):
    remote = make_monorepo_remote(tmp_path)
    prepared = prepare(workspace, "init-mono", mode="unified", acquisition="clone",
                       remoteUrl=str(remote), projectGit="preserve")
    assert prepared["plan"]["analysis"]["layout"] == "project-root"
    assert prepared["plan"]["analysis"]["hasWorkspace"] is True


def test_clone_analysis_detects_workspace_only(workspace: Path, tmp_path: Path):
    remote = make_docs_remote(tmp_path)  # 根下只有 workspace 清单文件与 docs/
    prepared = prepare(workspace, "init-docs", mode="unified", acquisition="clone",
                       remoteUrl=str(remote), projectGit="skip")
    analysis = prepared["plan"]["analysis"]
    assert analysis["layout"] == "workspace-only"
    assert analysis["hasCode"] is False


def test_prepare_cancel_during_clone_leaves_no_acquire_dir(workspace: Path, tmp_path: Path, monkeypatch):
    remote = make_remote(tmp_path)
    real = project_acquire.run_interruptible

    def cancel_immediately(command, **kwargs):
        cancel_project_init(workspace, {"initId": "init-cancel-clone"})
        return real(command, **kwargs)

    monkeypatch.setattr(project_acquire, "run_interruptible", cancel_immediately)
    with pytest.raises(ValueError, match="取消"):
        prepare(workspace, "init-cancel-clone", mode="unified", acquisition="clone",
                remoteUrl=str(remote), projectGit="skip")
    assert not (workspace / "demo" / ".dev-workbench-acquire-init-cancel-clone").exists()
    assert get_project_init_status(workspace, {"initId": "init-cancel-clone"})["state"] == "cancelled"
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "clone_analysis or cancel_during_clone"`
Expected: FAIL，`analysis` 缺失。

- [ ] **Step 3: 在 `project_acquire.py` 增加克隆与分析**

```python
SKIP_SCAN = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build"}


def acquire_repository(project_root: Path, init_id: str, url: str, branch: str,
                       *, state_dir: Path, cancel_probe) -> Path:
    """Clone into <projectRoot>/.dev-workbench-acquire-<initId> so publish is a same-disk rename."""
    target = project_root / f".dev-workbench-acquire-{init_id}"
    if target.exists():
        shutil.rmtree(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    result = run_interruptible(
        ["git", "clone", "--branch", branch, "--single-branch", url, str(target)],
        cwd=target.parent, cancel_probe=cancel_probe, timeout=900,
        log_path=state_dir / "clone.log",
    )
    if result.returncode != 0:
        shutil.rmtree(target, ignore_errors=True)
        raise ValueError(f"克隆仓库失败：{(result.stdout or '').strip()[-400:]}")
    return target


def analyze_acquired(root: Path) -> dict:
    """Read-only scan of the cloned tree; layout decides where entries land at execute time."""
    entries = sorted(path.name for path in root.iterdir())
    has_code = (root / "code").is_dir()
    has_workspace = (root / "workspace").is_dir()
    has_manifest = (root / "TEST_PROJECT.yaml").is_file()
    files = 0
    total = 0
    for path in root.rglob("*"):
        if any(part in SKIP_SCAN for part in path.relative_to(root).parts):
            continue
        if path.is_file():
            files += 1
            total += path.stat().st_size
    if has_manifest:
        layout = "initialized"
    elif has_code and has_workspace:
        layout = "project-root"
    elif has_code:
        layout = "code-only"
    elif has_workspace:
        layout = "workspace-only"
    else:
        layout = "pure-code"
    return {
        "root": str(root), "layout": layout, "entries": entries,
        "fileCount": files, "totalBytes": total,
        "hasCode": has_code, "hasWorkspace": has_workspace,
        "hasManifest": has_manifest, "hasGit": (root / ".git").is_dir(),
        "hasSubmodules": (root / ".gitmodules").is_file(),
        "hasLfs": (root / ".gitattributes").is_file()
        and "filter=lfs" in (root / ".gitattributes").read_text(encoding="utf-8", errors="replace"),
        "empty": not entries,
    }
```

`project_acquire.py` 需要 `import shutil`。

- [ ] **Step 4: 在 `prepare_project_init` 里接入**

调整顺序：先算 `init_id`，再规范化草稿；当 `acquisition == "clone"` 且项目根为空时执行：

```python
    init_id = draft_input.get("initId") or payload.get("initId")
    init_id = _safe_init_id(init_id) if init_id else f"init-{uuid.uuid4().hex}"
    draft = _normalize_draft(root, draft_input, revision, data)
    _reject_credentials(draft, "draft")
    projects._available(manifest_path, data, draft["projectId"], Path(draft["assetsDir"]))
    state = _state_dir(root, init_id, create=True)
    analysis = None
    acquired = None
    if draft["acquisition"] == "clone" and not _non_empty_dir(Path(draft["projectRoot"])):
        _write_status(state, {
            "initId": init_id, "state": "running", "stage": "acquiring-source",
            "attempt": 0, "cancelRequested": False, "error": "",
            "updatedAt": _now(), "heartbeatAt": _now(), "startedAt": _now(),
        })
        try:
            with Heartbeat(state):
                acquired = project_acquire.acquire_repository(
                    Path(draft["projectRoot"]), init_id, draft["remoteUrl"], draft["branch"],
                    state_dir=state, cancel_probe=lambda: _cancel_requested(state),
                )
                analysis = project_acquire.analyze_acquired(acquired)
                draft["acquiredPath"] = str(acquired)
                draft["acquiredLayout"] = analysis["layout"]
                if analysis["layout"] == "project-root":
                    draft["remoteLayout"] = "project-root"
                    if draft.get("gitTopology") == "dual":
                        draft["gitTopology"] = "single"
                elif analysis["layout"] in {"pure-code", "code-only"}:
                    draft["remoteLayout"] = "code-only"
                else:
                    draft["remoteLayout"] = "project-root"
                detection = _plan_detection(draft, analysis)
                warnings = _plan_warnings(draft, detection, analysis)
                if analysis["layout"] == "project-root" and draft.get("gitTopology") == "single":
                    warnings.append("远端仓库同时包含 code/ 与 workspace/，Git 拓扑为单仓")
                blockers = _plan_blockers(draft, detection, analysis)
                actions = _plan_actions(draft, detection, analysis)
        except InitCancelled as exc:
            shutil.rmtree(acquired, ignore_errors=True) if acquired else None
            _write_status(state, {
                "initId": init_id, "state": "cancelled", "stage": "cancelled",
                "attempt": 0, "cancelRequested": True, "error": str(exc),
                "updatedAt": _now(), "finishedAt": _now(),
            })
            raise ValueError("用户取消了初始化") from exc
```

`_plan_detection/_plan_warnings/_plan_blockers/_plan_actions` 增加可选参数 `analysis=None`：有 analysis 时以 `analysis["layout"]` 覆盖 `remoteLayout` 的判定，并把「布局以克隆分析为准」写进 warnings；纯代码仓库的 blockers 允许非空 `code/`；`workspace-only` 时把「代码目录为空，等待放入源码」写进 actions.Plan 的 `plan_core` 增加 `"analysis": analysis`；`prepare` 的返回值补 `"attempt": int(previous_status.get("attempt") or 0)`。

非克隆路径（empty / local-existing / remote-only / existing）在 `if` 块之后统一补算一次，避免变量未定义：

```python
    if analysis is None:
        detection = _plan_detection(draft)
        warnings = _plan_warnings(draft, detection)
        blockers = _plan_blockers(draft, detection)
        actions = _plan_actions(draft, detection)
    pending = _pending_decisions(draft_input, draft)
    warnings = warnings + [
        f"「{item['label']}」未经你确认，暂用默认值 {item['value']}；如需变更请在方案里调整"
        for item in pending
    ]
```

- [ ] **Step 5: 分支存在性前置校验**

在 `prepare` 克隆前：

```python
def _validate_remote_branch(url: str, branch: str) -> None:
    try:
        result = _git(Path.cwd(), "ls-remote", "--heads", url, branch, timeout=60)
    except Exception as exc:
        raise ValueError(f"无法访问远端仓库：{exc}") from exc
    if result.returncode != 0 or not result.stdout.strip():
        raise ValueError(f"远端仓库不存在分支 {branch}；请检查仓库地址或分支名")
```

在 `prepare` 进入克隆前调用 `_validate_remote_branch(draft["remoteUrl"], draft["branch"])`；非 GitHub 地址同样走这条 git 校验，不依赖 `gh`。

- [ ] **Step 5b: 冻结前核对布局与拓扑**

布局与拓扑收敛已并入 Step 4 的 `try` 块：`project-root`（含 initialized / workspace-only）统一按项目根处理，`pure-code` / `code-only` 移到 `code/`；单仓含 `code/` 与 `workspace/` 时把 `dual` 强制改为 `single` 并写 warning。冻结 `plan_core` 前断言 `draft.get("remoteLayout")` 与 `draft.get("gitTopology")` 都已落值。

- [ ] **Step 6: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "clone_analysis or cancel_during_clone or clone"`
Expected: 新增用例 PASS；既有克隆用例若因布局判定改变而失败，按 analysis 结果更新断言（不改业务规则）。

- [ ] **Step 7: 检查点**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q`
Expected: 通过。等待用户确认提交。

---

## Task 6：execute 用已克隆目录落地（不再二次联网）

**Files:**
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/project_init.py`
- Test: `code/tests/python/test_project_init.py`

- [ ] **Step 1: 写失败测试**

```python
def test_execute_moves_acquired_tree_without_second_clone(workspace: Path, tmp_path: Path, monkeypatch):
    remote = make_remote(tmp_path)
    prepared = prepare(workspace, "init-move", mode="unified", acquisition="clone",
                       remoteUrl=str(remote), projectGit="skip")
    assert prepared["plan"]["analysis"]["layout"] == "pure-code"

    def forbid_clone(*args, **kwargs):
        raise AssertionError("execute 不应再次克隆")

    monkeypatch.setattr(project_init, "_clone_code", forbid_clone)
    result = execute(workspace, prepared)

    assert result["state"] == "completed"
    assert (workspace / "demo" / "code" / "app.txt").is_file()
    assert not (workspace / "demo" / ".dev-workbench-acquire-init-move").exists()
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "moves_acquired_tree"`
Expected: FAIL。

- [ ] **Step 3: 增加 `_materialize_code` 并替换调用点**

```python
def _materialize_code(draft: dict, target: Path, *, label: str = "代码", state=None) -> None:
    """Move the prepared acquire tree instead of cloning again; fall back to clone if it vanished."""
    acquired_value = draft.get("acquiredPath")
    acquired = Path(acquired_value) if acquired_value else None
    if acquired is None or not acquired.is_dir():
        _clone_code(draft["remoteUrl"], draft["branch"], target, label=label, state_dir=state)
        return
    if target.exists() and any(target.iterdir()):
        raise ValueError(f"目标目录非空，拒绝合并克隆内容：{target}")
    target.mkdir(parents=True, exist_ok=True)
    for entry in sorted(acquired.iterdir(), key=lambda item: item.name):
        destination = target / entry.name
        if destination.exists():
            raise ValueError(f"目标目录已存在同名文件，拒绝覆盖：{destination}")
        shutil.move(str(entry), str(destination))
    try:
        acquired.rmdir()
    except OSError:
        pass
```

在 `_stage_publish`/`_stage_merge` 里原来调用 `_clone_code(url, branch, target, state_dir=state)` 的位置，改为 `_materialize_code(draft, target, label="代码", state=state)`，`target` 沿用原调用点变量。

- [ ] **Step 4: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q -k "moves_acquired_tree or clone"`
Expected: PASS。

- [ ] **Step 5: 检查点**

Run: `cd code; python -m pytest tests/python/test_project_init.py -q`
Expected: 通过。等待用户确认提交。

---

## Task 7：Host 侧 GitHub 仓库列表与探测

**Files:**
- Create: `code/packages/dev-workbench/src/host/github-repos.ts`
- Modify: `code/packages/dev-workbench/src/host/index.ts`
- Modify: `code/packages/dev-workbench/src/shared/api.ts`
- Test: `code/packages/dev-workbench/tests/host/github-repos.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from 'vitest'
import { GithubRepositoryService, normalizeRepositoryInput, parseRepositoryList } from '../../src/host/github-repos.ts'

const runnerWith = (...runs: { code: number; stdout: string; stderr?: string }[]) => {
  let index = 0
  return async () => runs[Math.min(index++, runs.length - 1)]
}

describe('github repositories', () => {
  it('normalizes https, ssh and owner/repo forms', () => {
    expect(normalizeRepositoryInput('https://github.com/acme/order-api.git')).toBe('acme/order-api')
    expect(normalizeRepositoryInput('git@github.com:acme/order-api.git')).toBe('acme/order-api')
    expect(normalizeRepositoryInput('acme/order-api')).toBe('acme/order-api')
    expect(normalizeRepositoryInput('https://gitlab.com/acme/order-api')).toBeUndefined()
  })

  it('reports gh missing instead of an empty list', async () => {
    const service = new GithubRepositoryService(runnerWith({ code: 1, stdout: '', stderr: 'ENOENT' }))
    const result = await service.list()
    expect(result.repositories).toEqual([])
    expect(result.error).toContain('gh')
  })

  it('parses repository json and sorts by updatedAt desc', async () => {
    const listed = JSON.stringify([
      { nameWithOwner: 'acme/b', description: '', isPrivate: true, updatedAt: '2026-01-01T00:00:00Z' },
      { nameWithOwner: 'acme/a', description: 'A', isPrivate: false, updatedAt: '2026-02-01T00:00:00Z' },
    ])
    const service = new GithubRepositoryService(runnerWith(
      { code: 0, stdout: 'Logged in to github.com' },
      { code: 0, stdout: listed },
    ))
    const result = await service.list()
    expect(result.repositories.map(item => item.nameWithOwner)).toEqual(['acme/a', 'acme/b'])
  })

  it('rejects malformed json loudly', () => {
    expect(() => parseRepositoryList('not-json')).toThrow('无法解析')
  })
})
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; pnpm vitest run tests/host/github-repos.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 新建 `github-repos.ts`**

```ts
import { execFile } from 'node:child_process'
import type { GithubRepository, GithubRepositoryList } from '../shared/api.ts'

export type GithubRunner = (args: string[], timeoutMs?: number) => Promise<{ code: number; stdout: string; stderr: string }>

const GITHUB_PREFIX = /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?github\.com[:/]/i

export function normalizeRepositoryInput(raw: string): string | undefined {
  const text = raw.trim()
  if (!text) return undefined
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(text)) return text.replace(/\.git$/i, '')
  if (!GITHUB_PREFIX.test(text)) return undefined
  const match = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(text)
  return match ? `${match[1]}/${match[2]}` : undefined
}

export function parseRepositoryList(raw: string): GithubRepository[] {
  let parsed: unknown
  try { parsed = JSON.parse(raw || '[]') } catch { throw new Error('gh 返回的仓库列表无法解析，请确认 gh 版本支持 --json 输出') }
  if (!Array.isArray(parsed)) throw new Error('gh 返回的仓库列表不是数组')
  const repositories: GithubRepository[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    const nameWithOwner = String(value.nameWithOwner ?? '')
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(nameWithOwner)) continue
    repositories.push({
      nameWithOwner,
      description: String(value.description ?? ''),
      isPrivate: value.isPrivate === true,
      updatedAt: String(value.updatedAt ?? ''),
    })
  }
  return repositories.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

function defaultRunner(args: string[], timeoutMs = 30_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise(resolve => {
    execFile('gh', args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      const raw = error as (Error & { code?: number | string }) | null
      resolve({ code: raw ? (typeof raw.code === 'number' ? raw.code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
  })
}

export class GithubRepositoryService {
  constructor(private readonly runner: GithubRunner = defaultRunner) {}

  private failure(result: { code: number; stderr: string }): string {
    const detail = (result.stderr || '').trim()
    if (/ENOENT|not recognized|未找到/i.test(detail)) return 'gh 未安装：请先安装 GitHub CLI 并执行 gh auth login'
    if (/auth|login|logged|401|403/i.test(detail)) return `gh 未登录或无权限：${detail}`
    if (/not found|404/i.test(detail)) return `GitHub 仓库不可访问：${detail}`
    return `gh 执行失败：${detail || '未知错误'}`
  }

  async list(limit = 100): Promise<GithubRepositoryList> {
    const bounded = Math.max(1, Math.min(100, Math.trunc(limit)))
    const auth = await this.runner(['auth', 'status'])
    if (auth.code !== 0) return { repositories: [], error: this.failure(auth) }
    const listed = await this.runner([
      'repo', 'list', '--limit', String(bounded),
      '--json', 'nameWithOwner,description,isPrivate,updatedAt',
    ])
    if (listed.code !== 0) return { repositories: [], error: this.failure(listed) }
    try { return { repositories: parseRepositoryList(listed.stdout), error: '' } }
    catch (error) { return { repositories: [], error: (error as Error).message } }
  }

  async inspect(raw: string): Promise<GithubRepository & { url: string; defaultBranch: string }> {
    const nameWithOwner = normalizeRepositoryInput(raw)
    if (!nameWithOwner) throw new Error('只支持 github.com 仓库地址或 owner/repo 写法')
    const viewed = await this.runner([
      'repo', 'view', nameWithOwner,
      '--json', 'nameWithOwner,description,isPrivate,updatedAt,url,defaultBranchRef',
    ])
    if (viewed.code !== 0) throw new Error(this.failure(viewed))
    let parsed: Record<string, unknown>
    try { parsed = JSON.parse(viewed.stdout) as Record<string, unknown> }
    catch { throw new Error('gh 返回的仓库信息无法解析') }
    const ref = parsed.defaultBranchRef as Record<string, unknown> | undefined
    return {
      nameWithOwner,
      description: String(parsed.description ?? ''),
      isPrivate: parsed.isPrivate === true,
      updatedAt: String(parsed.updatedAt ?? ''),
      url: String(parsed.url ?? ''),
      defaultBranch: String(ref?.name ?? ''),
    }
  }
}
```

- [ ] **Step 4: 注册 Remote 与共享类型**

`src/host/index.ts` 顶部引入 `GithubRepositoryService`，新增字段与两个方法（不需要 `ready()`，但要在 `close()` 里无副作用）：

```ts
  private readonly githubRepositories=new GithubRepositoryService()
  @Remote('listGithubRepositories')
  async listGithubRepositories(request:{limit?:number}):Promise<GithubRepositoryList>{
    return this.githubRepositories.list(request?.limit ?? 100)
  }
  @Remote('inspectGithubRepository')
  async inspectGithubRepository(request:{repository:string}):Promise<GithubRepository>{
    return this.githubRepositories.inspect(request.repository)
  }
```

`src/shared/api.ts` 是 `GithubRepository` 与 `GithubRepositoryList` 的唯一声明处（字段：`nameWithOwner / description / isPrivate / updatedAt / url? / defaultBranch?`；列表：`{ repositories: GithubRepository[]; error: string }`），`github-repos.ts` 只 import，不重复声明。

- [ ] **Step 5: 运行测试与类型检查**

Run: `cd code; pnpm vitest run tests/host/github-repos.test.ts`
Expected: PASS。
Run: `cd code; pnpm typecheck`
Expected: PASS。

- [ ] **Step 6: 检查点**

Run: `cd code; pnpm vitest run tests/host`
Expected: 通过。等待用户确认提交。

## Task 8：共享类型、Host 远程方法与客户端状态

**Files:**
- Modify: `code/packages/dev-workbench/src/shared/api.ts`
- Modify: `code/packages/dev-workbench/src/host/index.ts`
- Modify: `code/packages/dev-workbench/src/client/api.ts`
- Modify: `code/packages/dev-workbench/src/client/store.ts`
- Modify: `code/packages/dev-workbench/src/client/modules/ProjectInitPanel.tsx`
- Test: `code/packages/dev-workbench/tests/client/projects.test.ts`（或同目录新增断言）

- [ ] **Step 1: 扩展 `api.ts` 类型**

```ts
/** 初始化状态 v2；旧状态缺字段时按 v1 读取。 */
export type ProjectInitState = 'prepared' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface ProjectInitAnalysis {
  layout: 'project-root' | 'code-only' | 'workspace-only' | 'pure-code' | 'initialized'
  entries: string[]
  fileCount: number
  totalBytes: number
  hasCode: boolean
  hasWorkspace: boolean
  hasManifest: boolean
  hasGit: boolean
  hasSubmodules: boolean
  hasLfs: boolean
  empty: boolean
}

export interface ProjectInitRecovery {
  initId: string
  attempt: number
  terminalState: string
  leftovers: string[]
  recommended: 'adopt' | 'cleanup' | 'preserve' | 'none'
  reason: string
}

export interface ProjectInitRepository {
  provider: 'github'
  nameWithOwner: string
  url: string
  defaultBranch: string
  isPrivate: boolean
}

export type ProjectGitTopology = 'single' | 'dual' | 'preserve' | 'skip'
export interface ProjectGitTopologyView {
  topology: ProjectGitTopology
  root: ProjectInitGitState
  code: ProjectInitGitState
  workspace: ProjectInitGitState
}
```

`ProjectInitDraft` 增加 `repository?: ProjectInitRepository`、`gitTopology?: ProjectGitTopology`；`ProjectInitPlan` 增加 `analysis?: ProjectInitAnalysis`；`ProjectInitProgress` 的 `state` 改为 `ProjectInitState` 并增加 `attempt?: number`、`heartbeatAt?: string`、`inferredState?: string`、`recovery?: ProjectInitRecovery`；`ProjectInitResult` 增加 `published?: boolean`；`ProjectInitGitState` 增加可选 `path?: string`、`remote?: string`；`ProjectInitSource` 增加 `'repository'`。

旧计划兼容：`gitTopology` 缺失时按 `root.isRepository ? 'single' : 'skip'` 推导，页面不得因字段缺失隐藏 Git 区；`remoteLayout` 仍按现有 `code-only` 兜底。

- [ ] **Step 2: 补 Host 远程方法**

```ts
  @Remote('projectInitRecovery')
  async projectInitRecovery(request:ProjectInitStatusRequest):Promise<ProjectInitRecovery>{
    try{const config=this.validateWorkspace(request.workspaceRoot);return await this.query('project-init-recovery',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>)}catch(error){throw errorOf(error)}
  }
  @Remote('resolveProjectInitRecovery')
  async resolveProjectInitRecovery(request:{workspaceRoot:string;initId:string;action:'adopt'|'cleanup'|'preserve'}):Promise<ProjectInitRecovery>{
    try{const config=this.validateWorkspace(request.workspaceRoot);await this.query('project-init-resolve',['--input'],new AbortController().signal,config,request as unknown as Record<string,unknown>);this.invalidate();return await this.query('project-init-recovery',['--input'],new AbortController().signal,config,{workspaceRoot:request.workspaceRoot,initId:request.initId})}catch(error){throw errorOf(error)}
  }
```

`prepareProjectInit` 的返回类型保持 `ProjectInitPrepareResult`，把 `analysis` 通过 `plan` 带出，不改接口签名。

- [ ] **Step 3: 客户端 API 与 store**

`src/client/api.ts` 补：

```ts
  projectInitRecovery(request: ProjectInitStatusRequest): Promise<RemoteResult<ProjectInitRecovery>>
  resolveProjectInitRecovery(request: { workspaceRoot: string; initId: string; action: 'adopt' | 'cleanup' | 'preserve' }): Promise<RemoteResult<ProjectInitRecovery>>
```

`store.ts` 增加 `resolveProjectInitRecovery(initId, action)`：调用远程方法后 `await this.refreshProjectInit(initId)`，失败写入快照错误；`refreshProjectInit` 已存在，无需改轮询频率。

- [ ] **Step 4: 面板展示 interrupted 与 attempt**

`ProjectInitPanel.tsx`：

```ts
const STATE_LABELS: Record<ProjectInitState, string> = {
  prepared: '等待确认', running: '正在初始化', completed: '已完成',
  failed: '初始化失败', cancelled: '已取消', interrupted: '已中断',
}
```

`toneOf` 增加 `interrupted: 'red'`；`terminal()` 把 `interrupted` 视为终态；进度区新增一行：

```tsx
{typeof status.attempt === 'number' && status.attempt > 0 && <p className="twb-muted">第 {status.attempt} 次尝试 · 心跳 {formatMoment(status.heartbeatAt)}</p>}
{status.state === 'interrupted' && <div className="twb-init-warning" role="alert"><AlertTriangle size={16} /><div><strong>初始化已中断</strong><p>{status.error || '进程心跳超时。'}</p></div></div>}
```

- [ ] **Step 5: 运行测试**

Run: `cd code; pnpm vitest run tests/client/projects.test.ts tests/client/fix-init-dialog.test.ts`
Expected: PASS（新增断言按上述字段补齐）。

- [ ] **Step 6: 检查点**

Run: `cd code; pnpm typecheck; pnpm vitest run tests/client`
Expected: 通过。等待用户确认提交。

---

## Task 9：新建 / 接入项目卡片 v2（四来源 + 双槽位 + 预览）

**Files:**
- Modify: `code/packages/dev-workbench/src/client/Projects.tsx`
- Modify: `code/packages/dev-workbench/src/client/store.ts`（`ProjectDialog` 字段与 `startProjectInitSession` 载荷）
- Modify: `code/packages/dev-workbench/src/client/agent.ts`（`ProjectInitContext` 与提示词）
- Test: `code/packages/dev-workbench/tests/client/fix-init-dialog.test.ts`

- [ ] **Step 1: 先定位现有载荷与类型**

用 Grep 工具搜索 `interface ProjectDialog`，在 `packages/dev-workbench/src/client` 下找到定义位置，把新字段加到同一处（不新建第二份对话状态）。

- [ ] **Step 2: 扩展对话字段**

```ts
  /** 从仓库开始的 GitHub 来源；null 表示未选择。 */
  repository?: ProjectInitRepository | null
  repositories?: GithubRepository[]
  repositoriesError?: string
  /** 代码槽位：github / paste / local / remote-only。 */
  codeSource?: 'github' | 'paste' | 'local' | 'remote-only'
  /** 资产槽位：skeleton / clone / local / preserve。 */
  assetSource?: 'skeleton' | 'clone' | 'local' | 'preserve'
  assetRemoteUrl?: string
  assetBranch?: string
  gitTopology?: ProjectGitTopology
```

`ProjectInitContext` 同步加 `repositoryNameWithOwner?: string`、`assetRemoteUrl?: string`、`assetBranch?: string`、`gitTopology?: ProjectGitTopology`。

- [ ] **Step 3: 在弹层加「从仓库开始」来源与仓库选择**

`SOURCE_OPTIONS` 改为四项：`unified`（本地新建）、`existing`（接入已有项目）、`repository`（从仓库开始）、`unsure`（让 Agent 判断）。新增 `repository` 分支渲染：

```tsx
{dialog.source === 'repository' && <section className="twb-init-remote">
  <div className="twb-inline-actions">
    <button type="button" disabled={starting} onClick={() => { void store.loadGithubRepositories() }}>检查 GitHub 登录并列出仓库</button>
    {dialog.repositoriesError && <span role="alert">{dialog.repositoriesError}</span>}
  </div>
  {!!dialog.repositories?.length && <ul className="twb-init-repos">
    {dialog.repositories.map(item => <li key={item.nameWithOwner}>
      <button type="button" onClick={() => store.chooseRepository(item.nameWithOwner)}>
        {item.nameWithOwner}{item.isPrivate ? '（私有）' : ''}
      </button>
    </li>)}
  </ul>}
  <Field title="或粘贴仓库地址"><input aria-label="仓库地址" value={dialog.remoteUrl} onChange={event => store.updateProjectDialog({ remoteUrl: event.target.value })} placeholder="https://github.com/owner/repo.git 或 owner/repo" /></Field>
  <Field title="分支（可选）"><input aria-label="仓库分支" value={dialog.branch} onChange={event => store.updateProjectDialog({ branch: event.target.value })} placeholder="默认分支" /></Field>
  <Field title="代码来源"><select value={dialog.codeSource || 'github'} onChange={event => store.updateProjectDialog({ codeSource: event.target.value as NonNullable<ProjectDialog['codeSource']> })}>
    <option value="github">GitHub 账号选择</option>
    <option value="paste">粘贴仓库地址</option>
    <option value="local">本地已有代码目录</option>
    <option value="remote-only">仅登记远端地址</option>
  </select></Field>
  <Field title="资产来源"><select value={dialog.assetSource || 'skeleton'} onChange={event => store.updateProjectDialog({ assetSource: event.target.value as NonNullable<ProjectDialog['assetSource']> })}>
    <option value="skeleton">新建 workspace 骨架</option>
    <option value="clone">另一个仓库</option>
    <option value="local">本地已有目录</option>
    <option value="preserve">已有清单只登记</option>
  </select></Field>
  {dialog.assetSource === 'clone' && <Field title="资产仓库地址"><input aria-label="资产仓库地址" value={dialog.assetRemoteUrl || ''} onChange={event => store.updateProjectDialog({ assetRemoteUrl: event.target.value })} /></Field>}
  <Field title="Git 拓扑"><select value={dialog.gitTopology || 'single'} onChange={event => store.updateProjectDialog({ gitTopology: event.target.value as ProjectGitTopology })}>
    <option value="single">单仓（项目根 .git）</option>
    <option value="dual">双仓（code/ 与 workspace/ 各自仓库）</option>
    <option value="skip">暂不初始化</option>
  </select></Field>
  <section className="twb-init-preview" aria-label="初始化预计结果">
    <h4>预计（克隆前）</h4>
    <p>代码 {dialog.codeSource === 'local' ? `复用 ${dialog.path || '本地目录'}` : `clone ${dialog.remoteUrl || '（未选择仓库）'}（${dialog.branch || '默认分支'}）→ 项目根/${dialog.codeSource === 'remote-only' ? '仅登记' : 'code'}`}</p>
    <p>资产 {dialog.assetSource === 'clone' ? `clone ${dialog.assetRemoteUrl || '（未填地址）'} → 项目根/workspace` : dialog.assetSource === 'local' ? '复用已有 workspace' : dialog.assetSource === 'preserve' ? '已有清单只登记' : '新建骨架 → 项目根/workspace'}</p>
    <p>Git 拓扑 {dialog.gitTopology || 'single'}（克隆完成后再按真实目录判定并显示「判定」）</p>
  </section>
</section>}
```

`canContinue` 对 `repository` 要求 `!!dialog.remoteUrl.trim()`。

- [ ] **Step 4: store 动作与载荷映射**

```ts
  async loadGithubRepositories(): Promise<void> {
    const workspace = this.#snapshot.workspace
    if (!workspace?.configured) return
    const result = await value(this.api.listGithubRepositories({ limit: 100 }))
    this.setProjectDialogRepositories(result.repositories, result.error)
  }
  chooseRepository(nameWithOwner: string): void {
    this.updateProjectDialog({ remoteUrl: nameWithOwner, codeSource: 'github' })
    void this.inspectRepository(nameWithOwner)
  }
  /** 选中仓库后预填名称、标识、分支与项目根；探测失败保留手填值并展示原因。 */
  async inspectRepository(nameWithOwner: string): Promise<void> {
    try {
      const repository = await value(this.api.inspectGithubRepository({ repository: nameWithOwner }))
      const workspaceRoot = this.#snapshot.workspace?.workspaceRoot.replace(/[\\/]+$/, '') || ''
      const name = repository.nameWithOwner.split('/').pop() || ''
      this.updateProjectDialog({
        repository: { provider: 'github', ...repository },
        id: repositoryNameToId(name),
        name,
        branch: repository.defaultBranch || '',
        path: workspaceRoot ? `${workspaceRoot}/${name}` : '',
      })
    } catch (error) {
      this.setProjectDialogRepositoryError(error instanceof Error ? error.message : String(error))
    }
  }
```

`repositoryNameToId` 用现有 `suggestProjectId` 生成合法标识；`setProjectDialogRepositoryError` 只写对话错误字段，不清空用户已选的 `remoteUrl`。
```

`startProjectInitSession` 把 `repository`、`assetRemoteUrl`、`assetBranch`、`gitTopology` 传给 `agent.ts`；`buildProjectInitPrompt` 增加一段「代码槽位 / 资产槽位 / Git 拓扑」的明确描述，要求 Agent 先调 `prepareProjectInit` 并展示分析结论。

- [ ] **Step 5: 运行测试**

Run: `cd code; pnpm vitest run tests/client/fix-init-dialog.test.ts`
Expected: PASS。

- [ ] **Step 6: 检查点**

Run: `cd code; pnpm typecheck; pnpm vitest run tests/client`
Expected: 通过。等待用户确认提交。

---

## Task 10：Git 拓扑只读展示与三项低风险管理

**Files:**
- Create: `code/packages/dev-workbench/runtime/dev_workbench/project_git.py`
- Modify: `code/packages/dev-workbench/runtime/dev_workbench/cli.py`
- Modify: `code/packages/dev-workbench/src/host/index.ts`
- Modify: `code/packages/dev-workbench/src/shared/api.ts`
- Modify: 项目配置页（先用 Grep 工具搜索 `project-settings` 在 `packages/dev-workbench/src/client` 的引用定位）
- Test: `code/tests/python/test_project_git.py`

- [ ] **Step 1: 写失败测试**

```python
from pathlib import Path

import pytest

from security.paths import PathViolation
from workbench.project import init_project
from dev_workbench.project_git import git_topology


def test_git_status_reports_root_code_and_workspace(tmp_path: Path):
    root = tmp_path / "demo"
    init_project(None, root / "workspace", "demo", "Demo", "DEMO", None,
                 empty=True, project_root="..")
    (root / "code").mkdir()
    result = git_topology(root, {"action": "status"})
    assert result["topology"] in {"single", "dual", "skip", "preserve"}
    assert "code" in result and "workspace" in result


def test_git_init_rejects_targets_outside_the_project_root(tmp_path: Path):
    root = tmp_path / "demo"
    root.mkdir()
    with pytest.raises(PathViolation):
        git_topology(root, {"action": "init", "target": "../outside"})
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; python -m pytest tests/python/test_project_git.py -q`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 新建 `project_git.py`**

```python
"""Bounded Git topology reads and low-risk actions inside one project root."""
from __future__ import annotations

import subprocess
from pathlib import Path

from security.paths import ensure_within


def _state(path: Path) -> dict:
    repository = (path / ".git").is_dir()
    branch = ""
    remote = ""
    dirty = None
    if repository:
        branch = _run(path, "rev-parse", "--abbrev-ref", "HEAD").strip()
        remote = _run(path, "remote", "get-url", "origin").strip()
        dirty = bool(_run(path, "status", "--porcelain").strip())
    return {"path": str(path), "isRepository": repository, "branch": branch, "remote": remote, "dirty": dirty}


def _run(cwd: Path, *args: str) -> str:
    result = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True,
                            encoding="utf-8", errors="replace", timeout=60)
    return result.stdout if result.returncode == 0 else ""


def project_git(workspace, payload) -> dict:
    """CLI 入口：按 --project 解析项目根，再交给 git_topology。"""
    from dev_workbench import projects
    from dev_workbench.project_init import _workspace_context

    _, manifest_path, data, _ = _workspace_context(workspace)
    project_id = str(payload.get("projectId") or "").strip()
    if not project_id:
        raise ValueError("projectId 不能为空")
    root = projects._directory(projects._path(workspace, (data.get("projects") or {}).get(project_id, {}).get("path", "")))
    return git_topology(Path(root), payload)


def git_topology(project_root: Path, payload: dict) -> dict:
    action = payload.get("action") or "status"
    root = Path(project_root).resolve()
    code = root / "code"
    workspace = root / "workspace"
    if action == "status":
        root_state = _state(root)
        return {
            "topology": "single" if root_state["isRepository"] else "dual",
            "root": root_state, "code": _state(code), "workspace": _state(workspace),
        }
    target = root if payload.get("target") == "root" else root / payload.get("target", "root")
    ensure_within(target, root, label="Git 目标目录")
    if action == "init":
        if not (target / ".git").is_dir():
            _must(target, "init")
        return {"topology": "single", "target": _state(target)}
    if action == "set-remote":
        remote = str(payload.get("remoteUrl") or "").strip()
        if not remote.startswith(("http://", "https://", "ssh://", "git@")):
            raise ValueError("远端地址格式不正确")
        if (target / ".git").is_dir():
            _must(target, "remote", "set-url", "origin", remote)
        else:
            _must(target, "remote", "add", "origin", remote)
        return {"topology": "single", "target": _state(target)}
    raise ValueError("未知的 Git 操作")


def _must(cwd: Path, *args: str) -> None:
    result = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True,
                            encoding="utf-8", errors="replace", timeout=60)
    if result.returncode != 0:
        raise ValueError(f"git {' '.join(args)} 失败：{(result.stderr or '').strip()}")
```

`cli.py` 增加 `PROJECT_GIT_OPERATIONS = {"project-git": "project_git"}` 分支，复用现有 `--project` 解析出来的项目根。

- [ ] **Step 4: Host 三个远程方法**

```ts
  @Remote('projectGitStatus')
  async projectGitStatus(projectId:string,signal:AbortSignal):Promise<ProjectGitTopologyView>{
    return this.query('project-git',['--project',projectId,'--input'],signal,this.snapshot(),{action:'status'})
  }
  @Remote('projectGitInit')
  async projectGitInit(request:{projectId:string;target:'root'|'code'|'workspace'}):Promise<ProjectGitTopologyView>{
    return this.payload('project-git',request.projectId,{action:'init',target:request.target})
  }
  @Remote('projectGitSetRemote')
  async projectGitSetRemote(request:{projectId:string;target:'root'|'code'|'workspace';remoteUrl:string}):Promise<ProjectGitTopologyView>{
    return this.payload('project-git',request.projectId,{action:'set-remote',target:request.target,remoteUrl:request.remoteUrl})
  }
```

- [ ] **Step 5: 项目配置页展示 + 二次确认**

在定位到的项目配置视图里增加只读卡片：每个目录一行显示「是否仓库 / 分支 / 远端 / 未提交变更」，单仓合并成一行；三个按钮分别触发 `projectGitInit`、`projectGitSetRemote`（先弹输入框确认）、`uiWorkspace.openDirectory`（沿用现有打开目录能力）。失败直接展示原始错误，不做自动重试。

- [ ] **Step 6: 运行测试**

Run: `cd code; python -m pytest tests/python/test_project_git.py -q`
Run: `cd code; pnpm typecheck`
Expected: PASS。

- [ ] **Step 7: 检查点**

Run: `cd code; pnpm verify`
Expected: 通过。等待用户确认提交。

---

## Task 11：初始化任务账（独立存储域 + 页面并列）

**Files:**
- Create: `code/packages/dev-workbench/src/host/init-records.ts`
- Modify: `code/packages/dev-workbench/src/host/index.ts`
- Modify: `code/packages/dev-workbench/src/shared/api.ts`
- Modify: Agent 任务页（先用 Grep 工具搜索 `api.tasks()` 在 `packages/dev-workbench/src/client` 的引用定位）
- Test: `code/packages/dev-workbench/tests/host/init-records.test.ts`

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from 'vitest'
import { InitRecords, initRecordSchema } from '../../src/host/init-records.ts'

function memoryStore() {
  const rows = new Map<string, unknown>()
  return { entries: () => rows.entries(), get: (key: string) => rows.get(key), put: async (key: string, value: unknown) => { rows.set(key, value) } }
}

describe('init records', () => {
  it('keeps one record per attempt and caps at 200', async () => {
    const records = new InitRecords(memoryStore() as never)
    for (let attempt = 1; attempt <= 205; attempt += 1) {
      await records.put({ ...initRecordSchema.parse({
        recordId: `init-x:${attempt}`, initId: 'init-x', attempt, projectId: 'demo',
        projectName: 'Demo', projectRoot: '/w/demo', workspaceRoot: '/w',
        state: 'completed', stage: 'completed',
        startedAt: '', finishedAt: '', error: '', sessionId: '',
      }) })
    }
    expect((await records.list()).length).toBe(200)
  })

  it('marks stale running records interrupted on reconcile', async () => {
    const records = new InitRecords(memoryStore() as never)
    await records.put(initRecordSchema.parse({
      recordId: 'init-y:1', initId: 'init-y', attempt: 1, projectId: 'demo',
      projectName: 'Demo', projectRoot: '/w/demo', workspaceRoot: '/w',
      state: 'running', stage: 'publishing',
      startedAt: '2026-01-01T00:00:00Z', finishedAt: '', error: '', sessionId: '',
    }))
    await records.reconcile(async () => 'interrupted')
    expect((await records.list())[0].state).toBe('interrupted')
  })
})
```

- [ ] **Step 2: 运行并确认失败**

Run: `cd code; pnpm vitest run tests/host/init-records.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 新建 `init-records.ts`**

```ts
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

export const initRecordSchema = z.object({
  recordId: z.string(), initId: z.string(), attempt: z.number(),
  projectId: z.string(), projectName: z.string(), projectRoot: z.string(),
  workspaceRoot: z.string(),
  state: z.enum(['starting', 'running', 'completed', 'failed', 'cancelled', 'interrupted']),
  stage: z.string(), startedAt: z.string(), finishedAt: z.string(),
  error: z.string(), sessionId: z.string(),
})
export type InitRecord = z.infer<typeof initRecordSchema>

export const initRecordsDomain = defineDomain({
  name: 'dev_workbench_project_init_records', version: 1,
  tables: { records: domainTable(initRecordSchema) },
})

interface Store { entries(): Iterable<[string, InitRecord]>; get(key: string): InitRecord | undefined; put(key: string, value: InitRecord): Promise<unknown> }

const LIMIT = 200

export class InitRecords {
  constructor(private readonly store: Store) {}

  async put(record: InitRecord): Promise<void> { await this.store.put(record.recordId, record) }

  list(): InitRecord[] {
    return [...this.store.entries()].map(([, value]) => value)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, LIMIT)
  }

  async reconcile(lookup: (record: InitRecord) => Promise<string>): Promise<void> {
    for (const record of this.list().filter(item => item.state === 'running' || item.state === 'starting')) {
      const next = await lookup(record)
      if (next === 'interrupted') await this.put({ ...record, state: 'interrupted', finishedAt: new Date().toISOString(), error: record.error || '宿主重启时初始化未完成' })
    }
  }
}
```

- [ ] **Step 4: Host 接线**

`index.ts`：

```ts
import { InitRecords, initRecordsDomain, type InitRecord } from './init-records.ts'

  private initRecordsDomain?:Domain<typeof initRecordsDomain>
  private initRecords?:InitRecords
  @Remote('projectInitRecords')
  async projectInitRecords():Promise<InitRecord[]>{await this.ready();return this.initRecords!.list()}
```

`initialize()` 打开域并做启动对账，`startedAt` 在第一次写入时生成：

```ts
    this.initRecordsDomain??=await this.ctx.storageDomain.open(initRecordsDomain)
    this.initRecords=new InitRecords({
      entries:()=>this.initRecordsDomain!.table('records').entries(),
      get:key=>this.initRecordsDomain!.table('records').get(key),
      put:(key,value)=>this.initRecordsDomain!.table('records').put(key,value),
    })
    await this.initRecords.reconcile(async record=>{
      try{
        const config=this.validateWorkspace(record.workspaceRoot)
        const status=await this.query<ProjectInitProgress>('project-init-status',['--input'],new AbortController().signal,config,{workspaceRoot:record.workspaceRoot,initId:record.initId})
        return status.inferredState||status.state
      }catch{return 'interrupted'}
    })
```

写记录统一走一个私有方法，失败只记日志：

```ts
  private async writeInitRecord(initId:string,attempt:number,state:InitRecord['state'],extra:Partial<InitRecord>={}):Promise<void>{
    if(!this.initRecords)return
    const now=new Date().toISOString()
    try{
      await this.initRecords.put({
        recordId:`${initId}:${attempt}`,initId,attempt,
        projectId:extra.projectId??'',projectName:extra.projectName??'',
        projectRoot:extra.projectRoot??'',workspaceRoot:extra.workspaceRoot??this.config.workspaceRoot,
        state,stage:extra.stage??'',startedAt:extra.startedAt??now,
        finishedAt:['completed','failed','cancelled','interrupted'].includes(state)?now:'',
        error:extra.error??'',sessionId:callerSessionId()??'',
      })
    }catch(error){console.error('[dev-workbench] init record write failed:',error)}
  }
```

调用点：`prepareProjectInit` 返回后写 `starting`（`attempt = prepared.attempt ?? 0`）；`executeProjectInit` 返回后按 `result.state` 写终态（`attempt = result.attempt`）；`cancelProjectInit` 返回后写 `result.state` 或 `interrupted`。`prepare` 的返回值补 `attempt`（Task 5 已写入状态，这里一并带出）。

- [ ] **Step 5: 页面并列展示**

在定位到的 Agent 任务页里追加第二个数据源：`api.projectInitRecords()`，渲染为「项目初始化」行（项目名、`initId`、第 N 次、状态、阶段、起止时间、错误），与 `tasks()` 列表并列；空态、读取失败、重试沿用该页现有写法。初始化行不出现「停止」按钮（停止走初始化面板）。

- [ ] **Step 6: 运行测试**

Run: `cd code; pnpm vitest run tests/host/init-records.test.ts`
Expected: PASS。

- [ ] **Step 7: 检查点**

Run: `cd code; pnpm typecheck; pnpm vitest run tests/host`
Expected: 通过。等待用户确认提交。

---

## Task 12：全量验证与验收

**Files:**
- 无新增代码；证据写 `tmp/github-repo-init/logs/`

- [ ] **Step 1: 规格机检 + 前端验证**

Run: `cd code; pnpm verify`
Expected: `typecheck / vitest / build / check-client / check-theme-tokens / check-docs / check-content / lint:content` 全绿。

- [ ] **Step 2: Python 全量**

Run: `cd code; python -m pytest tests/python -q`
Expected: 全绿。

- [ ] **Step 3: 手工验收（test Profile，端口 3094）**

`work/*` 分支不会触发 `pnpm dev:sync` 的自动同步。先在 `code/` 执行：

```powershell
cd code
pnpm verify
pnpm pack:plugin
node tools/check-package.mjs
dsh plugin --profile test remove dev-workbench
dsh plugin --profile test add <生成的 tgz 路径>
```

再按 `design.md` 第 11 节逐条执行并把结果写入 `tmp/github-repo-init/logs/manual.md`：

1. 公开仓粘贴地址 → 克隆 → 分析为纯代码仓库 → 确认 → 生成 workspace → 登记。
2. 私有仓账号选择 → 未登录/凭证失败提示 → 登录后重试成功。
3. 克隆中杀宿主 → 重开 → 状态 `interrupted` → 对账 cleanup → 重做成功。
4. 克隆中点取消 → ≤2 秒停止 → 项目根与状态目录均无残留。
5. 仓库已有 `code/` + `workspace/` → 只补配置并登记，不改写已有文件。

未在 test Profile 执行的项在交付说明里标注「未执行」，不得写「已验收」。

- [ ] **Step 4: 收尾**

- 把 `tmp/github-repo-init/design.md` 中已实现的规则合并进 `code/docs/modules/workbench.md`（Task 0 已做，核对无遗漏）。
- 交付说明写清：改动范围、验证命令与真实输出、未执行项、已知风险（大仓库克隆耗时、gh 企业实例只覆盖当前登录 host）。
- 不自动 commit/push；等用户确认后按 `work/<task-id>-<name>` 分支提交并发起 PR 到 `dev`。

