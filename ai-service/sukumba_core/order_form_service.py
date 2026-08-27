"""Order form detection and acknowledgement helpers."""

import html
import re
import json

_PROVINCE_ALIASES = {
    'jawa tengah': 'Jawa Tengah', 'jateng': 'Jawa Tengah',
    'jawa barat': 'Jawa Barat', 'jabar': 'Jawa Barat',
    'jawa timur': 'Jawa Timur', 'jatim': 'Jawa Timur',
    'dki jakarta': 'DKI Jakarta', 'jakarta': 'DKI Jakarta',
    'banten': 'Banten', 'diy': 'DI Yogyakarta', 'yogyakarta': 'DI Yogyakarta', 'jogja': 'DI Yogyakarta',
    'bali': 'Bali', 'lampung': 'Lampung', 'sumatera utara': 'Sumatera Utara', 'sumut': 'Sumatera Utara',
    'sumatera barat': 'Sumatera Barat', 'sumbar': 'Sumatera Barat', 'sumatera selatan': 'Sumatera Selatan', 'sumsel': 'Sumatera Selatan',
    'riau': 'Riau', 'kepulauan riau': 'Kepulauan Riau', 'kepri': 'Kepulauan Riau',
    'kalimantan barat': 'Kalimantan Barat', 'kalbar': 'Kalimantan Barat',
    'kalimantan tengah': 'Kalimantan Tengah', 'kalteng': 'Kalimantan Tengah',
    'kalimantan selatan': 'Kalimantan Selatan', 'kalsel': 'Kalimantan Selatan',
    'kalimantan timur': 'Kalimantan Timur', 'kaltim': 'Kalimantan Timur',
    'kalimantan utara': 'Kalimantan Utara', 'kaltara': 'Kalimantan Utara',
    'sulawesi selatan': 'Sulawesi Selatan', 'sulsel': 'Sulawesi Selatan',
    'sulawesi tengah': 'Sulawesi Tengah', 'sulteng': 'Sulawesi Tengah',
    'sulawesi utara': 'Sulawesi Utara', 'sulut': 'Sulawesi Utara',
    'sulawesi tenggara': 'Sulawesi Tenggara', 'sultra': 'Sulawesi Tenggara',
    'aceh': 'Aceh', 'ntb': 'Nusa Tenggara Barat', 'nusa tenggara barat': 'Nusa Tenggara Barat',
    'ntt': 'Nusa Tenggara Timur', 'nusa tenggara timur': 'Nusa Tenggara Timur',
    'maluku': 'Maluku', 'papua': 'Papua', 'papua barat': 'Papua Barat',
}


def _title_place(value):
    text = re.sub(r'\s+', ' ', str(value or '').strip(' ,.-'))
    if not text:
        return ''
    return ' '.join(part.capitalize() if len(part) > 2 else part.upper() for part in text.split())


def _expand_location_abbreviations(value):
    text = re.sub(r'\s+', ' ', str(value or '').strip())
    replacements = {
        'pwt': 'purwokerto',
        'pwt timur': 'purwokerto timur',
        'pwt tmr': 'purwokerto timur',
        'purwokerto tim': 'purwokerto timur',
        'purwokerto tim.': 'purwokerto timur',
        'purwokerto tmr': 'purwokerto timur',
    }
    lower = text.lower().strip(' ,.-')
    return replacements.get(lower, text)


def _extract_labeled_location_from_free_text(cleaned):
    fields = {}
    working = f' {cleaned} '

    def pull(key, label_pattern, stop_pattern):
        nonlocal working
        pattern = rf'(?i)\b(?:{label_pattern})\.?\s+(.+?)(?=\s+\b(?:{stop_pattern})\.?\s+|$)'
        match = re.search(pattern, working)
        if not match:
            return
        value = _expand_location_abbreviations(match.group(1))
        fields[key] = _title_place(value)
        working = (working[:match.start()] + ' ' + working[match.end():]).strip()

    pull('district', r'kec|kecamatan', r'kab|kabupaten|kota|prov|provinsi')
    pull('city', r'kab|kabupaten|kota', r'prov|provinsi|kec|kecamatan')
    pull('province', r'prov|provinsi', r'kec|kecamatan|kab|kabupaten|kota')
    if fields.get('province'):
        province_lower = fields['province'].lower()
        fields['province'] = _PROVINCE_ALIASES.get(province_lower, fields['province'])
    return fields, working.strip(' ,.-')


def _free_text_order_fields(raw_text):
    text = html.unescape(str(raw_text or '')).strip()
    compact = re.sub(r'\s+', ' ', text)
    lower = compact.lower()
    has_package = bool(re.search(r'\b(1|2|satu|dua)\s*(?:box|bok|paket)\b', lower))
    has_payment = bool(re.search(r'\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', lower))
    has_phone = bool(re.search(r'\b(?:62|0)\d{9,14}\b', lower))
    has_address_word = bool(re.search(r'\b(jalan|jln|jl\.?|nomor|no\.?|rt\.?|rw\.?|blok|desa|kelurahan|kec\.?|kecamatan|kab\.?|kabupaten|kota|prov\.?|provinsi)\b', lower))
    if not (has_address_word and (has_package or has_payment or has_phone)):
        return {}

    cleaned = compact
    cleaned = re.sub(r'(?i)\b(?:mau|mo|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b', ' ', cleaned)
    cleaned = re.sub(r'(?i)\b(?:paket|produk)\s*[:：-]?\s*(?:1|2|satu|dua)\s*(?:box|bok|paket)\b', ' ', cleaned)
    cleaned = re.sub(r'(?i)\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\b', ' ', cleaned)
    cleaned = re.sub(r'(?i)\b(?:pembayaran|bayar|metode pembayaran)\s*[:：-]?\s*(?:cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', ' ', cleaned)
    cleaned = re.sub(r'(?i)\b(?:cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', ' ', cleaned)
    cleaned = re.sub(r'\b(?:62|0)\d{9,14}\b', ' ', cleaned)
    cleaned = re.sub(r'\s*,\s*', ', ', cleaned)
    cleaned = re.sub(r'\s+', ' ', cleaned).strip(' ,.-')

    fields = {}
    labeled_location, cleaned = _extract_labeled_location_from_free_text(cleaned)
    fields.update(labeled_location)

    for alias, canonical in sorted(_PROVINCE_ALIASES.items(), key=lambda item: len(item[0]), reverse=True):
        if fields.get('province'):
            break
        if re.search(rf'(?i)(?:^|[,\s]){re.escape(alias)}(?:$|[,\s])', cleaned):
            fields['province'] = canonical
            cleaned = re.sub(rf'(?i)(?:,\s*)?\b{re.escape(alias)}\b', ' ', cleaned)
            cleaned = re.sub(r'\s*,\s*', ', ', cleaned).strip(' ,.-')
            break

    address_start = re.search(r'(?i)\b(jalan|jln|jl\.?|gang|gg\.?|komplek|perum|blok|dusun|desa|kelurahan|kecamatan|kec\.?)\b', cleaned)
    prefix = ''
    address = cleaned
    if address_start:
        prefix = cleaned[:address_start.start()].strip(' ,.-')
        address = cleaned[address_start.start():].strip(' ,.-')
    if prefix and not re.search(r'\d|\b(jalan|jln|jl\.?|nomor|no\.?|rt|rw|desa|kelurahan|kecamatan|kabupaten|kota)\b', prefix, re.IGNORECASE):
        words = prefix.split()
        if 1 <= len(words) <= 3:
            fields['name'] = _title_place(prefix)

    city = ''
    if ',' in address:
        parts = [part.strip(' ,.-') for part in address.split(',') if part.strip(' ,.-')]
        if len(parts) >= 2:
            city = parts[-1]
            address = ', '.join(parts[:-1])
    elif fields.get('province'):
        match = re.search(r'(?i)(.+?)\s+([a-z][a-z .-]{2,35})$', address)
        if match and re.search(r'\d|\b(jalan|jln|jl\.?|nomor|no\.?)\b', match.group(1), re.IGNORECASE):
            address, city = match.group(1).strip(), match.group(2).strip()

    if city:
        fields['city'] = _title_place(city)
    if address:
        fields['address'] = _title_place(address)
    return {key: value for key, value in fields.items() if value}

def looks_like_order_form(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    compact = re.sub(r'\s+', ' ', lower)
    signals = [
        r'\bnama\s*:',
        r'alamat\s+lengkap|alamat\s+jalan',
        r'\brt\s*/?\s*rw\s*:',
        r'kelurahan\s*:',
        r'kecamatan\s*:',
        r'kabupaten\s*/?\s*kota\s*:',
        r'provinsi\s*:',
        r'no\.?\s*hp\s*:',
        r'\btf\s*/?\s*cod\s*:',
        r'pembayaran\s*:',
        r'paket\s*\(',
        r'produk\s*/\s*paket\s*:',
    ]
    matched = sum(1 for pattern in signals if re.search(pattern, compact, re.IGNORECASE))
    has_package = bool(re.search(r'\b(1|2|satu|dua)\s*(?:box|bok|paket)\b', compact, re.IGNORECASE))
    has_phone = bool(re.search(r'\b(?:62|0)\d{9,14}\b', compact))
    has_name_label = bool(re.search(r'\b(nama|nama\s+penerima|nama\s+pemesan)\b\s*[:：-]?\s*\S+', compact, re.IGNORECASE))
    has_address_label = bool(re.search(r'\b(alamat|alamat\s+lengkap|alamat\s+jalan|jl|jln|jalan)\b\s*[:：-]?\s*\S+', compact, re.IGNORECASE))
    has_payment = bool(re.search(r'\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', compact, re.IGNORECASE))
    has_address_parts = bool(re.search(r'\b(rt\b|rw\b|kecamatan|kec\b|kelurahan|kel\b|kabupaten|kab\b|kota\b|provinsi|prov\b)\b', compact, re.IGNORECASE))
    
    compact_direct_order = has_name_label and has_phone and has_address_label and (has_package or has_payment)
    free_text_fields = _free_text_order_fields(raw_text)
    free_text_order = bool(free_text_fields.get('address')) and bool(free_text_fields.get('name') or has_phone) and (has_package or has_payment)
    messy_order = (has_address_label or has_address_parts) and (has_package or has_payment or has_phone)
    
    return (matched >= 4 and (has_phone or has_package)) or compact_direct_order or free_text_order or messy_order


def order_form_received_reply(raw_text, detect_package_choice_fn):
    package, _ = detect_package_choice_fn(raw_text)
    package_text = f" Paket {package} sudah Syifa terima." if package else ""
    return (
        "Terima kasih Kak, data ordernya sudah CS Syifa terima."
        f"{package_text} Tim kami akan cek alamat, ongkir, dan pembayaran lalu segera proses pesanan Kakak."
    )


_POSITIVE_CONFIRM_RE = re.compile(r'^(konfirm(?:asi)?|confirm|setuju|ya|iya|y|benar|bener|betul|ok|oke|sip|siap|lanjut|sudah benar|data benar)(\s+kak)?[.!\s]*$', re.IGNORECASE)
_NEGATIVE_CONFIRM_RE = re.compile(r'^(batal|cancel|tidak|tdk|nggak|ngga|gak|ga|belum|salah|ada revisi|revisi)(\s+kak)?[.!\s]*$', re.IGNORECASE)


def _clean_value(value):
    value = html.unescape(str(value or '')).strip()
    value = re.sub(r'\s+', ' ', value)
    return value.strip(' -')


def _format_phone(value):
    digits = re.sub(r'\D+', '', str(value or ''))
    if digits.startswith('0'):
        digits = '62' + digits[1:]
    return digits or _clean_value(value)


def _normalize_payment(value):
    lower = _clean_value(value).lower()
    if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', lower):
        return 'COD'
    if re.search(r'\b(tf|trf|transfer)\b', lower):
        return 'TRF'
    return _clean_value(value).upper()


def _rupiah_from_digits(value):
    digits = re.sub(r'\D+', '', str(value or ''))
    if not digits:
        return ''
    return 'Rp ' + f'{int(digits):,}'.replace(',', '.')


def _normalize_money(value):
    text = _clean_value(value)
    if not text:
        return ''
    if re.search(r'\brp\b', text, re.IGNORECASE):
        return _rupiah_from_digits(text) or text
    if re.fullmatch(r'[\d.,\s]+', text):
        return _rupiah_from_digits(text)
    match = re.search(r'(?:rp\s*)?[\d][\d.,\s]{2,}', text, re.IGNORECASE)
    return _rupiah_from_digits(match.group(0)) if match else text


def _field_value(raw_text, labels):
    label_pattern = '|'.join(re.escape(label) for label in labels)
    pattern = re.compile(rf'(?im)^\s*(?:{label_pattern})\s*(?:[:：-]\s*|\s+)(.+?)\s*$')
    match = pattern.search(str(raw_text or ''))
    return _clean_value(match.group(1)) if match else ''


def _structured_fields(raw_text):
    aliases = {
        'nama': 'name',
        'nama pemesan': 'name',
        'nama pelanggan': 'name',
        'nama customer': 'name',
        'nama penerima': 'name',
        'penerima': 'name',
        'usia': 'age',
        'umur': 'age',
        'no hp': 'phone',
        'nomor hp': 'phone',
        'hp': 'phone',
        'wa': 'phone',
        'whatsapp': 'phone',
        'no wa': 'phone',
        'nomor wa': 'phone',
        'telepon': 'phone',
        'nomor telepon': 'phone',
        'phone': 'phone',
        'telp': 'phone',
        'alamat': 'address',
        'alamat lengkap': 'address',
        'alamat jalan': 'address',
        'alamat jln': 'address',
        'jalan': 'address',
        'jln': 'address',
        'jl': 'address',
        'rt/rw': 'rt_rw',
        'rt rw': 'rt_rw',
        'kelurahan': 'village',
        'desa': 'village',
        'desa/kelurahan': 'village',
        'kecamatan': 'district',
        'kabupaten/kota': 'city',
        'kab/kota': 'city',
        'kabupaten': 'city',
        'kota': 'city',
        'provinsi': 'province',
        'pembayaran': 'payment',
        'tf/cod': 'payment',
        'cod/tf': 'payment',
        'metode pembayaran': 'payment',
        'bayar': 'payment',
        'pembayaran': 'payment',
        'produk': 'product',
        'produk/paket': 'product',
        'paket/produk': 'product',
        'paket': 'product',
        'pesanan': 'product',
        'order': 'product',
        'jumlah': 'quantity',
        'qty': 'quantity',
        'harga': 'price',
        'price': 'price',
        'total': 'total',
        'total tf': 'total',
        'total transfer': 'total',
        'grand total': 'total',
        'keluhan': 'complaint',
        'keluhan sakit': 'complaint',
        'sakit': 'complaint',
    }
    def split_label_value(line):
        explicit = re.match(r'^\s*([^:：-]{2,90})\s*[:：-]\s*(.+?)\s*$', line)
        if explicit:
            label = re.sub(r'\s+', ' ', explicit.group(1).strip().lower())
            if label in aliases:
                return aliases[label], explicit.group(2)

        normalized = re.sub(r'\s+', ' ', line.strip())
        lower = normalized.lower()
        for label in sorted(aliases.keys(), key=len, reverse=True):
            if not lower.startswith(label + ' '):
                continue
            value = normalized[len(label):].strip()
            if value:
                return aliases[label], value
        return '', ''

    fields = {}
    current_key = ''
    for raw_line in str(raw_text or '').splitlines():
        line = raw_line.strip()
        if not line:
            current_key = ''
            continue
        key, raw_value = split_label_value(line)
        if key:
            current_key = key
            value = _clean_value(raw_value)
            if value:
                fields[key] = value
            continue
        elif re.match(r'^([^:：-]{2,90})\s*(?:[:：-]\s*|\s+)(.*)$', line):
            current_key = ''
            continue
        if current_key == 'address' and fields.get(current_key):
            fields[current_key] = f"{fields[current_key]}\n{line.strip(' -')}".strip()
        elif current_key == 'complaint' and fields.get(current_key):
            fields[current_key] = _clean_value(f"{fields[current_key]} {line}")
    if len([line for line in str(raw_text or '').splitlines() if line.strip()]) <= 2:
        label_pattern = '|'.join(re.escape(label) for label in sorted(aliases.keys(), key=len, reverse=True))
        matches = list(re.finditer(rf'(?i)(?<!\w)({label_pattern})(?!\w)\s*(?:[:：-]\s*)?', re.sub(r'\s+', ' ', str(raw_text or '').strip())))
        for index, match in enumerate(matches):
            label = re.sub(r'\s+', ' ', match.group(1).strip().lower())
            key = aliases.get(label)
            if not key:
                continue
            end = matches[index + 1].start() if index + 1 < len(matches) else len(match.string)
            value = _clean_value(match.string[match.end():end])
            if key == 'address':
                value = re.sub(r'(?i)\b(mau|mo|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b.*$', '', value).strip()
            if value:
                fields[key] = value
    return fields


def _compose_address(fields):
    parts = []
    if fields.get('address'):
        parts.append(fields['address'])
    if fields.get('village'):
        parts.append(f"Desa/Kel. {fields['village']}")
    if fields.get('district'):
        parts.append(f"Kec. {fields['district']}")
    if fields.get('city') or fields.get('province'):
        parts.append(', '.join([item for item in [fields.get('city'), fields.get('province')] if item]))
    if fields.get('rt_rw'):
        rt_rw = fields['rt_rw']
        match = re.search(r'(\d{1,3})\s*/\s*(\d{1,3})', rt_rw)
        parts.append(f"RT {match.group(1)} / RW {match.group(2)}" if match else rt_rw)
    return '\n'.join(parts)


def _quantity_from_product(product):
    match = re.search(r'\b(\d+|satu|dua)\s*(?:box|bok|paket)\b', str(product or ''), re.IGNORECASE)
    if not match:
        return ''
    value = match.group(1).lower()
    if value == 'satu':
        value = '1'
    elif value == 'dua':
        value = '2'
    return f'{value} Box'


def _price_from_product(product):
    match = re.search(r'(?:rp\s*)?[\d][\d.,\s]{2,}', str(product or ''), re.IGNORECASE)
    return _normalize_money(match.group(0)) if match else ''


def _display_payment(value):
    normalized = _normalize_payment(value)
    if normalized == 'TRF':
        return 'Transfer Bank'
    if normalized == 'COD':
        return 'COD'
    return _clean_value(value) or 'Belum dipilih'


def _missing_payment(value):
    normalized = _normalize_payment(value)
    return normalized in {'', '-'}


def _missing_required_fields(order):
    missing = []
    if not _clean_value(order.get('name')):
        missing.append('Nama')
    if not _clean_value(order.get('phone')):
        missing.append('No. HP')
    if not _clean_value(order.get('address')):
        missing.append('Alamat')
    if not _clean_value(order.get('product')):
        missing.append('Paket')
    if _missing_payment(order.get('payment')):
        missing.append('Pembayaran')
    return missing


def _format_missing_list(items):
    items = [item for item in items if item]
    if not items:
        return ''
    if len(items) == 1:
        return items[0]
    if len(items) == 2:
        return f"{items[0]} dan {items[1]}"
    return ', '.join(items[:-1]) + f", dan {items[-1]}"


def _payment_confirmation_instruction(order):
    missing = _missing_required_fields(order)
    if missing:
        missing_text = _format_missing_list(missing)
        if missing == ['Pembayaran']:
            return (
                "Mohon pilih metode pembayaran dulu ya, Kak.\n\n"
                "Balas **COD** untuk bayar di tempat, atau **Transfer** untuk pembayaran via rekening."
            )
        return (
            f"Data yang Kakak kirim sudah Syifa baca. Tinggal lengkapi **{missing_text}** ya Kak.\n\n"
            "Kakak boleh kirim bebas saja, cukup bagian yang kurang. Tidak perlu ikuti format khusus."
        )
    return (
        "Mohon dicek kembali ya, Kak.\n\n"
        "✅ Kalau sudah benar, balas **Konfirmasi** atau **Setuju** ya Kak.\n\n"
        "✏️ Kalau ada yang perlu diperbaiki, kirim bagian revisinya saja.\n\n"
        "❌ Jika ingin membatalkan pesanan, balas **Batal**."
    )


def _display_money(value):
    return _normalize_money(value) or '-'


def _format_order_confirmation(order, shipping_quote_fn=None):
    age = order.get('age') or ''
    if age and not re.search(r'\btahun\b', age, re.IGNORECASE):
        age = f'{age} Tahun'
    product_name = re.sub(r'\s*-\s*Rp\s*[\d.]+.*$', '', order.get('product') or '-', flags=re.IGNORECASE).strip() or '-'
    quantity = order.get('quantity') or _quantity_from_product(order.get('product')) or '-'
    price = order.get('price') or _price_from_product(order.get('product')) or ''
    product_lines = [f"• {product_name}", f"• Jumlah: {quantity}"]
    if price:
        product_lines.append(f"• Harga: {_display_money(price)}")

    identity_lines = [f"👤 **Nama** : {order.get('name') or '-'}"]
    if age:
        identity_lines.append(f"🎂 **Usia** : {age}")
    identity_lines.append(f"📱 **No. HP** : {order.get('phone') or '-'}")

    complaint_block = ''
    if order.get('complaint'):
        complaint_block = f"\n🩺 **Keluhan**\n{order.get('complaint')}\n"

    missing = _missing_required_fields(order)
    total_block = "💰 **Total**\n*(Catatan: Total belum termasuk ongkir. Ongkir akan kami berikan dalam bentuk estimasi setelah alamat dikonfirmasi)*\n"
    quote_result = None

    if not missing and shipping_quote_fn:
        try:
            quote_result = shipping_quote_fn(order)
        except Exception:
            quote_result = None
        if quote_result and quote_result.get('total_label'):
            payment_display = _display_payment(order.get('payment'))
            total_block = (
                f"💰 **Total** (Termasuk Ongkir)\n{quote_result.get('total_label')} ({payment_display})\n"
                "*(Dihitung setelah alamat dikonfirmasi)*\n"
            )

    reply = (
        "Siap Kak, data yang masuk Syifa rapikan dulu ya. Ini ringkasannya:\n\n"
        "━━━━━━━━━━━━━━━━━━\n"
        "📝 **KONFIRMASI PESANAN**\n"
        "━━━━━━━━━━━━━━━━━━\n\n"
        + '\n'.join(identity_lines)
        + "\n\n"
        f"📍 **Alamat**\n{order.get('address') or '-'}\n\n"
        "📦 **Produk**\n"
        + '\n'.join(product_lines)
        + "\n\n"
        f"💳 **Pembayaran**\n{_display_payment(order.get('payment'))}\n\n"
        f"{total_block}"
        f"{complaint_block}\n"
        "━━━━━━━━━━━━━━━━━━\n\n"
        + _payment_confirmation_instruction(order)
    )
    return reply, quote_result


def llm_parse_order(raw_text, call_llm_fn):
    prompt = f"""
Ekstrak data pesanan berikut ke dalam JSON murni dengan key:
- name (string)
- age (string)
- phone (string)
- address (string lengkap dengan jalan/rt/rw)
- village (kelurahan/desa)
- district (kecamatan)
- city (kota/kabupaten)
- province (provinsi)
- payment (COD atau TRF)
- product (nama paket)
- quantity (jumlah barang)
- complaint (keluhan jika ada)

Jika ada data yang tidak ada, isi dengan "". Output HANYA format JSON murni yang valid tanpa awalan atau akhiran markdown.
Teks Pesanan:
{raw_text}
"""
    try:
        response = call_llm_fn([{"role": "user", "content": prompt}], max_tokens=300)
        json_match = re.search(r'\{.*\}', response, re.DOTALL)
        if json_match:
            parsed = json.loads(json_match.group(0))
            return parsed if isinstance(parsed, dict) else {}
        return {}
    except Exception as e:
        import logging
        logging.getLogger('ai_service').error(f"LLM Order Parse Error: {e}")
        return {}


def parse_order_confirmation(raw_text, detect_package_choice_fn, call_llm_fn=None):
    text = str(raw_text or '')
    fields = _structured_fields(text)
    free_text_fields = _free_text_order_fields(text)
    for key, value in free_text_fields.items():
        if key == 'address' and fields.get('address'):
            dirty_address = re.search(
                r'\b(1|2|satu|dua)\s*(?:box|bok|paket)\b|\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b|\b(kec\.?|kecamatan|kab\.?|kabupaten|prov\.?|provinsi)\b',
                fields.get('address', ''),
                re.IGNORECASE,
            )
            if dirty_address:
                fields[key] = value
            continue
        fields.setdefault(key, value)

    package, package_price = detect_package_choice_fn(text)
    local_has_phone = bool(_field_value(text, ['no hp', 'nomor hp', 'hp', 'wa', 'no wa', 'nomor wa', 'telepon', 'telp']) or re.search(r'\b(?:62|0)\d{9,14}\b', text))
    local_has_payment = bool(fields.get('payment') or _field_value(text, ['pembayaran', 'tf/cod', 'cod/tf', 'metode pembayaran']) or re.search(r'\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', text, re.IGNORECASE))
    local_has_contact_address = bool(fields.get('address') and (fields.get('name') or local_has_phone))
    local_has_core = bool(local_has_contact_address and (package or local_has_payment))
    if call_llm_fn and not local_has_core and not local_has_contact_address:
        llm_fields = llm_parse_order(text, call_llm_fn)
        if isinstance(llm_fields, dict):
            for key, value in llm_fields.items():
                if value and not fields.get(key):
                    fields[key] = value

    name = fields.get('name') or _field_value(text, ['nama', 'nama penerima', 'penerima'])
    phone = fields.get('phone') or _field_value(text, ['no hp', 'nomor hp', 'hp', 'wa', 'no wa', 'nomor wa', 'telepon', 'telp'])
    payment = fields.get('payment') or _field_value(text, ['pembayaran', 'tf/cod', 'cod/tf', 'metode pembayaran'])
    product = fields.get('product') or _field_value(text, ['produk/paket', 'paket/produk', 'produk', 'paket', 'pesanan', 'order'])
    quantity = fields.get('quantity') or _quantity_from_product(product or package)
    total = fields.get('total') or _field_value(text, ['total', 'total tf', 'total transfer', 'grand total'])
    price = fields.get('price') or _price_from_product(product) or package_price

    if not phone:
        phone_match = re.search(r'\b(?:62|0)\d{9,14}\b', text)
        phone = phone_match.group(0) if phone_match else ''
    if not payment:
        payment = 'COD' if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', text, re.IGNORECASE) else ('TRF' if re.search(r'\b(tf|trf|transfer)\b', text, re.IGNORECASE) else '')
    if not product and package:
        product = f'SUKUMBA {package} - {package_price}' if package_price else f'SUKUMBA {package}'
    elif product and package and re.fullmatch(r'(?:1|2|satu|dua)\s*(?:box|bok|paket)', product.strip(), re.IGNORECASE):
        product = f'SUKUMBA {package} - {package_price}' if package_price else f'SUKUMBA {package}'
    elif product and package_price and 'rp' not in product.lower():
        product = f'{product} - {package_price}'
    if not total:
        total = ''

    return {
        'name': name,
        'age': fields.get('age') or '',
        'phone': _format_phone(phone),
        'address': _compose_address(fields),
        'village': fields.get('village') or '',
        'district': fields.get('district') or '',
        'city': fields.get('city') or '',
        'province': fields.get('province') or '',
        'payment': _normalize_payment(payment),
        'product': _clean_value(product),
        'quantity': quantity,
        'price': _normalize_money(price),
        'total': _normalize_money(total),
        'complaint': fields.get('complaint') or '',
    }


def order_confirmation_profile_updates(order):
    order = order or {}
    missing_payment = _missing_payment(order.get('payment'))
    missing_required = _missing_required_fields(order)
    missing_non_payment = [item for item in missing_required if item != 'Pembayaran']
    waiting_missing = bool(missing_non_payment)
    return {
        'active_flow': 'order',
        'active_stage': 'awaiting_order_form' if waiting_missing else ('awaiting_order_payment' if missing_payment else 'awaiting_order_confirmation'),
        'last_question_id': 'ask_order_form' if waiting_missing else ('ask_order_payment' if missing_payment else 'ask_order_confirmation'),
        'pending_slot': 'order_form' if waiting_missing else ('order_payment' if missing_payment else 'order_confirmation'),
        'last_offer_type': 'order_form',
        'state_confidence': 'high',
        'pending_order_name': order.get('name') or '-',
        'pending_order_phone': order.get('phone') or '-',
        'pending_order_payment': order.get('payment') or '-',
        'pending_order_product': order.get('product') or '-',
        'pending_order_total': order.get('total') or '-',
        'pending_order_age': order.get('age') or '',
        'pending_order_address': order.get('address') or '',
        'pending_order_village': order.get('village') or '',
        'pending_order_district': order.get('district') or '',
        'pending_order_city': order.get('city') or '',
        'pending_order_province': order.get('province') or '',
        'pending_order_quantity': order.get('quantity') or '',
        'pending_order_price': order.get('price') or '',
        'pending_order_complaint': order.get('complaint') or '',
    }


def order_confirmation_prompt(raw_text, detect_package_choice_fn, call_llm_fn=None, shipping_quote_fn=None):
    order = parse_order_confirmation(raw_text, detect_package_choice_fn, call_llm_fn=call_llm_fn)
    reply, quote = _format_order_confirmation(order, shipping_quote_fn)
    updates = order_confirmation_profile_updates(order)
    if quote and quote.get('total_label'):
        updates['pending_order_total'] = quote.get('total_label')
        updates['shipping_audit'] = quote
    return reply, updates


def pending_order_from_profile(profile):
    profile = profile if isinstance(profile, dict) else {}
    return {
        'name': '' if profile.get('pending_order_name') == '-' else (profile.get('pending_order_name') or ''),
        'age': profile.get('pending_order_age') or '',
        'phone': '' if profile.get('pending_order_phone') == '-' else (profile.get('pending_order_phone') or ''),
        'address': profile.get('pending_order_address') or '',
        'village': profile.get('pending_order_village') or '',
        'district': profile.get('pending_order_district') or '',
        'city': profile.get('pending_order_city') or '',
        'province': profile.get('pending_order_province') or '',
        'payment': '' if profile.get('pending_order_payment') == '-' else (profile.get('pending_order_payment') or ''),
        'product': '' if profile.get('pending_order_product') == '-' else (profile.get('pending_order_product') or ''),
        'quantity': profile.get('pending_order_quantity') or '',
        'price': profile.get('pending_order_price') or '',
        'total': '' if profile.get('pending_order_total') == '-' else (profile.get('pending_order_total') or ''),
        'complaint': profile.get('pending_order_complaint') or '',
    }


def merge_order_form_update(raw_text, profile, detect_package_choice_fn, call_llm_fn=None):
    existing = pending_order_from_profile(profile)
    incoming = parse_order_confirmation(raw_text, detect_package_choice_fn, call_llm_fn=call_llm_fn)
    merged = dict(existing)
    for key, value in incoming.items():
        if value and value != '-':
            merged[key] = value
    phone_match = re.search(r'\b(?:62|0)\d{9,14}\b', str(raw_text or ''))
    if phone_match:
        merged['phone'] = _format_phone(phone_match.group(0))
    if not merged.get('quantity'):
        merged['quantity'] = _quantity_from_product(merged.get('product'))
    return merged


def order_form_update_prompt(raw_text, profile, detect_package_choice_fn, call_llm_fn=None, shipping_quote_fn=None):
    order = merge_order_form_update(raw_text, profile, detect_package_choice_fn, call_llm_fn=call_llm_fn)
    reply, quote = _format_order_confirmation(order, shipping_quote_fn)
    updates = order_confirmation_profile_updates(order)
    if quote and quote.get('total_label'):
        updates['pending_order_total'] = quote.get('total_label')
        updates['shipping_audit'] = quote
    return reply, updates

def is_awaiting_order_confirmation(profile):
    profile = profile if isinstance(profile, dict) else {}
    return (
        profile.get('pending_slot') in {'order_confirmation', 'order_payment'}
        or profile.get('active_stage') in {'awaiting_order_confirmation', 'awaiting_order_payment'}
    )


def is_missing_pending_order_payment(profile):
    profile = profile if isinstance(profile, dict) else {}
    return _missing_payment(profile.get('pending_order_payment'))


def order_payment_answer(raw_text):
    return _normalize_payment(raw_text) if _normalize_payment(raw_text) in {'COD', 'TRF'} else ''


def order_payment_required_reply():
    return 'Boleh pilih metode pembayaran dulu ya, Kak: **COD** atau **Transfer**?'


def order_payment_updated_reply(payment):
    display = _display_payment(payment)
    return (
        f'Siap Kak, pembayaran Syifa catat: **{display}**.\n\n'
        'Data pesanan lainnya sudah terbaca. Kalau sudah benar, balas **Setuju** atau **Konfirmasi** ya Kak.'
    )


def order_confirmation_answer(raw_text):
    text = html.unescape(str(raw_text or '')).strip().lower()
    text = re.sub(r'\s+', ' ', text)
    if re.match(r'^(batal|cancel|gak jadi|ga jadi|nggak jadi|tidak jadi)\b', text):
        return 'cancel'
    if _NEGATIVE_CONFIRM_RE.fullmatch(text) or re.match(r'^(tidak|tdk|nggak|ngga|gak|ga|belum|salah|revisi)\b', text):
        return 'no'
    if _POSITIVE_CONFIRM_RE.fullmatch(text) or re.match(r'^(konfirm(?:asi)?|confirm|setuju|ya|iya|y|benar|bener|betul|ok|oke|sip|siap|lanjut)\b', text):
        return 'yes'
    return ''


def order_final_received_reply(profile):
    profile = profile if isinstance(profile, dict) else {}
    return (
        'Siap Kak, terima kasih. Data pesanan Kakak sudah Syifa terima ya.\n\n'
        'Berikut ringkasannya:\n'
        f"Nama: {profile.get('pending_order_name') or '-'}\n"
        f"HP: {profile.get('pending_order_phone') or '-'}\n"
        f"Pembayaran: {profile.get('pending_order_payment') or '-'}\n"
        f"Produk: {profile.get('pending_order_product') or '-'}\n"
        f"Total: {profile.get('pending_order_total') or '-'}\n\n"
        'Pesanan Kakak kami lanjutkan untuk diproses. Mohon ditunggu ya Kak.'
    )


def order_cancelled_reply():
    return 'Baik Kak, pesanan Syifa batalkan dulu ya. Kalau nanti ingin order lagi, Kakak bisa kirim format order baru.'


def order_revision_request_reply():
    return 'Baik Kak, boleh kirimkan kembali data revisinya ya. Nanti Syifa cek ulang supaya pesanan tidak salah proses.'
