"""Verification for service-to-service calls signed by the K12 main app."""

from __future__ import annotations

import hashlib
import hmac
import os
import time

from fastapi import HTTPException, Request, status

MAX_SKEW_SECONDS = 300


def _secret() -> str:
    return (os.environ.get("K12_SYNC_SECRET") or "").strip()


def _parse_header(value: str) -> tuple[int, str] | None:
    parts: dict[str, str] = {}
    for item in value.split(","):
        key, _, raw = item.strip().partition("=")
        if key and raw:
            parts[key] = raw
    try:
        timestamp = int(parts["t"])
    except (KeyError, ValueError):
        return None
    signature = parts.get("v1")
    if not signature:
        return None
    return timestamp, signature


def verify_sync_request(request: Request, body: bytes = b"") -> None:
    """Verify ``x-deeptutor-sync-key`` against the raw request path and body."""
    secret = _secret()
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="K12_SYNC_SECRET is not configured",
        )

    header = request.headers.get("x-deeptutor-sync-key")
    parsed = _parse_header(header) if header else None
    if parsed is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or malformed sync signature",
        )

    timestamp, signature = parsed
    if abs(int(time.time()) - timestamp) > MAX_SKEW_SECONDS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sync signature expired",
        )

    digest = hashlib.sha256(body).hexdigest()
    query = request.url.query
    candidates: set[str] = {request.url.path}
    raw_path = request.scope.get("raw_path")
    if raw_path:
        candidates.add(raw_path.decode("latin-1"))

    for candidate in candidates:
        path = f"{candidate}?{query}" if query else candidate
        payload = f"{request.method.upper()}\n{path}\n{timestamp}\n{digest}".encode()
        expected = hmac.new(secret.encode(), payload, hashlib.sha256).hexdigest()
        if hmac.compare_digest(expected, signature):
            return

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Sync signature mismatch",
    )
