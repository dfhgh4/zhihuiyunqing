"""HMAC-signed HTTP client for the K12 main-app sync API."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
import uuid
from typing import Any
from urllib.parse import urlencode

import httpx

_DEFAULT_BASE = "http://127.0.0.1:3000"
_DEFAULT_TIMEOUT_SECONDS = 30.0


class K12SyncError(RuntimeError):
    """Raised when the main app rejects or cannot serve a sync request."""

    def __init__(self, message: str, *, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def _api_base() -> str:
    return (os.environ.get("K12_API_URL") or _DEFAULT_BASE).strip().rstrip("/")


def _secret() -> str:
    return (os.environ.get("K12_SYNC_SECRET") or "").strip()


def _timeout() -> float:
    try:
        return float(os.environ.get("K12_SYNC_TIMEOUT_SECONDS") or _DEFAULT_TIMEOUT_SECONDS)
    except ValueError:
        return _DEFAULT_TIMEOUT_SECONDS


def sync_configured() -> bool:
    return bool(_api_base() and _secret())


def sign_sync_request(
    method: str,
    path_with_query: str,
    body: bytes = b"",
    *,
    timestamp: int | None = None,
) -> str:
    """Build ``x-deeptutor-sync-key: t=<unix>,v1=<hex>`` for a request."""
    secret = _secret()
    if not secret:
        raise K12SyncError("K12_SYNC_SECRET is not configured", status_code=503)
    ts = str(int(timestamp if timestamp is not None else time.time()))
    digest = hashlib.sha256(body).hexdigest()
    payload = f"{method.upper()}\n{path_with_query}\n{ts}\n{digest}".encode()
    signature = hmac.new(secret.encode(), payload, hashlib.sha256).hexdigest()
    return f"t={ts},v1={signature}"


async def _request(
    method: str,
    path_with_query: str,
    *,
    body: bytes = b"",
) -> dict[str, Any]:
    if not sync_configured():
        raise K12SyncError(
            "K12 sync is not configured (K12_API_URL / K12_SYNC_SECRET)",
            status_code=503,
        )
    headers = {
        "x-deeptutor-sync-key": sign_sync_request(method, path_with_query, body),
    }
    if body:
        headers["content-type"] = "application/json"
    try:
        async with httpx.AsyncClient(timeout=_timeout()) as client:
            response = await client.request(
                method,
                f"{_api_base()}{path_with_query}",
                headers=headers,
                content=body or None,
            )
    except httpx.HTTPError as exc:
        raise K12SyncError(f"Main app request failed: {exc}") from exc

    if not 200 <= response.status_code < 300:
        detail = ""
        try:
            payload = response.json()
            detail = str(payload.get("message") or payload.get("detail") or "")
        except ValueError:
            detail = response.text[:200]
        raise K12SyncError(
            f"Main app returned {response.status_code}: {detail}".strip(),
            status_code=502 if response.status_code >= 500 else 400,
        )

    try:
        data = response.json()
    except ValueError as exc:
        raise K12SyncError("Main app returned invalid JSON") from exc
    if not isinstance(data, dict):
        raise K12SyncError("Main app returned an unexpected payload")
    return data


async def fetch_curriculum(org_id: str, version: str | None = None) -> dict[str, Any]:
    query: dict[str, str] = {"orgId": org_id}
    if version:
        query["version"] = version
    return await _request("GET", f"/api/integrations/deeptutor/curriculum?{urlencode(query)}")


async def fetch_mastery(org_id: str, user_id: str) -> dict[str, Any]:
    query = {"orgId": org_id, "userId": user_id}
    return await _request("GET", f"/api/integrations/deeptutor/mastery?{urlencode(query)}")


async def post_attempt_event(event: dict[str, Any]) -> dict[str, Any]:
    """Report one practice attempt; the main app re-grades and returns mastery."""
    body = json.dumps(event, ensure_ascii=False, separators=(",", ":")).encode()
    return await _request("POST", "/api/integrations/deeptutor/events", body=body)


async def post_content_item(content: dict[str, Any]) -> dict[str, Any]:
    """Submit generated content as a draft for main-app review."""
    body = json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode()
    return await _request("POST", "/api/integrations/deeptutor/content", body=body)


async def fetch_entitlement(
    org_id: str,
    user_id: str,
    feature: str = "ai_tutor",
) -> dict[str, Any]:
    """Read the effective C-end entitlement (personal first, then org)."""
    query = {"orgId": org_id, "userId": user_id, "feature": feature}
    return await _request("GET", f"/api/integrations/deeptutor/entitlements?{urlencode(query)}")


async def consume_entitlement(
    org_id: str,
    user_id: str,
    feature: str = "ai_tutor",
    event_id: str | None = None,
) -> dict[str, Any]:
    """Consume one entitlement unit; ``event_id`` makes the call idempotent."""
    payload = {
        "eventId": event_id or str(uuid.uuid4()),
        "orgId": org_id,
        "userId": user_id,
        "feature": feature,
    }
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    return await _request(
        "POST",
        "/api/integrations/deeptutor/entitlements/consume",
        body=body,
    )
