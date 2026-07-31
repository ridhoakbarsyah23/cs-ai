"""Customer memory extraction and summary helpers."""

import html
import re
from dataclasses import dataclass
from typing import Callable

from . import consultation_helpers


@dataclass(frozen=True)
class MemoryDeps:
    extract_name_from_text: Callable
    has_male_health_signal: Callable
    has_general_health_signal: Callable
    is_consultation_request: Callable
    has_male_vitality_goal: Callable
    extract_duration_value: Callable
    detect_red_flags: Callable
    has_pattern: Callable
    order_patterns: list
    normalize_profile: Callable


def infer_yes_no(lower, positive_terms):
    return consultation_helpers.infer_yes_no(lower, positive_terms)


def extract_memory_updates(raw_text, intent, deps):
    text = html.unescape(str(raw_text or ''))
    lower = text.lower()
    updates = {}
    name = deps.extract_name_from_text(text)
    if name:
        updates['name'] = name

    if (
        intent == 'male_health'
        or deps.has_male_health_signal(lower)
        or deps.has_general_health_signal(lower)
        or deps.is_consultation_request(lower)
    ):
        if any(x in lower for x in ['istri', 'suami saya', 'suamiku']):
            updates['customer_context'] = 'pasangan bertanya untuk suami'
        else:
            updates['customer_context'] = 'customer pria langsung atau belum diketahui'

        complaints = []
        negative_risk_answer = consultation_helpers.is_negative_risk_answer(lower)
        if any(x in lower for x in ['burung', 'ereksi', 'kurang keras', 'gak keras', 'tidak keras', 'loyo', 'letoy']):
            complaints.append('ereksi/vitalitas kurang maksimal')
        if any(x in lower for x in ['greng', 'joss', 'jos', 'perkasa', 'kurang mantap']):
            complaints.append('stamina/vitalitas hubungan')
        if any(x in lower for x in ['cepat keluar', 'cepet keluar', 'ejakulasi dini']):
            complaints.append('ejakulasi cepat')
        if any(x in lower for x in ['gairah', 'libido']):
            complaints.append('gairah/libido turun')
        if any(x in lower for x in ['stamina', 'capek', 'lemes', 'lelah', 'kurang tenaga']):
            complaints.append('stamina mudah drop')
        if any(x in lower for x in ['pegal', 'linu', 'nyeri sendi', 'nyeri otot', 'sendi', 'otot', 'badan sakit']):
            complaints.append('pegal/linu')
        if any(x in lower for x in ['maag', 'asam lambung', 'gerd', 'lambung', 'ulu hati']):
            complaints.append('maag/asam lambung')
        if any(x in lower for x in ['mual', 'pusing', 'sakit kepala']):
            complaints.append('mual/pusing')
        if not negative_risk_answer and any(x in lower for x in ['tensi', 'hipertensi', 'darah tinggi', 'tekanan darah']):
            complaints.append('keluhan terkait tensi')
        if any(x in lower for x in ['begadang', 'kurang tidur', 'susah tidur']):
            complaints.append('pola tidur kurang baik')
        if complaints:
            updates['complaint'] = ', '.join(dict.fromkeys(complaints))
            updates['complaint_detail'] = text[:300]
        if deps.has_male_vitality_goal(lower):
            updates['consultation_goal'] = 'ingin stamina/vitalitas lebih prima'

    age = re.search(r'\b(?:umur|usia|usia\s+saya|saya)\s*(\d{2})\s*(?:tahun|th|thn)?\b', lower)
    if not age:
        age = re.search(r'\b(\d{2})\s*(?:tahun|th|thn)\b', lower)
    if age:
        try:
            age_val = int(age.group(1))
            if 18 <= age_val <= 80:
                updates['age'] = str(age_val)
        except Exception:
            pass

    duration = deps.extract_duration_value(lower)
    if duration:
        updates['duration'] = duration

    if consultation_helpers.is_negative_risk_answer(lower):
        updates['diabetes'] = 'tidak'
        updates['hypertension'] = 'tidak'
        updates['heart_issue'] = 'tidak'
        updates['medication'] = 'tidak ada'
    else:
        diabetes = infer_yes_no(lower, ['diabetes', 'gula darah', 'kencing manis'])
        if diabetes:
            updates['diabetes'] = diabetes
        hypertension = infer_yes_no(lower, ['hipertensi', 'darah tinggi', 'tensi'])
        if hypertension:
            updates['hypertension'] = hypertension
        heart = infer_yes_no(lower, ['jantung', 'nitrat', 'isosorbid'])
        if heart:
            updates['heart_issue'] = heart

        if any(x in lower for x in ['obat rutin', 'minum obat', 'obat dokter']):
            updates['medication'] = text[:160]
    if any(x in lower for x in ['begadang', 'kurang tidur', 'tidur']):
        updates['sleep'] = text[:160]
    smoking = infer_yes_no(lower, ['rokok', 'merokok', 'perokok'])
    if smoking:
        updates['smoking'] = smoking
    if any(x in lower for x in ['stres', 'stress', 'banyak pikiran', 'tekanan kerja']):
        updates['stress'] = text[:160]

    red_flags = deps.detect_red_flags(lower)
    if red_flags:
        updates['red_flags'] = ', '.join(red_flags)
    if deps.has_pattern(lower, deps.order_patterns):
        updates['order_readiness'] = 'mulai berminat order'

    return updates


def get_memory_summary(profile, normalize_profile_fn):
    profile = normalize_profile_fn(profile)
    summary = str(profile.get('summary', '') or '').strip()
    return summary[:1600]


def _clip_text(value, limit=180):
    text = html.unescape(str(value or "")).strip()
    text = re.sub(r"\s+", " ", text)
    if len(text) <= limit:
        return text
    return text[:limit].rstrip() + "..."


def _detect_package_text(*values):
    text = " ".join(str(value or "") for value in values).lower()
    mentions_one = re.search(r"\b(1|satu)\s*(box|bok|paket)?\b|\b99\b|\byang\s+satu\b|\bsatu\s+aja\b", text)
    mentions_two = re.search(r"\b(2|dua)\s*(box|bok|paket)?\b|\b159\b", text)
    generic_choice = re.search(r"\b1\s*box\s*(atau|/)\s*2\s*box\b|\bpaket\s+1\s*box\s*(atau|/)\s*2\s*box\b", text)
    if mentions_one and mentions_two and generic_choice:
        return ""
    if mentions_two and not mentions_one:
        return "2 box"
    if mentions_one and not mentions_two:
        return "1 box"
    return ""

def _detect_payment_text(*values):
    text = " ".join(str(value or "") for value in values).lower()
    has_cod = re.search(r"\b(cod|bayar\s+di\s+tempat)\b", text)
    has_transfer = re.search(r"\b(tf|transfer|trf|rekening)\b", text)
    if has_cod and has_transfer:
        return "COD atau transfer"
    if has_cod:
        return "COD"
    if has_transfer:
        return "transfer"
    return ""


def _order_lead_summary(user_msg, assistant_reply, profile_updates):
    updates = profile_updates or {}
    package = _detect_package_text(user_msg) or _detect_package_text(assistant_reply)
    payment = _detect_payment_text(user_msg) or _detect_payment_text(assistant_reply)

    details = []
    if package:
        details.append(f"pilihan paket: {package}")
    if payment:
        details.append(f"pembayaran: {payment}")
    if updates.get("complaint"):
        details.append(f"keluhan/kebutuhan: {updates.get('complaint')}")
    if updates.get("duration"):
        details.append(f"durasi: {updates.get('duration')}")

    active_stage = updates.get("active_stage") or ""
    pending_slot = updates.get("pending_slot") or ""
    if active_stage == "awaiting_order_form" or pending_slot == "order_form":
        next_step = "menunggu customer isi form order"
    elif active_stage == "order_form_received":
        next_step = "data order sudah diterima, perlu cek alamat/ongkir/pembayaran"
    elif active_stage == "payment_info":
        next_step = "customer sedang tanya metode pembayaran"
    else:
        next_step = "follow up minat order dan arahkan isi form"

    lines = [
        "Lead order: customer menunjukkan minat order Sukumba.",
        f"Customer terakhir: {_clip_text(user_msg, 220)}",
        f"Respon AI: {_clip_text(assistant_reply, 260)}",
    ]
    if details:
        lines.append("Info lead: " + "; ".join(details[:5]) + ".")
    lines.append(f"Next step CS: {next_step}.")
    return "\n".join(lines)


def fallback_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent):
    existing_summary = str(existing_summary or '').strip()
    facts = []
    for key, value in (profile_updates or {}).items():
        if value not in (None, '', [], {}):
            facts.append(f"{key}: {value}")

    latest = f"Update terakhir ({intent}): "
    if facts:
        latest += '; '.join(facts[:8])
    else:
        latest += f"Customer: {str(user_msg or '')[:180]} | CS: {str(assistant_reply or '')[:180]}"

    if existing_summary:
        summary = f"{existing_summary}\n{latest}"
    else:
        summary = latest
    return summary[-1400:].strip()


def update_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent, agent=None, cfg=None):
    if intent in {"order", "order_form", "payment_info"}:
        lead_summary = _order_lead_summary(user_msg, assistant_reply, profile_updates)
        if existing_summary:
            return f"{existing_summary}\n{lead_summary}"[-1400:].strip()
        return lead_summary[-1400:].strip()
    return fallback_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent)
