"""Run logs retain context and survive replaced Windows/pytest streams."""
import io
import logging
import os
import sys
import uuid

import pytest

from utils.logger import ConsoleHandler, get_logger, run_logging, set_case_id


def test_run_file_can_be_added_after_initialization(tmp_path, monkeypatch):
    monkeypatch.delenv("TEST_OUTPUT_DIR", raising=False)
    name = f"logger-test-{uuid.uuid4()}"
    logger = get_logger(name)
    monkeypatch.setenv("TEST_RUN_ID", "run-demo")
    monkeypatch.setenv("TEST_PROJECT", "sample")
    get_logger(name, str(tmp_path))
    get_logger(name, str(tmp_path))
    set_case_id("CASE_001")
    try:
        logger.info("[步骤结果] password=secret-value")
        text = (tmp_path / "run.log").read_text(encoding="utf-8")
        assert text.count("[步骤结果]") == 1
        assert "run=run-demo project=sample case=CASE_001" in text
        assert "test_logger.py:" in text
        assert "secret-value" not in text
        assert "[REDACTED]" in text
    finally:
        set_case_id("-")
        for handler in list(logger.handlers):
            logger.removeHandler(handler)
            handler.close()


def test_console_resolves_current_stream_and_falls_back(monkeypatch):
    class BrokenStream:
        closed = False

        def write(self, message):
            raise OSError(6, "invalid handle")

    fallback = io.StringIO()
    monkeypatch.setattr(sys, "stderr", BrokenStream())
    monkeypatch.setattr(sys, "__stderr__", fallback)
    handler = ConsoleHandler()
    record = logging.LogRecord("demo", logging.INFO, __file__, 1, "readable failure", (), None)
    handler.emit(record)
    assert fallback.getvalue() == "readable failure\n"
    current = io.StringIO()
    monkeypatch.setattr(sys, "stderr", current)
    handler.emit(record)
    assert current.getvalue() == "readable failure\n"
    assert "Logging error" not in fallback.getvalue()


def test_run_logging_isolates_files_and_restores_context_on_error(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("TEST_OUTPUT_DIR", raising=False)
    monkeypatch.setenv("TEST_RUN_ID", "caller-run")
    monkeypatch.setenv("TEST_PROJECT", "caller-project")
    name = f"logger-scope-{uuid.uuid4()}"
    logger = get_logger(name, str(tmp_path / "caller"))
    original = next(h for h in logger.handlers if getattr(h, "_run_file", False))
    try:
        with pytest.raises(RuntimeError):
            with run_logging(tmp_path / "first", "run-one", "first-project", name=name):
                logger.error("first failure password=%s", "test-secret")
                current = next(h for h in logger.handlers if getattr(h, "_run_file", False))
                raise RuntimeError("stop")
        assert current.stream is None
        logger.info("caller restored")
        with run_logging(tmp_path / "second", "run-two", "second-project", name=name):
            logger.info("second run")
        first = (tmp_path / "first" / "run.log").read_text(encoding="utf-8")
        second = (tmp_path / "second" / "run.log").read_text(encoding="utf-8")
        caller = (tmp_path / "caller" / "run.log").read_text(encoding="utf-8")
        assert "run=run-one project=first-project" in first
        assert "run=run-two project=second-project" in second
        assert "run=caller-run project=caller-project" in caller
        assert "second run" not in first and "caller restored" not in first
        assert "first failure" not in caller and "second run" not in caller
        assert "test-secret" not in first + capsys.readouterr().err
        assert original in logger.handlers
        assert os.environ["TEST_RUN_ID"] == "caller-run"
    finally:
        for handler in list(logger.handlers):
            logger.removeHandler(handler)
            handler.close()
