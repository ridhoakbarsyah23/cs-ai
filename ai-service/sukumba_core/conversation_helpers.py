"""General conversation classifiers and wrap-up replies."""

import html
import re


def compact_user_text(raw_text):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    lower = re.sub(r'\s+', ' ', lower)
    return lower


def is_short_acknowledgement(raw_text):
    lower = compact_user_text(raw_text)
    return lower in {'ok', 'oke', 'baik', 'siap', 'sip', 'iya', 'ya', 'oh', 'ooh', 'noted'}


def is_test_probe(raw_text):
    lower = compact_user_text(raw_text)
    return bool(re.fullmatch(
        r'(test|tes|testing|ping|cek|cek ai|cek bot|cek sistem|tes ai|tes bot|test ai|test bot|uji coba)',
        lower
    ))


def is_greeting_message(raw_text):
    lower = compact_user_text(raw_text)
    if not lower:
        return False
    has_greeting = bool(re.search(
        r'\b(assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|permisi|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi)\b|^(p|min|kak|sis|gan)\Z',
        lower
    ))
    if not has_greeting:
        return False
    greeting_only = bool(re.fullmatch(
        r'(assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|permisi|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi)(\s+(kak|min|admin|cs))?|p|min|kak|sis|gan',
        lower,
    ))
    return greeting_only


def is_followup_reaction(raw_text):
    lower = compact_user_text(raw_text)
    return bool(re.search(r'\b(oiya|oh ya|serius|masa|bener|kok gitu|kenapa|gimana|gmn|gmna|bagaimana|maksudnya|lanjut|terus|solusi|saran)\b|cara\s+mengatasi', lower))


def is_clear_closing(raw_text):
    lower = compact_user_text(raw_text)
    return bool(re.search(
        r'\b('
        r'terima\s*kasih|terimakasih|trimakasih|trima\s*kasih|trims?|trim\s*kasih|'
        r'makasih|makasi|mksh|mks|mksi|makasii+h*|maaci+h*|maacih|thanks?|thank\s*you|thx|tks|'
        r'nuhun|hatur\s*nuhun|suwun|matur\s*suwun|matursuwun|'
        r'sama-?sama|bye|dadah|sampai\s+jumpa'
        r')\b',
        lower,
        re.IGNORECASE,
    ))


def is_conversation_wrap_up(raw_text, history=None, profile=None, is_waiting_for_shipping_location_fn=None):
    lower = compact_user_text(raw_text)
    if is_clear_closing(lower):
        return True
    return bool(
        is_waiting_for_shipping_location_fn
        and is_waiting_for_shipping_location_fn(profile, history)
        and is_short_acknowledgement(lower)
    )


def closing_thank_you_reply(raw_text, profile=None, history=None):
    lower = compact_user_text(raw_text)
    is_bye = bool(re.search(r'\b(bye|dadah|sampai\s+jumpa)\b', lower))

    profile = profile if isinstance(profile, dict) else {}
    active_flow = str(profile.get('active_flow') or '').lower().strip()
    if active_flow in {'', 'conversation', 'triage'}:
        profile_text = ' '.join(
            str(profile.get(key) or '')
            for key in ('active_stage', 'pending_slot', 'last_question_id', 'consultation_topic', 'complaint', 'summary')
        ).lower()
        recent_text = ' '.join(
            str(item.get('content') or '')
            for item in (history or [])[-6:]
            if isinstance(item, dict) and item.get('role') in {'user', 'assistant'}
        ).lower()
        context_text = f'{profile_text} {recent_text}'
        if re.search(r'\b(keluhan|konsultasi|nyeri|sakit|pegal|tensi|gula darah|aturan minum)\b', context_text):
            active_flow = 'consultation'
        elif re.search(r'\b(order|pesan|pesanan|transfer|pembayaran|alamat|pengiriman|resi|kurir)\b', context_text):
            active_flow = 'order'
        elif re.search(r'\b(produk|harga|promo|manfaat|sukumba)\b', context_text):
            active_flow = 'product'

    if active_flow in {'male_health', 'health', 'complaint'}:
        active_flow = 'consultation'
    elif active_flow in {'product_info', 'catalog', 'inquiry'}:
        active_flow = 'product'

    # For consultation flow - emphasize care and offer to help more
    if active_flow == 'consultation':
        if is_bye:
            return "Siap Kak. Semoga kesehatan Kakak selalu terjaga. Jangan ragu untuk chat lagi kalau ada keluhan 💚"
        return "Sama-sama Kak. Semoga penjelasannya membantu. Jangan ragu untuk tanya lagi ya 💚"

    # For order flow - confirm order handling
    elif active_flow in {'order', 'post_order', 'shipping'}:
        if is_bye:
            return "Siap Kak. Pesanan Kakak segera kami proses. Terima kasih sudah berbelanja!"
        return "Siap Kak. Pesanan Kakak segera kami proses. Terima kasih 😊"

    # For product/inquiry flows - offer more help
    elif active_flow in {'product', 'triage'}:
        if is_bye:
            return "Siap Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya 👋"
        return "Sama-sama Kak. Ada lagi yang bisa dibantu? Tinggal chat aja ya 😊"

    # Default/generic response
    if is_bye:
        return "Siap Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya."
    return "Sama-sama Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya."

def conversation_wrap_up_reply(raw_text, profile=None, history=None):
    if is_clear_closing(raw_text):
        return closing_thank_you_reply(raw_text, profile=profile, history=history)
    return "Siap Kak. Kalau nanti mau lanjut, tinggal kabari CS Syifa ya."
