"""The managed CLI supplies the bundled pytest support.

``utils.project_cases`` is registered so that ``@pytest.mark.case_data(<yaml>)``
modules get their YAML cases bound to ``business_case`` parameters. Without it the
marker is inert and every YAML case silently collapses into a single pytest item.
"""
import os
import sys

runner_root = os.environ.get("TEST_RUNNER_ROOT")
if not runner_root:
    raise RuntimeError("Use dev-workbench managed collect/run")
if runner_root not in sys.path:
    sys.path.insert(0, runner_root)

pytest_plugins = ["core.conftest", "utils.project_cases"]
