"""Order intent detection and deterministic reply builders."""

import html
import re

from . import order_helpers


ORDER_HOW_TO_PATTERN = (
    r'\bcara\s+(beli|pesan|pesen|order|pemesanan)(?:nya)?\b|'
    r'\b(beli|pesan|pesen|order|pemesanan)(?:nya)?\s+(gimana|bagaimana|gmn|gmna|caranya)\b'
)

ORDER_INTEREST_PATTERN = (
    r'\b(mau|mo|ingin|pengen|jadi|lanjut|gas|langsung)\s+(pesan|pesen|order|beli)\b|'
    r'\b(order|pesan|pesen|beli)\s+sekarang\b'
)

ORDER_GENERAL_PATTERN = r'\b(order|pesan|pesen|beli|mau\s+ambil|ambil\s+\d+|checkout|co)(?:nya)?\b'
ORDER_CONTEXT_PATTERN = r'\b(order|pesan|pesen|beli|ambil|mau|pilih|checkout|co)\b'
PAYMENT_PATTERN = r'\b(cod|tf|transfer|bayar\s+di\s+tempat)\b'
BARE_PACKAGE_CHOICE_PATTERN = r'(?:yang\s+)?(?:1|satu|2|dua)\s*(?:box|bok|paket)?(?:\s*(?:aja|saja))?(?:\s*(?:kak|min|admin|cs))?'


def compact_order_text(raw_text):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    return re.sub(r'\s+', ' ', lower)


def detect_order_intent(raw_text):
    lower = compact_order_text(raw_text)
    if not lower:
        return ""
    if re.search(ORDER_HOW_TO_PATTERN, lower):
        return "order_how_to"
    if re.search(ORDER_INTEREST_PATTERN, lower):
        return "order_interest"
    if re.search(ORDER_GENERAL_PATTERN, lower):
        return "order_general"
    return ""


def detect_payment_method(raw_text):
    lower = compact_order_text(raw_text)
    if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', lower):
        return "COD"
    if re.search(r'\b(tf|transfer)\b', lower):
        return "TRF"
    return ""


def is_bare_package_choice(raw_text):
    return bool(re.fullmatch(BARE_PACKAGE_CHOICE_PATTERN, compact_order_text(raw_text)))


def detect_order_route(raw_text):
    lower = compact_order_text(raw_text)
    package_choice = order_helpers.is_package_choice_request(lower)
    has_package_payment = bool(re.search(PAYMENT_PATTERN, lower))
    has_order_signal = bool(re.search(ORDER_CONTEXT_PATTERN, lower))
    bare_package_choice = is_bare_package_choice(lower)

    if (package_choice or bare_package_choice) and (has_package_payment or has_order_signal or bare_package_choice):
        return {
            "route_type": "package_choice",
            "payment": detect_payment_method(lower),
            "is_bare_package_choice": bare_package_choice,
            "order_intent": detect_order_intent(lower),
        }

    order_intent = detect_order_intent(lower)
    if order_intent:
        return {
            "route_type": "order_step",
            "payment": detect_payment_method(lower),
            "is_bare_package_choice": bare_package_choice,
            "order_intent": order_intent,
        }

    return {
        "route_type": "",
        "payment": "",
        "is_bare_package_choice": bare_package_choice,
        "order_intent": "",
    }


def build_order_reply(order_intent, raw_text, order_form_renderer, order_interest_renderer=None):
    if order_intent == "order_how_to":
        return order_form_renderer(
            "Bisa Kak, cara ordernya mudah ya. Pilih paket 1 box/2 box, isi nama, HP, alamat lengkap, lalu pilih COD atau transfer. CS Syifa bantu cek total, ongkir, dan proses pesanannya."
        )
    if order_intent == "order_interest":
        if order_interest_renderer:
            return order_interest_renderer(raw_text)
        return order_form_renderer("Siap Kak, CS Syifa bantu proses ordernya ya. Boleh lengkapi data berikut.")
    return order_form_renderer("Baik Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi data berikut.")


def deterministic_order_reply(raw_text, order_form_renderer, profile=None, history=None, order_interest_renderer=None):
    order_intent = detect_order_intent(raw_text)
    return build_order_reply(order_intent, raw_text, order_form_renderer, order_interest_renderer)
