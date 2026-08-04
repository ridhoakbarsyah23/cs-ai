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


def closing_thank_you_reply(raw_text):
    lower = compact_user_text(raw_text)
    if re.search(r'\b(bye|dadah|sampai\s+jumpa)\b', lower):
        return "Siap Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya."
    return "Sama-sama Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya."

def conversation_wrap_up_reply(raw_text):
    if is_clear_closing(raw_text):
        return closing_thank_you_reply(raw_text)
    return "Siap Kak. Kalau nanti mau lanjut, tinggal kabari CS Syifa ya."
