"""Contextual console logging and one UTF-8 run.log per execution directory."""
from __future__ import annotations

import contextvars
from contextlib import contextmanager
import copy
import logging
import os
import sys
from pathlib import Path
from typing import Optional

from security.redaction import redact

_case_id = contextvars.ContextVar("case_id", default="-")
_run_identity = contextvars.ContextVar("run_identity", default=None)


def set_case_id(cid: str) -> None:
    _case_id.set(cid)


def get_case_id() -> str:
    return _case_id.get()


class CaseFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.case_id = get_case_id()
        identity = _run_identity.get() or {}
        record.run_id = identity.get("run_id", os.environ.get("TEST_RUN_ID", "-"))
        record.project = identity.get("project", os.environ.get("TEST_PROJECT", "-"))
        record.msg = redact(record.getMessage())
        record.args = ()
        return True


class SafeFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        # Format a copy: other handlers (including pytest capture) own the record.
        return redact(super().format(copy.copy(record)))


class ConsoleHandler(logging.StreamHandler):
    """Resolve stderr on each emit; pytest and Windows can replace its handle."""

    def emit(self, record: logging.LogRecord) -> None:
        message = self.format(record) + self.terminator
        for stream in (sys.stderr, sys.__stderr__):
            if stream is None or getattr(stream, "closed", False):
                continue
            try:
                stream.write(message)
                stream.flush()
                return
            except (OSError, ValueError):
                continue  # File logging remains available if both consoles closed.


def get_logger(name: str = "test-agent", log_dir: Optional[str] = None) -> logging.Logger:
    logger = logging.getLogger(name)
    logger.setLevel(logging.DEBUG)
    if not any(isinstance(item, CaseFilter) for item in logger.filters):
        logger.addFilter(CaseFilter())
    fmt = SafeFormatter(
        "%(asctime)s.%(msecs)03d [%(levelname)s] [run=%(run_id)s project=%(project)s case=%(case_id)s] "
        "[%(filename)s:%(lineno)d %(funcName)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    if not any(isinstance(handler, ConsoleHandler) for handler in logger.handlers):
        handler = ConsoleHandler()
        handler.setLevel(logging.INFO)
        handler.setFormatter(SafeFormatter("%(asctime)s [%(levelname)s] %(message)s", datefmt="%H:%M:%S"))
        handler.addFilter(CaseFilter())
        logger.addHandler(handler)
    directory = log_dir or os.environ.get("TEST_OUTPUT_DIR")
    if directory:
        destination = (Path(directory) / "run.log").resolve()
        for handler in list(logger.handlers):
            if getattr(handler, "_run_file", False) and handler.baseFilename != str(destination):
                logger.removeHandler(handler)
                handler.close()
        if not any(getattr(handler, "_run_file", False) and handler.baseFilename == str(destination)
                   for handler in logger.handlers):
            destination.parent.mkdir(parents=True, exist_ok=True)
            handler = logging.FileHandler(destination, encoding="utf-8")
            handler._run_file = True
            handler.setFormatter(fmt)
            handler.addFilter(CaseFilter())
            logger.addHandler(handler)
    logger.propagate = False
    return logger


@contextmanager
def run_logging(directory, run_id: str, project: str, *, name="test-agent.runner"):
    """Bind wrapper logs to one run without changing the caller environment."""
    logger = logging.getLogger(name)
    previous = [handler for handler in logger.handlers if getattr(handler, "_run_file", False)]
    for handler in previous:
        logger.removeHandler(handler)
    token = _run_identity.set({"run_id": run_id, "project": project})
    try:
        yield get_logger(name, str(directory))
    finally:
        for handler in list(logger.handlers):
            if getattr(handler, "_run_file", False):
                logger.removeHandler(handler)
                handler.close()
        for handler in previous:
            logger.addHandler(handler)
        _run_identity.reset(token)


log = get_logger()
