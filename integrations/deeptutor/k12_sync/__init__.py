"""K12 main-app read-only sync adapter.

DeepTutor owns sessions, memory and knowledge bases. The main app owns
identity, curriculum, questions and mastery. This package pulls read-only
snapshots from the main app over an HMAC-signed service channel.
"""

from .bindings import get_binding, save_binding
from .client import (
    K12SyncError,
    consume_entitlement,
    fetch_curriculum,
    fetch_entitlement,
    fetch_mastery,
    post_attempt_event,
    post_content_item,
    sync_configured,
)

__all__ = [
    "K12SyncError",
    "consume_entitlement",
    "fetch_curriculum",
    "fetch_entitlement",
    "fetch_mastery",
    "get_binding",
    "post_attempt_event",
    "post_content_item",
    "save_binding",
    "sync_configured",
]
