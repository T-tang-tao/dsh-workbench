"""测试夹具用的台账写入：按写协议契约带头注释块。

生产侧 ``requirements.yaml`` 的文件头注释块由 ``workbench.ledger_io`` 保留，
``audit`` / ``product-docs`` 会把「缺头注释块」判为错误。夹具若用裸 dump
（``yaml.safe_dump`` / ``io.write_yaml``）造台账，就会造出一份生产上不可能
存在的「违反契约」样本，把新契约的回归信号淹掉——所以夹具统一走这里。
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from workbench.ledger_io import DEFAULT_LEDGER_HEADER, dump_ledger_text


def write_requirements(path: Path, data: Any) -> None:
    """按台账契约写 requirements.yaml（头注释块 + 恰好一个空行 + modules 正文）。"""

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dump_ledger_text(data, DEFAULT_LEDGER_HEADER), encoding="utf-8")
