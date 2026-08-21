"""Consultation slot extraction helpers."""

import html
import re
from dataclasses import dataclass
from typing import Callable

from . import consultation_flow
from . import consultation_replies
from .patterns import CONSULT_QUESTION_IDS


_DURATION_RE = re.compile(
    r'\b(?:sudah|udah|udh|dari|selama)?\s*(?:sekitar|sktr|kurang\s+lebih)?\s*'
    r'(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*'
    r'(?:harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th)\b',
    re.IGNORECASE,
)


_NUMBER_WORDS = {
    'satu': 1,
    'se': 1,
    'dua': 2,
    'tiga': 3,
    'empat': 4,
    'lima': 5,
    'enam': 6,
    'tujuh': 7,
    'delapan': 8,
    'sembilan': 9,
    'sepuluh': 10,
    'sebelas': 11,
    'dua belas': 12,
    'tiga belas': 13,
    'empat belas': 14,
    'lima belas': 15,
}


def parse_indonesian_number(value):
    value = re.sub(r'\s+', ' ', str(value or '').lower()).strip()
    if value.isdigit():
        return int(value)
    return _NUMBER_WORDS.get(value)


_MALE_VITALITY_RE = (
    r'\b(vitalitas|gairah|libido|ereksi|kurang\s+keras|tidak\s+keras|gak\s+keras|'
    r'ga\s+keras|loyo|letoy|cepat\s+keluar|cepet\s+keluar|ejakulasi|'
    r'stamina\s+(?:pria|hubungan|ranjang)|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng|hubungan\s+badan|kurang\s+lama)\b'
)
_PAIN_RE = (
    r'\b(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|sendi|otot|lutut|'
    r'pinggang|punggung|bahu|kaki|betis|paha|telapak\s+kaki|badan|kesemutan|kebas|baal|saraf\s+(?:ke)?jepit|saraf\s+terjepit)\b'
)
_NEGATED_MALE_VITALITY_RE = (
    r'\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+'
    r'(?:ke\s+)?(?:arah\s+)?(?:masalah\s+)?(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b|'
    r'\b(?:sendi|otot|pegal|pegel|linu|nyeri|sakit|lutut|kaki|pinggang|punggung|bahu)\b.{0,60}'
    r'\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+'
    r'(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b'
)


def has_negated_male_vitality(text):
    lower = html.unescape(str(text or '')).lower()
    return bool(re.search(_NEGATED_MALE_VITALITY_RE, lower))


def consultation_complaint_family(text):
    """Return the consultation family explicitly mentioned in customer text."""
    lower = html.unescape(str(text or '')).lower()
    if re.search(r'\bsaraf\s+(?:ke)?jepit\b|\bsaraf\s+terjepit\b', lower):
        return 'pain'
    has_pain = bool(re.search(_PAIN_RE, lower))
    has_vitality = bool(re.search(_MALE_VITALITY_RE, lower))
    if has_pain and has_negated_male_vitality(lower):
        return 'pain'
    if has_vitality and not has_negated_male_vitality(lower):
        return 'male_vitality'
    if re.search(r'\b(maag|magg|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b', lower):
        return 'digestive'
    if has_pain:
        return 'pain'
    return ''


def last_assistant_asked_digestive(history=None):
    last_assistant = ""
    for item in reversed(history or []):
        if isinstance(item, dict) and item.get("role") == "assistant":
            last_assistant = html.unescape(str(item.get("content", "") or "")).lower()
            break
    if not last_assistant:
        return False
    digestive_terms = r"(maag|magg|asam\s+lambung|gerd|lambung|asam\s+naik|ulu\s+hati|kembung|begah|mual|sendawa|mulut\s+pahit)"
    question_terms = r"(berapa\s+lama|sudah\s+berapa|telat\s+makan|pedas|asam|kopi|teh|susu|stres|rebahan|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+dada|nyeri\s+berat|paling\s+terasa|keluhan)"
    return bool(re.search(
        digestive_terms + r".{0,240}" + question_terms + r"|" + question_terms + r".{0,240}" + digestive_terms,
        last_assistant,
    ))


def raw_has_pain_signal(raw_text):
    return bool(re.search(_PAIN_RE, html.unescape(str(raw_text or "")).lower()))


def profile_complaint_family(profile):
    profile = profile if isinstance(profile, dict) else {}
    family = consultation_complaint_family(' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('summary', '') or ''),
    ]))
    if family:
        return family
    if profile.get('consultation_topic') == 'male_vitality':
        return 'male_vitality'
    if profile.get('consultation_topic') in {'general_health', 'stamina_general', 'digestive'}:
        return profile.get('consultation_topic')
    return ''


def _last_assistant_asked_pain(history=None):
    last_assistant = ''
    for item in reversed(history or []):
        if isinstance(item, dict) and item.get('role') == 'assistant':
            last_assistant = html.unescape(str(item.get('content', '') or '')).lower()
            break
    if not last_assistant:
        return False
    pain_terms = (
        r'(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|'
        r'kaki|lutut|betis|paha|telapak|pinggang|punggung|bahu|tangan)'
    )
    followup_terms = (
        r'(berapa\s+lama|sudah\s+berapa|bagian\s+mana|paling\s+terasa|'
        r'biasanya|muncul|terasa|naik[-\s]*turun|tangga|jalan|berdiri|'
        r'aktivitas|aktifitas|istirahat|bengkak|kesemutan|kebas|nyeri\s+tajam|'
        r'susah\s+jalan|sulit\s+jalan)'
    )
    return bool(re.search(
        pain_terms + r'.{0,240}' + followup_terms + r'|' + followup_terms + r'.{0,240}' + pain_terms,
        last_assistant,
    ))


def _pain_followup_signal(text):
    lower = html.unescape(str(text or '')).lower()
    number_pattern = r'\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas'
    return bool(re.search(
        rf'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|'
        rf'\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih)?\s*(?:{number_pattern})\s*'
        rf'(?:hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b|'
        r'\b(saat|pas|ketika|kalau|kalo|setelah|sesudah|habis|abis|aktivitas|aktifitas|'
        r'jalan|berdiri|duduk|naik\s*turun|tangga|digerak(?:kan)?|bergerak|gerak|'
        r'bangun\s+tidur|pagi|malam|malem|sepanjang\s+hari|seharian|hilang\s+timbul|'
        r'kadang|bengkak|kesemutan|kebas|nyeri\s+tajam)\b',
        lower,
    ))


def _pain_context_active(profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    profile_text = ' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('summary', '') or ''),
    ])
    if consultation_complaint_family(profile_text) == 'pain':
        return True
    if profile.get('active_flow') == 'consultation' and (
        profile.get('pending_slot') == 'pain_detail'
        or profile.get('last_question_id') == 'ask_pain_detail'
        or profile.get('consultation_stage') in {'pain_detail', 'collect_duration', 'collect_trigger', 'screen_red_flags'}
    ):
        return True
    if _last_assistant_asked_pain(history):
        return True
    recent_user = ' '.join(
        str(item.get('content', '') or '')
        for item in (history or [])[-6:]
        if isinstance(item, dict) and item.get('role') == 'user'
    )
    return consultation_complaint_family(recent_user) == 'pain'


def _pain_locations(text):
    lower = html.unescape(str(text or '')).lower()
    locations = []
    for label, pattern in [
        ('telapak kaki', r'\btelapak\s+kaki\b'),
        ('lutut', r'\blutut\b'),
        ('betis', r'\bbetis\b'),
        ('paha', r'\bpaha\b'),
        ('kaki', r'\bkaki\b'),
        ('pinggang', r'\bpinggang\b'),
        ('punggung', r'\bpunggung\b'),
        ('bahu', r'\bbahu\b'),
        ('tangan', r'\btangan\b'),
        ('sendi', r'\bsendi\b'),
        ('otot', r'\botot\b'),
        ('badan', r'\bbadan\b'),
    ]:
        if re.search(pattern, lower):
            if label == 'kaki' and 'telapak kaki' in locations:
                continue
            locations.append(label)
    return locations


def _has_new_complaint_marker(text):
    lower = html.unescape(str(text or '')).lower()
    return bool(re.search(
        r'\b(akhir[-\s]*akhir\s+ini|belakangan\s+ini|sekarang|baru\s+ini|mulai\s+terasa|lagi\s+sering)\b',
        lower,
    ))


def _append_unique_detail(prior_detail, raw_text):
    prior = html.unescape(str(prior_detail or '')).strip()
    raw = html.unescape(str(raw_text or '')).strip()
    if not prior:
        return raw
    if not raw:
        return prior
    prior_norm = re.sub(r'\s+', ' ', prior.lower()).strip()
    raw_norm = re.sub(r'\s+', ' ', raw.lower()).strip()
    if raw_norm and raw_norm in prior_norm:
        return prior
    return f'{prior} {raw}'.strip()


def starts_new_complaint_without_duration(raw_text, profile=None):
    """True when a newly stated complaint must not inherit an older duration."""
    raw = html.unescape(str(raw_text or ''))
    new_family = consultation_complaint_family(raw)
    if not new_family or _DURATION_RE.search(raw):
        return False
    profile = profile if isinstance(profile, dict) else {}
    if not profile.get('duration'):
        return False

    old_family = profile_complaint_family(profile)
    raw_lower = raw.lower()
    prior_complaint_text = ' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('summary', '') or ''),
    ]).strip()
    if not prior_complaint_text and new_family == 'pain':
        return False
    if old_family and old_family != new_family:
        return True
    if new_family != 'pain':
        return bool(
            _has_new_complaint_marker(raw)
            or re.search(r'\b(saya|aku)\s+(ada|punya|mengalami|sering)\b', raw_lower)
        )

    has_explicit_pain_complaint = bool(re.search(
        r'\b(pegal|pegel|pagel|linu|ngilu|kaku|kemeng|encok|remuk|kram|sendi|otot|saraf\s+(?:ke)?jepit|saraf\s+terjepit)\b|\bnyeri\b(?!\s+tajam)|\bsakit\b(?!\s+tajam)',
        raw_lower,
    ))
    has_detail_answer_only = bool(
        not has_explicit_pain_complaint
        and re.search(
            r'\b(setelah|sesudah|habis|abis|saat|pas|ketika|kalau|kalo|aktivitas|aktifitas|jalan|berdiri|duduk|naik\s*turun|tangga|bangun\s+tidur|pagi|naik\s*turun|tangga|tidak\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|bengkak|kesemutan|kebas|nyeri\s+tajam|mengganggu\s+jalan|mengganggu\s+duduk)\b',
            raw_lower,
        )
    )
    raw_locations = set(_pain_locations(raw))
    profile_locations = set(_pain_locations(' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('summary', '') or ''),
    ])))
    if _has_new_complaint_marker(raw):
        return True
    if re.search(r'\b(tidak\s+ada|tdk\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|ngga\s+ada|aman|normal|cuma|hanya|sekadar|sekedar)\b.{0,80}\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,40}\b(biasa|ringan|sedikit|dikit)?\b', raw_lower):
        return False
    if re.search(r'\b(terasa|rasanya|lebih\s+ke|cuma|hanya|sekadar|sekedar)\s+(?:kram|kaku|pegal|linu|ngilu|nyeri|sakit)\b', raw_lower):
        return False
    if has_explicit_pain_complaint:
        return True
    if raw_locations and profile_locations and not raw_locations.issubset(profile_locations):
        return True
    return False



def _pain_timing_label(text):
    lower = html.unescape(str(text or '')).lower()
    if re.search(r'\b(bangun\s+tidur|baru\s+bangun|pagi)\b', lower):
        return 'saat bangun tidur/pagi hari'
    if re.search(r'\b(duduk\s+lama|kelamaan\s+duduk|habis\s+duduk)\b', lower):
        return 'setelah duduk lama'
    if re.search(r'\b(berdiri\s+lama|kelamaan\s+berdiri|habis\s+berdiri)\b', lower):
        return 'setelah berdiri lama'
    if re.search(r'\b(naik\s*turun\s*tangga|tangga)\b', lower):
        return 'saat naik-turun tangga'
    if re.search(r'\b(setelah|sesudah|habis|abis)\s+(aktivitas|aktifitas|kerja|jalan|berdiri|banyak\s+gerak|olahraga)|\bhabis\s+banyak\s+(gerak|jalan|berdiri|kerja)\b|\bjalan\s+jauh\b', lower):
        if re.search(r'\b(kerja|bekerja|pekerjaan)\b', lower):
            return 'setelah aktivitas kerja'
        if re.search(r'\bjalan\s+jauh|jalan\b', lower):
            return 'setelah jalan jauh'
        return 'setelah banyak aktivitas'
    if re.search(r'\b(digerak(?:kan)?|bergerak|gerak|ditekuk|menekuk)\b', lower):
        return 'saat digerakkan'
    if re.search(r'\b(sepanjang\s+hari|seharian|terus(?:-|\s+)terusan|terus)\b', lower):
        return 'terasa terus/sepanjang hari'
    if re.search(r'\b(hilang\s+timbul|kadang|kadang-kadang|kambuh)\b', lower):
        return 'hilang-timbul'
    return ''


def active_consultation_context_prompt(raw_text='', profile=None, history=None):
    """Build a compact active-context note for LLM fallback replies."""
    profile = profile if isinstance(profile, dict) else {}
    history = history or []
    raw = html.unescape(str(raw_text or '')).strip()
    recent_user = ' '.join(
        str(item.get('content', ''))
        for item in history[-8:]
        if isinstance(item, dict) and item.get('role') == 'user'
    )
    profile_text = ' '.join(str(profile.get(key) or '') for key in ('complaint', 'complaint_detail', 'summary'))

    raw_family = consultation_complaint_family(raw)
    state_points_to_pain = (
        profile.get('active_flow') == 'consultation'
        and (
            profile.get('pending_slot') in {'pain_detail', 'age_duration'}
            or profile.get('last_question_id') in {'ask_pain_detail', 'ask_age_duration'}
            or profile.get('consultation_stage') in {'pain_detail', 'collect_duration', 'collect_trigger', 'screen_red_flags'}
        )
    )
    raw_or_recent_locations = _pain_locations(' '.join([raw, recent_user, profile_text]))
    if raw_family == 'digestive':
        active_family = 'digestive'
    elif raw_family == 'pain' or (state_points_to_pain and raw_or_recent_locations):
        active_family = 'pain'
    else:
        active_family = profile_complaint_family(profile) or consultation_complaint_family(recent_user)
    if active_family == 'general_health':
        active_family = consultation_complaint_family(profile_text) or consultation_complaint_family(recent_user) or 'general_health'

    source_text = ' '.join([raw, profile_text, recent_user])
    duration = extract_duration_value(raw) or str(profile.get('duration') or '').strip() or extract_duration_value(source_text)
    timing = _pain_timing_label(raw) or _pain_timing_label(profile_text) or _pain_timing_label(recent_user)
    locations = _pain_locations(' '.join([raw, profile_text, recent_user]))
    location_text = ', '.join(locations[:3]) if locations else ''

    lines = []
    topic_labels = {
        'pain': 'pegal/linu/nyeri tubuh',
        'digestive': 'maag/asam lambung',
        'male_vitality': 'vitalitas pria',
        'stamina_general': 'stamina/capek umum',
        'general_health': 'kesehatan umum',
    }
    if active_family:
        lines.append(f"- Topik aktif: {topic_labels.get(active_family, active_family)}")
    if location_text and active_family == 'pain':
        lines.append(f"- Lokasi keluhan: {location_text}")
    if duration:
        lines.append(f"- Durasi yang disebut: {duration}")
    if timing and active_family == 'pain':
        lines.append(f"- Pemicu/waktu muncul: {timing}")
    if profile.get('last_question_id') or profile.get('pending_slot'):
        lines.append(f"- Pertanyaan/slot terakhir: {profile.get('last_question_id') or 'none'} / {profile.get('pending_slot') or 'none'}")
    if active_family == 'pain':
        lines.append('- Jangan geser ke maag/asam lambung kecuali customer menyebut maag/lambung lagi di pesan terbaru.')
    if active_family == 'digestive':
        lines.append('- Jangan geser ke pegal/linu kecuali customer menyebut nyeri/pegal/lokasi tubuh lagi di pesan terbaru.')
    if lines:
        lines.append('- Jawab pesan terbaru sebagai lanjutan konteks aktif; jangan mengulang pertanyaan yang sudah dijawab.')
    return '\n'.join(lines)


@dataclass(frozen=True)
class ConsultationStateDeps:
    is_consultation_request: Callable
    has_male_health_signal: Callable
    has_general_health_signal: Callable
    is_consultation_context_continuation: Callable
    consultation_topic_from_context: Callable
    has_male_vitality_goal: Callable


def text_has_any_value(profile, keys):
    profile = profile if isinstance(profile, dict) else {}
    return any(profile.get(key) not in (None, '', [], {}) for key in keys)


def male_vitality_context(profile, history=None, has_male_vitality_signal_fn=None):
    profile = profile if isinstance(profile, dict) else {}
    profile_context_active = profile.get('active_flow') == 'consultation' or profile.get('last_question_id') in CONSULT_QUESTION_IDS
    if profile.get('consultation_topic') == 'male_vitality' and profile_context_active:
        return True
    haystack = ' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('consultation_goal', '') or ''),
        str(profile.get('summary', '') or ''),
    ])
    if profile_context_active and has_male_vitality_signal_fn and has_male_vitality_signal_fn(haystack):
        return True
    for item in (history or [])[-8:]:
        if has_male_vitality_signal_fn and has_male_vitality_signal_fn(item.get('content', '')):
            return True
        if item.get('role') == 'assistant' and re.search(r'vitalitas|ereksi|diabetes.*tensi.*jantung', item.get('content', ''), re.IGNORECASE):
            return True
    return False


def consultation_topic_from_context(
    raw_text,
    profile=None,
    history=None,
    has_male_vitality_signal_fn=None,
    has_male_vitality_goal_fn=None,
    has_general_stamina_signal_fn=None,
    has_general_health_signal_fn=None,
):
    profile = profile if isinstance(profile, dict) else {}
    raw_family = consultation_complaint_family(raw_text)
    if raw_family == 'digestive':
        return 'general_health'
    if raw_family == 'pain':
        return 'general_health'
    if raw_family == 'male_vitality':
        return 'male_vitality'

    profile_family = profile_complaint_family(profile)
    if _pain_followup_signal(raw_text) and _pain_context_active(profile, history):
        return 'general_health'
    if profile_family == 'digestive' and has_general_health_signal_fn and has_general_health_signal_fn(raw_text):
        return 'general_health'

    if (
        (has_male_vitality_signal_fn and has_male_vitality_signal_fn(raw_text))
        or (has_male_vitality_goal_fn and has_male_vitality_goal_fn(raw_text))
        or male_vitality_context(profile, history, has_male_vitality_signal_fn)
    ):
        return 'male_vitality'
    if has_general_stamina_signal_fn and has_general_stamina_signal_fn(raw_text):
        return 'stamina_general'
    if has_general_health_signal_fn and has_general_health_signal_fn(raw_text):
        return 'general_health'
    return profile.get('consultation_topic', '')


def infer_yes_no(lower, positive_terms):
    negation = r'\b(tidak|nggak|gak|ga|bukan|belum|normal)\b'
    for term in positive_terms:
        if term in lower:
            window = lower[max(0, lower.find(term)-18):lower.find(term)+len(term)+18]
            return 'tidak' if re.search(negation, window) else 'ya'
    return None


def risk_factor_status(profile):
    profile = profile if isinstance(profile, dict) else {}
    return {
        'diabetes': profile.get('diabetes'),
        'hypertension': profile.get('hypertension'),
        'heart_issue': profile.get('heart_issue'),
        'medication': profile.get('medication'),
    }


def has_risk_factor_answer(profile):
    return text_has_any_value(profile, ['diabetes', 'hypertension', 'heart_issue', 'medication'])


def has_lifestyle_answer(profile):
    return text_has_any_value(profile, ['sleep', 'smoking', 'stress'])


def male_consult_next_step(profile):
    profile = profile if isinstance(profile, dict) else {}
    if not profile.get('age') or not profile.get('duration'):
        return 'age_duration', 'usia dan durasi keluhan'
    if not has_risk_factor_answer(profile):
        return 'risk_factors', 'riwayat diabetes, tensi, jantung, atau obat rutin'
    if not has_lifestyle_answer(profile):
        return 'lifestyle', 'pola tidur, rokok, dan stres'
    return 'education_offer', 'edukasi ringan dan rekomendasi produk'


def shortcut_duration_value(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    shortcuts = [
        (r'\b(sehari)\b', '1 hari'),
        (r'\b(seminggu|sepekan)\b', '1 minggu'),
        (r'\b(sebulan)\b', '1 bulan'),
        (r'\b(setahun)\b', '1 tahun'),
    ]
    for pattern, value in shortcuts:
        if re.search(pattern, lower):
            return value
    return ''


def normalize_duration_unit(unit):
    unit = str(unit or '').lower()
    if unit in {'bulan', 'bulanan'}:
        unit = 'bulan'
    elif unit.endswith('an'):
        unit = unit[:-2]
    if unit in {'th', 'thn'}:
        return 'tahun'
    return unit


def extract_duration_value(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    shortcut = shortcut_duration_value(lower)
    if shortcut:
        return shortcut
    unit_pattern = r'harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th'
    number_pattern = r'\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas'
    marker_patterns = [
        rf'\b(?:sudah|udah|udh|dari|selama)\s+(?:sekitar|sktr|kurang\s+lebih\s+)?({number_pattern})\s*({unit_pattern})\b',
        rf'\b(?:sekitar|sktr|kurang\s+lebih)\s+({number_pattern})\s*({unit_pattern})\b',
    ]
    for pattern in marker_patterns:
        match = re.search(pattern, lower)
        if match:
            value = parse_indonesian_number(match.group(1))
            unit = normalize_duration_unit(match.group(2))
            if value and 1 <= value <= 60:
                return f"{value} {unit}"
    for raw_value, raw_unit in re.findall(rf'\b({number_pattern})\s*({unit_pattern})\b', lower):
        value = parse_indonesian_number(raw_value)
        if not value:
            continue
        unit = normalize_duration_unit(raw_unit)
        if unit == 'tahun' and value >= 18:
            continue
        if 1 <= value <= 60:
            return f"{value} {unit}"
    return ''


def extract_age_duration_slots(raw_text, profile=None, extract_blood_pressure_fn=None):
    profile = profile if isinstance(profile, dict) else {}
    lower = html.unescape(str(raw_text or '')).lower().strip()
    updates = {}
    if extract_blood_pressure_fn and extract_blood_pressure_fn(lower):
        return updates

    explicit_duration = extract_duration_value(lower)

    explicit_age = re.search(r'\b(?:umur|usia|usia\s+saya|saya)\s*(\d{2})\s*(?:tahun|th|thn)?\b', lower)
    age_val = None
    if explicit_age:
        age_val = int(explicit_age.group(1))
    else:
        nums = [
            int(n) for n in re.findall(
                r'(?<!/)\b(\d{2})(?:\s*(?:tahun|thn|th)\b|\b)(?!/)',
                lower
            )
        ]
        for n in nums:
            if 18 <= n <= 80:
                age_val = n
                break
    if age_val and 18 <= age_val <= 80:
        updates['age'] = str(age_val)

    if explicit_duration:
        updates['duration'] = explicit_duration
    else:
        duration = ''
        if not duration:
            matches = re.findall(r'\b(\d{1,2})\s*(harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th)\b', lower)
            age_candidate = updates.get('age') or profile.get('age')
            for raw_value, raw_unit in matches:
                value = int(raw_value)
                unit = normalize_duration_unit(raw_unit)
                if str(value) == str(age_candidate) and unit == 'tahun':
                    continue
                if unit == 'tahun' and value >= 18:
                    continue
                if 1 <= value <= 60:
                    duration = f"{value} {unit}"
                    break
        if duration:
            updates['duration'] = duration
    return updates


def is_negative_risk_answer(raw_text):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    lower = re.sub(r'\b(kak|ya|yah|sih|kok|nih|insya\s*allah|insyaallah|alhamdulillah)\b', '', lower)
    lower = re.sub(r'\s+', ' ', lower).strip()
    negative_only = re.fullmatch(
        r'(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|'
        r'tidak ada riwayat|tdk ada riwayat|gak ada riwayat|ga ada riwayat|nggak ada riwayat|ngga ada riwayat|'
        r'tidak punya riwayat|gak punya riwayat|ga punya riwayat|nggak punya riwayat|ngga punya riwayat|'
        r'tidak|tdk|gak|ga|nggak|ngga|enggak|belum ada|aman|normal)',
        lower
    )
    if negative_only:
        return True
    risk_terms = r'(diabetes|gula\s+darah|kencing\s+manis|tensi|hipertensi|darah\s+tinggi|jantung|nitrat|isosorbid|obat\s+rutin|obat\s+dokter|minum\s+obat)'
    starts_negative = re.match(r'^(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|tidak punya|tdk punya|gak punya|ga punya|nggak punya|ngga punya|tanpa)\b', lower)
    if starts_negative and re.search(risk_terms, lower):
        return True
    return bool(re.search(rf'\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tanpa)\b.{{0,18}}\b(?:riwayat\s+)?{risk_terms}\b', lower))


def extract_risk_factor_slots(raw_text):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    updates = {}
    if is_negative_risk_answer(raw_text):
        updates['diabetes'] = 'tidak'
        updates['hypertension'] = 'tidak'
        updates['heart_issue'] = 'tidak'
        updates['medication'] = 'tidak ada'
        return updates
    if re.search(r'\b(tensi|hipertensi|darah\s+tinggi)\b', lower):
        updates['hypertension'] = infer_yes_no(lower, ['hipertensi', 'darah tinggi', 'tensi']) or 'ya'
    if re.search(r'\b(diabetes|gula\s+darah|kencing\s+manis)\b', lower):
        updates['diabetes'] = infer_yes_no(lower, ['diabetes', 'gula darah', 'kencing manis']) or 'ya'
    if re.search(r'\b(jantung|nitrat|isosorbid)\b', lower):
        updates['heart_issue'] = infer_yes_no(lower, ['jantung', 'nitrat', 'isosorbid']) or 'ya'
    if re.search(r'\b(obat\s+rutin|minum\s+obat|obat\s+dokter)\b', lower):
        if re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga|belum)\b.{0,12}\bobat\b|\bobat\b.{0,12}\b(tidak|tdk|gak|ga|nggak|ngga|belum)\b', lower):
            updates['medication'] = 'tidak ada'
        else:
            updates['medication'] = html.unescape(str(raw_text or ''))[:160]
    return updates


def extract_lifestyle_slots(raw_text):
    text = html.unescape(str(raw_text or ''))
    lower = text.lower().strip()
    updates = {}
    if is_negative_risk_answer(raw_text):
        updates['smoking'] = 'tidak'
        updates['stress'] = 'tidak'
        return updates
    if re.search(r'\b(begadang|kurang\s+tidur|susah\s+tidur|insomnia)\b', lower):
        updates['sleep'] = text[:160]
    elif re.search(r'\b(pola\s+tidur|tidur)\b', lower):
        if re.search(r'\b(aman|normal|cukup|teratur|baik|bagus)\b', lower):
            updates['sleep'] = 'aman/normal'
        elif re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga)\b.{0,12}\b(aman|normal|baik|teratur)\b', lower):
            updates['sleep'] = text[:160]
        else:
            updates['sleep'] = text[:160]

    smoking = infer_yes_no(lower, ['rokok', 'merokok', 'perokok'])
    if smoking:
        updates['smoking'] = smoking

    if re.search(r'\b(stres|stress|banyak\s+pikiran|tekanan\s+kerja)\b', lower):
        if re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga)\b.{0,12}\b(stres|stress)\b|\b(stres|stress)\b.{0,12}\b(aman|normal|tidak|tdk|gak|ga|nggak|ngga)\b', lower):
            updates['stress'] = 'tidak'
        else:
            updates['stress'] = text[:160]
    return updates


def extract_state_slot_updates(raw_text, profile=None, history=None, build_conversation_state_fn=None, extract_blood_pressure_fn=None):
    profile = profile if isinstance(profile, dict) else {}
    history = history or []
    state = build_conversation_state_fn(profile, history) if build_conversation_state_fn else {}
    updates = {}
    latest_digestive_context = last_assistant_asked_digestive(history) and not raw_has_pain_signal(raw_text)
    if latest_digestive_context:
        state = dict(state)
        state.update({
            'active_flow': 'consultation',
            'active_stage': 'digestive_detail',
            'pending_slot': 'digestive_detail',
            'last_question_id': 'ask_digestive_detail',
        })

    if state.get('last_question_id') == 'ask_age_duration' or state.get('pending_slot') == 'age_duration':
        updates.update(extract_age_duration_slots(raw_text, profile, extract_blood_pressure_fn))
        vitality_context_text = ' '.join(
            str(item.get('content', '') or '')
            for item in (history or [])[-6:]
            if isinstance(item, dict)
        )
        if (
            profile.get('consultation_topic') == 'male_vitality'
            or re.search(r'vitalitas|ereksi|ejakulasi|cepat\s+keluar|gairah|libido|stamina\s+hubungan', vitality_context_text, re.IGNORECASE)
        ):
            updates.setdefault('consultation_topic', 'male_vitality')

    if state.get('last_question_id') == 'ask_risk_factors' or state.get('pending_slot') == 'risk_factors':
        updates.update(extract_risk_factor_slots(raw_text))

    if state.get('last_question_id') == 'ask_lifestyle' or state.get('pending_slot') == 'lifestyle':
        updates.update(extract_lifestyle_slots(raw_text))

    vitality_detail = consultation_replies.male_vitality_detail_from_ambiguous_answer(raw_text, profile, history)
    if vitality_detail:
        updates['complaint'] = vitality_detail
        updates['complaint_detail'] = vitality_detail

    if state.get('last_question_id') == 'ask_digestive_detail' or state.get('pending_slot') == 'digestive_detail':
        lower = html.unescape(str(raw_text or '')).lower().strip()
        if re.search(
            r'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(?:hari|minggu|bulan|tahun|thn|th)\b|'
            r'\b(telat\s+makan|belum\s+makan|kopi|pedas|makanan\s+asam|minuman\s+asam|stres|stress|perut|lambung|kembung|begah|mual|perih|ulu\s+hati|asam\s+naik|sendawa|mulut\s+pahit|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+berat|nyeri\s+dada|tidak\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|ngga\s+ada)\b',
            lower,
        ):
            if latest_digestive_context:
                prior = (
                    str(profile.get('complaint_detail') or profile.get('complaint') or '').strip()
                    if profile_complaint_family(profile) == 'digestive' else 'asam lambung'
                )
                updates['complaint'] = 'asam lambung'
                updates['consultation_topic'] = 'general_health'
                updates['consultation_stage'] = 'digestive_detail'
                updates['next_question'] = 'durasi, pemicu, dan tanda berat maag/asam lambung'
                updates['active_flow'] = 'consultation'
                updates['active_stage'] = 'digestive_detail'
                updates['last_question_id'] = 'ask_digestive_detail'
                updates['pending_slot'] = 'digestive_detail'
            else:
                prior = (
                    str(profile.get('complaint_detail') or '').strip()
                    or str(profile.get('complaint') or '').strip()
                    or str(profile.get('summary') or '').strip()
                )
            detail = _append_unique_detail(prior, raw_text)
            updates['complaint_detail'] = detail[:300]

    if not latest_digestive_context and (state.get('last_question_id') == 'ask_pain_detail' or state.get('pending_slot') == 'pain_detail'):
        lower = html.unescape(str(raw_text or '')).lower().strip()
        if re.search(
            r'\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|keram|ketarik|tertarik|sendi|otot|bengkak|kesemutan|kebas|baal|menusuk|tajam|pagi|bangun\s+tidur|setelah|sesudah|habis|abis|aktivitas|aktifitas|kerja|jalan|berdiri|duduk|naik\s*turun|tangga|digerak(?:kan)?|bergerak|gerak|sepanjang\s+hari|hilang\s+timbul|kadang|lutut|kaki|pinggang|punggung|betis|paha|telapak|bahu|tangan)\b',
            lower
        ):
            if starts_new_complaint_without_duration(raw_text, profile):
                prior = ''
            else:
                prior = (
                    str(profile.get('complaint_detail') or '').strip()
                    or str(profile.get('complaint') or '').strip()
                    or str(profile.get('summary') or '').strip()
                )
            detail = _append_unique_detail(prior, raw_text)
            updates['complaint_detail'] = detail[:300]

    return updates


def recover_consultation_slots_from_history(
    history,
    profile=None,
    infer_question_id_from_reply_fn=None,
    consultation_topic_from_context_fn=None,
    has_male_health_signal_fn=None,
    has_male_vitality_goal_fn=None,
    extract_blood_pressure_fn=None,
):
    recovered = dict(profile if isinstance(profile, dict) else {})
    last_question_id = 'none'
    for item in history or []:
        role = item.get('role')
        content = item.get('content', '')
        if role == 'assistant':
            qid = infer_question_id_from_reply_fn(content) if infer_question_id_from_reply_fn else 'none'
            if qid != 'none':
                last_question_id = qid
            continue
        if role != 'user':
            continue
        if last_question_id == 'ask_age_duration':
            recovered.update(extract_age_duration_slots(content, recovered, extract_blood_pressure_fn))
        elif last_question_id == 'ask_risk_factors':
            recovered.update(extract_risk_factor_slots(content))
        elif last_question_id == 'ask_lifestyle':
            recovered.update(extract_lifestyle_slots(content))
        elif (
            (has_male_health_signal_fn and has_male_health_signal_fn(content))
            or (has_male_vitality_goal_fn and has_male_vitality_goal_fn(content))
        ):
            if consultation_topic_from_context_fn:
                recovered.setdefault('consultation_topic', consultation_topic_from_context_fn(content, recovered, history))
        recovered.update(extract_age_duration_slots(content, recovered, extract_blood_pressure_fn))
    if not recovered.get('consultation_topic') and male_vitality_context(recovered, history, has_male_health_signal_fn):
        recovered['consultation_topic'] = 'male_vitality'
    return recovered


def merge_transient_profile(
    profile,
    raw_text,
    intent='male_health',
    history=None,
    extract_memory_updates_fn=None,
    build_conversation_state_fn=None,
    infer_question_id_from_reply_fn=None,
    consultation_topic_from_context_fn=None,
    has_male_health_signal_fn=None,
    has_male_vitality_goal_fn=None,
    extract_blood_pressure_fn=None,
):
    merged = dict(profile if isinstance(profile, dict) else {})
    if intent == 'male_health':
        merged.update(recover_consultation_slots_from_history(
            (history or [])[-14:],
            merged,
            infer_question_id_from_reply_fn=infer_question_id_from_reply_fn,
            consultation_topic_from_context_fn=consultation_topic_from_context_fn,
            has_male_health_signal_fn=has_male_health_signal_fn,
            has_male_vitality_goal_fn=has_male_vitality_goal_fn,
            extract_blood_pressure_fn=extract_blood_pressure_fn,
        ))
    parsed = extract_memory_updates_fn(raw_text, intent) if extract_memory_updates_fn else {}
    slot_updates = extract_state_slot_updates(
        raw_text,
        merged,
        history,
        build_conversation_state_fn=build_conversation_state_fn,
        extract_blood_pressure_fn=extract_blood_pressure_fn,
    )
    if slot_updates:
        parsed.update(slot_updates)
    merged.update(parsed)
    return merged


def enrich_consultation_state(profile, updates, raw_text, intent, deps):
    updates = dict(updates or {})
    profile = profile if isinstance(profile, dict) else {}
    lower = html.unescape(str(raw_text or '')).lower()
    should_track = (
        intent == 'male_health'
        or deps.is_consultation_request(lower)
        or deps.has_male_health_signal(lower)
        or deps.has_general_health_signal(lower)
        or (
            profile.get('active_flow') == 'consultation'
            and profile.get('last_question_id') in CONSULT_QUESTION_IDS
            and deps.is_consultation_context_continuation(lower, profile)
        )
    )
    if not should_track:
        return updates

    if (
        deps.is_consultation_request(lower)
        and not deps.has_male_health_signal(lower)
        and not deps.has_general_health_signal(lower)
    ):
        updates.update({
            'conversation_mode': 'consultation',
            'consultation_topic': '',
            'consultation_stage': 'collect_complaint',
            'next_question': 'keluhan atau tujuan konsultasi',
            'complaint': '',
            'complaint_detail': '',
            'duration': '',
            'red_flags': '',
            'active_flow': 'consultation',
            'active_stage': 'collect_complaint',
            'last_question_id': 'ask_complaint',
            'pending_slot': 'complaint',
            'last_offer_type': 'none',
        })
        return updates

    merged = dict(profile)
    merged.update(updates)
    raw_family = consultation_complaint_family(raw_text)
    prior_family = profile_complaint_family(profile)
    switching_family = bool(raw_family and prior_family and raw_family != prior_family)
    if starts_new_complaint_without_duration(raw_text, profile):
        # Duration belongs to a complaint, not permanently to a phone number.
        # A newly introduced complaint must collect its own duration.
        updates['duration'] = ''
        merged['duration'] = ''
    if switching_family:
        updates['complaint'] = ''
        updates['complaint_detail'] = html.unescape(str(raw_text or '')).strip()[:300]
        merged['complaint'] = ''
        merged['complaint_detail'] = updates['complaint_detail']
    topic = deps.consultation_topic_from_context(raw_text, merged)
    updates['conversation_mode'] = 'consultation'
    if topic:
        updates['consultation_topic'] = topic
    if topic == 'male_vitality':
        vitality_red_flags = consultation_replies.male_vitality_red_flag_labels(raw_text, merged)
        if vitality_red_flags:
            updates['red_flags'] = ', '.join(vitality_red_flags)
            merged['red_flags'] = updates['red_flags']
    if deps.has_male_vitality_goal(raw_text):
        updates['consultation_goal'] = 'ingin stamina/vitalitas lebih prima'

    if topic == 'male_vitality':
        stage, next_question = male_consult_next_step(merged)
        updates['consultation_stage'] = stage
        updates['next_question'] = next_question
        asked = set(filter(None, re.split(r'\s*,\s*', str(profile.get('asked_questions', '') or ''))))
        if profile.get('age') or updates.get('age') or profile.get('duration') or updates.get('duration'):
            asked.add('age_duration')
        if has_risk_factor_answer(merged):
            asked.add('risk_factors')
        if has_lifestyle_answer(merged):
            asked.add('lifestyle')
        if asked:
            updates['asked_questions'] = ','.join(sorted(asked))
    elif topic in {'general_health', 'stamina_general'}:
        family = raw_family or profile_complaint_family(merged)
        if family == 'digestive':
            lower_raw = html.unescape(str(raw_text or '')).lower().strip()
            if re.search(
                r'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(?:hari|minggu|bulan|tahun|thn|th)\b|'
                r'\b(telat\s+makan|belum\s+makan|kopi|pedas|makanan\s+asam|minuman\s+asam|stres|stress|perut|lambung|kembung|begah|mual|perih|ulu\s+hati|asam\s+naik|sendawa|mulut\s+pahit|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+berat|nyeri\s+dada|tidak\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|ngga\s+ada)\b',
                lower_raw,
            ):
                prior_detail = '' if raw_family and prior_family and raw_family != prior_family else str(merged.get('complaint_detail') or merged.get('complaint') or '').strip()
                detail = _append_unique_detail(prior_detail, raw_text)
                updates['complaint_detail'] = detail[:300]
                merged['complaint_detail'] = detail[:300]
            updates.setdefault('consultation_stage', 'digestive_detail')
            updates.setdefault('next_question', 'durasi, pemicu, dan tanda berat maag/asam lambung')
        elif family == 'pain':
            lower_raw = html.unescape(str(raw_text or '')).lower().strip()
            if re.search(
                r'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b|'
                r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|jalan|berdiri|duduk|naik\s*turun|tangga|bangun\s+tidur|pagi|digerak(?:kan)?|bergerak|gerak|seharian|sepanjang\s+hari|terus|hilang\s+timbul)\b|'
                r'\b(tidak\s+ada|tdk\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|ngga\s+ada|bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam|menusuk|susah\s+jalan|sulit\s+jalan|mengganggu\s+jalan|mengganggu\s+duduk)\b|'
                r'\b(telapak\s+kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|leher|sendi|otot|kaki)\b',
                lower_raw,
            ):
                prior_detail = '' if raw_family and prior_family and raw_family != prior_family else str(merged.get('complaint_detail') or merged.get('complaint') or '').strip()
                detail = _append_unique_detail(prior_detail, raw_text)
                updates['complaint_detail'] = detail[:300]
                merged['complaint_detail'] = detail[:300]
            stage, next_question = consultation_flow.pain_consult_next_step(merged, raw_text)
            updates['consultation_stage'] = stage
            updates['next_question'] = next_question
        else:
            updates.setdefault('consultation_stage', 'clarifying_complaint')
            updates.setdefault('next_question', 'keluhan utama, durasi, dan pemicu')
    return updates
