"""Profile and customer identity helpers."""

import html
import re


PROFILE_PROMPT_LABELS = {
    'summary': 'Ringkasan percakapan permanent',
    'name': 'Nama customer',
    'age': 'Usia',
    'customer_context': 'Konteks customer',
    'complaint': 'Keluhan utama',
    'complaint_detail': 'Detail keluhan',
    'duration': 'Durasi',
    'diabetes': 'Diabetes/gula darah',
    'hypertension': 'Tensi/hipertensi',
    'heart_issue': 'Riwayat jantung',
    'medication': 'Obat rutin',
    'sleep': 'Pola tidur',
    'smoking': 'Rokok',
    'stress': 'Stres',
    'lifestyle': 'Gaya hidup',
    'red_flags': 'Red flag',
    'last_offer': 'Penawaran terakhir',
    'objection': 'Keberatan',
    'order_readiness': 'Kesiapan order',
    'conversation_mode': 'Mode percakapan aktif',
    'consultation_topic': 'Topik konsultasi aktif',
    'consultation_stage': 'Tahap konsultasi',
    'consultation_goal': 'Tujuan customer',
    'next_question': 'Pertanyaan berikutnya',
    'asked_questions': 'Yang sudah ditanyakan',
    'active_flow': 'Flow aktif',
    'active_stage': 'Stage aktif',
    'last_question_id': 'Pertanyaan terakhir',
    'pending_slot': 'Slot yang sedang diminta',
    'last_offer_type': 'Jenis penawaran terakhir',
    'state_confidence': 'Confidence state',
    'pending_order_name': 'Nama pending order',
    'pending_order_phone': 'HP pending order',
    'pending_order_payment': 'Pembayaran pending order',
    'pending_order_product': 'Produk pending order',
    'pending_order_total': 'Total pending order',
}


def normalize_profile(profile):
    if isinstance(profile, dict) and isinstance(profile.get('profile'), dict):
        merged = dict(profile.get('profile') or {})
        if profile.get('summary'):
            merged['summary'] = profile.get('summary')
        return merged
    return profile if isinstance(profile, dict) else {}


def profile_to_prompt(profile):
    profile = normalize_profile(profile)
    if not profile:
        return "Belum ada konteks permanent."

    lines = []
    for key, label in PROFILE_PROMPT_LABELS.items():
        value = profile.get(key)
        if value not in (None, '', [], {}):
            lines.append(f"- {label}: {value}")
    return '\n'.join(lines) if lines else "Belum ada konteks permanent."


def clean_person_name(name):
    name = re.sub(r'[^a-zA-Z\s.\'-]', '', str(name or '')).strip()
    name = re.sub(r'\s+', ' ', name)
    if not name or len(name) > 40:
        return ''
    blocked = {'kamu', 'anda', 'saya', 'aku', 'gue', 'gua', 'nama', 'siapa'}
    parts = [part for part in name.split() if part.lower() not in blocked]
    if not parts:
        return ''
    return ' '.join(part[:1].upper() + part[1:].lower() for part in parts)


def extract_name_from_text(raw_text):
    text = html.unescape(str(raw_text or '')).strip()
    patterns = [
        r'\b(?:nama\s+(?:saya|sy|aku|ak|ku)|namaku|aku\s+namanya|saya\s+namanya)\s+([a-zA-Z][a-zA-Z\s.\'-]{1,40})',
        r'\b(?:panggil\s+(?:saya|aku|ak)|dipanggil)\s+([a-zA-Z][a-zA-Z\s.\'-]{1,40})',
    ]
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            return clean_person_name(match.group(1))
    return ''


def is_name_question(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    return bool(re.search(r'\b(nama\s+(saya|sy|aku|ak|ku)|namaku|ingat\s+nama|nama\s+gue|nama\s+gua)\b', lower)) and (
        '?' in lower or any(term in lower for term in ['siapa', 'ingat', 'masih'])
    )


def is_identity_question(raw_text):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    return bool(re.search(
        r'\b(nama\s+kamu\s+siapa|kamu\s+siapa|ini\s+siapa|dengan\s+siapa|admin\s+siapa|cs\s+siapa|bot\s+apa)\b',
        lower,
        re.IGNORECASE
    ))


def is_identity_plus_consultation(
    raw_text,
    is_consultation_request_fn,
    has_male_health_signal_fn,
    has_general_health_signal_fn,
):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    return is_identity_question(lower) and (
        is_consultation_request_fn(lower)
        or has_male_health_signal_fn(lower)
        or has_general_health_signal_fn(lower)
        or re.search(r'\b(konsultasi|konsul|consult|consul)\s*(dulu|dl|aja)?\b', lower)
    )


def is_likely_name_answer(raw_text):
    text = html.unescape(str(raw_text or '')).strip()
    if not text or len(text) > 40 or '?' in text:
        return False
    lower = text.lower()
    if re.search(r'\b(halo|hai|jualan|produk|konsultasi|stamina|ereksi|burung|loyo|harga|order|pesan|beli|admin|sendiri|saya\s+sendiri|aku\s+sendiri)\b', lower):
        return False
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z\s.'-]{1,40}", text):
        return False
    words = text.split()
    return 1 <= len(words) <= 3


def assistant_asked_name(history, last_assistant_message_fn):
    last_ai = last_assistant_message_fn(history).lower()
    return bool(re.search(
        r'(boleh.*nama|sebutkan\s+nama|beritahu.*nama|nama\s+kakak|nama\s+kamu|siapa\s+namanya)',
        last_ai,
        re.IGNORECASE
    ))
