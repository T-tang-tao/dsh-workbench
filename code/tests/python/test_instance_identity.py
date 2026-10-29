"""A canonical business case may expose several exact pytest execution items."""
import json
from pathlib import Path

from test_cli import assets, call


def add_parameterized_case(assets):
    (assets[1] / "testcases/test_instances.py").write_text('''import os
from pathlib import Path
import pytest

CASE = {"case_id": "demo_login_01", "title": "Login", "type": "api", "priority": "P0", "steps": []}
@pytest.mark.parametrize("case", [CASE], ids=["demo_login_01"])
@pytest.mark.parametrize("mode", ["a", "b"])
def test_instances(case, mode):
    assert mode != "b" or not (Path(os.environ["TEST_PROJECT_DIR"]) / "instance-fail.flag").exists()
''', encoding="utf-8")


def test_collect_and_run_parameterized_canonical_instances(assets):
    add_parameterized_case(assets)
    process, collection = call(assets, "collect", "--keyword", "test_instances")
    assert process.returncode == 0
    assert len(collection["items"]) == 2
    assert {item["caseId"] for item in collection["items"]} == {"demo_login_01"}
    assert len({item["digest"] for item in collection["items"]}) == 2
    expected = {item["nodeid"]: item["digest"] for item in collection["items"]}
    process, run = call(assets, "run", "--run-id", "canonical-instances", "--case", "demo_login_01")
    assert process.returncode == 0, process.stderr
    assert run["archiveComplete"] and run["effectivePass"]
    evidence = json.loads((Path(run["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert len(evidence["cases"]) == 2
    assert {item["case_id"] for item in evidence["cases"]} == {"demo_login_01"}
    assert {item["nodeid"]: item["instance_digest"] for item in evidence["cases"]} == expected


def test_rerun_failed_preserves_one_canonical_parameter_instance(assets):
    add_parameterized_case(assets)
    flag = assets[1] / "instance-fail.flag"
    flag.touch()
    process, initial = call(assets, "run", "--run-id", "instances-failed", "--case", "demo_login_01")
    assert process.returncode == 1, process.stderr
    evidence = json.loads((Path(initial["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    failed = [item for item in evidence["cases"] if item["status"] == "fail"]
    assert len(failed) == 1 and "[b-demo_login_01]" in failed[0]["nodeid"]
    flag.unlink()
    process, retry = call(assets, "run", "--run-id", "instance-retry", "--rerun-failed", initial["runId"])
    assert process.returncode == 0, process.stderr
    retried = json.loads((Path(retry["outputDir"]) / "result.json").read_text(encoding="utf-8"))["cases"]
    assert len(retried) == 1
    assert retried[0]["nodeid"] == failed[0]["nodeid"]
    assert retried[0]["instance_digest"] == failed[0]["instance_digest"]


def test_run_all_archives_every_instance_with_shared_case_id(assets):
    add_parameterized_case(assets)
    process, run = call(assets, "run", "--run-id", "all-instances")
    assert process.returncode == 0, process.stderr
    assert run["archiveComplete"] and run["effectivePass"]
    evidence = json.loads((Path(run["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert {item["nodeid"] for item in evidence["cases"]} == {
        "testcases/test_instances.py::test_instances[a-demo_login_01]",
        "testcases/test_instances.py::test_instances[b-demo_login_01]",
        "testcases/test_native.py::test_native[1]",
        "testcases/test_native.py::test_native[2]",
        "testcases/test_native.py::test_failure",
    }
    assert evidence["summary"]["executed"] == 5
    instances = [item for item in evidence["cases"] if item["case_id"] == "demo_login_01"]
    assert len(instances) == 2
    assert len({item["instance_digest"] for item in instances}) == 2


def test_exact_canonical_nodeid_does_not_run_failing_sibling(assets):
    add_parameterized_case(assets)
    (assets[1] / "instance-fail.flag").touch()
    selected = "testcases/test_instances.py::test_instances[a-demo_login_01]"
    process, run = call(assets, "run", "--run-id", "exact-instance", "--nodeid", selected)
    assert process.returncode == 0, process.stderr
    assert run["archiveComplete"] and run["effectivePass"]
    evidence = json.loads((Path(run["outputDir"]) / "result.json").read_text(encoding="utf-8"))
    assert evidence["summary"]["executed"] == 1
    assert [item["nodeid"] for item in evidence["cases"]] == [selected]
    assert evidence["cases"][0]["case_id"] == "demo_login_01"


def test_duplicate_pytest_execution_identity_is_rejected_during_collection(assets):
    (assets[1] / "testcases/conftest.py").write_text("from core.conftest import *\n\ndef pytest_collection_modifyitems(items):\n    items.append(items[0])\n", encoding="utf-8")
    process, collection = call(assets, "collect")
    assert process.returncode != 0
    assert collection["errors"]
    assert "duplicate pytest nodeid" in process.stderr
    assert not (assets[1] / "reports").exists()
