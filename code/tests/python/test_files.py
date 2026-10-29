"""External project files transfer in bounded chunks without becoming test cases."""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest
import yaml

from dev_workbench.projects import create_project, remove_project, workspace_revision


@pytest.fixture
def project(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "DEV_WORKSPACE.yaml").write_text("schema_version: 2\nprojects: {}\n", encoding="utf-8")
    external = tmp_path / "外部 project"
    create_project(workspace, {"expectedRevision": workspace_revision(workspace / "DEV_WORKSPACE.yaml"),
                               "id": "demo", "name": "Demo", "path": str(external)})
    return workspace, external


def service():
    from dev_workbench import files
    return files


def begin(project, data=b"hello", name="note.txt", **extra):
    return service().begin_upload(project[0], "demo", {
        "name": name, "size": len(data), "type": "text/plain", "sha256": hashlib.sha256(data).hexdigest(), **extra})


def upload(project, data=b"hello", name="note.txt"):
    files = service()
    session = begin(project, data, name)
    files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": 0,
                                           "data": base64.b64encode(data).decode()})
    return files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})


def test_bounded_upload_is_atomic_and_round_trips_preview_and_download(project):
    files = service()
    data = ("中文 documentation\n" * 20000).encode()
    session = begin(project, data, "说明.txt")
    assert files.file_view(project[0], "demo")["files"] == []
    assert not (project[1] / "documents/uploads/说明.txt").exists()
    offset = 0
    for piece in (data[:256 * 1024], data[256 * 1024:]):
        result = files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": offset,
                                                       "data": base64.b64encode(piece).decode()})
        offset += len(piece)
        assert result["offset"] == offset
    view = files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    assert view["projectId"] == "demo" and len(view["files"]) == 1
    assert view["maxReadBytes"] == files.MAX_CHUNK_BYTES and view["maxChunkBytes"] == files.MAX_CHUNK_BYTES
    row = view["files"][0]
    assert (row["name"], row["size"], row["type"]) == ("说明.txt", len(data), "text/plain")
    assert row["mtime"] and len(row["revision"]) == 64
    downloaded, offset = b"", 0
    while True:
        chunk = files.read_file_chunk(project[0], "demo", {"name": row["name"], "expectedRevision": row["revision"], "offset": offset})
        piece = base64.b64decode(chunk["data"])
        assert len(piece) <= files.MAX_CHUNK_BYTES
        downloaded += piece
        offset = chunk["nextOffset"]
        if chunk["eof"]:
            break
    assert downloaded == data
    assert (project[1] / "documents/uploads/说明.txt").read_bytes() == data


def test_duplicate_name_requires_user_rename_and_delete_checks_revision(project):
    files = service()
    row = upload(project)["files"][0]
    with pytest.raises(ValueError, match="already exists"):
        begin(project)
    with pytest.raises(ValueError, match="revision"):
        files.delete_file(project[0], "demo", {"name": row["name"], "expectedRevision": "0" * 64})
    assert (project[1] / "documents/uploads/note.txt").read_bytes() == b"hello"
    (project[1] / "documents/uploads/note.txt").write_bytes(b"changed externally")
    with pytest.raises(ValueError, match="revision"):
        files.read_file_chunk(project[0], "demo", {"name": row["name"], "expectedRevision": row["revision"], "offset": 0})
    current = files.file_view(project[0], "demo")["files"][0]
    assert files.delete_file(project[0], "demo", {"name": current["name"], "expectedRevision": current["revision"]})["files"] == []


def test_metadata_revision_tracks_same_size_rewrite(project):
    files = service()
    row = upload(project, b"hello")["files"][0]
    target = project[1] / "documents/uploads/note.txt"
    target.write_bytes(b"world")
    info = target.stat()
    os.utime(target, ns=(info.st_atime_ns, info.st_mtime_ns + 1_000_000))
    current = files.file_view(project[0], "demo")["files"][0]
    assert current["revision"] != row["revision"]
    with pytest.raises(ValueError, match="revision"):
        files.read_file_chunk(project[0], "demo", {"name": row["name"], "expectedRevision": row["revision"], "offset": 0})


def test_zero_byte_document_and_file_rename_after_duplicate_upload(project):
    files = service()
    session = begin(project, b"", "empty.bin")
    view = files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    row = view["files"][0]
    chunk = files.read_file_chunk(project[0], "demo", {"name": row["name"], "expectedRevision": row["revision"], "offset": 0})
    assert chunk["data"] == "" and chunk["eof"] and chunk["nextOffset"] == 0
    first = begin(project, b"one", "note.txt")
    with pytest.raises(ValueError, match="already exists"):
        begin(project, b"two", "NOTE.TXT")
    assert upload(project, b"two", "note-renamed.txt")["files"][-1]["name"] == "note-renamed.txt"
    files.cancel_upload(project[0], "demo", {"uploadId": first["uploadId"]})


def test_file_created_externally_during_upload_is_never_overwritten(project):
    files = service()
    session = begin(project)
    files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": 0, "data": "aGVsbG8="})
    target = project[1] / "documents/uploads/note.txt"
    target.write_bytes(b"owned externally")
    with pytest.raises(ValueError, match="already exists"):
        files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    assert target.read_bytes() == b"owned externally"
    files.assert_no_active_transfers(project[0], "demo")
    assert list(target.parent.iterdir()) == [target]


def test_remove_and_reregister_preserves_document_bytes(project):
    from dev_workbench.projects import preview_project, register_project
    upload(project, b"preserved")
    manifest = project[0] / "DEV_WORKSPACE.yaml"
    remove_project(project[0], {"projectId": "demo", "expectedRevision": workspace_revision(manifest)})
    with pytest.raises(ValueError):
        service().file_view(project[0], "demo")
    preview = preview_project(project[0], {"path": str(project[1])})
    register_project(project[0], {"path": str(project[1]), "projectRevision": preview["revision"], "expectedRevision": workspace_revision(manifest)})
    assert service().file_view(project[0], "demo")["files"][0]["name"] == "note.txt"
    assert (project[1] / "documents/uploads/note.txt").read_bytes() == b"preserved"


@pytest.mark.parametrize("name", ["../escape", "..\\escape", "a/b", "a\\b", "C:escape", "CON", "nul.txt", "COM1.csv", "x. ", "x.", ".", "", "a\x00b"])
def test_upload_rejects_traversal_and_windows_device_names(project, name):
    with pytest.raises(ValueError):
        begin(project, name=name)
    assert not (project[1] / "documents/uploads").exists()


def test_size_limits_and_invalid_transfer_cleanup(project):
    files = service()
    with pytest.raises(ValueError, match="20 MiB"):
        begin(project, size=20 * 1024 * 1024 + 1)
    session = begin(project, b"x" * (files.MAX_CHUNK_BYTES + 1))
    with pytest.raises(ValueError, match="chunk"):
        files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": 0,
                                               "data": base64.b64encode(b"x" * (files.MAX_CHUNK_BYTES + 1)).decode()})
    files.assert_no_active_transfers(project[0], "demo")
    assert list((project[1] / "documents/uploads").iterdir()) == []


@pytest.mark.parametrize("failure", ["hash", "offset", "base64", "length"])
def test_failed_transfers_never_publish_and_release_reservation(project, failure):
    files = service()
    session = begin(project, sha256="0" * 64) if failure == "hash" else begin(project)
    payload = {"uploadId": session["uploadId"], "offset": 1 if failure == "offset" else 0,
               "data": "bad$" if failure == "base64" else base64.b64encode(b"hello" if failure != "length" else b"hi").decode()}
    with pytest.raises(ValueError):
        files.upload_chunk(project[0], "demo", payload)
        files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    assert files.file_view(project[0], "demo")["files"] == []
    files.assert_no_active_transfers(project[0], "demo")
    assert list((project[1] / "documents/uploads").iterdir()) == []


def test_transfer_reservation_survives_cli_process_and_blocks_unregister(project):
    runtime = Path(__file__).resolve().parents[2] / "packages/dev-workbench/runtime"
    script = ("import json,sys; from pathlib import Path; "
              "sys.path[:0]=[sys.argv[1],str(Path(sys.argv[1])/'core')]; "
              "from dev_workbench.files import begin_upload; "
              "print(json.dumps(begin_upload(sys.argv[2],'demo',json.loads(sys.argv[3]))))")
    payload = {"name": "cross-process.txt", "size": 5, "type": "text/plain", "sha256": hashlib.sha256(b"hello").hexdigest()}
    child = subprocess.run([sys.executable, "-c", script, str(runtime), str(project[0]), json.dumps(payload)],
                           capture_output=True, encoding="utf-8", check=True)
    session = json.loads(child.stdout)
    with pytest.raises(ValueError, match="busy"):
        remove_project(project[0], {"projectId": "demo", "expectedRevision": workspace_revision(project[0] / "DEV_WORKSPACE.yaml")})
    files = service()
    files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": 0, "data": "aGVsbG8="})
    files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    remove_project(project[0], {"projectId": "demo", "expectedRevision": workspace_revision(project[0] / "DEV_WORKSPACE.yaml")})
    assert (project[1] / "documents/uploads/cross-process.txt").read_bytes() == b"hello"


def test_cancel_and_expired_sessions_release_reservations(project, monkeypatch):
    files = service()
    first = begin(project)
    assert files.cancel_upload(project[0], "demo", {"uploadId": first["uploadId"]})["files"] == []
    files.assert_no_active_transfers(project[0], "demo")
    second = begin(project)
    monkeypatch.setattr(files.time, "time", lambda: 2_000_000_000 + time.monotonic())
    files.assert_no_active_transfers(project[0], "demo")
    with pytest.raises(ValueError, match="expired|Unknown"):
        files.finish_upload(project[0], "demo", {"uploadId": second["uploadId"]})
    assert list((project[1] / "documents/uploads").iterdir()) == []


def test_cancel_is_idempotent_after_cancel_and_finish(project):
    files = service()
    session = begin(project)
    assert files.cancel_upload(project[0], "demo", {"uploadId": session["uploadId"]})["files"] == []
    assert files.cancel_upload(project[0], "demo", {"uploadId": session["uploadId"]})["files"] == []
    session = begin(project)
    files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": 0, "data": "aGVsbG8="})
    view = files.finish_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    assert files.cancel_upload(project[0], "demo", {"uploadId": session["uploadId"]}) == view
    assert (project[1] / "documents/uploads/note.txt").read_bytes() == b"hello"


def test_cancel_after_chunk_failure_preserves_original_error(project):
    files = service()
    session = begin(project)
    with pytest.raises(ValueError, match="offset conflict"):
        try:
            files.upload_chunk(project[0], "demo", {"uploadId": session["uploadId"], "offset": 1, "data": "aGVsbG8="})
        finally:
            files.cancel_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    files.assert_no_active_transfers(project[0], "demo")


def test_cancel_validates_identity_and_cannot_remove_another_projects_session(project):
    files = service()
    session = begin(project)
    create_project(project[0], {"expectedRevision": workspace_revision(project[0] / "DEV_WORKSPACE.yaml"),
                               "id": "other", "name": "Other"})
    assert files.cancel_upload(project[0], "other", {"uploadId": session["uploadId"]})["files"] == []
    with pytest.raises(ValueError, match="busy"):
        files.assert_no_active_transfers(project[0], "demo")
    for payload in ({"uploadId": "../escape"}, {"uploadId": "0" * 31}, {}):
        with pytest.raises(ValueError, match="upload ID"):
            files.cancel_upload(project[0], "demo", payload)
    with pytest.raises(ValueError):
        files.cancel_upload(project[0], "unregistered", {"uploadId": session["uploadId"]})
    files.cancel_upload(project[0], "demo", {"uploadId": session["uploadId"]})
    files.assert_no_active_transfers(project[0], "demo")


def test_documents_directory_link_cannot_escape_project(project, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        (project[1] / "documents").symlink_to(outside, target_is_directory=True)
    except OSError:
        if os.name != "nt":
            raise
        subprocess.run(["cmd", "/c", "mklink", "/J", str(project[1] / "documents"), str(outside)], check=True, capture_output=True)
    with pytest.raises(ValueError, match="link|directory"):
        begin(project)
    assert list(outside.iterdir()) == []


def test_hard_linked_file_cannot_read_or_delete_external_content(project, tmp_path):
    files = service()
    directory = project[1] / "documents/uploads"
    directory.mkdir(parents=True)
    original = tmp_path / "private.txt"
    original.write_bytes(b"private")
    os.link(original, directory / "linked.txt")
    with pytest.raises(ValueError, match="link"):
        files.file_view(project[0], "demo")
    with pytest.raises(ValueError, match="link"):
        files.delete_file(project[0], "demo", {"name": "linked.txt", "expectedRevision": "0" * 64})
    assert original.read_bytes() == b"private"


def test_upload_csv_is_document_not_functional_case(project):
    from runner.project import resolve_project
    from dev_workbench.assets import asset_view
    csv = "case_id,业务场景,操作步骤,预期结果\ndemo_auth_001,登录,点击,通过\n".encode("utf-8-sig")
    upload(project, csv, "功能用例.csv")
    view = asset_view(resolve_project(project="demo", workspace=project[0]))
    assert view["summary"]["functionalCases"] == 0
    assert view["functionalCases"] == []
