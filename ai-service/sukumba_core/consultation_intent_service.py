"""Deterministic consultation intent helpers.

This module keeps consultation signal detection out of the template router so
the router can focus on selecting the next conversation step.
"""

import html
import re


_MALE_VITALITY_DETAIL_RE = (
    r'\b(cepat\s+keluar|cepet\s+keluar|ejakulasi|ereksi|kurang\s+keras|'
    r'gak\s+keras|ga\s+keras|tidak\s+keras|burung|mr\s*p|alat\s+vital|'
    r'loyo|letoy|stamina\s+(pria|hubungan|ranjang)|kurang\s+bergairah|'
    r'gairah|libido|kurang\s+greng|kurang\s+joss|kurang\s+jos|'
    r'kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng)\b'
)
_MALE_VITALITY_BROAD_RE = (
    r'\b(vitalitas|stamina\s+(pria|hubungan|ranjang)|kurang\s+greng|'
    r'kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|'
    r'nggak\s+greng|gak\s+greng|ga\s+greng)\b'
)
_NEGATED_MALE_VITALITY_RE = (
    r'\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+'
    r'(?:ke\s+)?(?:arah\s+)?(?:masalah\s+)?'
    r'(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|'
    r'libido|cepat\s+keluar|ejakulasi)\b|'
    r'\b(?:sendi|otot|pegal|pegel|linu|nyeri|sakit|lutut|kaki|'
    r'pinggang|punggung|bahu)\b.{0,60}'
    r'\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+'
    r'(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|'
    r'libido|cepat\s+keluar|ejakulasi)\b'
)
_NERVE_PAIN_RE = r'\bsaraf\s+(?:ke)?jepit\b|\bsaraf\s+terjepit\b'
_PAIN_SIGNAL_RE = (
    r'\b(nyeri|sendi|otot|pegal|linu|ngilu|kaku|kram|keram|ketarik|'
    r'tertarik|kesemutan|kebas|saraf\s+(?:ke)?jepit|saraf\s+terjepit|'
    r'bengkak|tulang|badan\s+sakit|kaki|lutut|betis|paha|pinggang|'
    r'punggung|bahu|tangan|telapak\s+kaki)\b|'
    r'\b(?:bagian|di\s*bagian|dibagian)\s+'
    r'(?:kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki)\b'
)
_PAIN_PRODUCT_CONTEXT_RE = (
    r'\b(sukumba|produk|manfaat|khasiat|fungsi|kegunaan|buat\s+apa|'
    r'bisa\s+untuk|cocok\s+untuk|bagus\s+untuk)\b'
)
_DURATION_OR_TRIGGER_RE = (
    r'\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|'
    r'sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|'
    r'lima\s+belas)\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b|'
    r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|jalan|'
    r'berdiri|duduk|bangun\s+tidur|pagi|seharian|sepanjang\s+hari|'
    r'terus|hilang\s+timbul)\b'
)
_GENERAL_STAMINA_RE = r'\b(lemas|kurang\s+tenaga|stamina(?:\s+\w+){0,3}\s+(turun|drop)|badan\s+lemas)\b'
_SHORT_DURATION_RE = r'\b\d{1,2}\s*(tahun|th|thn|hari|minggu|bulan)?\b'


def normalize_text(raw_text):
    return html.unescape(str(raw_text or '')).lower().strip()


def has_duration_number(text):
    return bool(re.search(_SHORT_DURATION_RE, normalize_text(text)))


def has_negated_male_vitality(text):
    return bool(re.search(_NEGATED_MALE_VITALITY_RE, normalize_text(text)))


def has_explicit_nerve_pain(text):
    return bool(re.search(_NERVE_PAIN_RE, normalize_text(text)))


def is_male_vitality_detail_request(text):
    lower = normalize_text(text)
    return bool(
        re.search(_MALE_VITALITY_DETAIL_RE, lower)
        and not has_negated_male_vitality(lower)
        and not has_explicit_nerve_pain(lower)
        and not has_duration_number(lower)
    )


def is_male_vitality_broad_request(text):
    lower = normalize_text(text)
    return bool(
        re.search(_MALE_VITALITY_BROAD_RE, lower)
        and not has_negated_male_vitality(lower)
        and not has_explicit_nerve_pain(lower)
        and not has_duration_number(lower)
    )


def has_pain_product_context(text):
    return bool(re.search(_PAIN_PRODUCT_CONTEXT_RE, normalize_text(text)))


def has_pain_signal(text):
    return bool(re.search(_PAIN_SIGNAL_RE, normalize_text(text)))


def pain_location(text):
    lower = normalize_text(text)
    for label, pattern in [
        ('telapak kaki', r'\btelapak\s+kaki\b'),
        ('kaki', r'\bkaki\b'),
        ('lutut', r'\blutut\b'),
        ('betis', r'\bbetis\b'),
        ('paha', r'\bpaha\b'),
        ('pinggang', r'\bpinggang\b'),
        ('punggung', r'\bpunggung\b'),
        ('bahu', r'\bbahu\b'),
        ('tangan', r'\btangan\b'),
        ('sendi', r'\bsendi\b'),
        ('otot', r'\botot\b'),
    ]:
        if re.search(pattern, lower):
            return label
    return ''


def has_duration_or_trigger(text):
    return bool(re.search(_DURATION_OR_TRIGGER_RE, normalize_text(text)))


def has_pain_red_flag_detail(text):
    return bool(re.search(r'\b(bengkak|membengkak|benjol|kesemutan|kebas|baal|mati\s+rasa)\b', normalize_text(text)))


def has_activity_trigger(text):
    return bool(re.search(
        r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|angkat\s+barang|'
        r'angkat|jalan|berdiri|duduk|bangun\s+tidur|pagi|digerak(?:kan)?|'
        r'bergerak|gerak)\b',
        normalize_text(text),
    ))


def is_general_stamina_request(text):
    lower = normalize_text(text)
    return bool(re.search(_GENERAL_STAMINA_RE, lower) and not has_duration_number(lower))
