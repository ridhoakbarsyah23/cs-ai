"""Policy helpers for deciding how consultation replies should be generated."""

from dataclasses import dataclass
import html
import re


_NERVE_CONSULT_RE = re.compile(r"\bsaraf\s+(?:ke)?jepit\b|\bsaraf\s+terjepit\b", re.IGNORECASE)
_DURATION_ONLY_RE = re.compile(
    r"^\s*(?:sudah|udah|udh|sekitar|kurang\s+lebih|kurleb)?\s*"
    r"(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\s*"
    r"(?:hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)"
    r"\s*(?:kak|min|ya|yah)?[.!?\s]*$",
    re.IGNORECASE,
)

NERVE_CONTEXT_PROMPT = (
    "\nKonteks khusus saraf kejepit:\n"
    "- Jawab natural sebagai Syifa, bukan template kaku.\n"
    "- Jangan menebak lokasi tubuh. Kalau customer belum menyebut lokasi, tanyakan bagian yang terasa.\n"
    "- Jangan mengubah pertanyaan screening sebelumnya menjadi fakta customer. "
    "Kesemutan/kebas, nyeri menjalar, lemah, atau sulit jalan hanya disebut sebagai hal yang perlu dicek, "
    "bukan gejala yang sudah dialami, kecuali customer eksplisit bilang.\n"
    "- Kalau customer hanya menjawab durasi, akui durasinya lalu tanyakan lokasi dan tanda berat secara ringkas.\n"
    "- Jika jawaban perlu lebih dari satu topik, pisahkan paragraf agar bisa dikirim beberapa bubble WhatsApp.\n"
)


@dataclass(frozen=True)
class ConsultationGenerationContext:
    raw_text: str
    lower_text: str
    profile_text: str
    history_text: str
    explicit_nerve: bool
    nerve_context: bool
    duration_only: bool


def _history_text(history, limit=6):
    return " ".join(
        str(item.get("content", "") or "")
        for item in (history or [])[-limit:]
        if isinstance(item, dict)
    )


def _profile_text(profile):
    profile = profile if isinstance(profile, dict) else {}
    return " ".join([
        str(profile.get("complaint") or ""),
        str(profile.get("complaint_detail") or ""),
        str(profile.get("summary") or ""),
    ])


def build_consultation_generation_context(msg, history=None, profile=None):
    raw_text = str(msg or "")
    lower = html.unescape(raw_text).lower().strip()
    profile_context = _profile_text(profile).lower()
    history_context = _history_text(history).lower()
    combined = f"{profile_context} {history_context}"
    explicit_nerve = bool(_NERVE_CONSULT_RE.search(lower))
    nerve_context = explicit_nerve or bool(_NERVE_CONSULT_RE.search(combined))
    return ConsultationGenerationContext(
        raw_text=raw_text,
        lower_text=lower,
        profile_text=profile_context,
        history_text=history_context,
        explicit_nerve=explicit_nerve,
        nerve_context=nerve_context,
        duration_only=bool(_DURATION_ONLY_RE.fullmatch(lower)),
    )


def should_use_llm_first(context):
    return bool(context.nerve_context and (context.explicit_nerve or context.duration_only))


def llm_first_prompt_note(context):
    if should_use_llm_first(context) and context.nerve_context:
        return NERVE_CONTEXT_PROMPT
    return ""
