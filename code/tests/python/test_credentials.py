"""Repository secrets stay in the OS vault and never in asset files."""
from pathlib import Path
import json

import pytest

from dev_workbench import credentials

REMOTE = "https://git.example.test/team/repo.git"


class Vault:
    def __init__(self):
        self.values = {}

    def write(self, key, value):
        self.values[key] = value

    def read(self, key):
        return self.values.get(key)


def test_repository_secret_roundtrip_and_scoping(tmp_path, monkeypatch):
    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    missing = credentials.credential_view(tmp_path, "demo", REMOTE)
    assert missing["configured"] is False
    stored = credentials.store_credential(tmp_path, "demo", REMOTE, "engineer", "private-token-123")
    assert stored["configured"] is True
    assert "private-token" not in str(stored)
    assert credentials.read_credential(tmp_path, "demo", REMOTE) == {"username": "engineer", "token": "private-token-123"}
    assert credentials.credential_view(tmp_path, "other", REMOTE)["configured"] is False
    assert credentials.credential_view(tmp_path / "other", "demo", REMOTE)["configured"] is False
    assert list(tmp_path.iterdir()) == []


def test_vault_failure_has_no_plaintext_fallback(tmp_path, monkeypatch):
    def unavailable():
        raise OSError("vault unavailable")
    monkeypatch.setattr(credentials, "_backend", unavailable)
    with pytest.raises(ValueError, match="系统凭据库") as error:
        credentials.store_credential(tmp_path, "demo", REMOTE, "user", "secret-value")
    assert "secret-value" not in str(error.value)
    assert list(tmp_path.iterdir()) == []


def test_rejects_empty_or_oversized_tokens(tmp_path, monkeypatch):
    monkeypatch.setattr(credentials, "_backend", lambda: Vault())
    for token in ("", "x" * 2400, "x\nheader"):
        with pytest.raises(ValueError):
            credentials.store_credential(tmp_path, "demo", REMOTE, "user", token)


def test_equivalent_remote_url_reuses_only_same_repository_credential(tmp_path, monkeypatch):
    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    stored = credentials.store_credential(tmp_path, "demo", REMOTE, "engineer", "private-value")
    equivalent = "https://GIT.EXAMPLE.TEST:443/team/repo.git/"
    assert credentials.credential_id(tmp_path, "demo", equivalent) == stored["credentialId"]
    assert credentials.read_credential(tmp_path, "demo", equivalent)["token"] == "private-value"
    for different in ("https://git.example.test/team/other.git", "https://other.example.test/team/repo.git",
                      "http://git.example.test/team/repo.git", "https://git.example.test:8443/team/repo.git",
                      "https://git.example.test/Team/repo.git"):
        assert credentials.credential_id(tmp_path, "demo", different) != stored["credentialId"]
        assert credentials.read_credential(tmp_path, "demo", different) is None


def test_vault_record_binding_is_checked_before_exposing_secret(tmp_path, monkeypatch):
    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    stored = credentials.store_credential(tmp_path, "demo", REMOTE, "engineer", "private-value")
    target = credentials.credential_id(tmp_path, "demo", "https://git.example.test/team/other.git")
    vault.values[target] = vault.values[stored["credentialId"]]
    with pytest.raises(ValueError, match="系统凭据库") as error:
        credentials.read_credential(tmp_path, "demo", "https://git.example.test/team/other.git")
    assert "private-value" not in str(error.value)


def test_unbound_old_vault_records_are_not_reused(tmp_path, monkeypatch):
    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    target = credentials.credential_id(tmp_path, "demo", REMOTE)
    vault.values[target] = json.dumps({"username": "user", "token": "legacy-secret"}).encode()
    with pytest.raises(ValueError):
        credentials.read_credential(tmp_path, "demo", REMOTE)


def test_empty_source_has_no_credential_reference_and_cannot_store(tmp_path, monkeypatch):
    vault = Vault()
    monkeypatch.setattr(credentials, "_backend", lambda: vault)
    assert credentials.credential_view(tmp_path, "demo", "") == {
        "configured": False, "credentialId": "", "message": "请先保存项目远端仓库配置"}
    with pytest.raises(ValueError, match="仓库"):
        credentials.store_credential(tmp_path, "demo", "", "engineer", "private-value")
    assert not vault.values
