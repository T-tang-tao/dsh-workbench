"""实体注册中心：写协议里「每个实体不一样的地方」收敛到这里。

写入协议（:mod:`workbench.write_protocol`）与 patch 算子（:mod:`workbench.patch_ops`）
只依赖本模块的抽象；新增一种台账实体只需在自己的模块里继承 :class:`EntitySpec`、
实现 ``ledger_path`` 与 ``validate_row``，导入时 ``register(...)`` 即可，
协议与门面都不需要改。

本模块在导入期不导入任何实体模块；``ensure_loaded()`` 通过包内模块自动发现
按需导入实体模块触发自注册，因此新增实体只需落一个继承 :class:`EntitySpec`
并在导入时 ``register()`` 的模块，不会与各实体模块形成循环依赖。
"""
from __future__ import annotations

import importlib
import threading
from abc import ABC, abstractmethod
from pathlib import Path
from pkgutil import iter_modules
from typing import Any

from .io import WriteError

# 写入字段的通用类型约束：字符串字段不接受数组/对象，列表字段不接受标量。
# 实体可以覆写 ``string_fields`` / ``list_fields`` 追加自己的字段。
STRING_FIELDS = frozenset(
    {
        "title",
        "description",
        "severity",
        "status",
        "module",
        "module_id",
        "linked_requirement_id",
        "kind",
        "plan",
        "impact",
        "expected",
        "actual",
        "external_url",
        "source",
        "priority",
        "risk",
    }
)

LIST_FIELDS = frozenset(
    {
        "linked_requirement_ids",
        "linked_feedback_ids",
        "evidence",
        "requirement_ids",
        "case_ids",
        "regression_case_ids",
    }
)


def require_field(
    row: dict[str, Any],
    errors: list[dict[str, str]],
    field: str,
    message: str = "",
    *,
    provided: set[str] | None = None,
) -> None:
    """必填字段校验；``provided`` 非空时只校验调用方真的写进来的字段。"""

    if provided is not None and field not in provided:
        return
    if not str(row.get(field) or "").strip():
        errors.append({"field": field, "code": "required", "message": message})


def check_enum(
    row: dict[str, Any],
    errors: list[dict[str, str]],
    warnings: list[dict[str, str]],
    field: str,
    valid: Any,
    *,
    provided: set[str] | None = None,
    allow_empty: bool = False,
) -> None:
    """枚举字段校验；``allow_empty`` 时历史条目的空值只记 warning。"""

    if provided is not None and field not in provided:
        return
    value = str(row.get(field) or "")
    if value in valid:
        return
    if allow_empty and not value:
        # 老台账条目可能没有这个字段（例如 2025 年前的方案没有 kind），
        # 只提示不阻断，避免历史数据无法回写。
        warnings.append({"field": field, "code": "empty", "message": f"{field} 未填写"})
        return
    errors.append({"field": field, "code": "invalid_enum", "message": f"{field} 非法：{value!r}"})


class EntitySpec(ABC):
    """一种台账实体的写入契约。"""

    entity_name: str = ""
    yaml_key: str = ""
    id_field: str = ""
    patch_fields: frozenset[str] = frozenset()
    string_fields: frozenset[str] = STRING_FIELDS
    list_fields: frozenset[str] = LIST_FIELDS
    supports_acceptance_criteria: bool = False

    @abstractmethod
    def ledger_path(self, project: Path) -> Path:
        """台账文件路径。"""

    @abstractmethod
    def validate_row(
        self,
        row: dict[str, Any],
        project: Path,
        provided: set[str] | None = None,
    ) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
        """校验一行数据，返回 ``(errors, warnings)``。"""

    def status_transition_problem(
        self, target: dict[str, Any], changes: dict[str, Any]
    ) -> tuple[str, str] | None:
        """返回 ``(错误码, 消息)`` 或 ``None``；默认不限制状态迁移。"""

        return None

    def frozen_violation(
        self, target: dict[str, Any], changes: dict[str, Any], entity_id: str
    ) -> dict[str, str] | None:
        """返回冻结字段冲突或 ``None``；默认无冻结字段。"""

        return None

    def apply_changes(
        self,
        target: dict[str, Any],
        changes: dict[str, Any],
        *,
        entity_id: str,
        allow_new_acs: bool = True,
    ) -> None:
        """把已归一化的 changes 落到既有行上。"""

        for field, value in changes.items():
            if field == self.id_field:
                if str(value or "") != str(target.get(self.id_field) or ""):
                    raise WriteError(
                        "VALIDATION",
                        f"不允许通过 patch 修改 {self.id_field}",
                        {
                            "errors": [
                                {
                                    "field": self.id_field,
                                    "code": "immutable",
                                    "message": "实体 ID 不可修改",
                                }
                            ]
                        },
                    )
                continue
            self.assign(target, field, value, entity_id=entity_id, allow_new_acs=allow_new_acs)

    def assign(
        self,
        target: dict[str, Any],
        field: str,
        value: Any,
        *,
        entity_id: str,
        allow_new_acs: bool = True,
    ) -> None:
        """单个字段落盘；子类可覆写以处理复合字段（如验收标准）。"""

        target[field] = value.strip() if isinstance(value, str) else value


_REGISTRY: dict[str, EntitySpec] = {}
_LOADED = False
# 可重入锁：并发首调 ensure_loaded() 只有一个线程做发现，其余等它完成；
# 可重入是为了避免「导入中的实体模块恰好触发嵌套 ensure_loaded」自死锁。
_LOAD_LOCK = threading.RLock()
_LOADING = False


def register(spec: EntitySpec) -> EntitySpec:
    """注册实体实现；重复注册同名实体视为编程错误。"""

    name = str(getattr(spec, "entity_name", "") or "").strip().lower()
    if not name:
        raise RuntimeError("实体注册缺少 entity_name")
    existing = _REGISTRY.get(name)
    if existing is not None and existing is not spec:
        raise RuntimeError(f"实体重复注册：{name}")
    _REGISTRY[name] = spec
    return spec


def ensure_loaded() -> None:
    """按需导入包内实体模块以触发自注册（幂等、并发安全）。

    用包内模块自动发现替代硬编码的 4 个模块名：新增一种台账实体只需落一个
    继承 :class:`EntitySpec` 并在导入时 ``register()`` 的模块，协议与门面都
    不需要改。``_LOADED`` 只在全部模块导入成功后才置位，导入失败留给下一次
    重试；``_LOADING`` 让「发现过程中被导入模块又嵌套调用本函数」直接返回，
    由外层这次发现统一完成注册，不会重复扫描。
    """

    global _LOADED, _LOADING
    if _LOADED:
        return
    with _LOAD_LOCK:
        if _LOADED or _LOADING:
            return
        _LOADING = True
        try:
            import workbench as _package

            for module_info in iter_modules(_package.__path__):
                importlib.import_module(f"{_package.__name__}.{module_info.name}")
            _LOADED = True
        finally:
            _LOADING = False


def get_entity(entity: str) -> EntitySpec:
    """按实体名取实现；未知实体抛结构化的 VALIDATION 错误。"""

    ensure_loaded()
    name = str(entity or "").strip().lower()
    spec = _REGISTRY.get(name)
    if spec is None:
        raise WriteError(
            "VALIDATION",
            f"未知实体类型：{entity!r}",
            {
                "errors": [
                    {
                        "field": "entity",
                        "code": "invalid_enum",
                        "message": f"entity 必须是 {' / '.join(sorted(_REGISTRY))}",
                    }
                ]
            },
        )
    return spec


def entity_for_key(yaml_key: str) -> EntitySpec | None:
    """按台账 YAML 顶层键反查实体（``requirements`` → requirement）。"""

    ensure_loaded()
    key = str(yaml_key or "").strip()
    for spec in _REGISTRY.values():
        if spec.yaml_key == key:
            return spec
    return None


def registered_entities() -> tuple[EntitySpec, ...]:
    """已注册实体，按名称排序（供诊断与测试使用）。"""

    ensure_loaded()
    return tuple(_REGISTRY[name] for name in sorted(_REGISTRY))
