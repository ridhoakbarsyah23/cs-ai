"""Fast deterministic template routing for CS Syifa replies."""

import html
import re
from dataclasses import dataclass
from typing import Callable

from . import consultation_replies
from .product_helpers import age_eligibility_reply, health_safety_reply, is_age_eligibility_question, is_health_safety_question, is_specific_box_price_question, is_testimonial_request


def _pain_product_recommendation(focus=''):
    focus_text = f" di {focus}" if focus and focus not in {'badan'} else ''
    followup = (
        "Keluhannya sudah terasa berapa lama, Kak?"
        if focus_text
        else "Pegalnya paling terasa di bagian mana Kak, pinggang, kaki, pundak, atau seluruh badan?"
    )
    return (
        f"Bisa Kak, kalau keluhannya pegal/linu ringan sampai sedang{focus_text}, Sukumba bisa dibantu sebagai support "
        "untuk stamina, daya tahan tubuh, dan membantu badan terasa lebih enak saat aktivitas. "
        f"{followup}"
    )


def _benefit_reply():
    return (
        "Manfaat Sukumba ya Kak: SUKUMBA dapat menjadi ikhtiar untuk membantu mendukung kenyamanan sendi dan otot, menunjang fleksibilitas gerak, membantu badan terasa lebih nyaman saat pegal linu atau pegal/linu, serta mendukung stamina tubuh. Aturan minumnya 2x sehari sesudah makan."
    )


def _composition_reply():
    return (
        "Komposisi Sukumba ya Kak:\n"
        "1. Susu Kuda Sumbawa\n"
        "2. Krimer Nabati\n"
        "3. Padatan Susu\n"
        "4. Ekstrak Jahe\n"
        "5. Ekstrak Sereh\n"
        "6. Ekstrak Kayu Manis\n"
        "7. Ekstrak Kunyit"
    )


def _side_effect_reply():
    return 'Sukumba sudah BPOM ya Kak. Umumnya bisa dikonsumsi sesuai aturan minum, tapi kalau Kakak punya diabetes, alergi susu, penyakit tertentu, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis dan atur porsinya.'


def _is_side_effect_question(text):
    return bool(re.search(r'\b(efek\s+samping(nya)?|ada\s+efek|bahaya|reaksi\s+(setelah|habis)\s+(minum|konsumsi)|alergi)\b', text))


def _benefit_composition_reply():
    return (
        f"{_benefit_reply()}\n\n"
        f"Untuk komposisinya: {_composition_reply()}\n\n"
        "Kalau Kakak mau, saya bisa lanjut bantu rekomendasikan paket yang paling pas."
    )


def _clean_answer(text):
    return re.sub(r'\n{3,}', '\n\n', str(text or '').strip())


def _combined_topic_reply(parts):
    cleaned = []
    seen = set()
    for key, text in parts:
        if key in seen:
            continue
        seen.add(key)
        if text:
            cleaned.append(_clean_answer(text))
    if not cleaned:
        return ''
    return "\n\n".join(cleaned)


def _detailed_pain_reply(lower, location):
    mentions_joint = bool(re.search(r'\bsendi|lutut\b', lower))
    mentions_muscle = bool(re.search(r'\botot|betis|paha\b', lower))
    has_swelling = bool(re.search(r'\bbengkak|membengkak|benjol\b', lower))
    has_tingling = bool(re.search(r'\bkesemutan|kebas|baal|mati\s+rasa\b', lower))
    has_detail_phrase = bool(re.search(r'\b(bagian\s+paling\s+terasa|lebih\s+terasa|terasa\s+di)\b', lower))
    if not (has_swelling or has_tingling or has_detail_phrase):
        return ''

    focus = 'sendi' if mentions_joint else ('otot' if mentions_muscle else (location or 'badan'))
    details = []
    if has_swelling:
        details.append('bengkak')
    if has_tingling:
        details.append('kesemutan/kebas')
    detail_text = f" dan ada {' serta '.join(details)}" if details else ''
    monitor = (
        "Keluhan seperti ini tetap perlu dipantau. "
        "Kalau bengkak makin besar, nyeri berat, bagian tubuh terasa lemah/kebas, atau sulit berjalan, sebaiknya periksa ke tenaga medis. "
        if details else
        "Kalau tidak ada bengkak besar, nyeri berat, kebas yang makin sering, atau sulit berjalan, arahnya masih bisa dibantu dari support badan dan aktivitas harian. "
    )
    return (
        f"Baik Kak, berarti pegal/linunya lebih terasa di {focus}{detail_text} ya. "
        f"{monitor}"
        f"{_pain_product_recommendation(focus)}"
    )


@dataclass(frozen=True)
class SyifaRouterDeps:
    is_identity_question: Callable
    is_name_question: Callable
    is_clear_closing: Callable
    build_conversation_state: Callable
    is_package_choice_request: Callable
    is_package_recommendation_request: Callable
    is_payment_method_question: Callable
    payment_method_reply: Callable
    is_product_context_active: Callable
    package_choice_reply: Callable
    package_recommendation_reply: Callable
    order_prefill_for_choice: Callable
    is_product_packaging_question: Callable
    is_dosage_question: Callable
    is_consumption_question: Callable
    is_greeting_message: Callable
    deterministic_order_reply: Callable
    product_context_updates: Callable
    template_order_form: Callable
    template_order_success: Callable
    template_transfer_info: Callable
    template_cod_1_box: Callable
    template_isi_box: Callable
    template_estimasi_pengiriman: Callable
    template_kurir_ongkir: Callable
    template_ongkir_info: Callable
    template_kurir_info: Callable
    template_promo_sukumba: Callable
    template_aturan_minum: Callable
    template_cara_konsumsi: Callable
    template_ask_ever_consumed: Callable
    template_diabetes_warning: Callable
    template_health_risk_warning: Callable
    template_bpom_safe: Callable
    template_halal_info: Callable
    template_komposisi: Callable
    template_testimoni_offer: Callable
    template_known_general_complaint: Callable
    template_ask_complaint_male_vitality: Callable
    template_greeting_syifa: Callable


def route_syifa_template(raw_text, history=None, profile=None, deps=None):
    """Route high-confidence product/order/triage messages to fixed templates."""
    if deps is None:
        raise ValueError("SyifaRouterDeps is required")

    lower = html.unescape(str(raw_text or '')).lower().strip()
    if not lower:
        return None

    if deps.is_identity_question(lower) or deps.is_name_question(lower) or deps.is_clear_closing(lower):
        return None

    state = deps.build_conversation_state(profile, history or [])

    wants_benefit = bool(re.search(r'\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b', lower))
    wants_composition = bool(re.search(r'\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b', lower))
    wants_price = bool(re.search(r'\b(harga|promo|berapa\s+harg|paket|diskon|price)\b', lower))
    wants_halal = bool(re.search(r'\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b', lower))
    wants_side_effect = _is_side_effect_question(lower)
    wants_age_eligibility = is_age_eligibility_question(lower)
    wants_health_safety = is_health_safety_question(lower) and not wants_age_eligibility and not wants_side_effect
    wants_bpom = bool(re.search(r'\b(bpom|aman|legal|izin|terdaftar)\b', lower)) and not wants_side_effect and not wants_health_safety
    wants_dosage = deps.is_dosage_question(lower)
    wants_consumption = deps.is_consumption_question(lower) and not wants_dosage
    wants_shipping_cost = bool(re.search(r'(ongkir(?:nya)?|ongkos +kirim|biaya +kirim)', lower))
    wants_courier = bool(re.search(r'\b(kurir(?:nya)?|ekspedisi(?:nya)?|jasa\s+(?:kirim|pengiriman)|pengiriman\s+(?:apa|pakai\s+apa)|jne|jnt|j&t|sicepat|anteraja)\b', lower))
    wants_shipping_estimate = bool(
        re.search(r'\b(berapa\s+lama|estimasi|kapan.{0,30}sampai|sampai\s+berapa\s+hari|lama\s+pengiriman|pengiriman\s+berapa\s+hari|dikirim|sampainya)\b', lower)
        and re.search(r'\b(kirim|pengiriman|sampai|paket|barang|pesanan|dikirim)\b', lower)
    )
    wants_testimony = is_testimonial_request(lower)

    if deps.is_payment_method_question(lower):
        return (
            deps.payment_method_reply(raw_text),
            'payment_info',
            'syifa_payment_method_template',
            {
                'active_flow': 'order',
                'active_stage': 'payment_info',
                'last_offer_type': 'payment_info',
                'state_confidence': 'high',
            }
        )

    if is_specific_box_price_question(lower):
        if re.search(r'\b(2|dua)\s*(box|bok|paket)\b', lower):
            return (
                deps.template_promo_sukumba() + '\n\nKalau mau, CS Syifa bisa bantu cek ongkir sesuai kecamatan, kabupaten/kota, dan provinsi Kakak.',
                'product_info',
                'syifa_price_2_box_template',
                deps.product_context_updates('high')
            )
        return (
            deps.template_promo_sukumba(),
            'product_info',
            'syifa_price_1_box_template',
            deps.product_context_updates('high')
        )

    topic_count = sum(bool(x) for x in [
        wants_health_safety, wants_age_eligibility, wants_side_effect, wants_benefit, wants_composition, wants_price, wants_halal, wants_bpom,
        wants_dosage, wants_consumption, wants_shipping_cost, wants_courier,
        wants_shipping_estimate, wants_testimony,
    ])
    if topic_count >= 2:
        parts = []
        if wants_health_safety:
            parts.append(('health_safety', health_safety_reply(raw_text)))
        if wants_age_eligibility:
            parts.append(('age_eligibility', age_eligibility_reply(raw_text)))
        if wants_side_effect:
            parts.append(('side_effect', _side_effect_reply()))
        if wants_benefit:
            parts.append(('benefit', _benefit_reply()))
        if wants_composition:
            parts.append(('composition', deps.template_komposisi()))
        if wants_halal:
            parts.append(('halal', deps.template_halal_info()))
        if wants_bpom:
            parts.append(('bpom', deps.template_bpom_safe()))
        if wants_price:
            parts.append(('price', deps.template_promo_sukumba()))
        if wants_dosage:
            parts.append(('dosage', deps.template_aturan_minum()))
        if wants_consumption:
            parts.append(('consumption', deps.template_cara_konsumsi()))
        if wants_shipping_cost:
            parts.append(('shipping_cost', deps.template_ongkir_info()))
        if wants_courier:
            parts.append(('courier', deps.template_kurir_info()))
        if wants_shipping_estimate:
            parts.append(('shipping_estimate', deps.template_estimasi_pengiriman()))
        if wants_testimony:
            parts.append(('testimony', deps.template_testimoni_offer()))
        return (
            _combined_topic_reply(parts),
            'product_safety' if wants_health_safety else 'product_info',
            'syifa_multi_topic_template',
            deps.product_context_updates('high')
        )

    if wants_health_safety:
        return (
            health_safety_reply(raw_text),
            'product_safety',
            'syifa_health_safety_template',
            deps.product_context_updates('high')
        )

    if wants_age_eligibility:
        return (
            age_eligibility_reply(raw_text),
            'product_safety',
            'syifa_age_eligibility_template',
            deps.product_context_updates('high')
        )

    if wants_side_effect:
        return (
            _side_effect_reply(),
            'product_safety',
            'syifa_side_effect_template',
            deps.product_context_updates('high')
        )

    if wants_benefit:
        return (
            _benefit_reply(),
            'product_info',
            'syifa_benefit_template',
            deps.product_context_updates('high')
        )
    if wants_composition:
        return (
            deps.template_komposisi(),
            'product_info',
            'syifa_composition_template',
            deps.product_context_updates('high')
        )

    if re.search(r'(harga|harganya|berapa|promo).*?(1 *box|satu *box)|(1 *box|satu *box).*?(harga|harganya|berapa)', lower):
        return (
            deps.template_promo_sukumba(),
            'product_info',
            'syifa_price_1_box_template',
            deps.product_context_updates('high')
        )

    if re.search(r'(harga|harganya|berapa|promo).*?(2 *box|dua *box)|(2 *box|dua *box).*?(harga|harganya|berapa)', lower):
        return (
            deps.template_promo_sukumba() + '\n\nKalau mau, CS Syifa bisa bantu cek ongkir sesuai kecamatan, kabupaten/kota, dan provinsi Kakak.',
            'product_info',
            'syifa_price_2_box_template',
            deps.product_context_updates('high')
        )

    if any(phrase in lower for phrase in ['sukumba itu apa', 'apa itu sukumba', 'sukumba apa', 'produk apa', 'sukumba produk apa']):
        return (
            'Sukumba itu susu kuda Sumbawa herbal, Kak. Manfaatnya dapat menjadi ikhtiar untuk membantu mendukung kenyamanan sendi dan otot, menunjang fleksibilitas gerak, membantu badan terasa lebih nyaman saat pegal linu atau pegal/linu, serta mendukung stamina tubuh. Diminum 2x sehari sesudah makan; Kakak mau tahu cara minum atau harga promonya?',
            'product_info',
            'syifa_product_definition_template',
            deps.product_context_updates('high')
        )

    has_package_payment = re.search(r'\b(cod|tf|transfer|bayar\s+di\s+tempat)\b', lower)
    has_order_signal = re.search(r'\b(order|pesan|pesen|beli|ambil|mau|pilih|checkout|co)\b', lower)
    is_bare_package_choice = re.fullmatch(r'(?:yang\s+)?(?:1|satu|2|dua)\s*(?:box|bok|paket)?(?:\s*(?:aja|saja))?', lower)
    if deps.is_package_choice_request(lower) and (has_package_payment or has_order_signal or is_bare_package_choice):
        payment = 'COD' if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', lower) else ('TRF' if re.search(r'\b(tf|transfer)\b', lower) else '')
        return (
            deps.package_choice_reply(raw_text),
            'order',
            'syifa_package_choice_template',
            {
                'start_order': True,
                'order_prefill': deps.order_prefill_for_choice(raw_text, payment),
                'active_flow': 'order',
                'active_stage': 'awaiting_order_form',
                'last_question_id': 'ask_order_form',
                'pending_slot': 'order_form',
                'last_offer_type': 'order_form',
                'state_confidence': 'high',
            }
        )

    if deps.is_product_packaging_question(lower):
        return (
            deps.template_isi_box(),
            'product_info',
            'syifa_packaging_template',
            deps.product_context_updates('high')
        )

    if re.search(r'(ongkir(?:nya)?|ongkos +kirim|biaya +kirim)', lower):
        return (
            deps.template_ongkir_info(),
            'shipping_quote',
            'syifa_shipping_cost_template',
            {
                'active_flow': 'shipping',
                'active_stage': 'awaiting_location',
                'last_question_id': 'ask_shipping_location',
                'pending_slot': 'shipping_location',
                'last_offer_type': 'shipping_quote',
                'state_confidence': 'high',
            }
        )

    if re.search(r'\b(kurir(?:nya)?|ekspedisi(?:nya)?|jasa\s+(?:kirim|pengiriman)|pengiriman\s+(?:apa|pakai\s+apa)|jne|jnt|j&t|sicepat|anteraja)\b', lower):
        return (
            deps.template_kurir_info(),
            'product_info',
            'syifa_courier_template',
            deps.product_context_updates('high')
        )

    if re.search(r'\b(berapa\s+lama|estimasi|kapan.{0,30}sampai|sampai\s+berapa\s+hari|lama\s+pengiriman|pengiriman\s+berapa\s+hari|dikirim|sampainya)\b', lower) and re.search(r'\b(kirim|pengiriman|sampai|paket|barang|pesanan|dikirim)\b', lower):
        return (
            deps.template_estimasi_pengiriman(),
            'product_info',
            'syifa_shipping_estimate_template',
            deps.product_context_updates('high')
        )

    if re.search(r'\b(order|pesan|pesen|beli|mau\s+ambil|ambil\s+\d+|checkout|co)\b', lower):
        return (
            deps.deterministic_order_reply(raw_text, profile, history),
            'order',
            'syifa_order_step_template',
            {
                'start_order': True,
                'active_flow': 'order',
                'active_stage': 'package_choice',
                'last_question_id': 'ask_package_choice',
                'pending_slot': 'package_choice',
                'last_offer_type': 'order',
                'state_confidence': 'high',
            }
        )

    if re.search(r'\b(harga|promo|berapa\s+harg|paket|diskon|price)\b', lower):
        return (
            deps.template_promo_sukumba(),
            'product_info',
            'syifa_promo_template',
            deps.product_context_updates('high')
        )

    if deps.is_dosage_question(lower):
        return (
            deps.template_aturan_minum(),
            'product_info',
            'syifa_dosage_template',
            deps.product_context_updates('high')
        )

    if deps.is_consumption_question(lower):
        return (
            deps.template_cara_konsumsi(),
            'product_info',
            'syifa_consumption_template',
            deps.product_context_updates('high')
        )

    if re.search(r'\b(pernah\s+konsumsi|sudah\s+pernah|pernah\s+minum)\b', lower):
        return (
            deps.template_ask_ever_consumed(),
            'product_info',
            'syifa_ever_consumed_template',
            deps.product_context_updates('medium')
        )

    if (
        state.get('active_flow') == 'consultation'
        and state.get('pending_slot') in {'risk_factors', 'lifestyle', 'age_duration'}
        and re.search(r'\b(diabetes|gula\s+darah|kencing\s+manis|tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|begadang|tidur|rokok|merokok|stres|stress)\b', lower)
        and not re.search(r'\b(aman|minum|produk|sukumba|bpom|komposisi|aturan|cara\s+konsumsi)\b', lower)
    ):
        return None

    if re.search(r'\b(diabetes|gula|gula\s+darah|kencing\s+manis)\b', lower):
        return (
            deps.template_diabetes_warning(),
            'product_safety',
            'syifa_diabetes_warning_template',
            deps.product_context_updates('high')
        )

    if (
        re.search(r'\b(tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|obat\s+dokter|minum\s+obat)\b', lower)
        and re.search(r'\b(aman|minum|konsumsi|produk|sukumba|bpom|boleh)\b', lower)
    ):
        return (
            deps.template_health_risk_warning(),
            'product_safety',
            'syifa_health_risk_warning_template',
            deps.product_context_updates('high')
        )

    if re.search(r'\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b', lower):
        return (
            deps.template_halal_info(),
            'product_safety',
            'syifa_halal_template',
            deps.product_context_updates('high')
        )

    if _is_side_effect_question(lower):
        return (
            _side_effect_reply(),
            'product_safety',
            'syifa_side_effect_template',
            deps.product_context_updates('high')
        )

    if re.search(r'\b(bpom|aman|legal|izin|terdaftar)\b', lower):
        return (
            deps.template_bpom_safe(),
            'product_safety',
            'syifa_bpom_template',
            deps.product_context_updates('high')
        )

    if re.search(r'\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b', lower):
        return (
            deps.template_komposisi(),
            'product_info',
            'syifa_composition_template',
            deps.product_context_updates('high')
        )

    if is_testimonial_request(lower):
        return (
            deps.template_testimoni_offer(),
            'product_info',
            'syifa_testimony_template',
            deps.product_context_updates('high')
        )

    negated_male_vitality = bool(re.search(
        r'\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+(?:ke\s+)?(?:arah\s+)?(?:masalah\s+)?(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b|'
        r'\b(?:sendi|otot|pegal|pegel|linu|nyeri|sakit|lutut|kaki|pinggang|punggung|bahu)\b.{0,60}\b(?:bukan|tidak|tdk|gak|ga|nggak|ngga|enggak|engga)\s+(?:vitalitas|stamina\s+(?:pria|hubungan|ranjang)|ereksi|gairah|libido|cepat\s+keluar|ejakulasi)\b',
        lower,
    ))
    explicit_nerve_pain = bool(re.search(
        r'\bsaraf\s+(?:ke)?jepit\b|\bsaraf\s+terjepit\b',
        lower,
    ))

    if (
        re.search(
        r'\b(cepat\s+keluar|cepet\s+keluar|ejakulasi|ereksi|kurang\s+keras|gak\s+keras|ga\s+keras|tidak\s+keras|'
        r'burung|mr\s*p|alat\s+vital|loyo|letoy|stamina\s+(pria|hubungan|ranjang)|'
        r'kurang\s+bergairah|gairah|libido|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng)\b',
        lower
        )
        and not negated_male_vitality
        and not explicit_nerve_pain
        and not re.search(r'\b\d{1,2}\s*(tahun|th|thn|hari|minggu|bulan)?\b', lower)
    ):
        return (
            consultation_replies.male_vitality_opening_reply(raw_text),
            'male_health',
            'syifa_vitality_age_duration_template',
            {
                'active_flow': 'consultation',
                'active_stage': 'age_duration',
                'last_question_id': 'ask_age_duration',
                'pending_slot': 'age_duration',
                'last_offer_type': 'none',
                'state_confidence': 'high',
            }
        )

    if (
        re.search(r'\b(vitalitas|stamina\s+(pria|hubungan|ranjang)|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|nggak\s+greng|gak\s+greng|ga\s+greng)\b', lower)
        and not negated_male_vitality
        and not explicit_nerve_pain
        and not re.search(r'\b\d{1,2}\s*(tahun|th|thn|hari|minggu|bulan)?\b', lower)
    ):
        return (
            consultation_replies.male_vitality_opening_reply(raw_text),
            'male_health',
            'syifa_vitality_complaint_template',
            {
                'active_flow': 'consultation',
                'active_stage': 'age_duration',
                'last_question_id': 'ask_age_duration',
                'pending_slot': 'age_duration',
                'last_offer_type': 'none',
                'state_confidence': 'high',
            }
        )

    has_pain_product_context = bool(re.search(
        r'\b(sukumba|produk|manfaat|khasiat|fungsi|kegunaan|buat\s+apa|bisa\s+untuk|cocok\s+untuk|bagus\s+untuk)\b',
        lower
    ))
    pain_or_location_signal = bool(re.search(
        r'\b(nyeri|sendi|otot|pegal|linu|ngilu|kaku|kram|keram|ketarik|tertarik|kesemutan|kebas|saraf\s+(?:ke)?jepit|saraf\s+terjepit|bengkak|tulang|badan\s+sakit|'
        r'kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki)\b|'
        r'\b(?:bagian|di\s*bagian|dibagian)\s+(?:kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak\s+kaki)\b',
        lower
    ))
    if pain_or_location_signal:
        if (
            state.get('active_flow') == 'consultation'
            and isinstance(profile, dict)
            and profile.get('duration')
            and not has_pain_product_context
            and re.search(r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|angkat\s+barang|angkat|jalan|berdiri|duduk|bangun\s+tidur|pagi|digerak(?:kan)?|bergerak|gerak)\b', lower)
        ):
            return None
        if (
            state.get('active_flow') == 'consultation'
            and state.get('pending_slot') == 'pain_detail'
            and not has_pain_product_context
        ):
            return None
        location = ''
        for label, pattern in [
            ('telapak kaki', r'\btelapak\s+kaki\b'),
            ('kaki', r'\bkaki\b'),
            ('lutut', r'\blutut\b'),
            ('betis', r'\bbetis\b'),
            ('paha', r'\bpaha\b'),
            ('pinggang', r'\bpinggang\b'),
            ('punggung', r'\bpunggung\b'),
            ('bahu', r'\bbahu\b'),
            ('tangan', r'\btangan\b'),
            ('sendi', r'\bsendi\b'),
            ('otot', r'\botot\b'),
        ]:
            if re.search(pattern, lower):
                location = label
                break
        if (
            state.get('active_flow') == 'consultation'
            and state.get('pending_slot') == 'pain_detail'
            and re.search(r'\b(kesemutan|kebas|baal|bengkak|nyeri\s+tajam|menusuk|sulit\s+jalan|susah\s+jalan|mengganggu\s+jalan|mengganggu\s+duduk)\b', lower)
        ):
            return None
        has_duration_or_trigger = bool(re.search(
            r'\b(?:\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas)\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b|'
            r'\b(habis|setelah|sesudah|abis|aktivitas|aktifitas|kerja|jalan|berdiri|duduk|bangun\s+tidur|pagi|seharian|sepanjang\s+hari|terus|hilang\s+timbul)\b',
            lower
        ))
        has_active_pain_context = (
            state.get('active_flow') == 'consultation'
            and state.get('pending_slot') in {'pain_detail', 'age_duration', 'risk_factors', 'education_offer'}
        )
        detailed_reply = _detailed_pain_reply(lower, location)
        has_red_flag_detail = bool(re.search(r'\b(bengkak|membengkak|benjol|kesemutan|kebas|baal|mati\s+rasa)\b', lower))
        if detailed_reply and has_red_flag_detail and (location or has_active_pain_context or has_duration_or_trigger):
            return (
                detailed_reply,
                'male_health',
                'syifa_general_complaint_recommendation',
                {
                    'active_flow': 'consultation',
                    'active_stage': 'product_recommendation',
                    'last_question_id': 'ask_product_offer',
                    'pending_slot': '',
                    'last_offer_type': 'product_recommendation',
                    'state_confidence': 'high',
                }
            )

        if has_pain_product_context and not has_duration_or_trigger:
            return (
                _pain_product_recommendation(location),
                'product_info',
                'syifa_pain_product_question_template',
                deps.product_context_updates('high')
            )

        return (
            consultation_replies.general_sukumba_consult_reply(profile, 'pegal/linu', raw_text),
            'male_health',
            'syifa_general_complaint_template',
            {
                'active_flow': 'consultation',
                'active_stage': 'pain_detail',
                'last_question_id': 'ask_pain_detail',
                'pending_slot': 'pain_detail',
                'last_offer_type': 'none',
                'state_confidence': 'high',
            }
        )


    if (
        re.search(r'\b(lemas|kurang\s+tenaga|stamina\s+(turun|drop)|badan\s+lemas)\b', lower)
        and not re.search(r'\b\d{1,2}\s*(tahun|th|thn|hari|minggu|bulan)?\b', lower)
    ):
        return (
            consultation_replies.general_sukumba_consult_reply({}, 'stamina', raw_text),
            'male_health',
            'syifa_general_stamina_template',
            {
                'active_flow': 'consultation',
                'active_stage': 'stamina_timing',
                'last_question_id': 'ask_stamina_timing',
                'pending_slot': 'stamina_timing',
                'last_offer_type': 'none',
                'state_confidence': 'high',
            }
        )

    if deps.is_greeting_message(lower):
        return (
            deps.template_greeting_syifa(raw_text),
            'greeting',
            'syifa_greeting_template',
            {
                'active_flow': 'triage',
                'active_stage': 'awaiting_choice',
                'last_question_id': 'choose_product_or_consult',
                'pending_slot': 'conversation_choice',
                'last_offer_type': 'choice',
                'state_confidence': 'high',
            }
        )

    return None
