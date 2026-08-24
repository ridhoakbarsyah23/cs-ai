"""Short contextual reply helpers for state routing."""

import re

from .patterns import CONSULT_QUESTION_IDS


SHORT_ACK_WORDS = {'ok', 'oke', 'baik', 'siap', 'sip', 'noted'}
SHORT_YES_WORDS = {'ya', 'iya', 'betul', 'benar', 'bener'}
SHORT_CONTINUE_WORDS = {'boleh', 'boleh kak', 'lanjut'}


def last_assistant_text(history):
    for item in reversed(history or []):
        if isinstance(item, dict) and item.get('role') == 'assistant':
            return str(item.get('content') or '').lower()
    return ''


def is_short_ack(raw_text):
    return str(raw_text or '').lower().strip() in SHORT_ACK_WORDS


def is_short_yes(raw_text):
    return str(raw_text or '').lower().strip() in SHORT_YES_WORDS


def is_short_continue(raw_text):
    return str(raw_text or '').lower().strip() in SHORT_CONTINUE_WORDS


def is_order_short_reply(raw_text):
    lower = str(raw_text or '').lower().strip()
    return lower in SHORT_ACK_WORDS | SHORT_YES_WORDS | SHORT_CONTINUE_WORDS


def package_choice_prompt():
    return "Siap Kak. Untuk lanjut, Kakak mau pilih paket 1 box atau 2 box dulu ya?"


def payment_choice_prompt():
    return "Siap Kak. Untuk pembayarannya Kakak mau pilih COD atau transfer ya?"


def consultation_short_reply(lower, state, history):
    last_question_id = str((state or {}).get('last_question_id') or '').lower()
    pending_slot = str((state or {}).get('pending_slot') or '').lower()
    last_ai = last_assistant_text(history)
    is_yes = is_short_yes(lower)
    is_ack = is_short_ack(lower)

    if is_yes and re.search(r'ada\s+(bengkak|kesemutan|kebas|nyeri\s+tajam|gangguan|mengganggu|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+dada)', last_ai):
        return (
            "Baik Kak, berarti ada salah satu tanda yang tadi Syifa tanyakan ya. "
            "Yang paling terasa yang mana dulu Kak: bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu aktivitas?"
        )

    if is_yes and last_question_id == 'ask_risk_factors':
        return (
            "Baik Kak, berarti ada riwayat yang perlu diperhatikan ya. "
            "Yang ada riwayat apa Kak: diabetes, tensi tinggi, jantung, atau sedang minum obat rutin?"
        )

    if is_yes and last_question_id == 'ask_lifestyle':
        return (
            "Baik Kak. Boleh Syifa tahu yang paling berpengaruh apa Kak: pola tidur, stres, rokok, kopi, atau aktivitas berat?"
        )

    if is_yes and last_question_id == 'ask_digestive_detail':
        return (
            "Baik Kak, berarti ada pemicu/keluhan lambung yang terasa ya. "
            "Yang paling sering muncul apa Kak: telat makan, kopi, pedas/asam, perih ulu hati, atau asam naik?"
        )

    if is_yes:
        return (
            "Baik Kak, Syifa catat ya. Biar arahnya lebih pas, bagian mana yang paling terasa dan sudah berapa lama keluhannya?"
        )

    if is_ack:
        if pending_slot in {'pain_detail', 'digestive_detail', 'consultation_followup'} or last_question_id in CONSULT_QUESTION_IDS:
            return "Siap Kak. Boleh dijawab pelan-pelan ya, supaya Syifa bisa arahkan lebih pas sesuai keluhannya."
        return "Siap Kak. Kalau ada detail keluhannya, boleh ceritakan ke Syifa ya."

    return ""
