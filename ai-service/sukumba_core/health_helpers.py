"""Health-related classifiers and deterministic safety replies."""

import html
import re

from .consultation_helpers import starts_new_complaint_without_duration

from .patterns import CONSULT_QUESTION_IDS


def detect_red_flags(text, red_flag_patterns):
    lower = html.unescape(str(text or '')).lower()
    found = []
    for pattern in red_flag_patterns:
        if re.search(pattern, lower, re.IGNORECASE):
            found.append(pattern)
    return found


def extract_blood_pressure(text):
    match = re.search(r'\b(\d{2,3})\s*/\s*(\d{2,3})\b', html.unescape(str(text or '')))
    if not match:
        return None
    try:
        systolic = int(match.group(1))
        diastolic = int(match.group(2))
    except Exception:
        return None
    if 70 <= systolic <= 260 and 40 <= diastolic <= 160:
        return systolic, diastolic
    return None


def is_consultation_context_continuation(
    raw_text,
    profile=None,
    history=None,
    is_test_probe_fn=None,
    is_consultation_request_fn=None,
    has_male_health_signal_fn=None,
    has_general_health_signal_fn=None,
    is_short_acknowledgement_fn=None,
    is_followup_reaction_fn=None,
    normalize_profile_fn=None,
    infer_question_id_from_reply_fn=None,
    last_assistant_message_fn=None,
):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    if not lower or (is_test_probe_fn and is_test_probe_fn(lower)):
        return False
    if (
        (is_consultation_request_fn and is_consultation_request_fn(lower))
        or (has_male_health_signal_fn and has_male_health_signal_fn(lower))
        or (has_general_health_signal_fn and has_general_health_signal_fn(lower))
        or extract_blood_pressure(lower)
    ):
        return True
    if (
        (is_short_acknowledgement_fn and is_short_acknowledgement_fn(lower))
        or (is_followup_reaction_fn and is_followup_reaction_fn(lower))
    ):
        return True
    if re.search(r'\b(gmn|gmna|gimana|bagaimana|solusi|saran|mengatasi|atasinya|cara\s+mengatasi|kira\s*kira)\b', lower):
        return True

    profile = normalize_profile_fn(profile) if normalize_profile_fn else (profile if isinstance(profile, dict) else {})
    last_reply = last_assistant_message_fn(history or []) if last_assistant_message_fn else ''
    question_id = profile.get('last_question_id') or (
        infer_question_id_from_reply_fn(last_reply) if infer_question_id_from_reply_fn else 'none'
    )
    if question_id not in CONSULT_QUESTION_IDS:
        return False

    return bool(re.search(
        r'\b(\d{2}\s*(tahun|th|thn)?|sehari|seminggu|sepekan|sebulan|setahun|(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th)|'
        r'ya|iya|tidak|nggak|ngga|gak|ga|belum|sudah|pernah|ada|'
        r'aman|normal|'
        r'tensi|hipertensi|darah\s+tinggi|diabetes|gula\s+darah|jantung|'
        r'rokok|merokok|begadang|tidur|stres|stress|capek|lelah|loyo|pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kemeng|encok|remuk|kram|keram|ketarik|tertarik|cekot|cenut|kaku|kesemutan|kebas|bengkak|sendi|otot|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak|maag|lambung|asam\s+lambung|perih|ulu\s+hati|perut\s+begah|kembung|begah|mual|enek|eneg|asam\s+naik|sendawa|mulut\s+pahit|telat\s+makan|belum\s+makan|kopi|makanan\s+asam|minuman\s+asam|dada\s+panas|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|demam|meriang|batuk|pilek|flu|diare|mencret|sembelit|susah\s+bab|gatal|ruam|biduran|alergi|insomnia|susah\s+tidur|di\s*bagian|dibagian|gerak|digerakkan|bergerak|ditekuk|jalan|naik\s*turun|tangga|aktivitas|hilang\s+timbul|bangun\s+tidur|bangun2|bangun-bangun|malam|malem|sore|menjelang\s+tidur)\b',
        lower,
        re.IGNORECASE
    ))


def format_blood_pressure_reply(bp):
    systolic, diastolic = bp
    if systolic >= 180 or diastolic >= 120:
        return (
            f"Tensi {systolic}/{diastolic} termasuk sangat tinggi, Kak. "
            "Kalau ada nyeri dada, sesak, lemas sebelah, bingung, atau sakit kepala berat, sebaiknya segera periksa ke IGD/tenaga medis."
        )
    if systolic >= 140 or diastolic >= 90:
        return (
            f"Tensi {systolic}/{diastolic} termasuk tinggi, Kak. "
            "Coba istirahat dulu 5-10 menit lalu ukur ulang; kalau tetap tinggi atau ada pusing berat/nyeri dada/sesak, lebih aman periksa ke tenaga medis."
        )
    return f"Tensi {systolic}/{diastolic} masih perlu dilihat bersama gejalanya, Kak. Keluhan pusing/mualnya muncul sejak kapan?"


_HEALTH_CATEGORY_PATTERNS = [
    ('digestive', r'\b(maag|asam\s+lambung|gerd|lambung|perih\s+perut|nyeri\s+ulu\s+hati|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b'),
    ('bowel_diarrhea', r'\b(diare|mencret|bab\s+cair|mules)\b'),
    ('bowel_constipation', r'\b(sembelit|susah\s+bab|bab\s+keras)\b'),
    ('respiratory', r'\b(batuk|pilek|flu|hidung\s+tersumbat|tenggorokan\s+sakit|radang\s+tenggorokan)\b'),
    ('fever', r'\b(demam|meriang|panas\s+dingin|badan\s+panas)\b'),
    ('sleep', r'\b(susah\s+tidur|tidak\s+bisa\s+tidur|ga\s+bisa\s+tidur|gak\s+bisa\s+tidur|nggak\s+bisa\s+tidur|insomnia|sering\s+terbangun)\b'),
    ('skin', r'\b(gatal|ruam|biduran|bentol|alergi|kulit\s+merah|bercak)\b'),
]


def _health_context_text(raw_text='', profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    history = history or []
    recent_history = ' '.join(
        str(item.get('content', ''))
        for item in history[-8:]
        if isinstance(item, dict) and item.get('role') == 'user'
    )
    return ' '.join([
        str(raw_text or ''),
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('summary', '') or ''),
        recent_history,
    ])


def _health_category_from_context(raw_text='', profile=None, history=None):
    raw_lower = html.unescape(str(raw_text or '')).lower()
    for category, pattern in _HEALTH_CATEGORY_PATTERNS:
        if re.search(pattern, raw_lower):
            return category
    lower = html.unescape(_health_context_text('', profile, history)).lower()
    for category, pattern in _HEALTH_CATEGORY_PATTERNS:
        if re.search(pattern, lower):
            return category
    return ''


_HEALTH_NUMBER_WORDS = {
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


def _health_number_value(value):
    value = re.sub(r'\s+', ' ', str(value or '').lower()).strip()
    if value.isdigit():
        return int(value)
    return _HEALTH_NUMBER_WORDS.get(value)


def _health_duration(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    number_pattern = r'\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas'
    unit_pattern = r'harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th'
    match = re.search(rf'\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih)\s+(?:sekitar\s+)?({number_pattern})\s*({unit_pattern})\b', lower)
    if not match:
        match = re.search(rf'\b({number_pattern})\s*({unit_pattern})\b', lower)
    if not match:
        return ''
    value = _health_number_value(match.group(1))
    if not value:
        return ''
    unit = match.group(2)
    if unit in {'th', 'thn'}:
        unit = 'tahun'
    elif unit.endswith('an'):
        unit = unit[:-2]
    if unit == 'tahun' and value >= 18:
        return ''
    return f"{value} {unit}"


def _digestive_trigger_terms(text):
    return bool(re.search(
        r'\b(telat\s+makan|belum\s+makan|pedas|makanan\s+asam|minuman\s+asam|kopi|teh|susu|stres|stress|langsung\s+rebahan|rebahan)\b',
        html.unescape(str(text or '')).lower(),
    ))


def _digestive_detail_label(text):
    lower = html.unescape(str(text or '')).lower()
    if re.search(r'\b(perih|nyeri\s+ulu\s+hati|ulu\s+hati|dada\s+panas|panas\s+di\s+dada|heartburn)\b', lower):
        return 'perih/nyeri ulu hati atau dada terasa panas'
    if re.search(r'\b(asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas)\b', lower):
        return 'asam naik, sendawa, atau mulut pahit'
    if re.search(r'\b(kembung|begah|perut\s+begah)\b', lower):
        return 'kembung/begah'
    if re.search(r'\b(mual|enek|eneg)\b', lower):
        return 'mual/enek'
    if re.search(r'\bdi\s+(perut|lambung|ulu\s+hati)\b', lower):
        if re.search(r'\bdi\s+ulu\s+hati\b', lower):
            return 'terasa di ulu hati'
        if re.search(r'\bdi\s+lambung\b', lower):
            return 'terasa di lambung'
        return 'terasa di perut'
    return ''


def _digestive_trigger_label(text):
    lower = html.unescape(str(text or '')).lower()
    labels = []
    if re.search(r'\btelat\s+makan|belum\s+makan\b', lower):
        labels.append('telat makan')
    if re.search(r'\bkopi|teh|susu\b', lower):
        labels.append('kopi/teh/susu')
    if re.search(r'\bpedas|makanan\s+asam|minuman\s+asam\b', lower):
        labels.append('makanan pedas/asam')
    if re.search(r'\bstres|stress\b', lower):
        labels.append('stres')
    if re.search(r'\blangsung\s+rebahan|rebahan\b', lower):
        labels.append('langsung rebahan setelah makan')
    return ', '.join(labels)


def _digestive_context_duration(raw_text, profile=None, history=None):
    explicit_duration = _health_duration(raw_text)
    raw_digestive_signal = _raw_has_digestive_signal(raw_text)
    context = _digestive_context_text('', profile, history)
    if raw_digestive_signal and not explicit_duration and not _last_assistant_asked_digestive(history):
        # A fresh digestive complaint must collect its own duration. Phone-level
        # memory may still contain the previous complaint duration.
        return '', '', context
    duration = explicit_duration or (
        ((profile or {}).get('duration') if isinstance(profile, dict) else '')
        or _health_duration(context)
    )
    return explicit_duration, duration, context


def _digestive_followup_question(duration='', detail='', trigger=''):
    detail_text = f' dengan keluhan {detail}' if detail else ''
    trigger_text = f' yang sering kepicu {trigger}' if trigger else ''
    duration_text = f' sudah sekitar {duration}' if duration else ''
    return (
        f"Baik Kak, berarti maag/asam lambungnya{duration_text}{detail_text}{trigger_text} ya. "
        "Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?"
    )


def _digestive_red_flag_terms():
    return r'(nyeri\s+dada\s+berat|dada\s+sakit\s+berat|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+hebat|muntah\s+terus)'


def _asked_digestive_red_flags(profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    if profile.get('pending_slot') == 'digestive_detail' or profile.get('last_question_id') == 'ask_digestive_detail':
        return True
    recent_assistant = ' '.join(
        str(item.get('content', ''))
        for item in (history or [])[-4:]
        if isinstance(item, dict) and item.get('role') == 'assistant'
    ).lower()
    return bool(re.search(
        r'(sesak|nyeri\s+dada|muntah\s+darah|bab\s+hitam|muntah\s+terus|nyeri\s+hebat).{0,120}(tidak|nggak|gak|ada)|'
        r'ada.{0,120}(sesak|nyeri\s+dada|muntah\s+darah|bab\s+hitam|muntah\s+terus|nyeri\s+hebat)',
        recent_assistant,
    ))


def _short_negative_answer(text):
    lower = html.unescape(str(text or '')).lower().strip()
    return bool(re.fullmatch(
        r'(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|tidak|tdk|gak|ga|nggak|ngga|aman|normal)(?:\s+(kak|ya|kok|min))?',
        lower,
    ))


def _mild_digestive_answer(text):
    lower = html.unescape(str(text or '')).lower().strip()
    return bool(re.search(
        r'\b(cuma|hanya|sekadar|sekedar)?\s*(maag|perih|asam\s+naik|kembung|begah|perut\s+begah|mual|enek|eneg|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas)\b.{0,40}\b(biasa|ringan|sedikit|dikit|aja|saja)\b|'
        r'\b(cuma|hanya|sekadar|sekedar)\b.{0,40}\b(maag|perih|asam\s+naik|kembung|begah|perut\s+begah|mual|enek|eneg|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas)\b',
        lower,
    ))


def _digestive_red_flag_state(text, profile=None, history=None):
    lower = html.unescape(str(text or '')).lower()
    terms = _digestive_red_flag_terms()
    asked_red_flags = _asked_digestive_red_flags(profile, history)
    if asked_red_flags and (_short_negative_answer(lower) or _mild_digestive_answer(lower)):
        return 'negative'
    if not re.search(terms, lower):
        return ''
    if re.search(rf'\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tanpa)\b.{{0,90}}{terms}', lower):
        return 'negative'
    return 'positive'


def _digestive_safe_advice(raw_text=''):
    mild = _mild_digestive_answer(raw_text)
    intro = (
        'Baik Kak, berarti tidak ada tanda berat seperti sesak, muntah darah, BAB hitam, muntah terus, atau nyeri berat; keluhannya masih terasa ringan/biasa ya. '
        if mild else
        'Baik Kak, berarti tidak ada tanda berat seperti sesak, muntah darah, BAB hitam, muntah terus, atau nyeri berat ya. '
    )
    return (
        intro
        + 'Untuk maag/asam lambung, coba makan porsi kecil tapi lebih sering, hindari kopi/pedas/asam dulu, cukup minum, dan jangan rebahan 2-3 jam setelah makan. '
        + 'Kalau keluhannya makin sering, makin nyeri, muntah terus, BAB hitam, atau berat badan turun, lebih aman cek ke tenaga medis ya Kak. Kalau Kakak mau, Syifa bisa bantu rekomendasikan Sukumba sebagai support stamina dan daya tahan tubuh.'
    )


def _raw_has_digestive_signal(raw_text):
    return bool(re.search(
        r'\b(maag|asam\s+lambung|gerd|lambung|perih\s+perut|nyeri\s+ulu\s+hati|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit)\b',
        html.unescape(str(raw_text or '')).lower(),
    ))


def _last_assistant_text(history=None):
    for item in reversed(history or []):
        if isinstance(item, dict) and item.get('role') == 'assistant':
            return html.unescape(str(item.get('content', '') or '')).lower()
    return ''


def _last_assistant_asked_digestive(history=None):
    text = _last_assistant_text(history)
    if not text:
        return False
    digestive_terms = r"(maag|asam\s+lambung|gerd|lambung|asam\s+naik|ulu\s+hati|kembung|begah|mual|sendawa|mulut\s+pahit)"
    question_terms = r"(berapa\s+lama|sudah\s+berapa|telat\s+makan|pedas|asam|kopi|teh|susu|stres|rebahan|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+dada|nyeri\s+berat|paling\s+terasa|keluhan)"
    return bool(re.search(
        digestive_terms + r'.{0,240}' + question_terms + r'|' + question_terms + r'.{0,240}' + digestive_terms,
        text,
    ))


def _raw_has_pain_signal(raw_text):
    return bool(re.search(
        r"\b(pegal|pegel|linu|ngilu|nyeri|sakit|kaku|kram|keram|sendi|otot|kesemutan|kebas|baal|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak)\b",
        html.unescape(str(raw_text or "")).lower(),
    ))


def _pain_followup_context_active(raw_text='', profile=None, history=None):
    """True when a short follow-up should stay in pegal/linu context.

    This prevents stale digestive profile/history from hijacking answers like
    "sudah satu bulan dan muncul setelah aktivitas" after the bot asked about
    pegal/linu location, duration, and triggers.
    """
    if _raw_has_digestive_signal(raw_text):
        return False
    if _last_assistant_asked_digestive(history):
        return False

    profile = profile if isinstance(profile, dict) else {}
    raw_lower = html.unescape(str(raw_text or '')).lower().strip()
    recent_assistant = ' '.join(
        str(item.get('content', ''))
        for item in (history or [])[-6:]
        if isinstance(item, dict) and item.get('role') == 'assistant'
    ).lower()
    recent_assistant_asked_pain = bool(re.search(
        r'(pegal|linu|nyeri|sakit|kaki|lutut|betis|paha|pinggang|punggung|sendi|otot).{0,180}'
        r'(berapa\s+lama|setelah\s+aktivitas|saat\s+istirahat|terasa\s+terus|bengkak|kesemutan|kebas|nyeri\s+tajam)|'
        r'(berapa\s+lama|setelah\s+aktivitas|saat\s+istirahat|terasa\s+terus|bengkak|kesemutan|kebas|nyeri\s+tajam).{0,180}'
        r'(pegal|linu|nyeri|sakit|kaki|lutut|betis|paha|pinggang|punggung|sendi|otot)',
        recent_assistant,
    ))
    current_state_is_pain = (
        profile.get('active_flow') == 'consultation'
        and (
            profile.get('pending_slot') in {'pain_detail', 'age_duration', 'consultation_context'}
            or profile.get('last_question_id') in {'ask_pain_detail', 'ask_age_duration'}
            or profile.get('consultation_stage') in {'pain_detail', 'collect_duration', 'collect_trigger', 'screen_red_flags'}
        )
    ) or recent_assistant_asked_pain
    raw_is_pain_followup = bool(re.search(
        r'\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(?:hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b|'
        r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|jalan|berdiri|duduk|bangun\s+tidur|pagi|digerak(?:kan)?|bergerak|gerak|seharian|sepanjang\s+hari|hilang\s+timbul)\b',
        raw_lower,
    ))
    context = ' '.join([
        str(profile.get('complaint') or ''),
        str(profile.get('complaint_detail') or ''),
        str(profile.get('summary') or ''),
        ' '.join(
            str(item.get('content', ''))
            for item in (history or [])[-6:]
            if isinstance(item, dict)
        ),
    ]).lower()
    has_pain_context = bool(re.search(
        r'\b(pegal|pegel|linu|ngilu|nyeri|sakit|kaku|kram|keram|sendi|otot|kesemutan|kebas|baal|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak)\b',
        context,
    ))
    raw_is_duration_only = bool(re.fullmatch(
        r'(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih|kira\s*kira|kurleb)?\s*'
        r'(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*'
        r'(?:hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)(?:\s+(?:kak|ya|yah|aja|saja))?',
        raw_lower,
    ))
    return bool(current_state_is_pain and raw_is_pain_followup and (has_pain_context or raw_is_duration_only))


def _digestive_context_text(raw_text='', profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    recent_user = ' '.join(
        str(item.get('content', ''))
        for item in (history or [])[-8:]
        if isinstance(item, dict) and item.get('role') == 'user'
    )
    return ' '.join([
        str(raw_text or ''),
        str(profile.get('complaint') or ''),
        str(profile.get('complaint_detail') or ''),
        str(profile.get('summary') or ''),
        recent_user,
    ])


def _health_symptoms(raw_text, profile=None, history=None):
    text = ' '.join([
        str(raw_text or ''),
        str((profile or {}).get('complaint', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('complaint_detail', '') if isinstance(profile, dict) else ''),
        ' '.join(str(item.get('content', '')) for item in (history or [])[-6:] if isinstance(item, dict)),
    ]).lower()
    symptoms = []
    if re.search(r'\bpusing|sakit\s+kepala|kepala\s+(nyeri|berat|muter|berputar)\b', text):
        symptoms.append('pusing')
    if re.search(r'\bmual|enek|eneg|muntah\b', text):
        symptoms.append('mual')
    if re.search(r'\btensi|tekanan\s+darah|hipertensi|darah\s+tinggi\b', text):
        symptoms.append('tensi')
    return list(dict.fromkeys(symptoms))


def is_general_health_context(raw_text, profile=None, history=None):
    lower = html.unescape(str(raw_text or '')).lower()
    if re.search(r'\b(pusing|sakit\s+kepala|mual|enek|eneg|muntah|tensi|tekanan\s+darah|hipertensi|darah\s+tinggi)\b', lower):
        return True
    if _health_category_from_context(raw_text, profile, history):
        return True
    return bool(_health_symptoms('', profile, history))


def general_health_reply(raw_text, profile=None, history=None):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    symptoms = _health_symptoms(raw_text, profile, history)
    explicit_duration = _health_duration(raw_text)
    raw_digestive_signal = _raw_has_digestive_signal(raw_text)
    may_use_profile_duration = (
        not starts_new_complaint_without_duration(raw_text, profile)
        and not (raw_digestive_signal and not explicit_duration)
    )
    duration = explicit_duration or (
        ((profile or {}).get('duration') if isinstance(profile, dict) else '')
        if may_use_profile_duration else ''
    )
    category = _health_category_from_context(raw_text, profile, history)
    latest_digestive_question = _last_assistant_asked_digestive(history)
    if latest_digestive_question and not _raw_has_pain_signal(raw_text):
        category = 'digestive'
    elif category == 'digestive' and _pain_followup_context_active(raw_text, profile, history):
        category = ''
    has_pusing = 'pusing' in symptoms
    has_mual = 'mual' in symptoms
    has_tensi_context = 'tensi' in symptoms

    if re.search(r'\b(nyeri\s+dada|dada\s+sakit|sesak|lemas\s+sebelah|mulut\s+mencong|bicara\s+pelo|pingsan|sakit\s+kepala\s+berat|muntah\s+terus)\b', lower):
        return (
            "Syifa sangat mengerti kondisi Kakak. Agar keluhannya bisa ditangani dengan lebih tepat dan aman, Syifa sarankan Kakak untuk berkenan periksa ke dokter atau fasilitas kesehatan terdekat ya Kak, "
            "terutama jika keluhannya dirasa cukup mengganggu."
        )

    if category == 'digestive':
        dur_text = f" sudah {duration}" if duration else ''
        detail_bits = []
        if re.search(r'\b(perih|nyeri\s+ulu\s+hati|ulu\s+hati|panas\s+di\s+dada|dada\s+panas|heartburn)\b', lower):
            detail_bits.append('perih/nyeri ulu hati atau dada terasa panas')
        if re.search(r'\b(kembung|begah|perut\s+begah)\b', lower):
            detail_bits.append('kembung/begah')
        if re.search(r'\b(sendawa|asam\s+lambung\s+naik|asam\s+naik|tenggorokan\s+panas|mulut\s+pahit)\b', lower):
            detail_bits.append('asam naik, sendawa, atau mulut pahit')
        if has_mual or re.search(r'\b(mual|enek|eneg)\b', lower):
            detail_bits.append('mual')
        detail_text = ''
        if detail_bits:
            detail_text = ', lebih terasa ' + ', '.join(detail_bits[:2])
        if not duration:
            return (
                f"Syifa paham Kak, keluhan maag/asam lambung{detail_text} ya. "
                "Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?"
            )
        return (
            f"Syifa paham Kak, keluhan maag/asam lambung{dur_text}{detail_text} ya. "
            "Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres? "
            "Ada nyeri dada berat, sesak, muntah darah, atau BAB hitam tidak Kak?"
        )

    if has_pusing or has_mual:
        symptom_text = 'pusing dan mual' if has_pusing and has_mual else ('pusing' if has_pusing else 'mual')
        dur_text = f" sudah {duration}" if duration else ''
        if has_tensi_context:
            return (
                f"Syifa paham Kak, keluhan {symptom_text}{dur_text} dan ada kaitannya dengan tensi ya. "
                "Boleh info tensi terakhir berapa, dan keluhannya muncul terus atau hilang-timbul?"
            )
        return (
            f"Syifa paham Kak, keluhan {symptom_text}{dur_text} ya. "
            "Biar Syifa arahkan lebih tepat, sudah sempat cek tensi belum? Keluhannya muncul terus atau hilang-timbul?"
        )

    if category == 'respiratory':
        dur_text = f" sudah {duration}" if duration else ''
        return (
            f"Baik Kak, keluhan batuk/pilek{dur_text} ya. "
            "Batuknya kering atau berdahak, dan ada demam, sesak, nyeri dada, atau tenggorokan sakit juga tidak?"
        )

    if category == 'fever':
        dur_text = f" sudah {duration}" if duration else ''
        return (
            f"Syifa paham Kak, badan demam/meriang{dur_text} ya. "
            "Suhu terakhir berapa kalau sempat ukur, dan ada batuk, pilek, sakit kepala berat, mual/muntah, atau lemas sekali tidak?"
        )

    if category == 'bowel_diarrhea':
        dur_text = f" sudah {duration}" if duration else ''
        return (
            f"Baik Kak, diare/mencretnya{dur_text} ya. "
            "Dalam sehari kira-kira berapa kali BAB, dan ada demam, darah/lendir, muntah terus, atau lemas karena kurang cairan tidak?"
        )

    if category == 'bowel_constipation':
        dur_text = f" sudah {duration}" if duration else ''
        return (
            f"Baik Kak, susah BAB/sembelit{dur_text} ya. "
            "Sudah berapa hari belum lancar, dan ada nyeri perut hebat, perut sangat kembung, atau muntah tidak?"
        )

    if category == 'skin':
        dur_text = f" sudah {duration}" if duration else ''
        return (
            f"Syifa paham Kak, keluhan gatal/ruam{dur_text} ya. "
            "Munculnya di bagian mana, bentuknya bentol/biduran atau kemerahan, dan ada bengkak di bibir/wajah atau sesak tidak?"
        )

    if category == 'sleep':
        dur_text = f" sudah {duration}" if duration else ''
        return (
            f"Baik Kak, susah tidur{dur_text} ya. "
            "Biasanya sulit mulai tidur atau sering terbangun? Akhir-akhir ini banyak pikiran, sering begadang, kopi, atau main HP sampai malam?"
        )

    if has_tensi_context:
        return (
            "Baik Kak, untuk keluhan terkait tensi perlu dilihat angkanya dan gejalanya. "
            "Tensi terakhir berapa, dan ada pusing, mual, nyeri dada, atau sesak juga tidak?"
        )

    return ''


def general_health_followup_reply(raw_text, profile=None, history=None):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    symptoms = _health_symptoms('', profile, history)
    category = _health_category_from_context('', profile, history)
    latest_digestive_question = _last_assistant_asked_digestive(history)
    if latest_digestive_question and not _raw_has_pain_signal(raw_text):
        category = 'digestive'
    elif category == 'digestive' and _pain_followup_context_active(raw_text, profile, history):
        category = ''
    if not symptoms and not category:
        return ''

    has_no_bp = bool(re.search(r'\b(belum|blm)\s+(cek|ukur)|belum\s+tahu|nggak\s+tahu|gak\s+tahu|ga\s+tahu|tidak\s+tahu\b', lower))
    has_normal_bp = bool(re.search(r'\b(normal|aman|baik)\b', lower)) and re.search(r'\b(tensi|tekanan\s+darah)?\b', lower) is not None
    has_intermit = bool(re.search(r'\b(hilang\s+timbul|kadang|kadang-kadang|datang\s+pergi)\b', lower))
    has_constant = bool(re.search(r'\b(terus|terus-terusan|sepanjang\s+hari|nggak\s+hilang|gak\s+hilang|tidak\s+hilang)\b', lower))

    if category == 'digestive':
        explicit_duration, duration, context = _digestive_context_duration(raw_text, profile, history)
        has_trigger_now = _digestive_trigger_terms(raw_text)
        has_trigger_context = _digestive_trigger_terms(context)
        red_flag_state = _digestive_red_flag_state(raw_text, profile, history)
        detail_now = _digestive_detail_label(raw_text)
        detail_context = _digestive_detail_label(context)
        trigger_now = _digestive_trigger_label(raw_text)
        trigger_context = _digestive_trigger_label(context)
        detail = detail_now or detail_context
        trigger = trigger_now or trigger_context

        if red_flag_state == 'positive':
            return "Kalau maag/asam lambung disertai nyeri dada berat, sesak, muntah darah, BAB hitam, muntah terus, atau nyeri hebat, lebih aman segera periksa ke tenaga medis ya Kak."

        if red_flag_state == 'negative':
            return _digestive_safe_advice(raw_text)

        if detail_now:
            if not duration:
                return (
                    f"Baik Kak, berarti maag/asam lambungnya dengan keluhan {detail_now} ya. "
                    "Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau langsung rebahan setelah makan?"
                )
            if not has_trigger_context and not has_trigger_now:
                return (
                    f"Baik Kak, berarti maag/asam lambungnya dengan keluhan {detail_now} sudah sekitar {duration} ya. "
                    "Biasanya paling sering kepicu apa Kak: telat makan, kopi/teh/susu, pedas/asam, stres, atau langsung rebahan setelah makan? Ada sesak, nyeri dada berat, muntah darah, BAB hitam, atau muntah terus tidak Kak?"
                )
            return _digestive_followup_question(duration, detail_now, trigger)

        if explicit_duration:
            if not detail:
                return (
                    f"Baik Kak, maag/asam lambungnya sudah sekitar {explicit_duration} ya. "
                    "Yang paling terasa apa Kak: perih di ulu hati, asam naik/mulut pahit, kembung/begah, atau mual? "
                    "Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau rebahan setelah makan? "
                    "Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, atau muntah terus tidak Kak?"
                )
            if not has_trigger_context and not has_trigger_now:
                return (
                    f"Baik Kak, maag/asam lambungnya sudah sekitar {explicit_duration} dengan keluhan {detail} ya. "
                    "Biasanya paling sering kepicu apa Kak: telat makan, kopi/teh/susu, pedas/asam, stres, atau langsung rebahan setelah makan?"
                )
            return _digestive_followup_question(explicit_duration, detail, trigger)

        if has_trigger_now:
            if not duration:
                return (
                    f"Baik Kak, berarti maag/asam lambungnya sering kepicu {trigger_now or 'pola makan/kopi/pedas/asam/stres'} ya. "
                    "Keluhan ini sudah berapa lama? Yang paling terasa perih ulu hati, asam naik/mulut pahit, kembung/begah, atau mual?"
                )
            return _digestive_followup_question(duration, detail, trigger_now)

        if re.fullmatch(r'(ya|iya|betul|benar|bener|sering|kadang|kadang-kadang)(?:\s+kak)?', lower) and has_trigger_context:
            return (
                "Baik Kak, kalau pemicunya memang sering dari pola makan/kopi/stres, coba makan lebih teratur dan hindari pemicu dulu ya. "
                "Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?"
            )


    if category == 'respiratory' and re.search(r'\b(kering|berdahak|dahak|demam|sesak|tenggorokan|pilek|flu)\b', lower):
        if re.search(r'\b(sesak|nyeri\s+dada|dada\s+sakit|demam\s+tinggi)\b', lower):
            return "Kalau batuk/pilek disertai sesak, nyeri dada, atau demam tinggi, lebih aman periksa ke tenaga medis ya Kak, apalagi kalau makin berat."
        return "Baik Kak. Untuk batuk/pilek, bantu dengan cukup minum, istirahat, dan hindari asap/udara dingin dulu. Kalau demam lebih dari 3 hari, sesak, atau dahak berdarah, sebaiknya periksa ya Kak."

    if category == 'fever' and re.search(r'\b(\d{2}(?:[,.]\d)?|tinggi|turun|naik|batuk|pilek|mual|muntah|lemas|pusing)\b', lower):
        return (
            "Baik Kak, kalau demamnya naik-turun, bantu pantau suhu, cukup minum, dan istirahat dulu. "
            "Kalau demam tinggi, lebih dari 3 hari, lemas sekali, sesak, sakit kepala berat, atau muntah terus, sebaiknya periksa ke tenaga medis."
        )

    if category == 'bowel_diarrhea' and re.search(r'\b(kali|cair|muntah|demam|darah|lendir|lemas|haus|kurang\s+cairan)\b', lower):
        return "Baik Kak, yang paling penting saat diare adalah cegah kurang cairan: minum lebih sering sedikit-sedikit. Kalau BAB sangat sering, ada darah/lendir, demam tinggi, muntah terus, atau lemas sekali, lebih aman periksa ya."

    if category == 'sleep' and re.search(r'\b(stres|stress|kopi|hp|begadang|sering\s+terbangun|sulit\s+mulai|pikiran)\b', lower):
        return "Baik Kak, pola tidur bisa terganggu oleh stres, kopi, begadang, atau layar HP malam hari. Coba rapikan jam tidur, kurangi kafein sore-malam, dan tenangkan aktivitas sebelum tidur. Kalau sudah lama sekali atau mengganggu aktivitas harian, sebaiknya konsultasi tenaga medis juga ya."

    if category == 'skin' and re.search(r'\b(bentol|biduran|merah|ruam|gatal|wajah|bibir|sesak|nanah|berair)\b', lower):
        if re.search(r'\b(sesak|bibir|wajah|mata)\b', lower):
            return "Kalau gatal/ruam disertai bengkak di bibir/wajah/mata atau sesak, itu perlu ditangani segera ya Kak. Lebih aman periksa ke IGD/tenaga medis."
        return "Baik Kak, untuk gatal/ruam sementara hindari digaruk keras, cek kemungkinan pemicu makanan/obat/skincare baru, dan jaga area tetap bersih. Kalau meluas, bernanah, atau disertai demam, sebaiknya periksa."

    if has_no_bp:
        return (
            "Baik Kak, kalau belum sempat cek tensi, sebaiknya cek dulu saat kondisi tenang ya. "
            "Sambil itu, cukup minum, makan teratur, dan istirahat dulu. Keluhannya sudah berapa lama dan pusingnya berat atau ringan?"
        )

    if has_normal_bp:
        return (
            "Baik Kak, kalau tensinya normal, kita lihat pemicu lain seperti kurang tidur, telat makan, dehidrasi, atau masuk angin. "
            "Akhir-akhir ini pola makan dan tidurnya gimana, Kak?"
        )

    if has_intermit:
        return (
            "Baik Kak, kalau keluhannya hilang-timbul, biasanya perlu dilihat pemicunya. "
            "Sering muncul setelah telat makan, kurang tidur, aktivitas berat, atau saat berdiri terlalu cepat?"
        )

    if has_constant:
        return (
            "Baik Kak, kalau keluhannya terasa terus-menerus, lebih aman dipantau lebih hati-hati ya. "
            "Kalau pusing berat, muntah terus, lemas, nyeri dada, atau sesak, sebaiknya periksa ke tenaga medis. Tensi terakhir sudah sempat dicek?"
        )

    if re.search(r'\b(telat\s+makan|belum\s+makan|kurang\s+tidur|begadang|kurang\s+minum|dehidrasi|masuk\s+angin)\b', lower):
        return (
            "Baik Kak, itu bisa ikut memicu pusing/mual. Untuk sementara coba makan ringan dulu, cukup minum, dan istirahat. "
            "Kalau setelah itu masih berulang, sebaiknya cek tensi juga ya Kak."
        )

    return ''
