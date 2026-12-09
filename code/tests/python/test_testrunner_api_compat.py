"""testrunner.api 搬迁后的单一实现与兼容层契约。"""

from __future__ import annotations

import importlib.util

import pytest


def test_legacy_imports_resolve_to_the_same_objects():
    from testrunner.api.assert_engine import SUPPORTED_OPS
    from testrunner.api.auth import build_auth_from_env
    from testrunner.api.db_client import DBClient
    from testrunner.api.http_client import HTTPClient
    from testrunner.api.jsonpath import get_path
    from testrunner.api.retry import retry
    from testrunner.api.ssh_client import SSHClient

    import utils.assert_engine as legacy_assert
    import utils.auth as legacy_auth
    import utils.db_client as legacy_db
    import utils.http_client as legacy_http
    import utils.jsonpath as legacy_jsonpath
    import utils.retry as legacy_retry
    import utils.ssh_client as legacy_ssh

    assert legacy_http.HTTPClient is HTTPClient
    assert legacy_auth.build_auth_from_env is build_auth_from_env
    assert legacy_db.DBClient is DBClient
    assert legacy_ssh.SSHClient is SSHClient
    assert legacy_assert.SUPPORTED_OPS is SUPPORTED_OPS
    assert legacy_jsonpath.get_path is get_path
    assert legacy_retry.retry is retry


def test_lazy_exports_are_available_without_optional_engines():
    import testrunner
    import testrunner.api
    import testrunner.perf

    assert testrunner.capabilities()
    assert testrunner.api.SUPPORTED_OPS
    assert testrunner.perf.PerfStats


@pytest.mark.skipif(importlib.util.find_spec("locust") is not None, reason="locust 已安装，惰性导入路径不再可复现")
def test_perf_package_import_does_not_import_locust():
    import testrunner.perf as perf

    assert "testrunner.perf.user" not in __import__("sys").modules
    with pytest.raises(ModuleNotFoundError):
        perf.PerfUser
