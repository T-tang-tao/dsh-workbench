"""一次只读请求内的 YAML/JSON 快照缓存：只省重复解析，不改变调用方看到的可变数据。"""
from __future__ import annotations

from pathlib import Path

import workbench.io as io


def test_read_snapshot_parses_each_file_once_and_returns_isolated_values(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "requirements.yaml"
    path.write_text("items:\n  - original\n", encoding="utf-8")
    real_parse_yaml = io._parse_yaml
    calls: list[str] = []

    def counting_parse_yaml(text: str):
        calls.append(text)
        return real_parse_yaml(text)

    monkeypatch.setattr(io, "_parse_yaml", counting_parse_yaml)

    with io.read_snapshot():
        first = io.load_data(path)
        first["items"].append("mutated by caller")
        second = io.load_data(path)

    assert len(calls) == 1
    assert second == {"items": ["original"]}


def test_read_snapshot_reparses_after_the_file_changes(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "ledger.yaml"
    path.write_text("items:\n  - before\n", encoding="utf-8")
    real_parse_yaml = io._parse_yaml
    parse_calls = 0

    def counting_parse_yaml(text: str):
        nonlocal parse_calls
        parse_calls += 1
        return real_parse_yaml(text)

    monkeypatch.setattr(io, "_parse_yaml", counting_parse_yaml)
    with io.read_snapshot():
        first = io.load_data(path)
        path.write_text("items:\n  - after\n  - longer\n", encoding="utf-8")
        second = io.load_data(path)

    assert first == {"items": ["before"]}
    assert second == {"items": ["after", "longer"]}
    assert parse_calls == 2
