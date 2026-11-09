"""Build persistent, generic acceptance assets; optionally serve their local probe."""
from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import yaml

from ledger_fixture import write_requirements


def build_workspace(root: Path, base_url: str = "http://127.0.0.1:18764") -> Path:
    root = root.resolve()
    if (root / "DEV_WORKSPACE.yaml").exists():
        raise ValueError("Acceptance workspace already exists")
    project = root / "project/demo"
    (project / "testcases").mkdir(parents=True)
    (project / "test_data").mkdir()
    (project / "docs").mkdir()
    def write(path, value):
        path.write_text(yaml.safe_dump(value, sort_keys=False), encoding="utf-8")
    write(root / "DEV_WORKSPACE.yaml", {"schema_version": 2, "projects": {"demo": "project/demo"}})
    write(project / "TEST_PROJECT.yaml", {"schema_version": 2, "project": {"id": "demo", "name": "Local acceptance demo", "prefix": "DEMO"},
          "execution": {"test_entry": "testcases", "default_env": "mock", "default_suite": "api", "default_level": "all", "default_report": "json"},
          "output": {"directory": "reports"}, "source": {"remote": {"url": "https://example.invalid/read-only-demo.git"}},
          "assets": {"requirements": "docs/requirements.yaml", "cases": "testcases", "defects": "test_data/defects.yaml", "quality_gates": "test_data/quality-gates.yaml", "pretest": "test_data/pretest.yaml"}})
    for name in ("mock", "alternate"):
        write(project / f"test_data/env-{name}.yaml", {"http": {"base_url": base_url, "probe": {"path": "/health", "method": "GET", "expected_status": [200]}}, "label": name})
    write_requirements(project / "docs/requirements.yaml", {"requirements": []})
    write(project / "test_data/defects.yaml", {"defects": []})
    write(project / "test_data/quality-gates.yaml", {})
    write(project / "test_data/pretest.yaml", {})
    (project / "testcases/conftest.py").write_text("from core.conftest import *\n", encoding="utf-8")
    (project / "testcases/test_demo.py").write_text('''import os
from pathlib import Path
import subprocess
import sys
import time
import pytest

pytestmark = [pytest.mark.api, pytest.mark.P0]

def test_native_one():
    assert 1 + 1 == 2

def test_native_two():
    assert os.environ["TEST_ENV"] in {"mock", "alternate"}

@pytest.mark.parametrize("number", [1, 2], ids=["first", "second"])
def test_parameterized(number):
    assert number > 0

def test_environment(env):
    assert env["label"] == os.environ["TEST_ENV"]

def test_failure():
    assert not (Path(os.environ["TEST_PROJECT_DIR"]) / "fail.flag").exists()

@pytest.mark.P2
def test_long_child():
    if not (Path(os.environ["TEST_PROJECT_DIR"]) / "long.flag").exists():
        pytest.skip("Create long.flag to exercise cancellation")
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(180)"])
    (Path(os.environ["TEST_PROJECT_DIR"]) / "child.pid").write_text(str(child.pid))
    try:
        time.sleep(180)
    finally:
        child.terminate()
        child.wait(timeout=10)
''', encoding="utf-8")
    return root


class ProbeHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200 if self.path == "/health" else 404)
        self.end_headers()
        self.wfile.write(b'{"ok": true}')

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("build", "serve"))
    parser.add_argument("--root", type=Path)
    parser.add_argument("--port", type=int, default=18764)
    args = parser.parse_args()
    if args.operation == "build":
        if not args.root:
            parser.error("build requires --root")
        print(build_workspace(args.root, f"http://127.0.0.1:{args.port}"))
    else:
        ThreadingHTTPServer(("127.0.0.1", args.port), ProbeHandler).serve_forever()
