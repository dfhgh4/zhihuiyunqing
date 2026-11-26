"""External SSO for the K12 main application.

The main app signs a short-lived HS256 ticket; this endpoint verifies it,
maps the external user to a DeepTutor account and sets the normal ``dt_token``
cookie. DeepTutor remains the owner of its sessions, memory and knowledge
bases, while the main app owns identity and curriculum data.
"""

from __future__ import annotations

import logging
import os
import secrets
import sqlite3
import threading
import time
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import RedirectResponse
from jose import JWTError, jwt

from deeptutor.api.routers.auth import _COOKIE_MAX_AGE, _cookie_attrs
from deeptutor.k12_sync.bindings import save_binding
from deeptutor.multi_user.grants import grant_path, load_grant, save_grant
from deeptutor.multi_user.identity import get_user, save_user
from deeptutor.multi_user.model_access import admin_catalog, is_owner_bound
from deeptutor.services.auth import AUTH_ENABLED, create_token, hash_password, set_role

router = APIRouter()
logger = logging.getLogger(__name__)

# jti 重放表：配置 K12_SSO_JTI_DB 后使用 SQLite 共享存储，支持多进程/多 worker；
# 未配置时回退单进程内存表，仅适合本地开发。
_USED_JTI: dict[str, float] = {}
_JTI_TTL_SECONDS = 120
_JTI_LOCK = threading.Lock()
_JTI_CONN: sqlite3.Connection | None = None


def _jti_connection() -> sqlite3.Connection | None:
    global _JTI_CONN
    path = os.environ.get("K12_SSO_JTI_DB", "").strip()
    if not path:
        return None
    with _JTI_LOCK:
        if _JTI_CONN is None:
            _JTI_CONN = sqlite3.connect(
                path, check_same_thread=False, timeout=5
            )
            _JTI_CONN.execute("PRAGMA journal_mode=WAL")
            _JTI_CONN.execute(
                """
                CREATE TABLE IF NOT EXISTS used_jti (
                    jti TEXT PRIMARY KEY,
                    expires_at REAL NOT NULL
                )
                """
            )
            _JTI_CONN.commit()
        return _JTI_CONN


def _consume_jti_memory(jti: str) -> bool:
    now = time.time()
    for key, expires_at in list(_USED_JTI.items()):
        if expires_at <= now:
            _USED_JTI.pop(key, None)
    if jti in _USED_JTI:
        return False
    _USED_JTI[jti] = now + _JTI_TTL_SECONDS
    return True


def _consume_jti(jti: str) -> bool:
    now = time.time()
    conn = _jti_connection()
    if conn is not None:
        with _JTI_LOCK:
            try:
                conn.execute("DELETE FROM used_jti WHERE expires_at <= ?", (now,))
                conn.execute(
                    "INSERT INTO used_jti (jti, expires_at) VALUES (?, ?)",
                    (jti, now + _JTI_TTL_SECONDS),
                )
                conn.commit()
                return True
            except sqlite3.IntegrityError:
                conn.rollback()
                return False
            except sqlite3.Error:
                conn.rollback()
                logger.warning(
                    "jti 共享存储不可用，回退单进程重放表", exc_info=True
                )
    return _consume_jti_memory(jti)


def _sso_secret() -> str:
    return os.environ.get("K12_SSO_SECRET", "").strip()


def _admin_emails() -> set[str]:
    raw = os.environ.get("K12_SSO_ADMIN_EMAILS", "")
    return {item.strip().lower() for item in raw.split(",") if item.strip()}


def _allowed_redirect_origins(request: Request) -> set[str]:
    raw = os.environ.get("K12_SSO_REDIRECT_ORIGINS", "")
    origins = {
        item.strip().rstrip("/")
        for item in raw.split(",")
        if item.strip().startswith(("http://", "https://"))
    }
    origins.add(str(request.base_url).rstrip("/"))
    return origins


def _safe_redirect(request: Request, target: str | None) -> str:
    if not target:
        return "/"
    parsed = urlparse(target)
    if parsed.scheme not in {"http", "https"}:
        return "/"
    origin = f"{parsed.scheme}://{parsed.netloc}"
    if origin.rstrip("/") not in _allowed_redirect_origins(request):
        return "/"
    return target


def _ensure_default_llm_grant(record: dict) -> None:
    """为首次 SSO 登录的账号补上部署当前生效的默认 LLM 授权。

    主应用负责身份与权益，DeepTutor 负责会话与生成。SSO 账号默认没有模型授权，
    首次进入聊天页会被锁定；这里只在账号还没有授权文件时写入默认模型，
    已有授权文件（包括管理员显式清空模型）不会被覆盖。
    """
    user_id = str(record.get("id") or "").strip()
    if not user_id:
        return
    if grant_path(user_id).exists():
        return

    grant = load_grant(user_id)
    catalog = admin_catalog()
    llm = (catalog.get("services") or {}).get("llm") or {}
    profile_id = str(llm.get("active_profile_id") or "").strip()
    model_id = str(llm.get("active_model_id") or "").strip()
    if not profile_id or not model_id:
        return

    profile = next(
        (
            item
            for item in (llm.get("profiles") or [])
            if str(item.get("id") or "") == profile_id
        ),
        None,
    )
    if profile is None or is_owner_bound(profile):
        return

    grant.setdefault("models", {})["llm"] = [
        {"profile_id": profile_id, "model_ids": [model_id]}
    ]
    save_grant(user_id, grant)


@router.get("/sso")
async def external_sso(
    request: Request,
    ticket: str = Query(..., min_length=20),
    redirect: str | None = Query(default=None),
) -> RedirectResponse:
    """Verify a main-app ticket and establish a DeepTutor session."""
    if not AUTH_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="DeepTutor auth is disabled; enable auth before using SSO",
        )

    secret = _sso_secret()
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="K12_SSO_SECRET is not configured",
        )

    try:
        payload = jwt.decode(
            ticket,
            secret,
            algorithms=["HS256"],
            audience="deeptutor",
            issuer="k12",
        )
    except JWTError as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired SSO ticket",
        ) from error

    subject = str(payload.get("sub") or "").strip()
    email = str(payload.get("email") or "").strip().lower()
    if not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="SSO ticket is missing subject",
        )

    jti = str(payload.get("jti") or "").strip()
    if not jti or not _consume_jti(jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="SSO ticket has already been used",
        )

    username = email or f"k12_{subject}"
    existing = get_user(username)
    if existing is None:
        save_user(
            username,
            hash_password(secrets.token_urlsafe(32)),
            role="user",
            preset="standard",
        )
        # The first account is auto-promoted by the shared user store; SSO
        # accounts stay normal users unless explicitly allowlisted.
        desired_role = "admin" if email in _admin_emails() else "user"
        set_role(username, desired_role)

    record = get_user(username) or {}
    role = str(record.get("role") or "user")
    if role != "admin":
        try:
            _ensure_default_llm_grant(record)
        except Exception:  # noqa: BLE001 - SSO 不因模型授权失败而中断
            logger.warning("Failed to grant default LLM access for %s", username, exc_info=True)
    # Persist the main-app identity so the K12 sync adapter can pull
    # curriculum and mastery for this account's active org. ``subject`` is the
    # main-app user id; DeepTutor's own record id is a different namespace.
    org_id = str(payload.get("orgId") or "").strip()
    if org_id:
        save_binding(
            username,
            user_id=subject,
            org_id=org_id,
            email=email,
            org_type=str(payload.get("orgType") or ""),
        )
    token = create_token(username, role, str(record.get("id") or ""))

    response = RedirectResponse(_safe_redirect(request, redirect), status_code=302)
    response.set_cookie(value=token, max_age=_COOKIE_MAX_AGE, **_cookie_attrs())
    response.headers["Cache-Control"] = "no-store"
    return response
