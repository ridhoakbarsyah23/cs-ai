"""Reply and prompt safety helpers."""

import html
import re


BAD_REPLY_PATTERNS = [
    r'\[nama\s*(perusahaan|brand|bisnis|anda|toko)[^\]]*\]',
    r'\bnama\s+perusahaan\s*/\s*brand\b',
    r'\bassistant virtual\b',
    r'\basisten virtual\b',
    r'\bproduct specialist\b',
    r'\bkami tidak menjual produk secara langsung\b',
    r'\btim dukungan pelanggan\b',
    r'\bkebutuhan bisnis atau pribadi\b',
    r'\bstamina\s+kamu\s+kurang\s+mantap\b',
    r'\bkamu\s+(kan\s+)?bilang\s+stamina\b',
    r'\bberapa\s+total\s+yang\s+perlu\s+(kamu|anda|kakak)\s+bayar\b',
    r'\bberikan\s+data\s+berikut\b',
    r'\bnama\s+penerima,\s*nomor\s*hp,\s*alamat\s+lengkap\b',
    r'\b(mengurangi|meredakan|menyembuhkan)\s+(gejala\s+)?mual\b',
    r'\b(mengurangi|meredakan|menyembuhkan)\s+(gejala\s+)?pusing\b',
    r'\bknowledge base\b',
]

BENEFIT_CLAIM_REPLACEMENTS = [
    (
        r"membantu meredakan peradangan sendi,\s*menguatkan tulang dan sendi,\s*melenturkan otot dan sendi,\s*membantu mengurangi rasa nyeri,\s*serta meredakan pegal linu",
        "membantu mendukung kenyamanan sendi dan otot, menunjang fleksibilitas gerak, membantu badan terasa lebih nyaman saat pegal/linu, serta mendukung stamina tubuh",
    ),
]


def soften_repetitive_opening(text):
    value = str(text or '').strip()
    replacements = [
        (r'^(Siap Kak,\s*){2,}', 'Siap Kak, '),
        (r'^(Baik Kak,\s*){2,}', 'Baik Kak, '),
        (r'^Siap Kak,\s*baik Kak,\s*', 'Baik Kak, '),
        (r'^Baik Kak,\s*siap Kak,\s*', 'Siap Kak, '),
    ]
    for pattern, replacement in replacements:
        value = re.sub(pattern, replacement, value, count=1, flags=re.IGNORECASE)
    if value.startswith('berarti '):
        value = 'Berarti ' + value[len('berarti '):]
    if value.startswith('saya '):
        value = 'Saya ' + value[len('saya '):]
    return value.strip()


def guard_reply(reply, intent='general', greeting_reply=None):
    text = html.unescape(str(reply or '')).strip()
    for pattern, replacement in BENEFIT_CLAIM_REPLACEMENTS:
        text = re.sub(pattern, replacement, text, flags=re.IGNORECASE)
    if not text or any(re.search(pattern, text, re.IGNORECASE) for pattern in BAD_REPLY_PATTERNS):
        if intent == 'identity':
            return "Saya CS Sukumba, Kak. Saya bantu info produk dan konsultasi seputar stamina/kesehatan pria dengan bahasa yang tetap nyaman."
        if intent == 'greeting':
            return greeting_reply() if greeting_reply else "Halo Kak, dengan CS Syifa ya."
        if intent == 'closing':
            return "Siap Kak, terima kasih. Kalau butuh bantuan lagi, tinggal chat saja."
        return "Siap Kak. Mau lanjut tanya produk Sukumba atau konsultasi dulu?"

    text = re.sub(r'\b[Kk]amu\b', 'Kakak', text)
    text = re.sub(r'\bAnda\b', 'Kakak', text)
    text = soften_repetitive_opening(text)
    text = re.sub(r'[ \t]+\n', '\n', text)
    return text


def clean_panel_prompt(prompt):
    text = str(prompt or '')
    text = re.sub(r'\bProduct Specialist\b', 'CS', text, flags=re.IGNORECASE)
    text = re.sub(r'\bassistant virtual\b|\basisten virtual\b|\bbot\b', 'CS Sukumba', text, flags=re.IGNORECASE)
    text = re.sub(r'tutup\s+dengan\s+ajakan\s+order\.?', 'jangan memaksa order', text, flags=re.IGNORECASE)
    text = re.sub(r'\bpersuasif\b', 'natural', text, flags=re.IGNORECASE)
    text = text.replace('[Nama Perusahaan/Brand]', 'Sukumba')
    return text.strip()
