#!/usr/bin/env python3
"""Compatibility file entrypoint for the parameterized workbench CLI."""
from pathlib import Path
import sys

RUNTIME_ROOT = Path(__file__).resolve().parents[2]
if str(RUNTIME_ROOT) not in sys.path:
    sys.path.insert(0, str(RUNTIME_ROOT))

from dev_workbench.cli import main as workbench_main


def main(argv=None):
    return workbench_main(["run", *(sys.argv[1:] if argv is None else argv)])


if __name__ == "__main__":
    raise SystemExit(main())
