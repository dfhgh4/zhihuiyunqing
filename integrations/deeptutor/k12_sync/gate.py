"""Chat-time entitlement gate backed by the K12 main app.

Each user turn in the AI study space consumes one unit of the ``ai_tutor``
feature. Accounts without an SSO binding (for example a standalone DeepTutor
deployment) are never blocked.
"""

from __future__ import annotations

import logging
import os

from .bindings import get_binding
from .client import K12SyncError, consume_entitlement, sync_configured

logger = logging.getLogger(__name__)

EXHAUSTED_MESSAGE = "AI 学习额度已用完，请到主应用查看权益或升级套餐。"
UNAVAILABLE_MESSAGE = "AI 学习额度校验失败，请稍后再试。"


def _feature() -> str:
    return (os.environ.get("K12_ENTITLEMENT_FEATURE") or "ai_tutor").strip() or "ai_tutor"


def _fail_closed() -> bool:
    return (os.environ.get("K12_ENTITLEMENT_FAIL_CLOSED") or "").strip() == "1"


async def check_chat_entitlement(username: str | None) -> tuple[bool, str]:
    """Consume one chat unit. Returns ``(allowed, message)``."""
    binding = get_binding(username)
    if not binding or not sync_configured():
        return True, ""

    org_id = str(binding.get("orgId") or "").strip()
    user_id = str(binding.get("userId") or "").strip()
    if not org_id or not user_id:
        return True, ""

    try:
        result = await consume_entitlement(org_id, user_id, _feature())
    except K12SyncError as exc:
        logger.warning("K12 entitlement check failed for %s: %s", username, exc)
        return (False, UNAVAILABLE_MESSAGE) if _fail_closed() else (True, "")

    if bool(result.get("allowed", True)):
        return True, ""
    return False, EXHAUSTED_MESSAGE
