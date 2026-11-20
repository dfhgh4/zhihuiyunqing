"""K12 sync endpoints for the DeepTutor web UI.

These endpoints let an SSO-bound user refresh the read-only curriculum,
question bank and mastery snapshots that live in the main application.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from deeptutor.api.routers.auth import require_auth
from deeptutor.k12_sync import (
    K12SyncError,
    consume_entitlement as consume_k12_entitlement,
    fetch_curriculum,
    fetch_entitlement,
    fetch_mastery,
    get_binding,
    post_attempt_event,
    post_content_item,
    sync_configured,
)
from deeptutor.k12_sync.bindings import remove_binding
from deeptutor.k12_sync.security import verify_sync_request
from deeptutor.multi_user.paths import get_current_path_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/k12", tags=["k12"])

_CURRICULUM_FILE = "curriculum.json"
_CONTENT_FILE = "content.json"
_MASTERY_FILE = "mastery.json"
_META_FILE = "meta.json"


class SyncRequest(BaseModel):
    org_id: str | None = None
    force: bool = False


class AttemptEventRequest(BaseModel):
    event_id: str | None = None
    question_id: str = Field(min_length=1, max_length=64)
    answer: str = Field(min_length=1, max_length=5000)
    duration_ms: int | None = Field(default=None, ge=0, le=3_600_000)
    occurred_at: str | None = None


class ContentSubmissionRequest(BaseModel):
    content_id: str | None = None
    type: Literal[
        "micro_lesson",
        "interactive_lesson",
        "question_set",
        "audio",
        "worksheet",
        "report_template",
    ]
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    subject_id: str = Field(default="math", max_length=40)
    visibility: Literal["private", "org"] = "private"
    payload: dict[str, Any] = Field(default_factory=dict)


class EntitlementConsumeRequest(BaseModel):
    feature: str = Field(default="ai_tutor", max_length=40)
    event_id: str | None = None


def _require_binding(payload) -> dict[str, str]:
    username = getattr(payload, "username", None)
    if not username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="K12 sync requires an authenticated account",
        )
    binding = get_binding(username)
    if binding is None:
        logger.warning("K12 sync requested without account binding: user=%s", username)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Account is not linked to the K12 main app; sign in through SSO first",
        )
    return binding


def _cache_dir() -> Path:
    directory = get_current_path_service().get_workspace_dir() / "k12"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _write_json(path: Path, data: Any) -> None:
    fd, tmp = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _read_json(path: Path) -> Any | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


@router.get("/status")
async def k12_sync_status(payload=Depends(require_auth)) -> dict[str, Any]:
    """Report sync configuration, account binding and cached snapshot state."""
    directory = _cache_dir()
    meta = _read_json(directory / _META_FILE)
    binding = get_binding(getattr(payload, "username", None))
    org_type = str((binding or {}).get("orgType") or "")
    scope = "c_end" if org_type == "personal" else "b_end" if org_type else "unknown"
    entitlement = None
    if binding and sync_configured():
        try:
            entitlement = await fetch_entitlement(
                str(binding.get("orgId") or ""),
                str(binding.get("userId") or ""),
            )
        except K12SyncError as exc:
            logger.warning("K12 entitlement status unavailable: %s", exc)
    return {
        "configured": sync_configured(),
        "bound": binding is not None,
        "scope": scope,
        "orgType": org_type or None,
        "binding": binding,
        "entitlement": entitlement,
        "cached": meta,
        "hasCurriculum": (directory / _CURRICULUM_FILE).exists(),
        "hasContent": (directory / _CONTENT_FILE).exists(),
        "hasMastery": (directory / _MASTERY_FILE).exists(),
    }


@router.post("/sync")
async def k12_sync_refresh(
    body: SyncRequest,
    payload=Depends(require_auth),
) -> dict[str, Any]:
    """Pull the latest curriculum/mastery snapshots into the user workspace."""
    username = getattr(payload, "username", None)
    if not username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="K12 sync requires an authenticated account",
        )
    if not sync_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="K12 sync is not configured (K12_API_URL / K12_SYNC_SECRET)",
        )

    binding = _require_binding(payload)

    org_id = (body.org_id or binding.get("orgId") or "").strip()
    user_id = (binding.get("userId") or "").strip()
    if not org_id or not user_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="K12 binding is incomplete; sign in through SSO again",
        )

    directory = _cache_dir()
    meta = _read_json(directory / _META_FILE) or {}
    cached = _read_json(directory / _CURRICULUM_FILE)
    version = None if body.force else meta.get("snapshotVersion")

    try:
        curriculum = await fetch_curriculum(org_id, version=version)
        if curriculum.get("notModified") and cached is not None:
            curriculum_counts = (
                meta.get("counts") if isinstance(meta.get("counts"), dict) else {}
            )
        else:
            cached = curriculum
            _write_json(directory / _CURRICULUM_FILE, curriculum)
            _write_json(
                directory / _CONTENT_FILE,
                {
                    "snapshotVersion": curriculum.get("snapshotVersion"),
                    "items": curriculum.get("publishedContent") or [],
                },
            )
            curriculum_counts = curriculum.get("counts") or {}
        mastery = await fetch_mastery(org_id, user_id)
        _write_json(directory / _MASTERY_FILE, mastery)
    except K12SyncError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail=str(exc),
        ) from exc

    snapshot_version = (
        curriculum.get("snapshotVersion")
        or (cached.get("snapshotVersion") if isinstance(cached, dict) else None)
        or meta.get("snapshotVersion")
    )
    synced_at = _now()
    new_meta = {
        "syncedAt": synced_at,
        "orgId": org_id,
        "userId": user_id,
        "snapshotVersion": snapshot_version,
        "counts": curriculum_counts,
        "masteryRows": len(mastery.get("mastery") or []),
    }
    _write_json(directory / _META_FILE, new_meta)

    return {
        "ok": True,
        "orgId": org_id,
        "userId": user_id,
        "snapshotVersion": snapshot_version,
        "notModified": bool(curriculum.get("notModified")),
        "counts": curriculum_counts,
        "masteryRows": new_meta["masteryRows"],
        "syncedAt": synced_at,
    }


@router.post("/events")
async def k12_report_attempt(
    body: AttemptEventRequest,
    payload=Depends(require_auth),
) -> dict[str, Any]:
    """Forward one practice attempt to the main app.

    The main app re-grades the answer, writes the attempt idempotently and
    returns the recomputed mastery rows for the question's knowledge points.
    """
    binding = _require_binding(payload)
    event: dict[str, Any] = {
        "eventId": body.event_id or str(uuid.uuid4()),
        "userId": binding.get("userId"),
        "orgId": binding.get("orgId"),
        "type": "practice.attempt",
        "occurredAt": body.occurred_at or _now(),
        "payload": {
            "questionId": body.question_id,
            "answer": body.answer,
            "source": "deeptutor",
        },
    }
    if body.duration_ms is not None:
        event["payload"]["durationMs"] = body.duration_ms

    try:
        return await post_attempt_event(event)
    except K12SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/content")
async def k12_submit_content(
    body: ContentSubmissionRequest,
    payload=Depends(require_auth),
) -> dict[str, Any]:
    """Submit generated content to the main app as a draft for review."""
    binding = _require_binding(payload)
    content: dict[str, Any] = {
        "contentId": body.content_id or str(uuid.uuid4()),
        "orgId": binding.get("orgId"),
        "userId": binding.get("userId"),
        "type": body.type,
        "title": body.title,
        "subjectId": body.subject_id,
        "visibility": body.visibility,
        "payload": body.payload,
    }
    if body.description:
        content["description"] = body.description

    try:
        return await post_content_item(content)
    except K12SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/entitlements")
async def k12_entitlement_status(
    feature: str = "ai_tutor",
    payload=Depends(require_auth),
) -> dict[str, Any]:
    """Read the effective C-end entitlement for the current account."""
    binding = _require_binding(payload)
    try:
        return await fetch_entitlement(
            str(binding.get("orgId") or ""),
            str(binding.get("userId") or ""),
            feature,
        )
    except K12SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/entitlements/consume")
async def k12_consume_entitlement(
    body: EntitlementConsumeRequest,
    payload=Depends(require_auth),
) -> dict[str, Any]:
    """Consume one unit of a C-end entitlement; ``event_id`` is idempotent."""
    binding = _require_binding(payload)
    try:
        return await consume_k12_entitlement(
            str(binding.get("orgId") or ""),
            str(binding.get("userId") or ""),
            body.feature,
            body.event_id,
        )
    except K12SyncError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.delete("/users/{username}")
async def k12_delete_user(username: str, request: Request) -> dict[str, Any]:
    """Delete a DeepTutor account, grants and workspace on main-app request."""
    verify_sync_request(request)

    from deeptutor.multi_user.identity import delete_avatar_file, delete_user, get_user
    from deeptutor.services.path_service import PathService

    record = get_user(username)
    if record is None:
        remove_binding(username)
        return {"ok": True, "deleted": False, "username": username}

    user_id = str(record.get("id") or "")
    delete_user(username)

    if user_id:
        data_root = PathService.get_instance().workspace_root
        grants = data_root / "system" / "grants" / f"{user_id}.json"
        try:
            grants.unlink(missing_ok=True)
        except OSError:
            logger.warning("Could not remove grants for %s", user_id)
        shutil.rmtree(data_root / "users" / user_id, ignore_errors=True)
        try:
            delete_avatar_file(user_id)
        except Exception:
            logger.warning("Could not remove avatar for %s", user_id, exc_info=True)

    remove_binding(username)
    logger.info("Deleted DeepTutor account %s (%s) at main-app request", username, user_id)
    return {"ok": True, "deleted": True, "username": username, "user_id": user_id}
