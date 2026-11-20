"""Bind DeepTutor accounts to their K12 identity (user id + active org)."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any

_BINDINGS_FILE = "k12_bindings.json"


def _bindings_path() -> Path:
    # Bindings are deployment-level identity mappings, not per-user data:
    # resolve them through the default data root so lookups behave the same
    # inside an authenticated request and during SSO (no user context yet).
    from deeptutor.services.path_service import PathService

    return PathService.get_instance().get_settings_file(_BINDINGS_FILE)


def _read_all() -> dict[str, dict[str, str]]:
    path = _bindings_path()
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    return {
        str(username).lower(): value
        for username, value in raw.items()
        if isinstance(value, dict)
    }


def _write_all(data: dict[str, dict[str, str]]) -> None:
    path = _bindings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".k12_bindings-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def save_binding(
    username: str,
    *,
    user_id: str,
    org_id: str,
    email: str = "",
    org_type: str = "",
) -> None:
    """Record the main-app identity seen in an SSO ticket."""
    key = username.strip().lower()
    if not key or not user_id or not org_id:
        return
    data = _read_all()
    data[key] = {
        "userId": user_id,
        "orgId": org_id,
        "email": email.strip().lower(),
        "orgType": org_type.strip().lower(),
    }
    _write_all(data)


def get_binding(username: str | None) -> dict[str, Any] | None:
    if not username:
        return None
    return _read_all().get(username.strip().lower())


def remove_binding(username: str | None) -> None:
    """Drop one account's main-app identity mapping after deletion."""
    if not username:
        return
    data = _read_all()
    if data.pop(username.strip().lower(), None) is not None:
        _write_all(data)
