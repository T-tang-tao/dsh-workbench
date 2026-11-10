"""DSH dev-workbench runtime; assets belong to an explicitly selected workspace."""
from pathlib import Path
import sys

RUNTIME_ROOT = Path(__file__).resolve().parent.parent
CORE_ROOT = RUNTIME_ROOT / "core"
for directory in (RUNTIME_ROOT, CORE_ROOT):
    if str(directory) not in sys.path:
        sys.path.insert(0, str(directory))

__version__ = "0.1.4"
