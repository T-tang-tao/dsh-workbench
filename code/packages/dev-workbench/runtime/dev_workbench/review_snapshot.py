"""Read complete, requirement-scoped material for a future human review."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from dev_workbench.product_docs import DOC_FILENAME, MAX_DOC_BYTES, README_FILENAME, _directory
from dev_workbench.review_fingerprints import review_fingerprints
from security.paths import ensure_within
from workbench.catalog import _catalog_requirements_path


def _read_document(path: Path, root: Path) -> bytes:
    if path.is_symlink():
        raise ValueError(f"Review document must not be a symbolic link: {path}")
    path = ensure_within(path, root, label="review document")
    with path.open("rb") as stream:
        content = stream.read(MAX_DOC_BYTES + 1)
    if len(content) > MAX_DOC_BYTES:
        raise ValueError(f"Review document exceeds {MAX_DOC_BYTES} bytes: {path}")
    content.decode("utf-8-sig")
    return content


def review_snapshot(context: Any, requirement_id: str) -> dict[str, Any]:
    """Read matching requirement and full documents; this is not a confirmation."""
    if not isinstance(requirement_id, str) or not requirement_id.strip():
        raise ValueError("requirementId is required")
    root = Path(context.project_dir).resolve()
    ledger_path = ensure_within(_catalog_requirements_path(root), root, label="assets.requirements")
    ledger_raw = ledger_path.read_bytes()
    ledger = yaml.safe_load(ledger_raw)
    if not isinstance(ledger, dict):
        raise ValueError("Requirement ledger must be a mapping")
    requirements = ledger.get("requirements")
    modules = ledger.get("modules")
    if not isinstance(requirements, list) or not isinstance(modules, list):
        raise ValueError("Requirement ledger must declare requirements and modules")
    matches = [item for item in requirements if isinstance(item, dict) and item.get("requirement_id") == requirement_id]
    if len(matches) != 1:
        raise ValueError("Requirement must exist exactly once")
    requirement = matches[0]
    module_id = requirement.get("module_id")
    declarations = [item for item in modules if isinstance(item, dict) and (item.get("module_id") or item.get("id")) == module_id]
    if not isinstance(module_id, str) or not module_id or len(declarations) != 1:
        raise ValueError("Requirement module must be declared exactly once")
    directory, _ = _directory(root, declarations[0], module_id)
    if directory is None:
        raise ValueError("Requirement module document directory is invalid")
    readme_path = directory / README_FILENAME
    product_path = directory / DOC_FILENAME
    readme = _read_document(readme_path, root)
    product = _read_document(product_path, root)
    if (ledger_path.read_bytes() != ledger_raw or _read_document(readme_path, root) != readme
            or _read_document(product_path, root) != product):
        raise ValueError("Review material changed while reading; refresh and retry")
    return {
        "requirement": requirement,
        "readmePath": readme_path.relative_to(root).as_posix(),
        "readme": readme.decode("utf-8-sig"),
        "productDocumentPath": product_path.relative_to(root).as_posix(),
        "productDocument": product.decode("utf-8-sig"),
        "fingerprints": review_fingerprints(requirement, readme, product),
    }
