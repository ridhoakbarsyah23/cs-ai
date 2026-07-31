"""Transport-neutral models shared by chat flow handlers."""

from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass(frozen=True)
class ChatResult:
    """A completed chat decision before it is serialized by Flask."""

    reply: str
    intent: str
    agent: str
    profile_updates: dict[str, Any] = field(default_factory=dict)
    summary: Optional[str] = ''
    needs_handoff: bool = False
    extra_meta: dict[str, Any] = field(default_factory=dict)
