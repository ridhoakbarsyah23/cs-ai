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


def _humanize_pronouns(text):
    value = str(text or '')
    replacements = [
        (r'\b[Ss]aya\s+CS\s+Sukumba\b', 'Syifa dari CS Sukumba'),
        (r'\b[Ss]aya\s+CS\s+Syifa\b', 'Syifa'),
        (r'\bCS\s+Syifa\s+bantu\b', 'Syifa bantu'),
        (r'\bCS\s+Syifa\s+cek\b', 'Syifa cek'),
        (r'\bCS\s+Syifa\s+akan\s+bantu\b', 'Syifa bantu'),
        (r'\b[Ss]aya\b', 'Syifa'),
    ]
    for pattern, replacement in replacements:
        value = re.sub(pattern, replacement, value)
    return value


def _humanize_stiff_phrases(text):
    value = str(text or '')
    replacements = [
        (r'\bsilakan\b', 'boleh'),
        (r'\bSilakan\b', 'Boleh'),
        (r'\bmohon ditunggu\b', 'ditunggu sebentar ya'),
        (r'\bMohon ditunggu\b', 'Ditunggu sebentar ya'),
        (r'\bSaya pahami Kak\b', 'Syifa paham Kak'),
        (r'\bSaya pahami\b', 'Syifa paham'),
        (r'\bSyifa pahami Kak\b', 'Syifa paham Kak'),
        (r'\bSyifa pahami\b', 'Syifa paham'),
        (r'\bKita lanjut dari konsultasi tadi ya Kak\b', 'Kita lanjutin konsultasinya ya Kak'),
        (r'\bKita lanjut dari obrolan tadi ya Kak\b', 'Kita lanjutin obrolannya ya Kak'),
        (r'\bKita lanjut info Sukumba tadi ya\b', 'Kita lanjutin info Sukumba ya'),
        (r'pegal linu atau pegal/linu', 'pegal/linu'),
        (r'membantu mendukung', 'mendukung'),
    ]
    for pattern, replacement in replacements:
        value = re.sub(pattern, replacement, value, flags=re.IGNORECASE)
    return value


def _soften_kak_repetition(text, max_per_paragraph=4):
    paragraphs = []
    for paragraph in str(text or '').split('\n\n'):
        count = 0

        def replace(match):
            nonlocal count
            count += 1
            if count <= max_per_paragraph:
                return match.group(0)
            return ''

        paragraph = re.sub(r'\bKak(?:ak)?\b,?\s*', replace, paragraph)
        paragraph = re.sub(r'\s+([,.!?])', r'\1', paragraph)
        paragraph = re.sub(r' {2,}', ' ', paragraph).strip()
        paragraphs.append(paragraph)
    return '\n\n'.join(paragraphs)


def _split_overlong_sentences(text, max_sentence_chars=260):
    parts = []
    for paragraph in str(text or '').split('\n\n'):
        if len(paragraph) <= max_sentence_chars or '\n' in paragraph:
            parts.append(paragraph)
            continue
        softened = re.sub(r',\s+serta\s+', '. Selain itu, ', paragraph, count=1)
        softened = re.sub(r'\.\s+(?=Aturan|Kalau|Boleh|Untuk)', '.\n', softened)
        parts.append(softened)
    return '\n\n'.join(parts)


def humanize_cs_reply(text, intent='general'):
    value = str(text or '').strip()
    if not value:
        return value
    value = _humanize_pronouns(value)
    value = _humanize_stiff_phrases(value)
    value = soften_repetitive_opening(value)
    if intent not in {'order', 'order_form'}:
        value = _split_overlong_sentences(value)
        value = _soften_kak_repetition(value)
    value = re.sub(r'[ \t]+\n', '\n', value)
    value = re.sub(r'\n{3,}', '\n\n', value)
    return value.strip()


def looks_malformed_llm_reply(text):
    value = html.unescape(str(text or '')).strip()
    if not value:
        return True
    visible = re.sub(r'\s+', '', value)
    if len(visible) < 18:
        return True
    alnum_count = len(re.findall(r'[A-Za-z0-9À-ÿ]', value))
    if alnum_count < 12:
        return True
    symbol_count = len(re.findall(r'["*/_`#>{}\[\]|\\]', value))
    if symbol_count >= 3 and symbol_count >= alnum_count:
        return True
    if re.fullmatch(r'[\W_]+', value, re.UNICODE):
        return True
    if re.search(r'^(?:["*/_`#>\s]+|["*/_`#>\s]+Kak(?:ak)?["*/_`#>\s.]*)$', value, re.IGNORECASE):
        return True
    if re.search(r'\b(biar|supaya|agar|untuk|dengan|yang|dan|atau|kalau|kalo|Sy)\s*$', value, re.IGNORECASE):
        return True
    if re.search(r'\s[A-Za-zÀ-ÿ]\s*$', value):
        return True
    words = re.findall(r'[A-Za-zÀ-ÿ]{2,}', value)
    if len(words) < 3:
        return True
    return False


def guard_reply(reply, intent='general', greeting_reply=None):
    text = html.unescape(str(reply or '')).strip()
    for pattern, replacement in BENEFIT_CLAIM_REPLACEMENTS:
        text = re.sub(pattern, replacement, text, flags=re.IGNORECASE)
    if not text or any(re.search(pattern, text, re.IGNORECASE) for pattern in BAD_REPLY_PATTERNS):
        if intent == 'identity':
            return humanize_cs_reply("Saya CS Sukumba, Kak. Saya bantu info produk dan konsultasi seputar stamina/kesehatan pria dengan bahasa yang tetap nyaman.", intent)
        if intent == 'greeting':
            fallback = greeting_reply() if greeting_reply else "Halo Kak, dengan CS Syifa ya."
            return humanize_cs_reply(fallback, intent)
        if intent == 'closing':
            return humanize_cs_reply("Siap Kak, terima kasih. Kalau butuh bantuan lagi, tinggal chat saja.", intent)
        return humanize_cs_reply("Siap Kak. Mau lanjut tanya produk Sukumba atau konsultasi dulu?", intent)

    text = re.sub(r'\b[Kk]amu\b', 'Kakak', text)
    text = re.sub(r'\bAnda\b', 'Kakak', text)
    return humanize_cs_reply(text, intent)


def clean_panel_prompt(prompt):
    text = str(prompt or '')
    text = re.sub(r'\bProduct Specialist\b', 'CS', text, flags=re.IGNORECASE)
    text = re.sub(r'\bassistant virtual\b|\basisten virtual\b|\bbot\b', 'CS Sukumba', text, flags=re.IGNORECASE)
    text = re.sub(r'tutup\s+dengan\s+ajakan\s+order\.?', 'jangan memaksa order', text, flags=re.IGNORECASE)
    text = re.sub(r'\bpersuasif\b', 'natural', text, flags=re.IGNORECASE)
    text = text.replace('[Nama Perusahaan/Brand]', 'Sukumba')
    return text.strip()
