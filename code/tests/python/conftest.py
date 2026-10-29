"""Import the bundled runtime rather than any machine-local framework checkout."""
from pathlib import Path
import sys

RUNTIME = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
for path in (RUNTIME, RUNTIME / "core"):
    sys.path.insert(0, str(path))

