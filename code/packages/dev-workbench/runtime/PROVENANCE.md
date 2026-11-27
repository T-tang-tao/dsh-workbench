---
title: Python runtime migration provenance
type: implementation-note
created: 2026-10-21
status: active
---

# Migration provenance

The generic `core/` Python runner, fixtures, HTTP/database/SSH helpers, case contracts, redaction, and evidence validation were migrated from `test-workflow/test-runner/core/`. The generic `workbench/` catalog, project inspection, pretest, and reporting helpers were migrated from `test-workflow/.agents/tools/dev-workbench/workbench/`. The source workspace was read only during migration.

`testrunner/` is the test-engine boundary introduced after the migration: HTTP/database/SSH/auth/assertion helpers moved there (old `core/utils` paths remain compatibility re-exports), and a performance (Locust) driver is added. The engine ships inside the plugin runtime; Locust remains an optional dependency of the configured Python interpreter.

Business projects, environment credentials, reports, logs, caches, source documentation, and source agent instructions were excluded. No business project or environment is bundled. `templates/` is reserved for runtime-owned templates and is separate from the external asset workspace.

`DEV_WORKBENCH/` adds the parameterized CLI and real pytest collection adapter. The migrated runner retains independent result/environment/manifest validation, non-overwriting archives, environment gates, and case evidence digests. The CLI constructs `RunConfig` directly; it neither requires nor generates a YAML run configuration. The legacy runner entrypoint has no business project default.
