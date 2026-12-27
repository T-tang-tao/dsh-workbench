"""Audit CLI dispatch without running a project, mutating assets or contacting Git."""
from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from dev_workbench import cli
from runner import project
from workbench import io


# Expected boundaries are deliberately independent of cli's operation sets.
EARLY = {
    "runtime_health.health": "health",
    "projects.initialize_workspace": "init-workspace",
    "workspace_view": "workspace",
    "projects.create_project": "create-project",
    "projects.preview_project": "preview-project",
    "projects.register_project": "register-project",
    "projects.remove_project": "remove-project",
    "projects.migrate_projects": "migrate-projects",
    "projects.update_workspace_config": "update-workspace-config",
    "project_init.inspect_project_init": "project-init-inspect",
    "project_init.prepare_project_init": "project-init-prepare",
    "project_init.execute_project_init": "project-init-execute",
    "project_init.get_project_init_status": "project-init-status",
    "project_init.cancel_project_init": "project-init-cancel",
    "project_init.inspect_project_init_recovery": "project-init-recovery",
    "project_init.resolve_project_init_recovery": "project-init-resolve",
    "project_git.project_git": "project-git",
    "engines.capabilities": "engines",
    "overview.overview": "overview",
    "cockpit.cockpit": "cockpit",
    "files.file_view": "files",
    "files.begin_upload": "upload-begin",
    "files.upload_chunk": "upload-chunk",
    "files.finish_upload": "upload-finish",
    "files.cancel_upload": "upload-cancel",
    "files.read_file_chunk": "file-chunk",
    "files.delete_file": "delete-file",
    "environments.mutate_environment": "environment-operation",
}
SNAPSHOT = """
project assets audit history history-page artifact report-fingerprint automation impact credential
environments environment-document env-health feedback proposals documents document document-history
document-baseline document-version product-docs product-docs-baseline pr-status review-snapshot
review-status write-preview validate-entity releases
""".split()
LEASE = """
collect run save-automation scoped-product-doc-draft scoped-requirement-index-draft configure-source
analyze-changes impact-suggestions version-plan credential-set functional-review create-feedback
update-feedback create-proposal update-proposal revise-proposal create-defect update-defect
product-doc-review product-doc-commit push-branch create-pr pr-merge sync-baseline confirm-product-document
requirement-create requirement-update module-create entity-patch ledger-normalize ui-design-index
save-release-plan set-release-status join-release-requirement
""".split()
VERSION_WRITES = {
    "create-draft", "restore-as-draft", "approve", "activate",
    "recover-activation-deliveries", "ack-activation-delivery",
}
CONDITIONAL = {
    "requirement-versions": [{"action": action} for action in sorted(VERSION_WRITES)],
    "scoped-functional-case-draft": [{"action": "write"}],
    "scoped-test-asset": [{"action": "write"}],
    "import-openapi": [{"confirm": True}],
    "check": [{"probe": True}],
}


def test_every_cli_choice_has_one_dispatch_class():
    operation = next(a for a in cli.parser()._actions if a.dest == "operation")
    expected = [*EARLY.values(), *SNAPSHOT, *LEASE, *CONDITIONAL]
    assert len(expected) == len(set(expected))
    assert sorted(operation.choices) == sorted(expected)
    assert cli.REQUIREMENT_VERSION_WRITE_ACTIONS == VERSION_WRITES


@pytest.fixture
def routing(monkeypatch, tmp_path):
    events = []

    @contextmanager
    def boundary(name):
        events.append(name)
        try:
            yield
        finally:
            events.append("exit")

    def resolve(*, workspace, project):
        assert (workspace, project) == (tmp_path.resolve(), "demo")
        events.append("resolve")
        return SimpleNamespace(project_id=project, generation=events.count("resolve"))

    def lease(workspace, project_id):
        assert (workspace, project_id) == (tmp_path.resolve(), "demo")
        return boundary("lease")

    def handle(args, argv, workspace, payload, context):
        events.append(("delegate", context.generation))
        return args.operation, 0

    def dispatch(name, payload=None, *options, removed=False):
        argv = [name, "--workspace", str(tmp_path), "--project", "demo", *options]
        if payload:
            if name == "check" and payload.get("probe"):
                argv.append("--probe")
            else:
                monkeypatch.setattr(cli, "_read_payload", lambda: payload)
                argv.append("--input")
        # Early handlers are lazily imported and may bind resolve_project at import time.
        if name not in EARLY and "--path" not in options:
            def lookup(**kwargs):
                context = resolve(**kwargs)
                if removed and context.generation > 1:
                    raise ValueError("project removed")
                return context

            monkeypatch.setattr(project, "resolve_project", lookup)
        return cli.dispatch(cli.parser().parse_args(argv), argv)

    monkeypatch.setattr(io, "read_snapshot", lambda: boundary("snapshot"))
    monkeypatch.setattr(cli, "_retrying_lease", lease)
    monkeypatch.setattr(cli, "dispatch_project", handle)
    return dispatch, events


@pytest.mark.parametrize("target,name", EARLY.items())
def test_dedicated_entry(monkeypatch, routing, target, name):
    dispatch, events = routing
    path = "dev_workbench." + (target if "." in target else "cli." + target)
    monkeypatch.setattr(path, lambda *args, **kwargs: events.append(name) or name)
    assert dispatch(name) == (name, 0)
    assert events == (["snapshot", name, "exit"] if name in {"overview", "cockpit"} else [name])


@pytest.mark.parametrize("write", [False, True])
def test_normalize_by_path_is_separate(monkeypatch, routing, tmp_path, write):
    dispatch, events = routing
    path = str(tmp_path / "ledger.yaml")
    monkeypatch.setattr("workbench.ledger_normalize.normalize_file", lambda path, write: (path, write))
    args = ["--path", path] + (["--write"] if write else [])
    assert dispatch("ledger-normalize", None, *args) == ((path, write), 0)
    assert events == []


@pytest.mark.parametrize("name", [*SNAPSHOT, *CONDITIONAL])
def test_snapshot_dispatch(routing, name):
    dispatch, events = routing
    assert dispatch(name) == (name, 0)
    assert events == ["resolve", "snapshot", ("delegate", 1), "exit"]


WRITING_CASES = [(name, None) for name in LEASE] + [
    (name, body) for name, bodies in CONDITIONAL.items() for body in bodies
]


@pytest.mark.parametrize("name,payload", WRITING_CASES)
def test_lease_dispatch_uses_fresh_registration(routing, name, payload):
    dispatch, events = routing
    assert dispatch(name, payload) == (name, 0)
    assert events == ["resolve", "lease", "resolve", ("delegate", 2), "exit"]


@pytest.mark.parametrize("name,payload", WRITING_CASES)
def test_project_removed_before_lease_never_reaches_delegate(routing, name, payload):
    dispatch, events = routing
    with pytest.raises(ValueError, match="project removed"):
        dispatch(name, payload, removed=True)
    assert events == ["resolve", "lease", "resolve", "exit"]
