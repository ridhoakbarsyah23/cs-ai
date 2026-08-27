"""Deterministic consultation routing independent from Flask transport."""

import html
import re
from dataclasses import dataclass
from typing import Callable

from . import consultation_replies


PAIN_FLOW_STAGES = (
    'collect_complaint',
    'collect_location',
    'collect_duration',
    'collect_trigger',
    'screen_red_flags',
    'red_flag_monitoring',
    'product_recommendation',
    'package_choice',
    'order_form',
)

_DURATION_RE = re.compile(
    r'\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(?:hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b',
    re.IGNORECASE,
)

_URGENT_HEALTH_RE = re.compile(
    r'\b(nyeri\s+dada|dada\s+sakit|sesak(?:\s+(?:napas|nafas))?|'
    r'lemas\s+sebelah|mulut\s+mencong|bicara\s+pelo|pingsan|'
    r'sakit\s+kepala\s+berat|muntah\s+terus)\b',
    re.IGNORECASE,
)
_NEGATED_HEALTH_RE = re.compile(
    r'\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tanpa|bukan)\b.{0,35}'
    r'(nyeri\s+dada|dada\s+sakit|sesak|lemas\s+sebelah|pingsan|muntah\s+terus)\b',
    re.IGNORECASE,
)


def _has_explicit_urgent_health_signal(raw_text):
    text = html.unescape(str(raw_text or '')).strip()
    if not _URGENT_HEALTH_RE.search(text):
        return False
    return not _NEGATED_HEALTH_RE.search(text)


def _starts_new_pain_complaint_without_duration(raw_text, profile=None):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    profile = profile if isinstance(profile, dict) else {}
    if not lower or not profile.get('duration') or _DURATION_RE.search(lower):
        return False
    prior_complaint_text = ' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('summary', '') or ''),
    ]).strip()
    if not prior_complaint_text:
        return False
    if profile.get('last_question_id') == 'ask_pain_detail' and re.search(
        r'\b(tidak\s+ada|tdk\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|ngga\s+ada|aman|normal|cuma|hanya|sekadar|sekedar)\b.{0,80}\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,40}\b(biasa|ringan|sedikit|dikit)?\b',
        lower,
    ):
        return False
    if not re.search(r'\b(pegal|linu|ngilu|kaku|kram|sendi|otot)\b|\bnyeri\b(?!\s+tajam)|\bsakit\b(?!\s+tajam)', lower):
        return False
    if re.search(r'\b(terasa|rasanya|lebih\s+ke|cuma|hanya|sekadar|sekedar)\s+(?:kram|kaku|pegal|linu|ngilu|nyeri|sakit)\b', lower):
        return False
    return True


def _pain_context_text(profile=None, raw_text=''):
    profile = profile if isinstance(profile, dict) else {}
    return ' '.join([
        str(raw_text or ''),
        *(str(profile.get(key) or '') for key in ('complaint', 'complaint_detail', 'summary')),
    ])


def pain_locations_from_context(profile=None, raw_text=''):
    text = _pain_context_text(profile, raw_text).lower()
    locations = []
    for label, pattern in [
        ('telapak kaki', r'\btelapak\s+kaki\b'),
        ('lutut', r'\blutut\b'),
        ('betis', r'\bbetis\b'),
        ('paha', r'\bpaha\b'),
        ('pinggang', r'\bpinggang\b'),
        ('punggung', r'\bpunggung\b'),
        ('bahu', r'\bbahu\b'),
        ('tangan', r'\btangan\b'),
        ('leher', r'\bleher\b'),
        ('sendi', r'\bsendi\b'),
        ('otot', r'\botot\b'),
        ('kaki', r'\bkaki\b'),
    ]:
        if re.search(pattern, text):
            if label == 'kaki' and 'telapak kaki' in locations:
                continue
            locations.append(label)
    return locations


def pain_trigger_from_context(profile=None, raw_text=''):
    text = _pain_context_text(profile, raw_text).lower()
    return bool(re.search(
        r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|angkat\s+barang|angkat|jalan|berdiri|duduk|'
        r'bangun\s+tidur|pagi|naik\s*turun|tangga|digerak(?:kan)?|bergerak|gerak|seharian|sepanjang\s+hari|terus|hilang\s+timbul)\b',
        text,
    ))


def pain_red_flag_answered(profile=None, raw_text=''):
    profile = profile if isinstance(profile, dict) else {}
    text = _pain_context_text(profile, raw_text).lower()
    raw_lower = str(raw_text or '').lower().strip()
    if profile.get('red_flags'):
        return True
    if (
        (profile.get('pending_slot') == 'pain_detail' or profile.get('last_question_id') == 'ask_pain_detail')
        and re.fullmatch(r'(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|tidak|tdk|gak|ga|nggak|ngga|aman|normal)(?:\s+kak|\s+ya)?', raw_lower)
    ):
        return True
    return bool(re.search(
        r'\b(tidak\s+ada|tdk\s+ada|gak\s+ada|ga\s+ada|nggak\s+ada|ngga\s+ada|aman|normal)\b.{0,80}'
        r'(bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam|jalan|duduk)|'
        r'\b(bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam|menusuk|susah\s+jalan|sulit\s+jalan|mengganggu\s+jalan|mengganggu\s+duduk)\b',
        text,
    ))


def pain_consult_next_step(profile=None, raw_text=''):
    """Return explicit pegal-linu consultation stage and next slot label."""
    profile = profile if isinstance(profile, dict) else {}
    active_flow = profile.get('active_flow') or ''
    pending_slot = profile.get('pending_slot') or ''
    last_question_id = profile.get('last_question_id') or ''
    text = _pain_context_text(profile, raw_text).lower()

    consultation_context = (
        profile.get('conversation_mode') == 'consultation'
        or profile.get('consultation_topic')
        or profile.get('consultation_stage')
        or profile.get('complaint')
        or profile.get('complaint_detail')
        or last_question_id.startswith('ask_') and last_question_id in {
            'ask_complaint', 'ask_age_duration', 'ask_pain_detail',
            'ask_digestive_detail', 'ask_stamina_timing', 'ask_risk_factors',
            'ask_lifestyle', 'ask_bp'
        }
    )
    if consultation_context and _DURATION_RE.search(str(raw_text or '')):
        active_flow = 'consultation'
        pending_slot = ''
        last_question_id = ''

    if active_flow == 'order' or pending_slot == 'order_form' or last_question_id == 'ask_order_form':
        return 'order_form', 'form order lengkap'
    if pending_slot == 'package_choice' or last_question_id == 'ask_package_choice':
        return 'package_choice', 'pilihan paket 1 box atau 2 box promo'
    if last_question_id == 'ask_product_offer' or profile.get('last_offer_type') == 'product_recommendation':
        return 'product_recommendation', 'pilihan paket 1 box atau 2 box promo'
    if not re.search(r'\b(pegal|pegel|linu|ngilu|nyeri|sakit|kaku|kram|keram|sendi|otot|kesemutan|kebas|baal)\b', text):
        return 'collect_complaint', 'keluhan utama'
    if not pain_locations_from_context(profile, raw_text):
        return 'collect_location', 'lokasi keluhan yang paling terasa'
    if not profile.get('duration'):
        return 'collect_duration', 'durasi keluhan'
    if not pain_trigger_from_context(profile, raw_text):
        return 'collect_trigger', 'pemicu atau waktu keluhan muncul'
    if not pain_red_flag_answered(profile, raw_text):
        return 'screen_red_flags', 'bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk'
    red_flag_reply = consultation_replies.pain_detail_followup_reply(raw_text, profile, [])
    if red_flag_reply and 'tenaga medis' in red_flag_reply.lower():
        return 'red_flag_monitoring', 'pantau red flag dan periksa ke tenaga medis'
    return 'product_recommendation', 'rekomendasi produk dan pilihan paket'


@dataclass(frozen=True)
class ConsultationFlowDeps:
    is_open_question_request: Callable
    open_question_reply: Callable
    merge_transient_profile: Callable
    consultation_topic_from_context: Callable
    build_conversation_state: Callable
    extract_blood_pressure: Callable
    format_blood_pressure_reply: Callable
    general_health_followup_reply: Callable
    is_short_contextual_reply: Callable
    is_consultation_request: Callable
    has_male_health_signal: Callable
    has_general_health_signal: Callable
    general_health_reply: Callable
    male_vitality_context: Callable
    has_risk_factor_answer: Callable
    has_lifestyle_answer: Callable
    is_short_acknowledgement: Callable
    has_male_health_consultation_context: Callable
    male_consult_next_step: Callable


def route_consultation_reply(raw_text, history=None, profile=None, deps=None):
    """Return a deterministic consultation reply or an empty string."""

    if deps is None:
        raise ValueError('ConsultationFlowDeps is required')

    lower = html.unescape(str(raw_text or '')).lower().strip()
    history = history or []
    if deps.is_open_question_request(raw_text):
        return deps.open_question_reply()
    if (
        deps.is_consultation_request(raw_text)
        and not deps.has_male_health_signal(raw_text)
        and not deps.has_general_health_signal(raw_text)
    ):
        return (
            "Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? "
            "Nanti Syifa arahin dari kondisinya dulu."
        )

    current = deps.merge_transient_profile(profile, raw_text, 'male_health', history)
    if _starts_new_pain_complaint_without_duration(raw_text, current):
        return consultation_replies.general_sukumba_consult_reply({}, 'pegal/linu', raw_text)
    topic = deps.consultation_topic_from_context(raw_text, current, history)
    state = deps.build_conversation_state(current, history)

    bp = deps.extract_blood_pressure(raw_text)
    if bp:
        return deps.format_blood_pressure_reply(bp)

    # Current red flags must not be swallowed by an older consultation topic.
    if _has_explicit_urgent_health_signal(raw_text):
        urgent_reply = deps.general_health_reply(raw_text, current, history)
        if urgent_reply:
            return urgent_reply

    if topic == 'male_vitality':
        red_flag_reply = consultation_replies.male_vitality_red_flag_reply(raw_text, current)
        if red_flag_reply:
            return red_flag_reply

        if not current.get('age') or not current.get('duration'):
            return consultation_replies.male_vitality_opening_reply(raw_text, current, history)

        if not deps.has_risk_factor_answer(current):
            return consultation_replies.male_vitality_risk_question(current, raw_text, history)

        if not deps.has_lifestyle_answer(current):
            return consultation_replies.male_vitality_lifestyle_question(current, raw_text, history)

        return consultation_replies.male_vitality_recommendation_reply(current, raw_text, history)

    for followup in (
        deps.general_health_followup_reply,
        consultation_replies.stamina_timing_followup_reply,
        consultation_replies.age_duration_followup_reply,
        consultation_replies.pain_detail_followup_reply,
    ):
        reply = followup(raw_text, current, history)
        if reply:
            return reply

    need = consultation_replies.consultation_need_context(raw_text, current, history)
    if need in {'pegal/linu', 'stamina', 'digestive'}:
        return consultation_replies.general_sukumba_consult_reply(current, need, raw_text)

    if deps.is_short_contextual_reply(raw_text) and state.get('active_flow') == 'consultation':
        question_id = state.get('last_question_id')
        if question_id == 'ask_complaint':
            return "Siap Kak. Keluhan atau tujuan konsultasinya apa dulu?"
        if question_id == 'ask_age_duration':
            return "Siap Kak. Usia Kakak berapa dan keluhan ini sudah berapa lama?"
        if question_id == 'ask_risk_factors':
            if consultation_replies.is_solution_request(raw_text):
                return (
                    "Bisa Kak, arahnya mulai dari tidur cukup, kelola stres, makan teratur, dan cek faktor medis dulu. "
                    "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"
                )
            return "Siap Kak. Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"
        if question_id == 'ask_lifestyle':
            return "Siap Kak. Pola tidur, rokok, dan stresnya gimana akhir-akhir ini?"
        if question_id == 'ask_bp':
            return "Siap Kak. Tensi terakhir berapa, dan keluhannya muncul sejak kapan?"

    if (
        deps.is_consultation_request(raw_text)
        and not deps.has_male_health_signal(raw_text)
        and not deps.has_general_health_signal(raw_text)
    ):
        return (
            "Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? "
            "Nanti Syifa arahin dari kondisinya dulu."
        )

    health_reply = deps.general_health_reply(raw_text, current, history)
    if health_reply:
        return health_reply

    if re.search(r'\b(begadang|kurang\s+tidur|susah\s+tidur)\b', lower) and deps.male_vitality_context(current, history):
        return (
            "Baik Kak, diabetes dan sering begadang bisa ikut memengaruhi stamina dan vitalitas. "
            "Pola tidur Kakak biasanya berapa jam, merokok atau tidak, dan akhir-akhir ini banyak stres?"
        )

    if re.search(r'\b(begadang|kurang\s+tidur|susah\s+tidur)\b', lower):
        return (
            "Begadang memang bisa bikin badan drop, pusing, dan tidak enak badan, Kak. "
            "Untuk sekarang fokus ke keluhan yang paling terasa dulu ya: pusing/mualnya masih sering muncul?"
        )

    if topic == 'stamina_general' and not deps.male_vitality_context(current, history):
        return (
            "Kurang tenaga bisa terkait tidur, makan, stres, aktivitas, atau tensi, Kak. "
            "Keluhan ini sudah berapa lama dan ada keluhan lain seperti pusing atau mual?"
        )

    if deps.is_short_acknowledgement(raw_text) and deps.has_male_health_consultation_context(history, current):
        stage, _ = deps.male_consult_next_step(current)
        if stage == 'age_duration':
            return "Siap Kak. Usia Kakak berapa dan keluhan ini sudah berapa lama?"
        if stage == 'risk_factors':
            return "Siap Kak. Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"
        if stage == 'lifestyle':
            return "Siap Kak. Pola tidur, rokok, dan stresnya gimana akhir-akhir ini?"
        return "Siap Kak. Syifa bantu arahkan pelan-pelan sesuai kondisi Kakak."

    return ''
