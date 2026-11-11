"""写协议门面（facade）：对外契约仍是 ``from workbench import writes``。

实现已按职责拆分为：

- :mod:`workbench.lock` —— 项目级写锁
- :mod:`workbench.journal` —— journal 追加 / 轮转 / 幂等查找
- :mod:`workbench.entity_registry` —— 实体契约与自注册
- :mod:`workbench.patch_ops` —— 纯 patch 算子（校验、冻结、状态机、diff、CAS）
- :mod:`workbench.write_protocol` —— 写入主管线与写工具

本模块只做再导出，不承载实现；``cli.py``、各实体台账模块与既有测试都通过它访问。
"""
from __future__ import annotations

from .entity_registry import (  # noqa: F401
    EntitySpec,
    entity_for_key,
    get_entity,
    register,
    registered_entities,
)
from .io import (  # noqa: F401
    WriteError,
    atomic_write_text,
    dump_yaml,
    load_data,
    utc_now,
)
from .journal import (  # noqa: F401
    IDEMPOTENCY_WINDOW,
    JOURNAL_FILE_NAME,
    JOURNAL_KEEP_LINES,
    JOURNAL_MAX_BYTES,
    _append_journal,
    _find_idempotent,
    _read_journal,
    _rotate_journal,
    journal_archive_path,
    journal_path,
)
from .lock import (  # noqa: F401
    LOCK_FILE_NAME,
    LOCK_POLL_SECONDS,
    LOCK_TIMEOUT_SECONDS,
    _LOCK_STATE,
    _project_for,
    write_lock,
)
from .patch_ops import (  # noqa: F401
    _FIELD_ALIASES,
    _SYSTEM_FIELDS,
    _apply_changes,
    _check_cas,
    _check_patch_shape,
    _diff_rows,
    _frozen_violation,
    _jsonable,
    _normalize_ac_entries,
    _normalize_changes,
    _status_transition_problem,
)
from .ledger_io import (  # noqa: F401
    _dump_yaml,
    _expected_revision,
    _load_ledger,
    _match_row,
    _restore,
    _revision,
    _rows,
    _sha256,
    _verify_written,
    canonical_module_value,
)
from .ledger_normalize import (  # noqa: F401
    _comment_lines,
    ledger_line_stats,
    normalization_warnings,
    normalize_file,
    normalize_ledger,
)
from .write_protocol import (  # noqa: F401
    WRITE_OPERATIONS,
    _MODULE_STATUSES,
    _ledger_data_for_entity,
    write_ledger,
)
from . import requirement_versions  # noqa: F401
from .patch_api import (  # noqa: F401
    patch_entity,
    preview_patch,
    validate_entity,
)
from .write_tools import (  # noqa: F401
    _ledger_with_defaults,
    create_module,
    create_requirement,
    update_requirement,
)

# 方案 §4.6：门面导入完成后 4 个实体已自注册，get_entity() 不再依赖惰性导入。
# 放在所有再导出之后；实体模块已直连 write_protocol / lock（Phase D 断环），
# 不再 import 本门面，因此这条 import 不会形成回边。
from . import defects, feedback, proposals, requirements  # noqa: F401

# 对外契约显式化：覆盖门面全部历史再导出名字（含测试打桩用的下划线名字）。
__all__ = [
    name
    for name in globals()
    if not name.startswith("__")
    and name not in {"annotations", "defects", "feedback", "proposals", "requirements"}
]
