"""General conversation classifiers and wrap-up replies."""

import html
import re

from . import objection_service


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


def decision_delay_objection_reply(raw_text):
    lower = compact_user_text(raw_text)
    return objection_service.decision_delay_objection_reply(lower, raw_text)


def customer_objection_reply(raw_text, history=None, profile=None):
    lower = compact_user_text(raw_text)
    return objection_service.customer_objection_reply(lower, raw_text, history, profile)


THANKS_CLOSING_RE = re.compile(
    r'\b('
    r'terima\s*kasih|terimakasih|trimakasih|trima\s*kasih|trims?|trim\s*kasih|'
    r'makasih|makasi|makasii+h*|maksih|mksh|mks|mksi|maaci+h*|maacih|maaciw|'
    r'thanks?|thank\s*you|thx|tks|tq|tengkyu|tenkyu|thankyou|'
    r'nuhun|hatur\s*nuhun|suwun|matur\s*suwun|matursuwun|'
    r'sama-?sama|bye|dadah|sampai\s+jumpa'
    r')\b',
    re.IGNORECASE,
)

EXPLICIT_CLOSING_RE = re.compile(
    r'\b(cukup\s+dulu|sudah\s+cukup|udah\s+cukup|cukup\s+ya|nanti\s+(saya|aku)?\s*chat\s+lagi|nanti\s+kabari\s+lagi)\b',
    re.IGNORECASE,
)

CLOSING_ACTION_RE = re.compile(
    r'\b('
    r'mau|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co|cod|tf|trf|transfer|'
    r'harga|harganya|ongkir|ongkos\s+kirim|resi|alamat|jalan|jl|jln|kecamatan|kabupaten|kota|provinsi|'
    r'nama|hp|wa|nomor|no\s*hp|berapa|brp|bisa|boleh|gimana|bagaimana|apa|apakah|kapan|cek|tanya'
    r')\b',
    re.IGNORECASE,
)


def is_clear_closing(raw_text):
    lower = compact_user_text(raw_text)
    if not lower:
        return False
    if not (THANKS_CLOSING_RE.search(lower) or EXPLICIT_CLOSING_RE.search(lower)):
        return False
    return not CLOSING_ACTION_RE.search(lower)


def is_conversation_wrap_up(raw_text, history=None, profile=None, is_waiting_for_shipping_location_fn=None):
    lower = compact_user_text(raw_text)
    if is_clear_closing(lower):
        return True
    return bool(
        is_waiting_for_shipping_location_fn
        and is_waiting_for_shipping_location_fn(profile, history)
        and is_short_acknowledgement(lower)
    )


def greeting_contextual_reply(raw_text, profile=None, history=None, default_renderer=None):
    lower = compact_user_text(raw_text)
    profile = profile if isinstance(profile, dict) else {}

    if re.search(r"\b(assalamu?alaikum|assalamualaikum)\b", lower):
        opening = "Waalaikumsalam Kak."
    elif re.search(r"\b(selamat\s+)?pagi\b", lower):
        opening = "Pagi Kak."
    elif re.search(r"\b(selamat\s+)?siang\b", lower):
        opening = "Siang Kak."
    elif re.search(r"\b(selamat\s+)?sore\b", lower):
        opening = "Sore Kak."
    elif re.search(r"\b(selamat\s+)?malam\b", lower):
        opening = "Malam Kak."
    else:
        opening = "Halo Kak."

    active_flow = str(profile.get("active_flow") or profile.get("conversation_mode") or "").lower().strip()
    active_stage = str(profile.get("active_stage") or "").lower().strip()
    pending_slot = str(profile.get("pending_slot") or "").lower().strip()
    last_question_id = str(profile.get("last_question_id") or "").lower().strip()
    profile_text = " ".join(str(profile.get(key) or "") for key in (
        "active_flow", "conversation_mode", "active_stage", "pending_slot",
        "last_question_id", "consultation_topic", "complaint", "complaint_detail", "summary",
    )).lower()
    recent_text = " ".join(
        str(item.get("content") or "")
        for item in (history or [])[-6:]
        if isinstance(item, dict) and item.get("role") in {"user", "assistant"}
    ).lower()
    context_text = f"{profile_text} {recent_text}"

    if active_flow in {"", "conversation", "triage"}:
        if re.search(r"\b(keluhan|konsultasi|nyeri|sakit|pegal|linu|asam lambung|stamina|ereksi|vitalitas)\b", context_text):
            active_flow = "consultation"
        elif re.search(r"\b(order|pesan|pesanan|transfer|pembayaran|alamat|pengiriman|resi|kurir)\b", context_text):
            active_flow = "order"
        elif re.search(r"\b(produk|harga|promo|manfaat|sukumba|komposisi|bpom|halal)\b", context_text):
            active_flow = "product"

    if active_flow in {"male_health", "health", "complaint"}:
        active_flow = "consultation"
    elif active_flow in {"product_info", "catalog", "inquiry"}:
        active_flow = "product"

    if active_flow == "consultation":
        if pending_slot in {"complaint", "pain_detail", "consultation_followup"} or "ask_" in last_question_id:
            return f"{opening} Kita lanjutin konsultasinya ya Kak. Boleh ceritakan jawabannya, nanti Syifa bantu arahkan pelan-pelan."
        return f"{opening} Kita lanjutin obrolannya ya Kak. Ada keluhan atau pertanyaan yang mau dilanjutkan?"

    if active_flow in {"order", "shipping"}:
        if pending_slot == "package_choice" or last_question_id == "ask_package_choice":
            return f"{opening} Untuk lanjut order, Kakak bisa pilih paket 1 box atau 2 box ya."
        if pending_slot in {"payment_method", "order_payment"} or last_question_id == "ask_payment_method":
            return f"{opening} Untuk lanjut order, Kakak bisa pilih pembayaran COD atau transfer ya."
        if pending_slot in {"order_form", "name", "phone", "address", "province", "city", "district", "shipping_location"} or active_stage in {"awaiting_order_form", "awaiting_location"}:
            return f"{opening} Siap Kak, kalau mau lanjut order boleh kirim data yang kurang ya. Syifa bantu cek pelan-pelan."
        return f"{opening} Siap Kak, kita lanjutin pesanan tadi ya. Ada yang mau dicek atau dibantu?"

    if active_flow == "post_order":
        return f"{opening} Siap Kak, pesanan Kakak sedang kami bantu proses. Kalau ada pertanyaan soal pembayaran atau pengiriman, boleh langsung tulis di sini."

    if active_flow == "product":
        return f"{opening} Kita lanjutin info Sukumba tadi ya. Kakak mau tanya manfaat, harga, aturan minum, atau cara order?"

    if default_renderer:
        return default_renderer(raw_text)
    return f"{opening} Salam kenal, dengan Syifa dari CS Sukumba ya. Mau tanya info produk atau konsultasi keluhan dulu?"


def closing_thank_you_reply(raw_text, profile=None, history=None):
    lower = compact_user_text(raw_text)
    is_bye = bool(re.search(r'\b(bye|dadah|sampai\s+jumpa)\b', lower))
    has_salam = bool(re.search(r'\b(assalamu?alaikum|assalamualaikum)\b', lower))

    profile = profile if isinstance(profile, dict) else {}
    active_flow = str(profile.get('active_flow') or '').lower().strip()
    pending_slot = str(profile.get('pending_slot') or '').lower().strip()
    active_stage = str(profile.get('active_stage') or '').lower().strip()
    last_question_id = str(profile.get('last_question_id') or '').lower().strip()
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
    order_complete_context = bool(re.search(
        r'pesanan\s+berhasil\s+diterima|pesanan.{0,40}(sedang|sudah)\s+(kami\s+)?proses|terima\s+kasih\s+telah\s+memesan|order\s+id\s*:\s*#?\d+|data\s+pesanan.{0,60}sudah\s+cs\s+syifa\s+terima',
        context_text,
    ))
    order_completed_profile = (
        active_flow == 'post_order'
        or active_stage in {'completed', 'complete', 'order_completed', 'post_order_complete'}
        or last_question_id == 'post_order_complete'
    )
    order_pending_context = bool(
        pending_slot in {
            'package_choice', 'order_form', 'payment_method', 'order_payment', 'order_confirmation',
            'order_name', 'order_phone', 'order_address', 'name', 'phone', 'address', 'province',
            'city', 'district', 'payment', 'shipping_location',
        }
        or last_question_id in {
            'ask_package_choice', 'ask_order_form', 'ask_payment_method', 'ask_order_name',
            'ask_order_phone', 'ask_order_address', 'ask_shipping_location',
        }
        or active_stage in {'package_choice', 'awaiting_order_form', 'payment_method', 'awaiting_location'}
        or re.search(r'pilih\s+paket|1\s*box.{0,30}2\s*box|boleh\s+lengkapi\s+data|nama\s*:\s*|alamat\s+lengkap|pembayaran\s*:\s*cod/trf|cod\s+atau\s+transfer', context_text)
    )
    if active_flow in {'', 'conversation', 'triage'}:
        generic_greeting_context = bool(re.search(
            r'\b(mau\s+tanya\s+info\s+produk\s+atau\s+konsultasi\s+keluhan\s+dulu|choose_product_or_consult|conversation_choice|awaiting_choice)\b',
            context_text,
        ))
        if (
            not generic_greeting_context
            and re.search(r'\b(keluhan|konsultasi|nyeri|sakit|pegal|tensi|gula darah|aturan minum)\b', context_text)
        ):
            active_flow = 'consultation'
        elif order_complete_context:
            active_flow = 'post_order'
        elif re.search(r'\b(order|pesan|pesanan|transfer|pembayaran|alamat|pengiriman|resi|kurir)\b', context_text):
            active_flow = 'order'
        elif re.search(r'\b(produk|harga|promo|manfaat|sukumba)\b', context_text):
            active_flow = 'product'

    if active_flow in {'male_health', 'health', 'complaint'}:
        active_flow = 'consultation'
    elif active_flow in {'product_info', 'catalog', 'inquiry'}:
        active_flow = 'product'

    salam_prefix = "Waalaikumsalam Kak. " if has_salam else ""

    # For consultation flow - emphasize care and offer to help more
    if active_flow == 'consultation':
        if is_bye:
            return salam_prefix + "Siap Kak. Semoga kesehatan Kakak selalu terjaga. Jangan ragu untuk chat lagi kalau ada keluhan 💚"
        return salam_prefix + "Sama-sama Kak. Semoga penjelasannya membantu. Jangan ragu untuk tanya lagi ya 💚"

    # For order flow - do not imply processing while data/package is still pending.
    elif active_flow in {'order', 'post_order', 'shipping'}:
        if order_completed_profile or order_complete_context:
            if is_bye:
                return salam_prefix + "Siap Kak. Pesanan Kakak Syifa teruskan untuk diproses ya. Terima kasih sudah berbelanja."
            return salam_prefix + "Siap Kak. Pesanan Kakak Syifa teruskan untuk diproses ya. Terima kasih."
        if pending_slot == 'package_choice' or last_question_id == 'ask_package_choice':
            return salam_prefix + "Sama-sama Kak. Kalau mau lanjut order, Kakak tinggal pilih paket 1 box atau 2 box ya."
        if pending_slot in {'payment_method', 'order_payment'} or last_question_id == 'ask_payment_method':
            return salam_prefix + "Sama-sama Kak. Kalau mau lanjut order, Kakak tinggal pilih pembayaran COD atau transfer ya."
        return salam_prefix + "Sama-sama Kak. Kalau mau lanjut order, tinggal kirim data yang diminta ya. Syifa bantu cek pelan-pelan."

    # For product/inquiry flows - offer more help
    elif active_flow in {'product', 'triage'}:
        if is_bye:
            return salam_prefix + "Siap Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya 👋"
        return salam_prefix + "Sama-sama Kak. Ada lagi yang bisa dibantu? Tinggal chat aja ya 😊"

    # Default/generic response
    if is_bye:
        return salam_prefix + "Siap Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya."
    return salam_prefix + "Sama-sama Kak. Kalau nanti butuh bantuan lagi, tinggal chat CS Syifa ya."

def conversation_wrap_up_reply(raw_text, profile=None, history=None):
    if is_clear_closing(raw_text):
        return closing_thank_you_reply(raw_text, profile=profile, history=history)
    return "Siap Kak. Kalau nanti mau lanjut, tinggal kabari CS Syifa ya."
