from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class RunSpec:
    run_id: str
    project: str
    suite: str
    env: str
    level: str
    report: str
    project_dir: Path
    test_entry: Path
    output_root: Path
    output_dir: Path
    core_dir: Path
    keyword: str | None = None
    selected_case_ids: tuple[str, ...] = ()
    selected_nodeids: tuple[str, ...] = ()
    failed_case_ids: tuple[str, ...] = ()
    failed_nodeids: tuple[str, ...] = ()
    manifest_path: Path | None = None
    attempt: int = 1
    plan_id: str | None = None
    env_revision: str = ""
    environment_override: dict | None = None

    def __post_init__(self) -> None:
        if self.suite not in {"api", "workflow", "ui", "perf", "all"}:
            raise ValueError(f"无效 suite: {self.suite}")
        if self.level not in {"P0", "P1", "P2", "all"}:
            raise ValueError(f"无效 level: {self.level}")
        if self.report not in {"json", "allure", "html"}:
            raise ValueError(f"无效 report: {self.report}")
