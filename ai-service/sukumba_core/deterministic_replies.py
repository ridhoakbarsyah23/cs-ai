"""Deterministic fallback replies that do not require the LLM."""

import html
import re

from .product_helpers import (
    age_eligibility_reply,
    health_safety_reply,
    is_age_eligibility_question,
    is_health_safety_question,
    is_specific_box_price_question,
)
from dataclasses import dataclass
from typing import Callable


@dataclass(frozen=True)
class ProductReplyDeps:
    is_product_packaging_question: Callable
    is_dosage_question: Callable
    is_consumption_question: Callable
    template_estimasi_pengiriman: Callable
    template_isi_box: Callable
    template_aturan_minum: Callable
    template_cara_konsumsi: Callable
    template_promo_sukumba: Callable
    template_kurir_ongkir: Callable
    template_ongkir_info: Callable
    template_kurir_info: Callable
    template_halal_info: Callable


@dataclass(frozen=True)
class SafeReplyDeps:
    deterministic_male_consult_reply: Callable
    deterministic_product_reply: Callable
    deterministic_order_reply: Callable
    is_test_probe: Callable
    is_short_acknowledgement: Callable
    is_followup_reaction: Callable
    extract_blood_pressure: Callable
    format_blood_pressure_reply: Callable



def _line_for_quantity(price_text, quantity):
    wanted = str(quantity or '').strip()
    for line in str(price_text or '').splitlines():
        lower = line.lower()
        if wanted == '2' and re.search(r'\b(2|dua)\s*(box|bok|paket)\b|\bpaket\s*(2|dua)\b', lower):
            return line.strip('- ').strip()
        if wanted == '1' and re.search(r'\b(1|satu)\s*(box|bok|paket)\b|\bpaket\s*(1|satu)\b', lower):
            return line.strip('- ').strip()
    return ''


def _specific_price_reply(price_text, quantity):
    line = _line_for_quantity(price_text, quantity)
    if not line:
        return str(price_text or '').strip()
    if ':' in line:
        name, price = [part.strip() for part in line.split(':', 1)]
    else:
        name, price = f'{quantity} box SUKUMBA', line
    if quantity == '2':
        return f"Harga {name} {price} ya Kak. Kalau mau, CS Syifa bisa bantu cek ongkir sesuai kecamatan, kabupaten/kota, dan provinsi Kakak."
    return f"Harga {name} {price} ya Kak. Kalau Kakak mau lebih hemat, boleh cek juga paket lain yang tersedia."


def deterministic_safe_reply(raw_text, intent='conversation', profile=None, history=None, deps=None):
    if deps is None:
        raise ValueError("SafeReplyDeps is required")

    lower = html.unescape(str(raw_text or '')).lower().strip()
    profile = profile if isinstance(profile, dict) else {}
    history = history or []
    recent_text = ' '.join(
        str(item.get('content', ''))
        for item in history[-8:]
        if isinstance(item, dict)
    ).lower()
    consultation_context = bool(
        profile.get('active_flow') == 'consultation'
        or profile.get('conversation_mode') == 'consultation'
        or re.search(r'\b(pegal|linu|nyeri|sakit|kram|kesemutan|kaki|lutut|betis|paha|pinggang|punggung)\b', recent_text)
    )
    contextual_health_answer = bool(re.search(
        r'\b(saat|pas|ketika|kalau|kalo|setelah|sesudah|habis|abis|naik\s*turun|tangga|jalan|berdiri|aktivitas|aktifitas|digerak|bergerak|gerak|\d{1,2}\s*(hari|minggu|bulan|tahun|thn|th)|satu\s+bulan|dua\s+minggu)\b',
        lower,
    ))
    if intent == 'male_health' or (intent not in {'product_info', 'order'} and consultation_context and contextual_health_answer):
        consult_reply = deps.deterministic_male_consult_reply(raw_text, history, profile)
        if consult_reply:
            return consult_reply
    if intent == 'product_info':
        return deps.deterministic_product_reply(raw_text, profile, history)

    if deps.is_test_probe(lower):
        return "Siap Kak, AI CS Sukumba aktif. Mau cek info produk atau konsultasi dulu?"
    if deps.is_short_acknowledgement(lower):
        return "Siap Kak. Mau lanjut info produk Sukumba atau konsultasi dulu?"
    if deps.is_followup_reaction(lower):
        return "Iya Kak. Mau saya jelaskan bagian mana, atau Kakak mau konsultasi dulu?"

    bp = deps.extract_blood_pressure(lower)
    if bp:
        return deps.format_blood_pressure_reply(bp)
    if re.search(r'\b(mual|pusing|sakit\s+kepala)\b', lower):
        return "Saya pahami Kak. Untuk mual dan pusing, coba cek tensi, cukup minum, makan teratur, dan istirahat dulu; kalau berat atau berulang, lebih aman periksa ke tenaga medis."
    if re.search(r'\b(begadang|kurang\s+tidur|susah\s+tidur)\b', lower):
        return "Begadang bisa bikin badan drop, pusing, dan tidak enak badan, Kak. Fokus dulu istirahat dan makan teratur, nanti kita lihat keluhan yang paling mengganggu."
    if intent == 'product_info':
        return "Sukumba berupa susu kuda Sumbawa/herbal, Kak. Aturan minumnya 2x sehari sesudah makan."
    if intent == 'order':
        return deps.deterministic_order_reply(raw_text, profile, history)
    if re.search(r'\b(setelah|sesudah|habis|abis)\s+(aktivitas|aktifitas|kerja|jalan|berdiri|banyak\s+gerak)|\bhabis\s+banyak\s+(gerak|jalan|berdiri|kerja)\b', lower):
        return (
            "Oh begitu Kak, jadi biasanya terasa setelah banyak aktivitas ya.\n\n"
            "Boleh tahu yang terasa bagian mana Kak? Lebih ke pegal, nyeri, kaku, atau linu? Dan sudah berapa lama keluhannya terasa?\n\n"
            "Biar CS Syifa bantu arahkan pelan-pelan sesuai kondisi Kakak."
        )
    return "Siap Kak. Bisa ceritakan sedikit lagi keluhannya atau tujuan konsultasinya, biar saya arahkan pelan-pelan."


def deterministic_order_reply(
    raw_text,
    order_form_renderer,
    profile=None,
    history=None,
    order_interest_renderer=None,
):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    if re.search(r'\bcara\s+(beli|pesan|pesen|order|pemesanan)\b|\b(beli|pesan|pesen|order|pemesanan)\s+(gimana|bagaimana|gmn|gmna|caranya)\b', lower):
        return order_form_renderer(
            "Bisa Kak, cara ordernya mudah ya. Pilih paket 1 box/2 box, isi nama, HP, alamat lengkap, lalu pilih COD atau transfer. CS Syifa bantu cek total, ongkir, dan proses pesanannya."
        )
    if re.search(r'\b(mau|mo|ingin|pengen|jadi|lanjut|gas|langsung)\s+(pesan|pesen|order|beli)\b|\b(order|pesan|pesen|beli)\s+sekarang\b', lower):
        if order_interest_renderer:
            return order_interest_renderer(raw_text)
        return order_form_renderer("Siap Kak, CS Syifa bantu proses ordernya ya. Boleh lengkapi data berikut.")
    return order_form_renderer("Baik Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi data berikut.")


def deterministic_product_reply(raw_text, deps, profile=None, history=None):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    if is_specific_box_price_question(lower):
        quantity = '2' if re.search(r'\b(2|dua)\s*(box|bok|paket)\b', lower) else '1'
        return _specific_price_reply(deps.template_promo_sukumba(), quantity)
    if re.search(r'\b(ongkir(?:nya)?|ongkos\s+kirim|biaya\s+kirim)\b', lower):
        return deps.template_ongkir_info()
    if re.search(r'\b(kurir(?:nya)?|ekspedisi(?:nya)?|jasa\s+(?:kirim|pengiriman)|pengiriman\s+(?:apa|pakai\s+apa)|jne|jnt|j&t|sicepat|anteraja)\b', lower):
        return deps.template_kurir_info()
    if re.search(r'\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b', lower):
        return deps.template_halal_info()
    if re.search(r'\b(berapa\s+lama|estimasi|kapan.{0,30}sampai|sampai\s+berapa\s+hari|lama\s+pengiriman|pengiriman\s+berapa\s+hari|dikirim|sampainya)\b', lower) and re.search(r'\b(kirim|pengiriman|sampai|paket|barang|pesanan|dikirim)\b', lower):
        return deps.template_estimasi_pengiriman()
    if is_age_eligibility_question(lower):
        return age_eligibility_reply(raw_text)
    if is_health_safety_question(lower):
        return health_safety_reply(raw_text)
    if deps.is_product_packaging_question(lower):
        return deps.template_isi_box()
    if deps.is_dosage_question(lower):
        return deps.template_aturan_minum()
    if deps.is_consumption_question(lower):
        return deps.template_cara_konsumsi()
    if re.search(r'\b(harga|harganya|berapa|promo|ongkir|cod|paket)\b', lower):
        return deps.template_promo_sukumba()
    if re.search(r'\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b', lower):
        return "Manfaat Sukumba (SUKUMBA) dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu."
    if re.search(r'\b(bentuk|berupa|pil|kapsul|cair|susu)\b', lower):
        return "Sukumba bentuknya susu bubuk, Kak, bukan pil atau kapsul. Diseduh pakai air hangat lalu diminum sesudah makan."
    return (
        "Sukumba ini susu kuda Sumbawa herbal, Kak. "
        "Manfaatnya dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu. "
        "Kakak mau tanya harga atau cara minumnya dulu?"
    )
