"""Small deterministic helpers for consultation replies."""

import html
import re


def _lower_text(raw_text):
    return html.unescape(str(raw_text or '')).lower().strip()


def has_male_vitality_signal(raw_text, male_vitality_terms):
    lower = _lower_text(raw_text)
    if not lower:
        return False
    if re.search(r'\bstamina\s+(pria|ranjang|hubungan)\b', lower):
        return True
    return any(term in lower for term in male_vitality_terms)


def has_male_vitality_goal(raw_text):
    lower = _lower_text(raw_text)
    return bool(re.search(
        r'\b(greng|joss|jos|perkasa|prima|normal\s+lagi|fit\s+lagi|kembali\s+fit|kuat\s+lagi|mantap\s+lagi|lebih\s+lama|jadi\s+lama)\b|hubungan.{0,24}\blama\b',
        lower
    ))


def is_broad_male_vitality_phrase(raw_text):
    lower = _lower_text(raw_text)
    broad = re.search(r'\b(kekuatan\s+pria|tenaga\s+pria|performa\s+pria|stamina\s+(hubungan|pria|ranjang)|vitalitas|hubungan\s+badan)\b', lower)
    specific = re.search(r'\b(ereksi|burung|loyo|letoy|kurang\s+keras|gak\s+keras|tidak\s+keras|cepat\s+keluar|cepet\s+keluar|ejakulasi)\b', lower)
    return bool(broad and not specific)


def male_vitality_detail_from_ambiguous_answer(raw_text='', profile=None, history=None):
    lower = _lower_text(raw_text)
    if not lower:
        return ''
    if re.search(r'\b(?:usia|umur)?\s*\d{2}\s*(?:tahun|thn|th)?\b|\b(?:sudah|udah|selama)?\s*(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)\s*(?:hari|minggu|bulan|tahun|thn|th)\b', lower):
        return ''
    option_context = False
    profile = profile if isinstance(profile, dict) else {}
    if profile.get('consultation_topic') == 'male_vitality' and profile.get('pending_slot') in {'age_duration', 'complaint'}:
        option_context = True
    for item in reversed(history or []):
        if not isinstance(item, dict) or item.get('role') != 'assistant':
            continue
        content = _lower_text(item.get('content', ''))
        if re.search(r'ereksi.{0,80}cepat\s+keluar.{0,80}gairah.{0,80}stamina\s+hubungan|yang\s+paling\s+terasa.{0,120}(ereksi|cepat\s+keluar|gairah|stamina\s+hubungan)', content):
            option_context = True
        break
    if not option_context:
        return ''
    if re.search(r'\b(dua-duanya|dua\s+duanya|semuanya|semua|campur|kombinasi)\b', lower):
        return 'vitalitas pria'
    if re.search(r'\b(yang\s+pertama|pertama|nomor\s*1|no\s*1|satu|1)\b|\b(kerasnya|keras|kurang\s+keras|ereksi|tegang|loyo|letoy)\b', lower):
        return 'ereksi kurang maksimal'
    if re.search(r'\b(yang\s+kedua|kedua|nomor\s*2|no\s*2|dua|2)\b|\b(cepat|cepet|keluar\s+cepat|cepat\s+keluar|cepet\s+keluar|ejakulasi|kurang\s+tahan|tahan\s+lama|gampang\s+keluar)\b', lower):
        return 'ejakulasi cepat'
    if re.search(r'\b(yang\s+ketiga|ketiga|nomor\s*3|no\s*3|tiga|3)\b|\b(gairah|libido|bergairah|malas\s+hubungan)\b', lower):
        return 'gairah/libido menurun'
    if re.search(r'\b(yang\s+keempat|keempat|nomor\s*4|no\s*4|empat|4)\b|\b(stamina\s+hubungan|stamina|greng|joss|jos|mantap|perkasa|cepat\s+capek)\b', lower):
        return 'stamina hubungan'
    return ''


def male_vitality_detail_from_context(raw_text='', profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    haystack = ' '.join([
        str(raw_text or ''),
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('consultation_goal', '') or ''),
        str(profile.get('summary', '') or ''),
        ' '.join(
            str(item.get('content', ''))
            for item in (history or [])[-8:]
            if isinstance(item, dict) and item.get('role') == 'user'
        ),
    ]).lower()
    ambiguous_detail = male_vitality_detail_from_ambiguous_answer(raw_text, profile, history)
    if ambiguous_detail:
        return ambiguous_detail
    if re.search(r'\b(cepat\s+keluar|cepet\s+keluar|ejakulasi|keluar\s+cepat|gampang\s+keluar)\b', haystack):
        return 'ejakulasi cepat'
    if re.search(r'\b(ereksi|kurang\s+keras|tidak\s+keras|gak\s+keras|ga\s+keras|loyo|letoy|burung|mr\.?\s*p|alat\s+vital)\b', haystack):
        return 'ereksi kurang maksimal'
    if re.search(r'\b(gairah|libido|kurang\s+bergairah|malas\s+hubungan)\b', haystack):
        return 'gairah/libido menurun'
    if re.search(r'\b(stamina\s+(pria|hubungan|ranjang)|tahan\s+lama|hubungan.{0,24}lama|cepat\s+capek\s+saat\s+hubungan|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng)\b', haystack):
        return 'stamina hubungan'
    return 'vitalitas pria'


def male_vitality_opening_reply(raw_text, profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    detail = male_vitality_detail_from_context(raw_text, profile, history)
    age = str(profile.get('age') or '').strip()
    duration = str(profile.get('duration') or _duration_from_context({}, raw_text) or '').strip()
    timing = _pain_timing_label(raw_text) or _stamina_timing_from_text(raw_text)
    if timing and not age and not duration:
        return (
            f"Baik Kak, biasanya terasa {timing} ya. "
            "Untuk vitalitasnya, yang paling terasa lebih ke ereksi/kerasnya kurang maksimal, cepat keluar, gairah turun, atau stamina hubungan? Usia Kakak berapa dan sudah berapa lama terasa?"
        )
    if duration and not age:
        if detail and detail != 'vitalitas pria':
            return f"Baik Kak, keluhan {detail}nya sudah sekitar {duration} ya. Usia Kakak berapa?"
        return f"Baik Kak, vitalitas pria terasa menurun sudah sekitar {duration} ya. Usia Kakak berapa?"
    if age and not duration:
        if detail and detail != 'vitalitas pria':
            return f"Baik Kak, usia {age} tahun ya. Keluhan {detail}nya sudah berapa lama?"
        return f"Baik Kak, usia {age} tahun ya. Kondisi vitalitas menurun ini sudah berapa lama Kak?"
    if detail == 'ejakulasi cepat':
        return (
            "Saya pahami Kak, keluarnya terasa lebih cepat dari biasanya ya. "
            "Supaya arahnya pas, usia Kakak berapa dan keluhan ini sudah berapa lama? Biasanya terjadi setiap hubungan atau hanya kadang-kadang?"
        )
    if detail == 'ereksi kurang maksimal':
        return (
            "Saya pahami Kak, ereksi/kerasnya terasa kurang maksimal ya. "
            "Usia Kakak berapa dan keluhan ini sudah berapa lama? Masih bisa ereksi pagi atau mulai jarang juga?"
        )
    if detail == 'gairah/libido menurun':
        return (
            "Baik Kak, gairah/libido terasa menurun ya. "
            "Usia Kakak berapa dan kondisi ini sudah berapa lama? Akhir-akhir ini tidur, stres, atau capek kerja sedang berat tidak?"
        )
    if detail == 'stamina hubungan':
        return (
            "Siap Kak, kita bahas stamina hubungan/vitalitas pria ya. "
            "Usia Kakak berapa dan keluhan atau tujuan ini sudah terasa berapa lama?"
        )
    return (
        "Saya pahami Kak, vitalitas pria terasa menurun ya. "
        "Supaya arahnya tepat, usia Kakak berapa dan kondisi ini sudah berapa lama? Yang paling terasa lebih ke ereksi, cepat keluar, gairah, atau stamina hubungan?"
    )


def male_vitality_risk_question(current=None, raw_text='', history=None):
    current = current if isinstance(current, dict) else {}
    detail = male_vitality_detail_from_context(raw_text, current, history)
    age = current.get('age')
    duration = current.get('duration')
    intro = "Siap Kak"
    parts = []
    if detail and detail != 'vitalitas pria':
        parts.append(detail)
    if age:
        parts.append(f"usia {age}")
    if duration:
        parts.append(f"sudah {duration}")
    if parts:
        intro += ", " + ', '.join(parts) + " ya"
    return (
        f"{intro}. Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter? "
        "Ini penting karena faktor medis dan obat tertentu bisa ikut memengaruhi vitalitas."
    )


def male_vitality_lifestyle_question(current=None, raw_text='', history=None):
    detail = male_vitality_detail_from_context(raw_text, current, history)
    if detail == 'ejakulasi cepat':
        return (
            "Baik Kak. Selain itu, akhir-akhir ini pola tidur, stres, rokok, dan kebiasaan olahraga gimana?"
        )
    if detail == 'ereksi kurang maksimal':
        return (
            "Saya pahami Kak. Biar arahnya lebih pas, pola tidur Kakak gimana, merokok atau tidak, dan akhir-akhir ini banyak stres?"
        )
    return (
        "Saya pahami Kak. Biar arahnya lebih pas, pola tidur Kakak gimana, merokok atau tidak, "
        "dan akhir-akhir ini banyak stres?"
    )


def male_vitality_red_flag_labels(raw_text='', profile=None):
    lower = _lower_text(raw_text)
    if not lower:
        return []
    labels = []
    def has(pattern):
        return bool(re.search(pattern, lower))
    def negated_near(term_pattern):
        return bool(re.search(rf'\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tanpa|bukan)\b.{{0,30}}(?:{term_pattern})|(?:{term_pattern}).{{0,30}}\b(tidak|tdk|gak|ga|nggak|ngga|enggak|normal|aman)\b', lower))

    if has(r'\bereksi\b.{0,50}\b(4|empat)\s*jam\b'):
        labels.append('ereksi lebih dari 4 jam')
    if has(r'\b(nitrat|isosorbid)\b') and not negated_near(r'nitrat|isosorbid'):
        labels.append('obat nitrat/isosorbid')
    if has(r'\b(obat\s+jantung|jantung\s+koroner|riwayat\s+jantung|penyakit\s+jantung|sakit\s+jantung)\b') and not negated_near(r'obat\s+jantung|jantung|riwayat\s+jantung|penyakit\s+jantung'):
        labels.append('riwayat/obat jantung')
    if has(r'\b(nyeri\s+dada|sakit\s+dada|dada\s+nyeri|dada\s+sakit)\b') and not negated_near(r'nyeri\s+dada|sakit\s+dada|dada'):
        labels.append('nyeri dada')
    if has(r'\b(sesak|sesak\s+napas|nafas\s+sesak|napas\s+sesak)\b') and not negated_near(r'sesak|sesak\s+napas'):
        labels.append('sesak napas')
    if has(r'\bstroke\b') and not negated_near(r'stroke'):
        labels.append('riwayat stroke')
    if has(r'\bpingsan\b') and not negated_near(r'pingsan'):
        labels.append('pingsan')
    return list(dict.fromkeys(labels))


def male_vitality_red_flag_reply(raw_text='', profile=None):
    labels = male_vitality_red_flag_labels(raw_text, profile)
    if not labels:
        return ''
    detail = ', '.join(labels[:3])
    return (
        f"Saya pahami Kak. Karena Kakak menyebut {detail}, untuk keluhan vitalitas lebih aman konsultasi dulu ke dokter/tenaga medis ya, terutama sebelum konsumsi produk stamina. "
        "Saya tidak sarankan lanjut rekomendasi produk dulu sampai kondisinya dipastikan aman. Kalau perlu, CS manusia bisa bantu dampingi pelan-pelan."
    )


def male_vitality_recommendation_reply(current=None, raw_text='', history=None):
    current = current if isinstance(current, dict) else {}
    red_flag_reply = male_vitality_red_flag_reply(raw_text, current)
    if red_flag_reply:
        return red_flag_reply
    detail = male_vitality_detail_from_context(raw_text, current, history)
    duration = current.get('duration')
    duration_text = f" yang sudah {duration}" if duration else " yang Kakak rasakan"
    if detail == 'ejakulasi cepat':
        return (
            f"Baik Kak. Untuk keluhan cepat keluar{duration_text}, biasanya perlu dibantu dari stamina tubuh, kontrol stres/tegang, tidur cukup, dan kondisi badan yang tidak terlalu capek. "
            "Sukumba bisa diposisikan sebagai support stamina dan vitalitas pria, diminum 2x sehari sesudah makan. "
            "Kalau Kakak mau, saya bisa bantu jelaskan pilihan paketnya dengan santai."
        )
    if detail == 'ereksi kurang maksimal':
        return (
            f"Baik Kak. Untuk ereksi/keras yang kurang maksimal{duration_text}, arahnya perlu lihat tidur, stres, rokok, aktivitas, dan faktor medis seperti tensi/diabetes/jantung. "
            "Sukumba bisa dibantu sebagai support stamina, energi, dan vitalitas pria, diminum 2x sehari sesudah makan. "
            "Kalau Kakak mau, saya bisa bantu jelaskan pilihan paketnya dengan santai."
        )
    if detail == 'gairah/libido menurun':
        return (
            f"Baik Kak. Untuk gairah/libido yang menurun{duration_text}, sering berkaitan dengan capek, stres, tidur kurang, dan kondisi badan yang sedang drop. "
            "Sukumba bisa dibantu sebagai support stamina, energi, dan tubuh lebih prima, diminum 2x sehari sesudah makan. "
            "Kalau Kakak mau, saya bisa bantu jelaskan pilihan paketnya dengan santai."
        )
    if detail == 'stamina hubungan':
        return (
            f"Baik Kak. Untuk stamina hubungan/vitalitas{duration_text}, fokusnya bantu badan lebih bertenaga, pemulihan stamina, tidur cukup, dan kelola stres. "
            "Sukumba bisa dibantu sebagai support stamina dan vitalitas pria, diminum 2x sehari sesudah makan. "
            "Kalau Kakak mau, saya bisa bantu jelaskan pilihan paketnya dengan santai."
        )
    return (
        f"Baik Kak. Untuk vitalitas pria{duration_text}, arahnya biasanya dibantu dari tidur cukup, kelola stres, makan teratur, aktivitas ringan, dan pantau faktor medis. "
        "Sukumba bisa dibantu sebagai support stamina dan vitalitas, diminum 2x sehari sesudah makan. "
        "Kalau Kakak mau, saya bisa bantu jelaskan pilihan paketnya dengan santai."
    )


def has_general_stamina_signal(raw_text):
    lower = _lower_text(raw_text)
    return bool(re.search(r'\b(stamina|kurang\s+tenaga|capek|lelah|lemes|drop|mudah\s+cape?k)\b', lower))


def is_solution_request(raw_text):
    lower = _lower_text(raw_text)
    return bool(re.search(r'\b(gmn|gmna|gimana|bagaimana|solusi|saran|mengatasi|atasinya|cara\s+mengatasi|kira\s*kira)\b', lower))


def consultation_need_context(raw_text, profile=None, history=None):
    raw_lower = _lower_text(raw_text)
    digestive_pattern = r'\b(maag|magg|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b'
    if re.search(digestive_pattern, raw_lower):
        return 'digestive'
    pain_match = re.search(r'\b(pegal|pegel|pagel|linu|ngilu|nyeri\s+sendi|nyeri\s+otot|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|ketarik|tertarik|cekot(?:-cekot)?|cenut(?:-cenut)?|kesemutan|kebas|saraf\s+(?:ke)?jepit|saraf\s+terjepit|bengkak|sendi|otot|badan\s+sakit|badan\s+remuk|badan|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki)\b|di\s*bagian\s+\w+', raw_lower)
    negated_vitality = re.search(
        r'\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+(?:ke\s+)?(?:arah\s+)?(?:masalah\s+)?(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b|'
        r'\b(?:sendi|otot|pegal|pegel|linu|nyeri|sakit|lutut|kaki|pinggang|punggung|bahu)\b.{0,60}\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b',
        raw_lower,
    )
    if pain_match and negated_vitality:
        return 'pegal/linu'
    if re.search(r'\b(vitalitas|ereksi|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang)|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng|hubungan\s+badan|kurang\s+lama)\b', raw_lower) and not negated_vitality:
        return 'vitalitas'
    if pain_match:
        return 'pegal/linu'
    if re.search(r'\b(stamina|kurang\s+tenaga|loyo|letoy|lemas|capek|lelah|mudah\s+drop|drop)\b', raw_lower):
        return 'stamina'

    haystack = ' '.join([
        str(raw_text or ''),
        str((profile or {}).get('complaint', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('complaint_detail', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('consultation_goal', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('consultation_topic', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('summary', '') if isinstance(profile, dict) else ''),
        ' '.join(str(item.get('content', '')) for item in (history or [])[-6:] if isinstance(item, dict) and item.get('role') == 'user'),
    ]).lower()
    if re.search(digestive_pattern, haystack):
        return 'digestive'
    if re.search(r'\b(vitalitas|ereksi|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang)|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng|hubungan\s+badan|kurang\s+lama)\b', haystack):
        return 'vitalitas'
    if re.search(r'\b(pegal|pegel|pagel|linu|ngilu|nyeri\s+sendi|nyeri\s+otot|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|ketarik|tertarik|cekot(?:-cekot)?|cenut(?:-cenut)?|kesemutan|kebas|bengkak|sendi|otot|badan\s+sakit|badan\s+remuk|badan|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki)\b|di\s*bagian\s+\w+', haystack):
        return 'pegal/linu'
    if re.search(r'\b(stamina|kurang\s+tenaga|loyo|letoy|lemas|capek|lelah|mudah\s+drop|drop)\b', haystack):
        return 'stamina'
    return ''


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


def _parse_indonesian_number(value):
    value = re.sub(r'\s+', ' ', str(value or '').lower()).strip()
    if value.isdigit():
        return int(value)
    return _NUMBER_WORDS.get(value)


def _normalize_duration_unit(unit):
    unit = str(unit or '').lower().strip()
    if unit in {'harian', 'hari-hari'}:
        return 'hari'
    if unit in {'mingguan', 'minggu-minggu'}:
        return 'minggu'
    if unit in {'bulanan', 'bulan-bulan'}:
        return 'bulan'
    if unit in {'tahunan', 'tahun-tahun'}:
        return 'tahun'
    if unit in {'th', 'thn'}:
        return 'tahun'
    return unit


def _shortcut_duration_from_text(raw_text):
    lower = _lower_text(raw_text)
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


def _duration_from_context(current, raw_text='', allow_profile=False):
    lower = _lower_text(raw_text)
    shortcut = _shortcut_duration_from_text(lower)
    if shortcut:
        return shortcut
    unit_pattern = r'harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th'
    number_pattern = r'\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas'
    marker = r'(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih|kira\s*kira|kurleb)'
    match = re.search(rf'\b{marker}\s+(?:sekitar\s+|kurang\s+lebih\s+)?({number_pattern})\s*({unit_pattern})\b', lower)
    if match:
        value = _parse_indonesian_number(match.group(1))
        unit = _normalize_duration_unit(match.group(2))
        if value and 1 <= value <= 60 and (unit != 'tahun' or value < 18):
            return f"{value} {unit}"
    for raw_value, raw_unit in re.findall(rf'\b({number_pattern})\s*({unit_pattern})\b', lower):
        value = _parse_indonesian_number(raw_value)
        if not value:
            continue
        unit = _normalize_duration_unit(raw_unit)
        if 1 <= value <= 60 and (unit != 'tahun' or value < 18):
            return f"{value} {unit}"
    if allow_profile and isinstance(current, dict) and current.get('duration'):
        return str(current.get('duration')).strip()
    return ''


_LOCATION_PATTERNS = [
    ('telapak kaki', r'\btelapak\s+kaki\b'),
    ('lutut', r'\blutut\b|di\s*bagian\s+lutut|dibagian\s+lutut'),
    ('betis', r'\bbetis\b|di\s*bagian\s+betis|dibagian\s+betis'),
    ('paha', r'\bpaha\b'),
    ('kaki', r'\bkaki\b'),
    ('pinggang', r'\bpinggang\b|di\s*bagian\s+pinggang|dibagian\s+pinggang'),
    ('punggung', r'\bpunggung\b'),
    ('bahu', r'\bbahu\b|di\s*bagian\s+bahu|dibagian\s+bahu'),
    ('tangan', r'\btangan\b|di\s*bagian\s+tangan|dibagian\s+tangan'),
    ('sendi', r'\bsendi\b'),
    ('otot', r'\botot\b'),
    ('badan', r'\bbadan\b'),
]


def _body_locations_from_context(current, raw_text=''):
    haystack = ' '.join([
        str(raw_text or ''),
        str((current or {}).get('complaint_detail', '') if isinstance(current, dict) else ''),
        str((current or {}).get('complaint', '') if isinstance(current, dict) else ''),
    ]).lower()
    found = []
    for label, pattern in _LOCATION_PATTERNS:
        if re.search(pattern, haystack):
            if label == 'kaki' and 'telapak kaki' in found:
                continue
            if label == 'badan' and found:
                continue
            found.append(label)
    return found


def _body_location_from_context(current, raw_text=''):
    locations = _body_locations_from_context(current, raw_text)
    return locations[0] if locations else ''


def _pain_focus_label(location='', mentions_joint=False, mentions_muscle=False):
    if location:
        return location
    if mentions_joint:
        return 'sendi'
    if mentions_muscle:
        return 'otot'
    return 'bagian yang terasa pegal/linu'


def _sukumba_pain_recommendation(focus='', timing='', duration=''):
    focus_text = f" di {focus}" if focus and focus not in {'bagian yang terasa pegal/linu', 'badan'} else ''
    timing_text = f" yang sering terasa {timing}" if timing else ''
    duration_text = f" dan sudah sekitar {duration}" if duration else ''
    context_text = f"{focus_text}{timing_text}{duration_text}"
    return (
        f"Untuk pegal/linu ringan sampai sedang{context_text}, arahnya bisa dibantu dari istirahat cukup, aktivitas jangan dipaksa dulu, dan support pemulihan badan.\n.\nSukumba bisa dibantu sebagai support stamina, daya tahan tubuh, dan membantu badan terasa lebih enak saat aktivitas. "
        "Aturan minumnya 2x sehari sesudah makan. Untuk mulai coba, saya sarankan 1 box dulu; kalau keluhan sering kambuh atau aktivitas harian berat, 2 box promo lebih hemat untuk pemakaian lanjutan. Mau ambil 1 box dulu atau 2 box promo, Kak?"
    )


def _negative_pain_recommendation_reply(raw_text='', focus='', timing='', duration=''):
    lower = _lower_text(raw_text)
    mild_phrase = bool(re.search(
        r'\b(cuma|hanya|sekadar|sekedar)\b.{0,40}\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b|'
        r'\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b',
        lower,
    ))
    if mild_phrase:
        intro = (
            "Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk; "
            "keluhannya lebih ke pegal biasa ya. "
        )
    else:
        intro = (
            "Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk ya. "
        )
    return intro + _sukumba_pain_recommendation(focus, timing, duration)


def _sukumba_stamina_recommendation():
    return (
        "Untuk kondisi badan mudah capek, Sukumba bisa dibantu sebagai support stamina, energi, dan daya tahan tubuh. "
        "Saran saya mulai dari 1 box dulu untuk coba rutin; kalau capeknya sudah sering atau aktivitas harian padat, "
        "paket 2 box lebih hemat untuk pemakaian lanjutan. Mau saya bantu pilihkan paketnya, Kak?"
    )


def _stamina_timing_from_text(raw_text):
    lower = _lower_text(raw_text)
    if re.search(r'\b(setelah|sesudah|habis|abis)\s+(aktivitas|aktifitas|kerja|jalan|capek\s+kerja)|\bhabis\s+banyak\s+(gerak|jalan|kerja)\b', lower):
        return 'after_activity'
    if re.search(r'\b(pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun)\b', lower):
        return 'morning'
    if re.search(r'\b(sepanjang\s+hari|seharian|hampir\s+sepanjang\s+hari|tiap\s+hari|terus-terusan|terus\s+terusan)\b', lower):
        return 'all_day'
    return ''


def _customer_context_text(profile=None, history=None, raw_text=''):
    profile = profile if isinstance(profile, dict) else {}
    history = history or []
    recent_history = ' '.join(
        str(item.get('content', ''))
        for item in history[-8:]
        if isinstance(item, dict) and item.get('role') == 'user'
    )
    assistant_location_context = ''
    for item in reversed(history[-4:]):
        if not isinstance(item, dict) or item.get('role') != 'assistant':
            continue
        content = str(item.get('content', ''))
        if re.search(
            r'(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kemeng|encok|remuk).{0,80}(terasa|paling\s+terasa)\s+di\s+(telapak\s+kaki|lutut|betis|paha|kaki|pinggang|punggung|bahu|tangan|sendi|otot)\b',
            content,
            re.IGNORECASE,
        ):
            assistant_location_context = content
            break
    return ' '.join([
        str(raw_text or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('complaint', '') or ''),
        str(profile.get('summary', '') or ''),
        recent_history,
        assistant_location_context,
    ])


def _pain_quality_from_context(text):
    lower = _lower_text(text)
    qualities = []
    for label, pattern in [
        ('kesemutan/kebas', r'\bkesemutan|kebas|baal|mati\s+rasa\b'),
        ('pegal', r'\bpegal|pegel|pagel|kemeng|encok|remuk\b'),
        ('nyeri', r'\bnyeri|sakit|cekot(?:-cekot)?|cenut(?:-cenut)?\b'),
        ('kaku', r'\bkaku\b'),
        ('linu', r'\blinu|ngilu\b'),
        ('kram', r'\bkram|keram\b'),
        ('ketarik', r'\bketarik|tertarik\b'),
    ]:
        if re.search(pattern, lower) and label not in qualities:
            qualities.append(label)
    if not qualities:
        return ''
    if len(qualities) == 1:
        return qualities[0]
    return '/'.join(qualities[:2])


def _pain_timing_label(raw_text):
    lower = _lower_text(raw_text)
    if re.search(r'\b(duduk\s+lama|kelamaan\s+duduk|habis\s+duduk)\b', lower):
        return 'setelah duduk lama'
    if re.search(r'\b(berdiri\s+lama|kelamaan\s+berdiri|habis\s+berdiri)\b', lower):
        return 'setelah berdiri lama'
    if re.search(r'\b(naik\s*turun\s*tangga|tangga)\b', lower):
        return 'saat naik-turun tangga'
    if re.search(r'\b(ditekuk|menekuk|jongkok)\b', lower):
        return 'saat ditekuk/jongkok'
    if re.search(r'\b(angkat\s+berat|angkat\s+barang|membungkuk|bungkuk)\b', lower):
        return 'setelah membungkuk atau angkat berat'
    if re.search(r'\b(di\s*gerak(?:kan)?|digerak(?:kan)?|bergerak|gerak)\b', lower):
        return 'saat digerakkan'
    if re.search(r'\b(setelah|sesudah|habis|abis)\s+(aktivitas|aktifitas|kerja|jalan|berdiri|naik\s*turun|banyak\s+gerak)|\bhabis\s+banyak\s+(gerak|jalan|berdiri|kerja)\b|\b(setelah|habis)\s+jalan\s+jauh\b', lower):
        if re.search(r'\b(kerja|bekerja|pekerjaan|ngantor)\b', lower):
            return 'setelah aktivitas kerja'
        if re.search(r'\bjalan\s+jauh|jalan\b', lower):
            return 'setelah jalan jauh'
        return 'setelah banyak aktivitas'
    if re.search(r'\b(pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun)\b', lower):
        return 'saat bangun tidur/pagi hari'
    if re.search(r'\b(malam|malem|sore|menjelang\s+tidur)\b', lower):
        return 'saat malam/menjelang tidur'
    if re.search(r'\b(sepanjang\s+hari|seharian|terus-terusan|terus\s+terusan|terus|nggak\s+hilang|gak\s+hilang|tidak\s+hilang)\b', lower):
        return 'hampir sepanjang hari'
    if re.search(r'\b(hilang\s+timbul|kadang|kadang-kadang|kambuh|datang\s+pergi)\b', lower):
        return 'hilang-timbul'
    return ''


def _specific_location(location):
    return location if location and location != 'badan' else ''


def _specific_locations(locations):
    result = []
    for location in locations or []:
        item = _specific_location(location)
        if item and item not in result:
            result.append(item)
    return result


def _format_location_list(locations):
    locations = [item for item in locations if item]
    if not locations:
        return ''
    if len(locations) == 1:
        return locations[0]
    if len(locations) == 2:
        return f"{locations[0]} dan {locations[1]}"
    return ', '.join(locations[:-1]) + f", dan {locations[-1]}"


def _area_specific_question(location, timing=''):
    if not location or timing:
        return ''
    questions = {
        'lutut': 'Untuk lututnya, biasanya lebih terasa saat ditekuk, naik-turun tangga, atau setelah jalan jauh?',
        'pinggang': 'Untuk pinggangnya, biasanya lebih terasa setelah duduk lama, membungkuk, angkat berat, atau bangun tidur?',
        'punggung': 'Untuk punggungnya, biasanya lebih terasa setelah duduk lama, aktivitas berat, atau saat menarik napas/bergerak?',
        'bahu': 'Untuk bahunya, biasanya lebih terasa saat tangan diangkat, membawa beban, atau setelah aktivitas?',
        'tangan': 'Untuk tangannya, biasanya lebih terasa saat menggenggam, mengangkat barang, atau disertai kesemutan/kebas?',
        'betis': 'Untuk betisnya, biasanya lebih terasa setelah jalan/berdiri lama, kram, atau terasa ketarik?',
        'paha': 'Untuk pahanya, biasanya lebih terasa setelah jalan/naik tangga, atau seperti otot ketarik?',
        'telapak kaki': 'Untuk telapak kakinya, biasanya lebih terasa saat pertama menapak, setelah berdiri lama, atau saat berjalan?',
        'kaki': 'Untuk kakinya, biasanya lebih terasa setelah jalan/berdiri lama, naik-turun tangga, atau saat istirahat?',
        'sendi': 'Untuk sendinya, biasanya lebih terasa saat digerakkan, pagi hari, atau setelah aktivitas?',
        'otot': 'Untuk ototnya, biasanya lebih terasa setelah aktivitas, seperti ketarik, atau kram?',
    }
    return questions.get(location, '')


def _multi_area_question(locations, timing=''):
    locations = _specific_locations(locations)[:2]
    if len(locations) < 2 or timing:
        return ''
    labels = _format_location_list(locations)
    trigger_hints = {
        'lutut': 'lutut lebih terasa saat ditekuk atau naik-turun tangga',
        'pinggang': 'pinggang lebih terasa setelah duduk lama atau membungkuk',
        'betis': 'betis lebih terasa setelah jalan/berdiri lama atau kram',
        'bahu': 'bahu lebih terasa saat tangan diangkat atau membawa beban',
    }
    hints = [trigger_hints[item] for item in locations if item in trigger_hints]
    hint_question = f" Apakah {'; sedangkan '.join(hints)}?" if hints else ''
    return f"Dari area {labels}, mana yang paling mengganggu dulu Kak?{hint_question}"


def _join_questions(questions):
    questions = [q.strip() for q in questions if q and q.strip()]
    if not questions:
        return ''
    return ' '.join(questions)


def _compose_dynamic_pain_reply(raw_text, profile=None, history=None):
    context_text = _customer_context_text(profile, history, raw_text)
    raw_locations = _specific_locations(_body_locations_from_context({}, raw_text))
    context_locations = _specific_locations(_body_locations_from_context(profile, context_text))
    locations = raw_locations or context_locations
    location = locations[0] if locations else ''
    location_text = _format_location_list(locations[:2])
    has_multiple_locations = len(locations) >= 2
    raw_quality = _pain_quality_from_context(raw_text)
    context_quality = _pain_quality_from_context(context_text)
    quality = raw_quality or context_quality or 'pegal/linu'
    strong_quality = quality and quality not in {'pegal', 'linu', 'pegal/linu'}
    raw_duration = _duration_from_context({}, raw_text, allow_profile=False)
    raw_timing = _pain_timing_label(raw_text)
    raw_has_specific_pain = bool(raw_quality or raw_locations)
    profile_text = ' '.join([
        str((profile or {}).get('complaint', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('complaint_detail', '') if isinstance(profile, dict) else ''),
        str((profile or {}).get('summary', '') if isinstance(profile, dict) else ''),
    ]).lower()
    previous_is_digestive = bool(re.search(r'\b(maag|magg|asam\s+lambung|gerd|lambung|ulu\s+hati)\b', profile_text))
    raw_is_new_pain_complaint = bool(raw_has_specific_pain and re.search(
        r'\b(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|sendi|otot|badan|lutut|kaki|pinggang|punggung|bahu|betis|paha|telapak)\b',
        _lower_text(raw_text),
    ))
    same_consult_context = bool(
        isinstance(profile, dict)
        and profile.get('active_flow') == 'consultation'
        and not previous_is_digestive
        and not re.search(r'\b(akhir[-\s]*akhir\s+ini|belakangan\s+ini|sekarang|baru\s+ini|mulai\s+terasa|lagi\s+sering)\b', _lower_text(raw_text))
    )
    if raw_is_new_pain_complaint and (previous_is_digestive or not same_consult_context):
        # A new pain complaint must not borrow duration/timing from an older
        # digestive or unrelated consultation on the same number.
        duration = raw_duration
        if not duration and raw_timing and isinstance(profile, dict) and profile.get('pending_slot') == 'pain_detail':
            duration = _duration_from_context(profile, '', allow_profile=True)
        timing = raw_timing
    else:
        duration = (
            raw_duration
            or _duration_from_context({}, context_text, allow_profile=False)
            or _duration_from_context(profile or {}, '', allow_profile=True)
        )
        # Jangan ambil timing dari konteks lama/opsi pertanyaan bot. Timing hanya
        # dipakai kalau customer menyebut pemicunya di pesan sekarang.
        timing = raw_timing

    if has_multiple_locations and not timing:
        question = _multi_area_question(locations, '')
        if question:
            if duration:
                return f"Baik Kak, berarti {quality} di {location_text} sudah sekitar {duration} ya. {question}"
            return f"Baik Kak, berarti {quality} di {location_text} ya. {question} Sudah berapa lama terasa?"

    if not location:
        if duration:
            return f"Baik Kak, keluhan {quality}nya sudah sekitar {duration} ya. Paling terasa di bagian mana Kak?"
        return f"Baik Kak, untuk keluhan {quality} saya bantu arahkan ya. Paling terasa di bagian mana dan sudah berapa lama Kak?"

    if not duration and timing:
        profile_duration = _duration_from_context(profile or {}, '', allow_profile=True)
        if profile_duration and isinstance(profile, dict) and (profile.get('pending_slot') == 'pain_detail' or (profile.get('active_flow') == 'consultation' and not profile.get('complaint'))):
            return (
                f"Baik Kak, {quality} di {location_text} sudah sekitar {profile_duration} dan biasanya terasa {timing} ya. "
                "Kalau muncul, ada bengkak besar, kesemutan/kebas, nyeri tajam, atau sampai susah jalan/duduk tidak Kak?"
            )
        if set(locations[:2]) == {'sendi', 'otot'}:
            morning_extra = " Biasanya membaik setelah bergerak atau justru makin berat Kak?" if 'bangun tidur' in timing or 'pagi' in timing else ""
            return (
                f"Baik Kak, berarti {quality} di {location_text} biasanya terasa {timing} ya. "
                f"Paling terasa di bagian mana dan sudah berapa lama Kak?{morning_extra}"
            )
        return f"Baik Kak, berarti {quality} di {location_text} biasanya terasa {timing} ya. Keluhan ini sudah berapa lama Kak?"

    if not duration:
        area_question = _area_specific_question(location, '') or "Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?"
        return f"Baik Kak, {quality} di {location_text} ya. Sudah berapa lama terasa Kak? {area_question}"

    if not timing:
        active_pain_context = bool(
            isinstance(profile, dict)
            and profile.get('active_flow') == 'consultation'
            and (profile.get('pending_slot') in {'pain_detail', 'age_duration', 'consultation_context'} or profile.get('consultation_topic'))
        )
        if active_pain_context:
            return (
                f"Baik Kak, {quality} di {location_text} sudah sekitar {duration} ya. "
                "Kalau muncul, ada bengkak besar, kesemutan/kebas, nyeri tajam, atau sampai susah jalan/duduk tidak Kak?"
            )
        area_question = _area_specific_question(location, '')
        question = area_question or "Biasanya lebih terasa setelah aktivitas, saat istirahat, atau terasa terus Kak?"
        return f"Baik Kak, {quality} di {location_text} sudah sekitar {duration} ya. {question}"

    intro = f"Baik Kak, berarti {quality} di {location_text} sudah sekitar {duration} dan biasanya terasa {timing} ya."
    if has_multiple_locations:
        intro = f"Baik Kak, berarti {quality} di {location_text} sudah sekitar {duration} dan biasanya terasa {timing} ya."
    return (
        f"{intro} "
        "Kalau muncul, ada bengkak besar, kesemutan/kebas, nyeri tajam, atau sampai susah jalan/duduk tidak Kak?"
    )



_PAIN_MOBILITY_TARGET_RE = r'(?:jalan|berjalan|duduk|berdiri)(?:\s*(?:/|dan|atau|ataupun|atau\s+pun)\s*(?:jalan|berjalan|duduk|berdiri))?'

def _pain_red_flag_signals(lower):
    has_swelling = bool(re.search(r'\bbengkak|membengkak|benjol\b', lower))
    has_tingling = bool(re.search(r'\bkesemutan|kebas|baal|mati\s+rasa\b', lower))
    has_sharp_pain = bool(re.search(r'\bnyeri\s+tajam|sakit\s+tajam|menusuk|nyeri\s+berat|sakit\s+berat|sakit\s+banget|nyeri\s+banget\b', lower))
    has_mobility_issue = bool(re.search(
        rf'\b(?:sulit|susah|tidak\s+bisa|nggak\s+bisa|ngga\s+bisa|gak\s+bisa|ga\s+bisa)\s+{_PAIN_MOBILITY_TARGET_RE}\b|'
        rf'\b(?:mengganggu|ganggu)\s+{_PAIN_MOBILITY_TARGET_RE}\b',
        lower,
    ))
    has_redness_heat = bool(re.search(r'\bkemerahan|merah|panas\b', lower))
    return {
        'swelling': has_swelling,
        'tingling': has_tingling,
        'sharp_pain': has_sharp_pain,
        'mobility_issue': has_mobility_issue,
        'redness_heat': has_redness_heat,
    }


def _pain_red_flag_reply(signals, focus):
    symptoms = []
    if signals.get('swelling'):
        symptoms.append('bengkak')
    if signals.get('tingling'):
        symptoms.append('kesemutan/kebas')
    if signals.get('sharp_pain'):
        symptoms.append('nyeri tajam')
    if signals.get('mobility_issue'):
        symptoms.append('mengganggu jalan/duduk')
    if signals.get('redness_heat'):
        symptoms.append('kemerahan/panas')
    symptom_text = _format_location_list(symptoms) if symptoms else 'tanda yang perlu dipantau'
    focus_sentence = f"di {focus}" if focus != 'bagian yang terasa pegal/linu' else 'pada bagian yang terasa'

    severe = signals.get('mobility_issue') or signals.get('sharp_pain') or (
        signals.get('swelling') and signals.get('redness_heat')
    )
    if severe:
        return (
            f"Keluhannya {focus_sentence} disertai {symptom_text} ya. "
            "Kalau sudah ada tanda seperti ini, sebaiknya jangan dipaksa aktivitas berat dulu. "
            "Lebih aman Kakak cek ke tenaga medis, terutama kalau nyerinya berat, bengkaknya makin besar, terasa lemah/kebas, atau sampai sulit jalan/duduk. "
            "Untuk sementara istirahatkan bagian yang sakit dan pantau apakah keluhannya memburuk ya Kak."
        )

    if signals.get('tingling'):
        return (
            f"Keluhannya {focus_sentence} disertai {symptom_text} ya. "
            "Kesemutan/kebas perlu dipantau karena bisa terkait saraf atau aliran darah, jadi jangan dipijat terlalu keras dulu. "
            "Kesemutannya muncul terus-menerus atau hilang-timbul Kak?"
        )

    return (
        f"Keluhannya {focus_sentence} disertai {symptom_text} ya. "
        "Kalau ada bengkak/kemerahan/panas, lebih aman dipantau dulu dan jangan dipaksa aktivitas berat. "
        "Bengkaknya makin besar atau hanya ringan setelah aktivitas Kak?"
    )

def stamina_timing_followup_reply(raw_text, profile=None, history=None):
    timing = _stamina_timing_from_text(raw_text)
    if not timing:
        return ''

    profile = profile if isinstance(profile, dict) else {}
    history_text = ' '.join(str(item.get('content', '')) for item in (history or [])[-8:] if isinstance(item, dict)).lower()
    profile_text = ' '.join([
        str(profile.get('complaint', '') or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('consultation_topic', '') or ''),
        str(profile.get('consultation_goal', '') or ''),
        str(profile.get('summary', '') or ''),
    ]).lower()
    context = f"{history_text} {profile_text}"
    if consultation_need_context(raw_text, profile, history) == 'pegal/linu':
        return ''

    has_stamina_context = bool(re.search(
        r'capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|stamina|capeknya\s+paling\s+terasa',
        context
    ))
    if not has_stamina_context:
        return ''

    if timing == 'after_activity':
        return (
            "Siap Kak, berarti capeknya lebih terasa setelah aktivitas ya. "
            "Kalau tidak ada keluhan berat seperti pusing berat, mual, atau lemas sekali, arahnya bisa kita bantu dari pemulihan tubuh dan stamina. "
            f"{_sukumba_stamina_recommendation()}"
        )
    if timing == 'morning':
        return (
            "Baik Kak, kalau capeknya terasa dari pagi atau setelah bangun tidur, biasanya perlu dilihat dari kualitas tidur dan kondisi tubuh saat malam. "
            f"Kalau tidak ada keluhan berat, {_sukumba_stamina_recommendation()}"
        )
    if timing == 'all_day':
        return (
            "Saya pahami Kak, kalau capeknya hampir sepanjang hari berarti perlu dilihat lebih hati-hati dari pola tidur, makan, aktivitas, dan kemungkinan tensi/drop. "
            "Kalau disertai pusing berat, mual, badan lemas berat, atau tensi tidak stabil, lebih aman cek kondisi dulu ya. "
            f"Kalau keluhannya dominan capek/stamina, {_sukumba_stamina_recommendation()}"
        )
    return ''


def pain_detail_followup_reply(raw_text, profile=None, history=None):
    lower = _lower_text(raw_text)
    profile = profile if isinstance(profile, dict) else {}
    history_text = ' '.join(str(item.get('content', '')) for item in (history or [])[-6:] if isinstance(item, dict)).lower()
    context = ' '.join([
        str(raw_text or ''),
        str(profile.get('complaint_detail', '') or ''),
        str(profile.get('complaint', '') or ''),
        history_text,
    ]).lower()

    explicit_location = _body_location_from_context({}, raw_text)
    has_pain_context = bool(re.search(r'\b(pegal|pegel|pagel|linu|ngilu|nyeri|kemeng|encok|remuk|kram|ketarik|sendi|otot|bengkak|kesemutan|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak)\b|di\s*bagian', context)) or bool(explicit_location)
    if not has_pain_context:
        return ''

    mentions_joint = bool(re.search(r'\bsendi|lutut\b', lower))
    mentions_muscle = bool(re.search(r'\botot|betis|paha\b', lower))
    last_assistant = ''
    for item in reversed(history or []):
        if isinstance(item, dict) and item.get('role') == 'assistant':
            last_assistant = _lower_text(item.get('content', ''))
            break
    asked_red_flag_detail = bool(re.search(
        r'(bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam).{0,80}(tidak|nggak|ngga|gak|ga)|'
        r'(ada|apakah).{0,80}(bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam)',
        last_assistant
    ))
    if not asked_red_flag_detail:
        state_points_to_pain_detail = (
            profile.get('active_flow') == 'consultation'
            and profile.get('last_question_id') == 'ask_pain_detail'
            and profile.get('pending_slot') == 'pain_detail'
        )
        has_enough_pain_context = bool(
            _specific_locations(_body_locations_from_context(profile, context))
            and _duration_from_context(profile, context, allow_profile=True)
        )
        if state_points_to_pain_detail and has_enough_pain_context:
            asked_red_flag_detail = True
    generic_negative = bool(re.fullmatch(
        r'(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|tidak|tdk|gak|ga|nggak|ngga|enggak|aman|normal)(\s+kak|\s+ya|\s+kok|\s+min)?',
        lower
    ))
    mild_negative = bool(re.search(
        r'\b(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|tidak|tdk|gak|ga|nggak|ngga|aman)\b.{0,30}'
        r'\b(cuma|hanya|sekadar|sekedar)?\s*(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b',
        lower,
    ))
    negative_phrase = re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga|tak|enggak)\s+ada\b(?P<tail>.{0,180})', lower)
    negative_tail = negative_phrase.group('tail') if negative_phrase else ''
    red_flag_list_negated = bool(
        negative_phrase
        and re.search(r'\bbengkak\b', negative_tail)
        and re.search(r'\b(kesemutan|kebas|baal)\b', negative_tail)
        and re.search(r'\b(nyeri\s+tajam|sakit\s+tajam|menusuk)\b', negative_tail)
        and not re.search(r'\b(?:ada|disertai|terasa|mengalami)\s+(?:juga\s+)?(?:kesemutan|kebas|baal|nyeri\s+tajam|sakit\s+tajam|menusuk)\b', lower)
    )
    no_swelling = bool(
        re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga|tak)\s+(ada\s+)?bengkak|bengkak\s+(tidak|tdk|gak|ga|nggak|ngga)', lower)
        or re.search(r'\bbengkak\b', negative_tail)
        or red_flag_list_negated
    )
    no_tingling = bool(
        re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga|tak)\s+(ada\s+)?(kesemutan|kebas|baal)|(?:tidak|tdk|gak|ga|nggak|ngga|tak)\s+ada\s+bengkak\s+(dan|atau)\s+kesemutan', lower)
        or re.search(r'\b(kesemutan|kebas|baal)\b', negative_tail)
        or red_flag_list_negated
    )
    no_sharp_pain = bool(
        re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga|tak)\s+(ada\s+)?(nyeri\s+tajam|sakit\s+tajam|menusuk)', lower)
        or re.search(r'\b(nyeri\s+tajam|sakit\s+tajam|menusuk)\b', negative_tail)
        or red_flag_list_negated
    )
    no_mobility_issue = bool(re.search(
        rf'\b(?:tidak|tdk|gak|ga|nggak|ngga|tak)\s+(?:sampai\s+)?(?:sulit|susah|terganggu|ganggu)\s+{_PAIN_MOBILITY_TARGET_RE}|'
        rf'\b(?:tidak|tdk|gak|ga|nggak|ngga|tak)\s+(?:sampai\s+)?mengganggu\s+{_PAIN_MOBILITY_TARGET_RE}',
        lower,
    ) or re.search(rf'\b(?:sulit|susah|mengganggu|ganggu)\s+{_PAIN_MOBILITY_TARGET_RE}\b', negative_tail))
    if asked_red_flag_detail and (generic_negative or mild_negative):
        no_swelling = True
        no_tingling = True
        no_sharp_pain = True
        no_mobility_issue = True
    red_flag_signals = _pain_red_flag_signals(lower)
    has_swelling = red_flag_signals['swelling'] and not no_swelling
    has_tingling = red_flag_signals['tingling'] and not no_tingling
    has_sharp_pain = red_flag_signals['sharp_pain'] and not no_sharp_pain
    has_mobility_issue = red_flag_signals['mobility_issue'] and not no_mobility_issue
    has_redness_heat = red_flag_signals['redness_heat']
    red_flag_signals.update({
        'swelling': has_swelling,
        'tingling': has_tingling,
        'sharp_pain': has_sharp_pain,
        'mobility_issue': has_mobility_issue,
        'redness_heat': has_redness_heat,
    })
    negative_red_flag_answer = bool(
        asked_red_flag_detail
        and (generic_negative or mild_negative or no_swelling or no_tingling or no_sharp_pain or no_mobility_issue)
        and not any(red_flag_signals.values())
    )
    if negative_red_flag_answer and not explicit_location:
        explicit_location = _body_location_from_context(profile, last_assistant or context)
    movement_trigger = bool(re.search(r'\b(saat|waktu|pas|kalau|kalo|ketika)?\s*(di\s*gerak(?:kan)?|digerak(?:kan)?|bergerak|gerak|ditekuk|menekuk|jalan|berjalan|naik\s*turun|dipakai\s+aktivitas)\b', lower))
    after_activity_trigger = bool(re.search(r'\b(setelah|sesudah|habis|abis)\s+(aktivitas|aktifitas|kerja|jalan|jalan\s+jauh|berdiri|naik\s*turun)|\bhabis\s+banyak\s+(gerak|jalan|berdiri|kerja)\b|\bjalan\s+jauh\b', lower))
    stair_trigger = bool(re.search(r'\b(naik\s*turun|tangga)\b', lower))
    morning_trigger = bool(re.search(r'\b(pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun)\b', lower))
    night_trigger = bool(re.search(r'\b(malam|malem|sore|menjelang\s+tidur)\b', lower))
    all_day_trigger = bool(re.search(r'\b(sepanjang\s+hari|seharian|terus-terusan|terus\s+terusan|terus|nggak\s+hilang|gak\s+hilang|tidak\s+hilang)\b', lower))
    intermittent_trigger = bool(re.search(r'\b(hilang\s+timbul|kadang|kadang-kadang|kambuh|datang\s+pergi)\b', lower))
    duration_trigger = bool(_duration_from_context({}, raw_text, allow_profile=False))
    quality_trigger = bool(_pain_quality_from_context(raw_text))

    if not any([
        mentions_joint, mentions_muscle, has_swelling, no_swelling, has_tingling, no_tingling,
        has_sharp_pain, has_mobility_issue, has_redness_heat,
        explicit_location, movement_trigger, after_activity_trigger, morning_trigger, night_trigger, all_day_trigger, intermittent_trigger,
        duration_trigger, quality_trigger,
    ]):
        return ''

    if negative_red_flag_answer:
        context_mentions_joint = mentions_joint or bool(re.search(r'\b(sendi|lutut)\b', context + ' ' + last_assistant))
        context_mentions_muscle = mentions_muscle or bool(re.search(r'\b(otot|betis|paha)\b', context + ' ' + last_assistant))
        context_locations = _specific_locations(_body_locations_from_context(profile, last_assistant or context))
        focus = _format_location_list(context_locations[:2]) or _pain_focus_label(explicit_location, context_mentions_joint, context_mentions_muscle)
        duration = _duration_from_context(profile, context + ' ' + last_assistant, allow_profile=True)
        timing = _pain_timing_label(raw_text)
        return _negative_pain_recommendation_reply(raw_text, focus, timing, duration)

    if any(red_flag_signals.values()):
        context_locations = _specific_locations(_body_locations_from_context(profile, context + ' ' + last_assistant))
        focus = _format_location_list(context_locations[:2]) if asked_red_flag_detail and context_locations else ''
        focus = focus or _pain_focus_label(explicit_location, mentions_joint, mentions_muscle)
        if focus == 'bagian yang terasa pegal/linu' and asked_red_flag_detail:
            focus = _pain_focus_label(_body_location_from_context(profile, last_assistant or context), mentions_joint, mentions_muscle)
        return _pain_red_flag_reply(red_flag_signals, focus)

    if stair_trigger:
        duration = _duration_from_context(profile or {}, context, allow_profile=True)
        location_for_trigger = explicit_location or _body_location_from_context(profile, context)
        if profile.get('consultation_topic') == 'general_health' and duration and location_for_trigger == 'kaki':
            intro = f"Baik Kak, berarti pegal/linu di {location_for_trigger} sudah sekitar {duration} dan biasanya terasa saat naik-turun tangga ya. "
            return intro + _sukumba_pain_recommendation(location_for_trigger, 'saat naik-turun tangga', duration)
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if duration_trigger or quality_trigger:
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if after_activity_trigger:
        duration = _duration_from_context(profile or {}, '', allow_profile=True)
        location_for_trigger = explicit_location or _body_location_from_context(profile, context)
        timing = _pain_timing_label(raw_text)
        asked_area_trigger = bool(re.search(r'\bapakah\b.{0,120}(ditekuk|naik[-\s]*turun|tangga|jalan\s+jauh)', last_assistant))
        if duration and location_for_trigger and re.search(r'\b(naik\s*turun|tangga)\b', lower) and not asked_area_trigger:
            return _compose_dynamic_pain_reply(raw_text, profile, history)
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if explicit_location and (no_swelling or no_tingling):
        return (
            f"Paling terasa di {explicit_location} dan tidak ada bengkak/kesemutan ya. "
            "Kalau nyerinya muncul saat digerakkan, sementara jangan dipaksa aktivitas berat dulu. "
            "Nyerinya terasa tajam menusuk atau lebih seperti pegal/ngilu biasa?"
        )

    if explicit_location and asked_red_flag_detail:
        return (
            f"paling terasa di {explicit_location} ya. "
            "Ada bengkak, kemerahan, kesemutan, atau nyeri tajam juga tidak?"
        )

    if explicit_location:
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if movement_trigger:
        duration = _duration_from_context(profile or {}, '', allow_profile=True)
        location_for_trigger = explicit_location or _body_location_from_context(profile, context)
        timing = _pain_timing_label(raw_text)
        asked_area_trigger = bool(re.search(r'\bapakah\b.{0,120}(ditekuk|naik[-\s]*turun|tangga|jalan\s+jauh)', last_assistant))
        if duration and location_for_trigger and re.search(r'\b(naik\s*turun|tangga)\b', lower) and not asked_area_trigger:
            return _compose_dynamic_pain_reply(raw_text, profile, history)
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if morning_trigger:
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if night_trigger:
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if all_day_trigger:
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if intermittent_trigger:
        return _compose_dynamic_pain_reply(raw_text, profile, history)

    if mentions_joint:
        extra = " dan tidak ada bengkak/kesemutan" if (no_swelling or no_tingling) else ""
        return (
            f"Lebih terasa di sendi{extra} ya. "
            "Kalau tidak ada bengkak besar, nyeri berat, kebas yang makin sering, atau sulit berjalan, arahnya masih bisa dibantu dari support badan dan aktivitas harian. "
            f"{_sukumba_pain_recommendation('sendi')}"
        )

    if mentions_muscle:
        extra = " dan tidak ada bengkak/kesemutan" if (no_swelling or no_tingling) else ""
        return (
            f"Lebih terasa di otot{extra} ya. "
            "Untuk sementara bisa dibantu istirahat cukup, minum air yang cukup, dan hindari aktivitas berat dulu. "
            f"{_sukumba_pain_recommendation('otot')}"
        )

    if no_swelling or no_tingling:
        return (
            "Baik Kak, kalau tidak ada bengkak atau kesemutan, keluhannya bisa kita arahkan dari pola aktivitas dan rasa pegalnya dulu. "
            "Sakitnya lebih terasa di sendi atau otot, Kak?"
        )

    return ''

def age_duration_followup_reply(raw_text, current=None, history=None):
    current = current if isinstance(current, dict) else {}
    need = consultation_need_context(raw_text, current, history)
    profile_duration = str(current.get('duration') or '').strip()
    lower = _lower_text(raw_text)
    age_match = re.search(r'\b(?:umur|usia|usia\s+saya|saya)\s*(\d{2})\s*(tahun|thn|th)?\b|\b(\d{2})\s*(tahun|thn|th)\b', lower)
    age = (age_match.group(1) or age_match.group(3)) if age_match else ''
    answered_age = bool(age_match)
    explicit_duration = _duration_from_context({}, raw_text, allow_profile=False)
    explicit_timing = _pain_timing_label(raw_text) or _stamina_timing_from_text(raw_text)
    context_text = _customer_context_text(current, history, raw_text)
    locations = _specific_locations(_body_locations_from_context(current, context_text))
    location_text = _format_location_list(locations[:2])
    quality = _pain_quality_from_context(context_text)

    # Jangan memakai umur/durasi lama dari memory kalau customer hanya menjawab
    # durasi atau pemicu keluhan pada pesan sekarang.
    if answered_age and not explicit_duration:
        age_text = age or 'Kakak'
        if need == 'pegal/linu':
            return f"Baik Kak, usia {age_text} tahun ya. Keluhan pegal/linunya sudah berapa lama, dan paling terasa di bagian mana?"
        if need == 'stamina':
            return f"Baik Kak, usia {age_text} tahun ya. Keluhan capek/kurang tenaganya sudah berapa lama dan paling terasa kapan?"
        if need == 'vitalitas':
            return f"Baik Kak, usia {age_text} tahun ya. Keluhan vitalitasnya sudah berapa lama?"
        return f"Baik Kak, usia {age_text} tahun ya. Keluhannya sudah berapa lama?"

    duration = explicit_duration or (profile_duration if answered_age else '')
    if not duration or not explicit_duration:
        return ''

    age_prefix = f"usia {age} tahun dan " if answered_age and age else ''

    if need == 'pegal/linu':
        quality_text = f"{quality} " if quality else "pegal/linu "
        if len(locations) >= 2 and not explicit_timing:
            if set(locations[:2]) == {'sendi', 'otot'}:
                return (
                    f"Baik Kak, {age_prefix}keluhannya sudah sekitar {duration} ya. "
                    "Pegal/linunya lebih terasa di sendi atau otot, Kak?"
                )
            return (
                f"Baik Kak, {age_prefix}{quality_text}di {location_text} sudah sekitar {duration} ya. "
                + _multi_area_question(locations, '')
            )
        strong_quality = quality and quality not in {'pegal', 'linu', 'pegal/linu'}
        if location_text and (strong_quality or explicit_timing):
            timing_text = f" dan biasanya terasa {explicit_timing}" if explicit_timing else ""
            return (
                f"Baik Kak, {age_prefix}{quality_text}di {location_text} sudah sekitar {duration}{timing_text} ya. "
                "Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"
            )
        if location_text:
            area_question = _area_specific_question(locations[0], '') or "Biasanya keluhannya muncul setelah aktivitas, saat istirahat, atau terasa terus sepanjang hari?"
            return (
                f"Baik Kak, {age_prefix}pegal/linu di {location_text} sudah sekitar {duration} ya. "
                f"{area_question}"
            )
        if explicit_timing:
            return (
                f"Baik Kak, {age_prefix}keluhannya sudah sekitar {duration} dan biasanya terasa {explicit_timing} ya. "
                "Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"
            )
        if answered_age:
            return (
                f"Baik Kak, {age_prefix}keluhannya sudah sekitar {duration} ya. "
                "Pegal/linunya lebih terasa di sendi atau otot, Kak?"
            )
        return (
            f"Baik Kak, {age_prefix}keluhannya sudah sekitar {duration} ya. "
            "Pegalnya paling terasa di bagian mana, misalnya kaki, pinggang, punggung, atau sendi?"
        )

    if need == 'stamina':
        if explicit_timing:
            return (
                f"Baik Kak, {age_prefix}keluhan stamina/capeknya sudah sekitar {duration} dan paling terasa {explicit_timing} ya. "
                "Ada keluhan lain seperti pusing berat, mual, lemas sekali, atau riwayat tensi/gula tidak stabil tidak?"
            )
        return (
            f"Baik Kak, {age_prefix}keluhannya sudah sekitar {duration} ya. "
            "Capek/kurang tenaganya paling terasa kapan: setelah aktivitas, pagi hari, atau hampir sepanjang hari?"
        )

    if need == 'vitalitas':
        if not answered_age:
            return f"Baik Kak, keluhan vitalitas sudah sekitar {duration} ya. Usia Kakak berapa?"
        return (
            f"Baik Kak, {age_prefix}keluhan vitalitas sudah sekitar {duration} ya. "
            "Supaya arahnya lebih aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"
        )

    return ''

def general_sukumba_consult_reply(current, need, raw_text=''):
    duration = _duration_from_context(current, raw_text, allow_profile=True)
    location = _specific_location(_body_location_from_context(current, raw_text))

    if need == 'stamina':
        if duration:
            return (
                f"Saya pahami Kak, badan sering capek/stamina turun sudah {duration} ya. "
                "Biar saya arahkan lebih pas, paling terasa kapan: setelah aktivitas, pagi hari, atau hampir sepanjang hari?"
            )
        return (
            "Saya pahami Kak, stamina turun atau badan sering capek bisa dipengaruhi pola tidur, makan, aktivitas, stres, atau kondisi tubuh. "
            "Keluhan ini sudah berapa lama, dan paling terasa kapan?"
        )
    if need == 'digestive':
        lower = (raw_text or '').lower()
        digestive_signs = []
        if re.search(r'\bmulut\s+pahit\b', lower):
            digestive_signs.append('mulut pahit')
        if re.search(r'\bsendawa\b', lower):
            digestive_signs.append('sering sendawa')
        if re.search(r'\b(perut\s+)?(begah|kembung|eneg|enek)\b', lower):
            digestive_signs.append('perut kembung/begah')
        if re.search(r'\bmual\b', lower):
            digestive_signs.append('mual')
        sign_text = f" dengan keluhan {', '.join(digestive_signs)}" if digestive_signs else ''
        if duration:
            return (
                f"Saya pahami Kak, keluhan maag/asam lambung{sign_text} sudah sekitar {duration} ya. "
                "Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau rebahan setelah makan? Ada sesak, nyeri dada berat, muntah darah, BAB hitam, atau muntah terus tidak Kak?"
            )
        return (
            f"Saya pahami Kak, keluhan maag/asam lambung{sign_text} ya. "
            "Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau langsung rebahan setelah makan?"
        )
    if need == 'pegal/linu':
        if re.search(r'\bsaraf\s+(?:ke)?jepit\b|\bsaraf\s+terjepit\b', _lower_text(raw_text)):
            nerve_location = location or 'bagian yang terasa'
            if duration:
                return (
                    f"Saya pahami Kak, Kakak menyebut keluhan yang diduga saraf kejepit di {nerve_location} dan sudah sekitar {duration}. "
                    "Saya tidak bisa memastikan diagnosis lewat chat. Ada kesemutan/kebas, kelemahan anggota tubuh, nyeri menjalar, atau sulit berjalan tidak Kak?"
                )
            return (
                f"Saya pahami Kak, Kakak menyebut keluhan yang diduga saraf kejepit di {nerve_location}. "
                "Saya tidak bisa memastikan diagnosis lewat chat. Sudah berapa lama, dan apakah ada kesemutan/kebas, nyeri menjalar, atau kelemahan anggota tubuh?"
            )
        timing = _pain_timing_label(raw_text)
        quality = _pain_quality_from_context(raw_text) or 'pegal/linu'
        if location and duration and timing:
            return (
                f"Baik Kak, berarti {quality} di {location} sudah sekitar {duration} dan biasanya terasa {timing} ya. "
                "Kalau muncul, ada bengkak besar, kesemutan/kebas, nyeri tajam, atau sampai susah jalan/duduk tidak Kak?"
            )
        if location and duration:
            if quality and quality not in {'pegal', 'linu', 'pegal/linu'}:
                return (
                    f"Baik Kak, {quality} di {location} sudah sekitar {duration} ya. "
                    "Kalau muncul, ada bengkak besar, kesemutan/kebas, nyeri tajam, atau sampai susah jalan/duduk tidak Kak?"
                )
            area_question = _area_specific_question(location, '') or "Biasanya lebih terasa setelah aktivitas, saat istirahat, atau terasa terus Kak?"
            return f"Baik Kak, {quality} di {location} sudah sekitar {duration} ya. {area_question}"
        if location and timing:
            return f"Baik Kak, {quality} di {location} biasanya terasa {timing} ya. Sudah berapa lama terasa Kak?"
        if location:
            area_question = _area_specific_question(location, '') or "Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?"
            return f"Baik Kak, {quality} di {location} ya. Sudah berapa lama terasa Kak? {area_question}"
        if duration:
            return f"Baik Kak, sudah sekitar {duration} ya. Paling terasa di bagian mana Kak?"
        if re.search(r'\b(kesemutan|kebas|baal|mati\s+rasa)\b', _lower_text(raw_text)):
            return "Baik Kak, untuk keluhan kesemutan/kebas saya bantu arahkan ya. Paling terasa di bagian mana dan sudah berapa lama Kak?"
        return "Baik Kak, saya bantu arahkan keluhan pegal/linu ya. Paling terasa di bagian mana dan sudah berapa lama Kak?"
    if need == 'vitalitas':
        return (
            "Saya pahami Kak, untuk stamina/vitalitas pria perlu dilihat dari keluhan, durasi, tidur, stres, dan riwayat kesehatan juga. "
            "Keluhan utamanya apa dan sudah berapa lama?"
        )
    return "Baik Kak, saya bantu arahkan ya. Keluhan utamanya apa dan sudah berapa lama?"
