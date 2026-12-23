from types import SimpleNamespace

import pytest

from utils.project_cases import pytest_generate_tests as bind_cases


def test_unregistered_case_data_reports_expected_layout(tmp_path, monkeypatch):
    (tmp_path / 'TEST_PROJECT.yaml').write_text('assets: {}\n', encoding='utf-8')
    monkeypatch.setenv('TEST_PROJECT_DIR', str(tmp_path))
    metafunc = SimpleNamespace(
        fixturenames=['business_case'],
        module=SimpleNamespace(__file__=str(tmp_path / 'testcases/demo/api_case/test_health.py')),
        definition=SimpleNamespace(get_closest_marker=lambda name: SimpleNamespace(args=('../data/health.yaml',))),
    )
    with pytest.raises(pytest.UsageError) as error:
        bind_cases(metafunc)
    assert 'case_data' in str(error.value)
    assert 'testcases/<模块>/{api_case,business_case,perf}/test_*.py' in str(error.value)
    assert 'health.yaml' in str(error.value)
