---
title: `feat/datagov-p0` 代码结构设计优化方案
type: archive
status: archived
---

# `feat/datagov-p0` 代码结构设计优化方案

> **文档性质**：设计咨询交付物（方案 / 方案说明书），不是已执行的代码改动。
> **范围声明**：用户明确将范围收敛为「代码结构设计优化方案 只是这个」（m00091）——本文件只讨论**代码结构设计**，不覆盖测试策略、流程规范、需求资产、CI/CD、前端交互优化等其他体检维度，也不包含实际重构的执行结果。
> **真相源**：`feat/datagov-p0` 分支（HEAD `ac2e244`）工作树 `F:\AgentWork\dsh-base\project\dsh-workbench-datagov`；所有行号基于当前工作树（含 7 个未提交改动的在制工作，见 §0.2）。
> **约束继承**：`AGENTS.md` §三、`code/docs/architecture.md`、`code/docs/modules/workbench.md`；数据治理设计 `code/docs/data-model.md`。

---

## 0. 基线与现状（本方案的出发点）

### 0.1 体检范围定位

`feat/datagov-p0` 相对 `master`（`5b28244`）约 30+ 提交、75 文件、`+7485/-460` 行，核心是 P0 数据治理：原子写入、行级 CAS、幂等键、写入工具、YAML 往返保真、故障恢复、数据模型文档。新增的大体量 Python 代码集中在写入协议层：

| 文件 | 行数 | 角色 |
|---|---|---|
| `code/packages/dev-workbench/runtime/workbench/writes.py` | **1551** | P0 写入协议核心（本方案主目标） |
| `code/packages/dev-workbench/runtime/workbench/requirements.py` | 312 | 需求数据形状（纯数据，职责清晰） |
| `code/packages/dev-workbench/runtime/workbench/proposals.py` | 341 | 方案台账业务 |
| `code/packages/dev-workbench/runtime/workbench/defects.py` | 264 | 缺陷台账业务 |
| `code/packages/dev-workbench/runtime/workbench/feedback.py` | 197 | 反馈台账业务 |
| `code/packages/dev-workbench/runtime/workbench/io.py` | 167 | 原子写 / YAML 保真 / `WriteError` |
| `code/packages/dev-workbench/runtime/workbench/case_reviews.py` | 101 | CSV 评审状态回写（独立、聚焦） |

TS 侧：`code/packages/dev-workbench/src/host/tools.ts`（223 行，工具注册表 + 结果渲染器）；`code/packages/superagent/src/host/recovery.ts`（67 行，重启对账，结构干净）。

> **观测**：结构性风险几乎全部聚集在 `writes.py` 一个文件里；`requirements.py` / `case_reviews.py` / `io.py` 已是正确的「单一职责」范例，本方案以它们为拆分范式，不改动其既有设计。

### 0.2 在制改动必须保留（迁移前置条件）

当前工作树有 **7 个未提交文件**（`git status --short`，约 `+128/-5`），是**与本方案无关的在制 bug 修复**，任何重构都必须原样携带、不得冲掉：

- `writes.py` 的 `_load_ledger` 现在把 `load_data(path, None)` 包进 `try/except ValueError`，抛 `WriteError("VALIDATION", f"台账无法解析：{path}", {...})`——损坏台账返回结构化写协议错误而非裸 `ValueError` / CLI exit 2。
- `writes.py` 的 `create_requirement` 现在 `payload = dict(payload) if isinstance(payload, dict) else {}` 并规范化 module 提示：`module_hint = payload.get("moduleId") or payload.get("module_id")` → `canonical_module_value(project_path, module_hint)`，使页面下拉的**模块显示名**转成模块 ID（否则 `unknown_module`）。
- 配套用例 `tests/python/test_write_protocol.py`：`test_create_requirement_canonicalizes_module_display_name`、`test_corrupt_ledger_raises_structured_validation_error`。
- 其余为 `project_init.py`、`ProductDocs.tsx`、`modules.test.ts`、`test_cockpit.py`、`test_project_init.py` 的独立改动。

**结论**：拆分时 `write_protocol.py` / `writes.py` 必须以**当前工作树内容**（而非 `HEAD:...writes.py`）为搬迁源；`tmp/datagov-refactor/writes.py.orig` 已留存当前副本作为对照。

### 0.3 对外契约（必须零变动）

- `cli.py:427` `from workbench import writes`；调用 `writes.create_requirement`(L434)、`update_requirement`(L436)、`patch_entity`(L438)、`preview_patch`(L450)、`normalize_ledger`(L459)、`validate_entity`(L460)。
- `proposals.py:15` / `defects.py:11` / `feedback.py:10`：`from .writes import write_ledger, write_lock`。
- 测试侧 `from workbench import writes` 后以 `writes.*` 访问一切；存在 `monkeypatch.setattr(writes, "JOURNAL_MAX_BYTES"|"JOURNAL_KEEP_LINES"|"dump_yaml")`，以及直接读取 `writes._read_journal` / `writes.JOURNAL_KEEP_LINES` / `writes.WriteError` / `writes.journal_path`。

### 0.4 验证基线（已实测）

| 命令 | 结果 |
|---|---|
| `python -m pytest tests/python/test_write_protocol.py test_write_hardening.py test_write_status.py test_write_batch7.py test_write_tools.py test_case_reviews.py -q` | **58 passed** in 20.57s |
| `python -m pytest tests/python -q` | **757 passed, 1 skipped, 9 warnings** in 340.28s |
| `pnpm verify`（`code/` 内） | typecheck → test(vitest) → build → check-client → check-theme-tokens → check-docs |

工具链：Node 24.19.0 / pnpm 10.18.3 / Python 3.12.10 / pytest 9.1.1。全量约 5m40s，迁移每阶段用**写入相关子集**（58 用例 / ~20s），仅在收尾跑一次全量。

---

## 1. 结构性问题清单（体检结论）

按「影响面 × 修复成本」排序。所有行号指向 `workbench/writes.py`（当前 1551 行版本）。

### P1 — `writes.py` 是 1551 行的 God module，混合 7 类职责

一个文件同时承担：① 文件锁管理、② 台账序列化/规范化、③ CAS 与冻结校验、④ journal 轮转与幂等、⑤ 实体校验分派、⑥ 实体专属 patch 逻辑、⑦ 需求创建/更新。任何一处改动都要在 1500 行里定位，回归面覆盖全部写入路径。

职责分布（grep 权威）：

```
锁         journal_path L164 / _acquire L178 / _release L202 / write_lock L217 / _LOCK_STATE L158
规范化     ledger_line_stats L295 / _comment_lines L310 / normalization_warnings L314 / normalize_ledger L327
台账读取   _load_ledger L394 / _rows L403 / _match_row L408 / _revision L415 / _expected_revision L422
CAS/冻结   canonical_module_value L434 / _check_cas L463 / _frozen_violation L647 / _status_transition_problem L1011
分派/校验  _spec L495 / _normalize_changes L553 / _check_patch_shape L574 / _merge_acceptance_criteria L597 / _apply_changes L682 / _validate_row L714
journal    _read_journal L806 / _append_journal L840 / journal_archive_path L856 / _rotate_journal L864 / _find_idempotent L882
写入管线   write_ledger L919 / _patch_row L1032 / patch_entity L1174 / preview_patch L1214 / _diff_rows L1274 / validate_entity L1316
需求写入   create_requirement L1380 / update_requirement L1485
```

### P2 — 循环依赖：`writes.py ↔ {feedback, proposals, defects}.py`

```
writes.py  ──（_spec / _validate_row / create_requirement / canonical_module_value 内 lazy import）──► feedback / proposals / defects / requirements
feedback.py / proposals.py / defects.py  ──（import-time）──► writes.write_ledger, writes.write_lock
writes.py  ──► io.py (WriteError, atomic_write_text, dump_yaml, load_data, utc_now)   [单向，正常]
requirements.py ──► catalog.py, io.py   [单向，正常]
case_reviews.py ──► 仅 stdlib + io   [独立，正常]
```

现状靠「`writes.py` 内部全部改成函数体内 lazy import」勉强跑通，但：方向不再是 DAG、导入顺序脆弱、新增实体要在 `writes.py` 里同时加 lazy import 分支和分派分支（**两处**）。

### P3 — 实体行为靠字符串分派，没有抽象

`_spec()`（L495-526）用 `if entity == "requirement" ...` 惰性导入 4 个实体；`_validate_row()`（L714-794）再次用 `if entity == ...` 内联导入各实体的校验函数；`_status_transition_problem()`（L1003-1021）只对 `requirement` 硬编码状态机。**新增第 5 个实体要改协议层 3+ 处**，违反开闭原则。

### P4 — 实体 schema 硬编码在协议层

`_PATCH_FIELDS`(L79-116) / `_FIELD_ALIASES`(L61) / `_STRING_FIELDS`(L118-137) / `_LIST_FIELDS`(L139-148) / `_REQUIREMENT_STATUS_TRANSITIONS`(L152) 本应属于各实体自身，却集中写在通用 `writes.py`；`feedback.py`/`proposals.py`/`defects.py` 里其实已有各自的 `VALID_STATUSES` 等常量，**同一概念两处定义**，存在漂移风险。

### P5 — 每次写入都全量读 journal（无缓存）

`_find_idempotent` → `_read_journal`（L806-837）在**每一次写操作**都读取 `writes.jsonl` + 最近 2 个归档分片、各取最后 `IDEMPOTENCY_WINDOW=500` 行并解析。写入频率越高，I/O 与解析开销线性叠加；幂等校验本可用 mtime+size 命中的进程内缓存短路。

### P6 — TS 层注册表与渲染器混居（次要）

`tools.ts`（223 行）把「端点→`dsh_dev_*` 描述符」(L9-75)、`AGENT_EXCLUDED`(L77)、以及一整组结果渲染器 `writeText/failureText/validationText/previewText/...`(L84-196) 放在同一文件。当前规模可接受，但渲染器是纯格式化逻辑，宜与注册表分离，便于单测与复用。

### 现状依赖图

```
                    ┌──────────────────────────────────────┐
   cli.py ─────────►│            writes.py (1551)           │◄──── feedback / proposals / defects
   (subprocess)     │  锁│规范│CAS│冻结│journal│幂等│校验│需求 │      (import write_ledger/write_lock)
                    └───┬───────────────┬──────────────────┘
                        │ lazy import   │ import
                        ▼               ▼
        requirements/feedback/proposals/defects      io.py ──► atomic_write_text / dump_yaml / WriteError
                        │
                        ▼
                   catalog.py / load_data
```

---

## 2. 优化目标、非目标与硬约束

### 2.1 目标

1. **单一职责**：把 `writes.py` 拆成职责内聚的模块，单模块 ≤ 420 行（与 `AGENTS.md` §六「单份模块规格 ≤ 820 行」同量级，取更严值促内聚）。
2. **单向依赖**：协议层依赖图变为 DAG，消除 `writes ↔ 实体模块` 循环。
3. **开闭**：新增第 5 个实体 = 新增一个自注册适配模块，**对协议层零改动**。
4. **性能**：journal 幂等读取加进程内缓存，命中时不触碰磁盘。
5. **零回归**：对外 API、行为、数据真相源全部不变；现有 757 用例全绿。

### 2.2 非目标（明确不做）

- 不改数据治理语义：原子写 / CAS / 幂等 / journal / YAML 保真 / 冻结规则 / 状态机的**行为**一律不变，只搬位置。
- 不改真相源：L0 文本台账（YAML/JSONL）仍是唯一真相源，不引入 DB/缓存作为真相。
- 不改 CLI / TS↔Python 桥接调用方式。
- 不新增 Python 第三方依赖（仅 stdlib + 既有 PyYAML）。
- 不顺带修 §0.2 的在制 bug（只原样搬迁），不扩测试策略、不碰前端资产。

### 2.3 硬约束

| 约束 | 来源 |
|---|---|
| `code/` 独立 pnpm workspace，验证在 `code/` 内 `pnpm verify` | `AGENTS.md` §三.3 |
| `from workbench import writes` 导入路径与 `writes.*` 调用面不变 | 现状契约 §0.3 |
| 测试对 `writes` 模块级 `monkeypatch` 必须继续生效 | `test_write_hardening.py` / `test_write_protocol.py` |
| 临时产物写 `tmp/<task-id>/`，机检 `node tools/check-docs.mjs` 不过不得提交 | `AGENTS.md` §三.4 / §六.4 |
| 一次性计划归档到 `code/docs/archive/plans/`，`code/docs` 顶层不放日期型计划文档 | `AGENTS.md` §六.1-2 |

---

## 3. 目标结构

### 3.1 模块清单与职责

全部落在 `code/packages/dev-workbench/runtime/workbench/`（沿用现有包，不新建顶层包）：

| 模块 | 预计行数 | 职责 | 从 `writes.py` 迁入 |
|---|---|---|---|
| `io.py`（不动） | 167 | `WriteError` / `FidelityDumper` / `dump_yaml` / `atomic_write_text` / `load_data` / `utc_now` | 叶子，保持 |
| `lock.py` | ~90 | 文件锁：`_LOCK_STATE` / `_acquire` / `_release` / `write_lock` / `LOCK_*` 常量 | L158,L178,L202,L217 |
| `journal.py` | ~150 | journal 路径/读/写/轮转/归档/幂等查找 + **读缓存**；`JOURNAL_*` 常量 | L164,L806-913 |
| `entity_registry.py` | ~110 | `EntitySpec` Protocol + `register()` / `get_entity()` / `_REGISTRY` | 替代 `_spec`(L495) |
| `patch_ops.py` | ~230 | 纯 patch 算子：normalize / check_shape / apply / frozen / transition / diff / cas | L463-492,L531-708,L1003-1021,L1274-1313 |
| `write_protocol.py` | ~360 | 写入主管线：`write_ledger` / `_patch_row` / `patch_entity` / `preview_patch` / `validate_entity` / `create_requirement` / `update_requirement` / `normalize_ledger` / 校验分派 / `canonical_module_value` | L295-460,L714-800,L919-997,L1032-1271,L1316-1537 |
| `writes.py` | **≤ 50** | **Facade**：`from .write_protocol import *` 式再导出 + 兼容常量 | 仅门面 |
| `entities/` 下 4 适配（或就地扩展） | 各 +40~80 | 各实体实现 `EntitySpec` 并**导入时自注册** | 从 `_PATCH_FIELDS`/`_validate_row`/`_spec` 下沉 |
| `write-renderers.ts`（可选 Phase E） | ~120 | 从 `tools.ts` 拆出的结果渲染器 | tools.ts L84-196 |

> 实体适配优先**就地扩展** `requirements.py`/`feedback.py`/`proposals.py`/`defects.py`（各加一段 `EntitySpec` 实现 + `register(...)`），避免新建目录带来的导入路径变动；`case_reviews.py` 不涉及协议，保持不变。

### 3.2 目标依赖图（单向 DAG）

```
cli.py ──► writes.py (facade) ──► write_protocol.py ──► patch_ops.py ──► entity_registry.py
                                        │                    │                    ▲
                                        │                    └──► lock.py        │ register(自注册)
                                        ├──► journal.py ──► lock.py, io.py      │
                                        ├──► lock.py                             │
                                        └──► io.py (leaf)                        │
                                                                                │
requirements.py / feedback.py / proposals.py / defects.py ─────────────────────┘
        │ (import write_ledger/write_lock 改为从 write_protocol / lock 导入，或经 facade)
        └──► io.py, catalog.py
```

关键点：**实体模块不再被 `writes.py` 反向导入**——协议层只认 `entity_registry.py` 里的 `EntitySpec`，实体模块单向「向上注册」。`io.py` 保持叶子。

### 3.3 目录落位

- 源码：`code/packages/dev-workbench/runtime/workbench/*.py`（现状，不改）。
- 本方案文档：当前置于 `tmp/datagov-refactor/`（任务临时区，符合 `AGENTS.md` §三.4）；**若被采纳为正式工程文档**，按 §六.2 归档到 `code/docs/archive/plans/` 并在 `code/docs/archive/README.md` 记一行结论（哪次提交吸收了它），`code/docs` 顶层不留日期型计划文档。

---

## 4. 详细设计

### 4.1 `EntitySpec` 协议与注册中心

`entity_registry.py` 定义**数据 + 行为**契约，替代 `_spec()` 的字符串分派：

```python
from typing import Protocol, runtime_checkable

@runtime_checkable
class EntitySpec(Protocol):
    entity_name: str          # "requirement" | "feedback" | "proposal" | "defect"
    yaml_key: str             # "requirements" | "feedback" | "proposals" | "defects"
    id_field: str             # "requirement_id" | "feedback_id" | ...

    def ledger_path(self, project: Path) -> Path: ...
    def patch_fields(self) -> frozenset[str]: ...        # 可写字段白名单
    def field_aliases(self) -> dict[str, str]: ...      # camelCase → snake_case
    def string_fields(self) -> frozenset[str]: ...
    def list_fields(self) -> frozenset[str]: ...
    def validate_row(self, row: dict, *, project: Path) -> None: ...   # 抛 WriteError
    def status_transition_problem(self, old: str, new: str) -> str | None: ...
    def frozen_violation(self, row: dict, changes: dict) -> str | None: ...
    def apply_changes(self, row: dict, changes: dict) -> dict: ...

_REGISTRY: dict[str, EntitySpec] = {}

def register(spec: EntitySpec) -> None:
    """实体模块导入时自注册；重名视为编程错误。"""
    if spec.entity_name in _REGISTRY:
        raise RuntimeError(f"duplicate entity: {spec.entity_name}")
    _REGISTRY[spec.entity_name] = spec

def get_entity(name: str) -> EntitySpec:
    try:
        return _REGISTRY[name]
    except KeyError:
        raise WriteError("VALIDATION", f"未知实体：{name}") from None
```

- `_ENTITY_BY_KEY`（yaml_key→entity_name）由注册中心从各 spec 自动推导，不再硬编码。
- `patch_ops.py` 与 `write_protocol.py` 只 `get_entity(entity)`，不再 `if entity == ...`。
- 「新增第 5 个实体 = 0 处协议改动」由 `register()` 保证。

### 4.2 四个实体适配

每个实体模块在文件末尾追加一段实现并 `register(...)`，把散落的东西归位：

| 下沉内容 | 原位置 |
|---|---|
| `patch_fields` / `field_aliases` / `string_fields` / `list_fields` | `_PATCH_FIELDS` / `_FIELD_ALIASES` / `_STRING_FIELDS` / `_LIST_FIELDS` (L61-148) |
| `validate_row` | `_validate_row` 各分支内联导入 (L714-794) |
| `status_transition_problem` | `_REQUIREMENT_STATUS_TRANSITIONS`(L152) + `_status_transition_problem`(L1003) + proposals 的 `_PROPOSAL_TRANSITIONS` |
| `frozen_violation` | `_frozen_violation`(L647-679) |
| `apply_changes` / `_merge_acceptance_criteria` | `_apply_changes`(L682) / `_merge_acceptance_criteria`(L597-644) |
| `ledger_path` | `requirements_ledger_path` / `feedback_ledger_path` / `proposals_ledger_path` / `defect_ledger_path`（各模块已有） |

> 收益：P4 的「同一概念两处定义」消失——状态机、白名单、校验规则各回各家；`_spec()` 的 lazy import 分支被注册取代，P2 循环被切断。

### 4.3 写入管线职责切分

`write_protocol.py` 只编排，不含实体细节：

```
patch_entity(project, entity, entity_id, changes, *, expected_revision, force, idempotency_key, actor, tool)
  └─ with write_lock(project):                         # lock.py
       ├─ entry = journal.find_idempotent(...)         # journal.py，命中直接 replay
       ├─ rows = load_ledger(spec.ledger_path(project))# io.load_data（携带 §0.2 的 corrupt-ledger 包装）
       ├─ row = match_row(rows, spec.id_field, entity_id)
       ├─ changes = normalize(changes, spec)           # patch_ops
       ├─ check_shape(changes, spec)                   # patch_ops
       ├─ cas_problem = check_cas(row, expected_revision, force)   # patch_ops
       ├─ frozen = spec.frozen_violation(row, changes)
       ├─ trans  = spec.status_transition_problem(old, new)
       ├─ next_row = spec.apply_changes(row, changes); bump revision
       ├─ spec.validate_row(next_row, project=project)
       ├─ append_change(...)  # requirement 变更记录
       └─ write_ledger(project, spec, rows, ...)       # 原子写 + 校验回读 + journal 追加
```

`write_ledger` 保持现有语义（`text_before` → `dump_yaml` → `atomic_write_text` → `_verify_written` → 失败 `_restore` → `_append_journal` → payload），§0.2 的 module 规范化也原样保留。

### 4.4 journal 读缓存（P5）

`journal.py` 增加 `threading.local` 缓存，键为 `(project, mtime_ns, size)`：

```
_cache = threading.local()   # project, mtime_ns, size, entries

def _read_journal(project):
    p = journal_path(project); st = p.stat()
    c = getattr(_cache, "v", None)
    if c and c.project == project and c.mtime_ns == st.st_mtime_ns and c.size == st.st_size:
        return c.entries                       # 命中：不读盘、不解析
    entries = _parse(main + 2 archives, last 500)   # 现有逻辑，原样保留
    _cache.v = Cache(project, st.st_mtime_ns, st.size, entries)
    return entries

def _append_journal(project, entry):
    ... 写入 ...
    _cache.v = None                          # 写后失效（同线程立即可见）
```

- 命中判据 `mtime_ns + size`，跨进程外部写入也能被外部 `stat` 变化发现（跨进程写由 `write_lock` 串行化）。
- `threading.local` 与现有 `_LOCK_STATE` 一致，无共享状态竞争。
- 追加验收用例：`test_journal_cache_hit_avoids_reread`（monkeypatch 解析函数计数，连续两次 `_read_journal` 第二次不触发解析；`_append_journal` 后缓存失效）。

### 4.5 monkeypatch 兼容（最易踩坑，必须显式设计）

测试对 **facade 模块**打桩：`monkeypatch.setattr(writes, "JOURNAL_MAX_BYTES"|"JOURNAL_KEEP_LINES"|"dump_yaml", ...)`。若把常量/函数搬到 `journal.py` / `io.py` 后让实现模块用**自己的模块全局**，`writes` 上的桩将失效、用例红。

**兼容方案**（在代码里注明为刻意保留的兼容 shim）：

1. `writes.py` facade 继续**把这些名字作为权威副本导出**：`JOURNAL_MAX_BYTES` / `JOURNAL_KEEP_LINES` / `dump_yaml` / `_read_journal` / `journal_path` / `WriteError` / `JOURNAL_KEEP_LINES`（re-export）。
2. 实现模块在**调用时**（函数体内、非导入时）按 facade 读取被桩的名字，避免导入期循环：
   ```python
   # journal.py / write_protocol.py 内
   def _facade():
       import sys
       return sys.modules["workbench.writes"]     # 全部模块加载完毕后才调用，无循环
   # 用 _facade().JOURNAL_MAX_BYTES / _facade().dump_yaml(...)
   ```
3. 或者更稳：把「被桩的常量」集中在 `writes.py`，实现模块通过 `_facade()` 读取；`dump_yaml` 的桩（写坏 YAML 触发 `_restore`）同理必须经 facade 解析，否则回退验证测不到。

> 这是「`from workbench import writes` 契约 + 测试桩」倒逼的设计约束，不是理想态但**必须保留**；在方案评审里单列，避免后续被「顺手清理」而破坏回归。

### 4.6 对外 API 与 facade

`writes.py` 收敛为 ≤50 行的再导出门面：

```python
"""写入协议门面：保持 `from workbench import writes` 的历史契约。"""
from .io import WriteError, dump_yaml, load_data, atomic_write_text, utc_now   # 兼容再导出
from .lock import write_lock, LOCK_TIMEOUT_SECONDS, LOCK_POLL_SECONDS
from .journal import (journal_path, journal_archive_path, _read_journal,
                      _append_journal, JOURNAL_MAX_BYTES, JOURNAL_KEEP_LINES, ...)
from .entity_registry import register, get_entity, EntitySpec
from .write_protocol import (
    write_ledger, patch_entity, preview_patch, validate_entity,
    normalize_ledger, create_requirement, update_requirement, ...)
# 触发 4 个实体自注册（顺序无关，只依赖 import 完成）
from . import requirements, feedback, proposals, defects  # noqa: F401
__all__ = [...]
```

- `cli.py` 完全不用改；`proposals/defects/feedback.py` 的 `from .writes import write_ledger, write_lock` 仍可用（facade 再导出），也可渐进改为直连 `write_protocol`/`lock` 以彻底消除「实体→facade」这条回边（推荐在 Phase D 收尾做）。
- `import workbench.writes` 后 4 个实体已注册，`get_entity()` 不会再有 lazy import 失败。

### 4.7 TS 层（可选 Phase E）

`tools.ts` L84-196 的 `writeText/failureText/validationText/previewText/...` 及 `renderers`/`renderToolResult` 抽到 `write-renderers.ts`，`tools.ts` 仅保留描述符注册表(L9-75)、`AGENT_EXCLUDED`(L77)、`registerTools`(L198-222)。纯搬迁、零行为变化；`tools.ts` 从 223 行降到约 100 行。配合 `pnpm verify` 的 vitest 回归。

---

## 5. 迁移步骤（Phase A–E，每阶段可独立验证/回滚）

> 执行前置：`git status` 确认 §0.2 在制改动已单独留存/提交；从**当前工作树** `writes.py`（1551 行，含在制修复）搬迁；每阶段结束跑写入子集（58 用例 / ~20s）。

| Phase | 改动 | 验证 | 回滚点 |
|---|---|---|---|
| **A 抽叶子** | 新建 `lock.py`（`write_lock` 等）、`journal.py`（含读缓存 + monkeypatch 兼容）；`writes.py` 改为从二者再导出，其余函数体暂留 | 写入子集全绿；`monkeypatch.setattr(writes, "JOURNAL_MAX_BYTES"/"JOURNAL_KEEP_LINES")` 用例仍通过；新增缓存命中用例 | 单文件 revert，facade 回退到内联 |
| **B 立注册中心** | 新建 `entity_registry.py`（`EntitySpec`/`register`/`get_entity`）；4 个实体模块各加 `EntitySpec` 实现 + 末尾 `register(...)`；`_spec()` 改为 `get_entity()` | 子集全绿；`import workbench.writes` 无 lazy import 报错；确认循环依赖消失（静态扫描导入图） | 保留 `_spec` 旧分支作 fallback 开关 |
| **C 拆算子** | 新建 `patch_ops.py`，迁入 normalize/check_shape/apply/frozen/transition/diff/cas；下沉 schema 到各实体 spec | 子集全绿；`_validate_row` 各实体分支改走 `spec.validate_row` | 算子逐函数搬迁，可分批 |
| **D 收主管线** | 新建 `write_protocol.py`，迁入 `write_ledger`/`_patch_row`/`patch_entity`/`preview_patch`/`validate_entity`/`create_requirement`/`update_requirement`/`normalize_ledger`/`canonical_module_value`；`writes.py` 压到 ≤50 行门面；实体模块写依赖从 `writes` 直连 `write_protocol`/`lock`，彻底断环 | 子集全绿 + **全量** `python -m pytest tests/python -q`（757 passed 基线）+ `pnpm verify` | facade 保留再导出，可整体 revert |
| **E（可选）** | 拆 `write-renderers.ts` | `pnpm verify` 的 vitest 段 | 单文件 revert |

**每阶段硬门禁**：
1. `writes.*` 签名不变、`cli.py` 零改动。
2. 原子写 / CAS / 幂等 / journal / YAML 保真 / 冻结规则行为不变（用现有 `test_write_protocol.py` / `test_write_hardening.py` / `test_write_status.py` / `test_write_batch7.py` 锁定）。
3. §0.2 两条在制修复的用例必须继续绿。
4. 行预算：`writes.py` ≤ 50、单模块 ≤ 420、`code/docs` 机检 `node tools/check-docs.mjs` 通过。

---

## 6. 风险与回滚

| 风险 | 等级 | 缓解 |
|---|---|---|
| 搬迁时漏带 §0.2 在制 bug 修复 | **高** | 以工作树 `writes.py`（1551 行）为唯一搬迁源，而非 `HEAD`；`writes.py.orig` 对照；两条对应用例常驻子集 |
| monkeypatch-on-facade 失效 | **高** | §4.5 的 call-time `_facade()` 兼容 shim，A 阶段先验证 |
| 循环导入 / 注册顺序导致 `get_entity` 空 | 中 | facade 末尾显式 `from . import requirements, feedback, proposals, defects` 触发自注册；`get_entity` 未命中给清晰 `WriteError` |
| journal 缓存跨进程脏读 | 中 | `mtime_ns+size` 命中判据 + `write_lock` 串行化跨进程写；追加后主动失效 |
| 行为漂移（CAS/幂等/保真） | 中 | 纯位置搬迁、不改判断条件；现有 58+ 用例作特征锁；收尾全量 757 基线 |
| 与在制工作树并发冲突 | 中 | 本方案阶段不在 `dsh-workbench-datagov` 落地；执行前先与在制改动负责人对齐提交/暂存 |
| `code/docs` 预算 / 机检 | 低 | 文档归档到 `archive/plans/`，顶层不放日期型计划；跑 `check-docs.mjs` |

**回滚总策略**：facade 始终保留再导出，`write_protocol.py` 与旧 `writes.py` 可在一次提交内互换；每阶段独立提交、独立 revert，不跨阶段耦合。

---

## 7. 验收标准

1. `writes.py` ≤ 50 行且仅含门面再导出；任一新模块 ≤ 420 行。
2. `import workbench.writes` 成功，无函数体内 lazy import 残留；静态导入图无环。
3. **新增第 5 个实体 = 新增一个自注册模块 + 0 处协议层改动**（写一个最小 `EntitySpec` 桩验证）。
4. `cli.py` 零改动；`writes.*` 全部历史签名与 §0.3 调用面不变。
5. 全量 `python -m pytest tests/python -q` ≥ 757 passed / 1 skipped；`pnpm verify` 全绿。
6. journal 缓存命中用例存在且通过（`test_journal_cache_hit_avoids_reread`）。
7. §0.2 两条在制修复用例继续通过；`monkeypatch` 兼容用例继续通过。
8. `node tools/check-docs.mjs` 通过；文档归档位置合规（§3.3）。

---

## 8. 附：本方案与数据治理设计文档的关系

`code/docs/data-model.md` 定义了 5 层模型与 P0-P5 迁移阶段（P0 = 原子写 + CAS + 幂等 + 自检 + YAML 保真 + 需求写工具）。本方案**不改变**其中任何一层、任何写入通道语义，只重构 P0 已落地代码的**模块结构**；其「零新依赖、文本真相源、确定性重建」等约束在 §2.3 全量继承。结构优化完成后，`data-model.md` 的 P1+ 阶段（新增写工具、L2 sqlite 派生层）将获得「新增一个实体/写入通道只需一个适配模块」的扩展性基础。

---

> **状态**：**已按本方案执行完毕**（2026-11-08，见 §9）。`feat/datagov-p0` 工作树里 §0.2 的在制改动原样保留、未被覆盖；改动尚未提交（本仓库规则禁止 Agent 自动 commit/push）。
> **下一步**：审阅 `git status` / `git diff` 后由人工提交；如需回滚，§6 的逐阶段边界仍然有效。

---

## 9. 执行结果（2026-11-08）

### 9.1 模块拆分与体量

`code/packages/dev-workbench/runtime/workbench/` 下，写入协议相关模块从 1 个 1660 行文件拆成 10 个模块：

| 模块 | 行数 | 职责 |
| --- | ---: | --- |
| `writes.py` | 96 | 唯一门面，只做再导出（`from workbench import writes` 契约不变） |
| `write_protocol.py` | 388 | 写入主管线：`write_ledger` / `_patch_row` / 幂等 / journal 编排 |
| `write_tools.py` | 299 | 业务级写入口：`create_requirement` / `create_module` / `update_requirement` |
| `entity_registry.py` | 241 | `EntitySpec` 契约、注册表、共享行校验辅助 |
| `patch_ops.py` | 217 | 纯 patch 算子：形状/冻结/状态机/diff/CAS（无 I/O） |
| `journal.py` | 200 | journal 追加、轮转、幂等查找、读缓存 |
| `patch_api.py` | 176 | `patch_entity` / `preview_patch` / `validate_entity` |
| `ledger_io.py` | 132 | YAML 落盘、回读校验、行定位、模块名收敛 |
| `ledger_normalize.py` | 115 | 台账归一化与文本统计 |
| `lock.py` | 97 | 项目级写锁（进程内重入 + 跨进程文件锁） |

依赖已改为单向：`io` → `lock` / `journal` / `ledger_io` → `entity_registry` / `patch_ops` → `write_protocol` → `write_tools` / `patch_api` → `writes` 门面。原先 `writes ↔ feedback/proposals/defects` 的循环导入消失（三个实体模块现在只依赖 `entity_registry`，不再 import `writes`）。

TS 侧（Phase E）：`src/host/write-renderers.ts` 新增 126 行，承接错误码话术与 `renderToolResult`；`src/host/tools.ts` 235 → 113 行，只留端点描述符、排除名单与 `registerTools`，并 `export { renderToolResult }` 保持 `tests/host/write-tools.test.ts` 的既有导入路径不变。

### 9.2 验收标准对照

| # | 标准 | 结果 |
| --- | --- | --- |
| 1 | `writes.py` ≤ 50 行 | **未达标**：96 行（再导出清单 + 模块说明占满，压到 50 需牺牲可读性或改契约，故保留） |
| 2 | 单模块 ≤ 420 行 | ✅ 拆分族全部达标（最大 `write_protocol.py` 388）；`catalog.py`(766)/`requirements.py`(496)/`pretest.py`(399) 等**非本次范围**的历史模块未动 |
| 3 | `import workbench.writes` 无惰性导入报错 | ✅ 通过 |
| 4 | 新增第 5 个实体无需改协议层 | ✅ 新用例 `test_entity_registry_accepts_new_spec_without_protocol_changes`：只实现 `EntitySpec` + 注册，`patch_ops._check_patch_shape` 直接用其字段表 |
| 5 | 既有测试全绿 | ✅ 写入子集 65 passed；全量 `tests/python` **766 passed, 1 skipped** |
| 6 | journal 缓存命中用例 | ✅ 新用例 `test_journal_read_cache_hits_and_invalidates_on_append`（命中时零次 `json.loads`，追加后失效重解析） |
| 7 | §0.2 在制修复 + monkeypatch 兼容用例继续通过 | ✅ `test_create_requirement_canonicalizes_module_display_name`、`test_corrupt_ledger_raises_structured_validation_error`，以及 `JOURNAL_MAX_BYTES`/`JOURNAL_KEEP_LINES`/`dump_yaml` 三处打桩全部通过（门面回读 shim 保留） |
| 8 | `node tools/check-docs.mjs`（并入 `pnpm verify`） | ✅ 通过：`code/docs` 6 文件 2265 行、`workspace/docs` 34 文件 5386 行，0 errors 0 warnings |

### 9.3 与方案的偏差

1. **门面 96 行而非 ≤50**：再导出清单本身 90 行左右，压缩会牺牲可读性；功能上仍满足「门面不含实现」。
2. **Phase E 已补做（原标注为可选）**：`tools.ts` 渲染器拆到 `write-renderers.ts` 后重跑 `pnpm verify` 全绿（80 文件 752 项）。
3. **各阶段之间没有单独提交**：仓库规则禁止 Agent 自动 commit/push，全部改动留在工作树，由人工审阅后提交。

### 9.4 执行脚本与备份

均在 `F:\AgentWork\dsh-base\project\dsh-workbench-datagov\tmp\datagov-refactor\`：

- `split_phase_a.py` / `split_phase_c.py` / `split_phase_d.py` / `phase_b_patch.py` / `split_write_tools.py` / `split_ledger_io.py` / `split_ledger_normalize.py` / `split_patch_api.py` / `split_tools_renderers.py` / `check_unused_imports.py`
- `writes.py.orig`（重构前 1551 行）、`writes.py.baseline1660`（重构前 1660 行，含在制 `create_module`）
