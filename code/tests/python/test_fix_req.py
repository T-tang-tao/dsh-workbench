"""FB-035：新建项目还没有 feedback.yaml 时，「缺少治理文件」不应成为常驻告警。

新建项目只写需求台账与产品文档模板，反馈台账在用户第一次记录反馈时才创建；
catalog 若把它当成必需治理文件，问题反馈、需求列表等页面会长期挂着一条告警。
"""
from __future__ import annotations

from pathlib import Path

import yaml


def write_yaml(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def project_without_feedback(tmp_path: Path) -> Path:
    project = tmp_path / "proj"
    write_yaml(project / "docs/功能模块/requirements.yaml", {"requirements": [
        {"id": "REQ-1", "title": "登录", "description": "", "module": "auth", "status": "draft"},
    ]})
    return project


def mentions_feedback_path(messages) -> list[str]:
    return [message for message in messages if "feedback.yaml" in message]


def test_missing_feedback_ledger_is_not_a_warning(tmp_path: Path) -> None:
    from workbench.catalog import load_catalog

    catalog = load_catalog(project_without_feedback(tmp_path))
    assert catalog.feedback == []
    assert mentions_feedback_path(catalog.warnings) == []
    assert mentions_feedback_path(catalog.errors) == []


def test_feedback_ledger_is_still_read_when_present(tmp_path: Path) -> None:
    from workbench.catalog import load_catalog

    project = project_without_feedback(tmp_path)
    write_yaml(project / "docs/功能模块/feedback.yaml", {"feedback": [
        {"feedback_id": "FB-20261031-001", "title": "登录提示不清楚", "description": "密码错误时只显示内部堆栈", "module": "auth", "status": "open", "severity": "medium"},
    ]})
    catalog = load_catalog(project)
    assert [row["feedback_id"] for row in catalog.feedback] == ["FB-20261031-001"]
    assert mentions_feedback_path(catalog.warnings) == []


def test_missing_requirements_ledger_is_still_an_error(tmp_path: Path) -> None:
    from workbench.catalog import load_catalog

    project = tmp_path / "empty"
    (project / "docs/功能模块").mkdir(parents=True)
    catalog = load_catalog(project)
    assert any("缺少治理文件" in message and "requirements.yaml" in message for message in catalog.errors)
