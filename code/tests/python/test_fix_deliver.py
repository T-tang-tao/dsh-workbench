"""交付域修复回归：令牌绑定、revision 口径、手动分析失败与本地化文案。"""
from __future__ import annotations

import io
import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"


def dump(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(yaml.safe_dump(value), encoding="utf-8")


@pytest.fixture
def project(tmp_path):
    root = tmp_path / "external project"
    root.mkdir()
    manifest = {"schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
                "assets": {"requirements": "docs/requirements.yaml", "cases": "testcases", "defects": "test_data/defects.yaml"}}
    dump(root / "TEST_PROJECT.yaml", manifest)
    dump(root / "docs/requirements.yaml", {
        "modules": [{"module_id": "auth", "name": "Auth"}],
        "requirements": [{"requirement_id": "DEMO-AUTH-001", "title": "Login", "module_id": "auth",
                          "status": "active", "acceptance_criteria": []}],
    })
    dump(root / "testcases/auth/data/login.yaml", {"cases": [{
        "case_id": "demo_auth_login_01", "title": "Login", "module": "auth", "type": "api", "priority": "P0",
        "steps": [], "requirement_ids": ["DEMO-AUTH-001"],
    }]})
    dump(root / "test_data/defects.yaml", {"defects": []})
    return SimpleNamespace(project_dir=root, project_id="demo", manifest=manifest, output_dir=root / "reports")


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace root"
    project = root / "project/demo"
    project.mkdir(parents=True)
    dump(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    dump(project / "TEST_PROJECT.yaml", {"schema_version": 2, "project": {"id": "demo", "name": "Demo", "prefix": "DEMO"},
                                         "assets": {"requirements": "docs/requirements.yaml", "cases": "testcases"}})
    dump(project / "docs/requirements.yaml", {"modules": [], "requirements": []})
    (project / "testcases").mkdir()
    return root, project


def configure(project, url="https://git.example.test/team/current.git"):
    from dev_workbench.impact import configure_source
    return configure_source(project, {"source": {"url": url, "branch": "main", "scheduleEnabled": False,
                                                "scheduleTime": "09:00"}, "mappings": []})


def test_bound_credential_survives_resaving_an_unchanged_remote(project):
    """保存配置只回传仓库字段；地址没变时不能把已绑定的令牌引用擦掉。"""
    from dev_workbench.impact import bind_credential
    configure(project)
    reference = "dsh-dev-workbench/reference"
    bind_credential(project, reference)
    # 页面再次保存同一份仓库配置（不带 credentialId）。
    again = configure(project)
    assert again["source"]["credentialId"] == reference
    # 换成另一个远端仓库时引用必须立刻失效。
    moved = configure(project, "https://git.example.test/team/other.git")
    assert moved["source"]["credentialId"] == ""


def test_bind_credential_requires_a_saved_remote(project):
    from dev_workbench.impact import bind_credential
    with pytest.raises(ValueError, match="远端仓库配置"):
        bind_credential(project, "dsh-dev-workbench/reference")


def test_revision_ignores_host_scan_state(project, tmp_path, monkeypatch):
    """后台每日检查写的是宿主观测态，不能让页面手里的 revision 失效。"""
    from dev_workbench import impact
    monkeypatch.setenv("TSTWB_STATE_DIR", str(tmp_path / "state"))
    first = configure(project)
    scan = impact._scan_path(project)
    scan.parent.mkdir(parents=True, exist_ok=True)
    scan.write_text(json.dumps({"cursor": "a" * 40, "lastAttemptAt": "2026-10-31T00:00:00Z",
                                "lastSuccessAt": "", "lastError": "拉取远端仓库失败（git fetch 退出码 128）：请检查仓库地址、凭据与跟踪分支",
                                "warnings": []}), encoding="utf-8")
    after_scan = impact.impact_view(project)
    assert after_scan["revision"] == first["revision"]
    changed = configure(project, "https://git.example.test/team/other.git")
    assert changed["revision"] != first["revision"]


def test_validation_messages_are_localized(project):
    from dev_workbench.impact import configure_source
    with pytest.raises(ValueError, match="远端 Git URL"):
        configure_source(project, {"source": {"url": "", "branch": "main"}, "mappings": []})
    with pytest.raises(ValueError, match="跟踪分支"):
        configure_source(project, {"source": {"url": "https://git.example.test/team/current.git", "branch": "bad branch"}, "mappings": []})
    with pytest.raises(ValueError, match="影响映射"):
        configure_source(project, {"source": {"url": "https://git.example.test/team/current.git", "branch": "main"}, "mappings": "[]"})


def test_credential_write_binds_reference_into_the_impact_asset(workspace, monkeypatch):
    """令牌只进系统凭据库，但引用必须写回仓库配置，否则分析读不到 token。"""
    from dev_workbench import cli, credentials
    root, project = workspace
    remote = "https://git.example.test/team/current.git"
    (project / "test_data").mkdir(exist_ok=True)
    (project / "test_data/impact.json").write_text(json.dumps({"source": {"url": remote, "branch": "main"}}), encoding="utf-8")

    class Vault:
        def __init__(self):
            self.values = {}

        def write(self, key, value):
            self.values[key] = value

        def read(self, key):
            return self.values.get(key)

    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"remoteUrl": remote, "username": "engineer", "token": "secret-value"})))
    args = cli.parser().parse_args(["credential-set", "--workspace", str(root), "--project", "demo", "--input"])
    result, status = cli.dispatch(args, [])
    assert status == 0 and "secret-value" not in json.dumps(result)
    stored = json.loads((project / "test_data/impact.json").read_text(encoding="utf-8"))
    assert stored["source"]["credentialId"] == credentials.credential_id(root, "demo", remote)
    assert credentials.read_credential(root, "demo", remote) == {"username": "engineer", "token": "secret-value"}


def _analyze_args(root):
    from dev_workbench import cli
    return cli.parser().parse_args(["analyze-changes", "--workspace", str(root), "--project", "demo", "--input"])


def test_manual_analysis_failure_reaches_the_page(workspace, monkeypatch):
    """交互式点「手动分析」失败必须抛错，不能提示「已保存」。"""
    from dev_workbench import cli, impact
    root, project = workspace
    (project / "test_data").mkdir(exist_ok=True)
    (project / "test_data/impact.json").write_text(json.dumps({"source": {"url": "https://git.example.test/team/current.git", "branch": "main"}}), encoding="utf-8")
    view = {"source": {"url": "https://git.example.test/team/current.git"}, "lastError": "拉取远端仓库失败（git fetch 退出码 128）：请检查仓库地址、凭据与跟踪分支",
            "analyses": [], "plans": []}
    monkeypatch.setattr(impact, "analyze", lambda *args, **kwargs: dict(view))
    monkeypatch.setattr(sys, "stdin", io.StringIO("{}"))
    with pytest.raises(ValueError, match="影响分析未完成"):
        cli.dispatch(_analyze_args(root), [])


def test_scheduled_analysis_failure_still_returns_for_retry(workspace, monkeypatch):
    """宿主每日检查靠返回体里的 lastError 安排 5 分钟后的重试，不能被改成抛错。"""
    from dev_workbench import cli, impact
    root, project = workspace
    (project / "test_data").mkdir(exist_ok=True)
    (project / "test_data/impact.json").write_text(json.dumps({"source": {"url": "https://git.example.test/team/current.git", "branch": "main"}}), encoding="utf-8")
    view = {"source": {"url": "https://git.example.test/team/current.git"}, "lastError": "拉取远端仓库失败（git fetch 退出码 128）",
            "analyses": [], "plans": []}
    monkeypatch.setattr(impact, "analyze", lambda *args, **kwargs: dict(view))
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"delayed": True})))
    result, status = cli.dispatch(_analyze_args(root), [])
    assert status == 0 and result["lastError"]
