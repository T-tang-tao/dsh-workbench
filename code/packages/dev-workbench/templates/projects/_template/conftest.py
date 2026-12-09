"""The managed CLI supplies TEST_RUNNER_ROOT to the bundled generic pytest core."""
import os
import sys
runner_root = os.environ.get("TEST_RUNNER_ROOT")
if not runner_root:
    raise RuntimeError("Use the dev-workbench managed run or runtime/cli.py run operation")
if runner_root not in sys.path:
    sys.path.insert(0, runner_root)
pytest_plugins = ["core.conftest", "utils.project_cases"]
