"""Shipping quote parsing and reply helpers."""

import html
import re
import requests


INDONESIA_PROVINCES = [
    'Aceh', 'Sumatera Utara', 'Sumatera Barat', 'Riau', 'Kepulauan Riau', 'Jambi',
    'Sumatera Selatan', 'Bangka Belitung', 'Bengkulu', 'Lampung', 'DKI Jakarta',
    'Jawa Barat', 'Banten', 'Jawa Tengah', 'DI Yogyakarta', 'Jawa Timur', 'Bali',
    'Nusa Tenggara Barat', 'NTB', 'Nusa Tenggara Timur', 'NTT', 'Kalimantan Barat',
    'Kalimantan Tengah', 'Kalimantan Selatan', 'Kalimantan Timur', 'Kalimantan Utara',
    'Sulawesi Utara', 'Gorontalo', 'Sulawesi Tengah', 'Sulawesi Barat',
    'Sulawesi Selatan', 'Sulawesi Tenggara', 'Maluku', 'Maluku Utara',
    'Papua', 'Papua Barat', 'Papua Tengah', 'Papua Pegunungan', 'Papua Selatan',
    'Papua Barat Daya',
]


def format_rupiah(value):
    try:
        amount = int(value or 0)
    except Exception:
        amount = 0
    return 'Rp ' + f'{amount:,}'.replace(',', '.')


def clean_shipping_location_part(value):
    text = html.unescape(str(value or '')).strip()
    text = re.sub(r'\b(?:berapa\s+)?(?:ongkir(?:nya)?|cek\s+ongkir|biaya\s+kirim|ongkos\s+kirim|tarif\s+kirim)(?:\s+berapa)?\b', ' ', text, flags=re.IGNORECASE)
    text = re.sub(r'\b(kecamatan|kec\.?|kabupaten|kab\.?|kota|provinsi|prov\.?)\b', '', text, flags=re.IGNORECASE)
    text = re.sub(r'\b(kalau|ke|untuk|alamat|tujuan|kak|ya|dong|nih|berapa|nya)\b', '', text, flags=re.IGNORECASE)
    text = re.sub(r'[^0-9A-Za-zÀ-ÿ\s.-]', ' ', text)
    return re.sub(r'\s+', ' ', text).strip(' .-')


def title_location(value):
    return ' '.join(part[:1].upper() + part[1:].lower() for part in str(value or '').split())



def compact_shipping_destination(location):
    parts = []
    for key in ('district', 'city', 'province'):
        value = str((location or {}).get(key) or '')
        value = re.sub(r'[?!.]+$', '', value)
        value = re.sub(r'\b(?:berapa|ongkir(?:nya)?|nya)\b', ' ', value, flags=re.IGNORECASE)
        value = re.sub(r'\s+', ' ', value).strip()
        if value and value.lower() not in {part.lower() for part in parts}:
            parts.append(value)
    if len(parts) >= 2 and parts[0].lower() == parts[1].lower():
        parts.pop(1)
    return ', '.join(parts)


def looks_like_order_reference(raw_text):
    text = html.unescape(str(raw_text or '')).strip()
    return bool(
        re.search(r'(?i)#?\b(?:oid|order|ord)[-\s]*[a-z0-9-]{4,}\b', text)
        or re.search(r'(?i)\b[A-Z]{2,}\d{4,}[A-Z0-9-]*\b', text)
    )


def parse_shipping_location(raw_text):
    text = html.unescape(str(raw_text or '')).strip()
    text = re.sub(r'\b(?:berapa\s+)?(?:ongkir(?:nya)?|cek\s+ongkir|biaya\s+kirim|ongkos\s+kirim|tarif\s+kirim)(?:\s+berapa)?\b', ' ', text, flags=re.IGNORECASE)
    comma_parts = [clean_shipping_location_part(part) for part in re.split(r'[,;|/]+', text)]
    comma_parts = [part for part in comma_parts if part]
    if len(comma_parts) >= 3:
        return {
            'district': title_location(comma_parts[0]),
            'city': title_location(comma_parts[1]),
            'province': title_location(comma_parts[2]),
        }

    cleaned = clean_shipping_location_part(text)
    lower = cleaned.lower()
    province = ''
    for candidate in sorted(INDONESIA_PROVINCES, key=len, reverse=True):
        if lower.endswith(candidate.lower()):
            province = candidate
            cleaned = cleaned[:len(cleaned) - len(candidate)].strip(' ,-')
            break

    if province and cleaned:
        words = cleaned.split()
        if len(words) >= 2:
            return {
                'district': title_location(' '.join(words[:-1])),
                'city': title_location(words[-1]),
                'province': title_location(province),
            }

    if len(comma_parts) == 2:
        return {
            'district': title_location(comma_parts[0]),
            'city': title_location(comma_parts[1]),
            'province': '',
        }
    return None


def is_waiting_for_shipping_location(profile, history=None, normalize_profile_fn=None, last_assistant_message_fn=None):
    profile = normalize_profile_fn(profile) if normalize_profile_fn else (profile if isinstance(profile, dict) else {})
    if profile.get('active_flow') == 'shipping' or profile.get('pending_slot') == 'shipping_location':
        return True
    last_ai = last_assistant_message_fn(history or []).lower() if last_assistant_message_fn else ''
    return bool(re.search(r'kecamatan.+kabupaten.+provinsi|cek ongkir|total produk \+ ongkir', last_ai, re.IGNORECASE))


def is_non_shipping_reentry_message(raw_text):
    """Prevent stale shipping state from hijacking greetings/product questions."""
    lower = html.unescape(str(raw_text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    compact = re.sub(r'\b(kak|kakak|min|admin|cs|ya|yah|dong|nih)\b', ' ', lower)
    compact = re.sub(r'\s+', ' ', compact).strip()

    if looks_like_order_reference(lower):
        return True
    if re.fullmatch(r'(test|tes|testing|ping|cek|cek ai|cek bot|cek sistem|tes ai|tes bot|test ai|test bot|uji coba)', compact):
        return True
    if re.fullmatch(r'(assalamu?alaikum|assalamualaikum|salam|halo|hallo|hai|hi|hello|permisi|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi|p|min|kak|sis|gan)', compact):
        return True
    if re.fullmatch(r'(mau|mo|boleh|izin|ijin)?\s*(tanya|nanya|bertanya)', compact):
        return True

    if re.fullmatch(r'(?:halo|hallo|hai|hi|hello|permisi|pagi|siang|sore|malam|selamat +(pagi|siang|sore|malam)) +(?:mau|mo|boleh|izin|ijin)? *(?:tanya|nanya|bertanya)', compact):
        return True
    has_shipping_signal = re.search(
        r'\b(ongkir|ongkos\s+kirim|biaya\s+kirim|cek\s+ongkir|kirim\s+ke|tujuan|alamat|jne|jnt|j&t|ekspedisi|kurir)\b',
        lower,
        re.IGNORECASE,
    )
    if has_shipping_signal:
        return False

    return bool(re.search(
        r'\b(info\s+sukumba|sukumba|produk|manfaat|khasiat|harga|promo|cara\s+minum|aturan\s+minum|konsumsi|testimoni|bpom|halal|komposisi|stamina|vitalitas|konsultasi|keluhan)\b',
        lower,
        re.IGNORECASE,
    ))

def shipping_payment_method_from_message(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    if re.search(r'\b(cod|bayar\s+di\s+tempat|cash\s+on\s+delivery)\b', lower):
        return 'cod'
    if re.search(r'\b(transfer|tf|trf|bank|qris)\b', lower):
        return 'transfer'
    return 'transfer'


def shipping_free_shipping_from_message(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    return bool(re.search(r'\b(gratis\s+ongkir|free\s+ongkir|ongkir\s+gratis|bebas\s+ongkir)\b', lower))


def shipping_subtotal_from_message(raw_text, default_product_subtotal):
    lower = html.unescape(str(raw_text or '')).lower()
    if re.search(r'\b(2\s*box|dua\s*box|paket\s*2)\b', lower):
        return 159000
    return default_product_subtotal


def shipping_range_from_cost(cost):
    try:
        base = int(cost or 0)
    except Exception:
        base = 0
    if base <= 0:
        return 0, 0
    return base, base


def fetch_shipping_quote(location, raw_text='', config=None):
    config = config or {}
    internal_api_key = config.get('internal_api_key') or ''
    headers = {'X-Internal-Key': internal_api_key} if internal_api_key else {}
    payload = {
        'district': location.get('district', ''),
        'city': location.get('city', ''),
        'province': location.get('province', ''),
        'courier': config.get('default_shipping_courier') or 'JNE',
        'service': config.get('default_shipping_service') or 'REG',
        'weight': config.get('default_shipping_weight') or 500,
        'subtotal': shipping_subtotal_from_message(raw_text, config.get('default_product_subtotal') or 99000),
        'payment_method': shipping_payment_method_from_message(raw_text),
        'free_shipping': shipping_free_shipping_from_message(raw_text),
    }
    try:
        response = requests.post(config.get('shipping_calculate_api'), json=payload, headers=headers, timeout=8)
    except requests.RequestException as exc:
        return None, {'error': str(exc)}

    if not response.ok:
        return None, response.json() if response.headers.get('content-type', '').startswith('application/json') else {}
    return response.json(), None


def shipping_location_reply(
    raw_text,
    history=None,
    profile=None,
    config=None,
    normalize_profile_fn=None,
    last_assistant_message_fn=None,
    is_product_packaging_question_fn=None,
):
    if looks_like_order_reference(raw_text):
        return None
    if not is_waiting_for_shipping_location(profile, history, normalize_profile_fn, last_assistant_message_fn):
        return None
    if is_product_packaging_question_fn and is_product_packaging_question_fn(raw_text):
        return None
    location = parse_shipping_location(raw_text)
    if is_non_shipping_reentry_message(raw_text):
        return None
    if not location or not location.get('district') or not location.get('city') or not location.get('province'):
        return (
            'Boleh Kak, Syifa bantu cek ongkirnya ya. Boleh kirim kecamatan, kabupaten/kota, dan provinsi tujuan dulu? Contoh: Cibinong, Kabupaten Bogor, Jawa Barat.',
            {
                'active_flow': 'shipping',
                'active_stage': 'awaiting_location',
                'last_question_id': 'ask_shipping_location',
                'pending_slot': 'shipping_location',
                'last_offer_type': 'shipping_quote',
                'state_confidence': 'medium',
            }
        )

    config = config or {}
    quote, error = fetch_shipping_quote(location, raw_text, config)
    updates = {
        'active_flow': 'shipping',
        'active_stage': 'quoted' if quote else 'awaiting_location',
        'last_question_id': 'shipping_quote_result' if quote else 'ask_shipping_location',
        'pending_slot': 'none' if quote else 'shipping_location',
        'last_offer_type': 'shipping_quote',
        'state_confidence': 'high',
        'shipping_district': location.get('district'),
        'shipping_city': location.get('city'),
        'shipping_province': location.get('province'),
    }
    if not quote:
        reply = (
            f"Untuk area {location.get('district')}, {location.get('city')}, {location.get('province')} belum terbaca di sistem ongkir Syifa, Kak. "
            'Boleh kirim ulang nama kecamatan, kabupaten/kota, dan provinsinya sesuai alamat lengkap? Nanti Syifa bantu cekkan lagi.'
        )
        return reply, updates

    min_cost, max_cost = shipping_range_from_cost(quote.get('shipping_cost'))
    courier = ((quote.get('rate') or {}).get('courier') or config.get('default_shipping_courier') or 'JNE').upper()
    courier_label = courier
    destination = compact_shipping_destination(location)
    reply = f"Ongkir ke {destination} sekitar {format_rupiah(min_cost)} ya Kak. Total pastinya nanti dicek ulang setelah alamat lengkap dan paket final ya."
    updates.update({
        'shipping_cost_min': min_cost,
        'shipping_cost_max': max_cost,
        'shipping_courier': courier_label,
    })
    return reply, updates
