"""Product topic detection for deterministic routing."""

import html
import re

from .product_helpers import (
    is_age_eligibility_question,
    is_consumption_question,
    is_dosage_question,
    is_health_safety_question as product_health_safety_question,
    is_testimonial_request,
)


def compact_product_text(raw_text):
    lower = html.unescape(str(raw_text or "")).lower().strip()
    return re.sub(r"\s+", " ", lower)


def is_side_effect_question(raw_text):
    lower = compact_product_text(raw_text)
    return bool(re.search(
        r"\b(efek\s+samping(nya)?|ada\s+efek|bahaya|reaksi\s+(setelah|habis)\s+(minum|konsumsi)|alergi)\b",
        lower,
    ))


def is_health_safety_question(raw_text):
    return product_health_safety_question(raw_text)


def detect_product_topics(raw_text):
    lower = compact_product_text(raw_text)
    age_eligibility = is_age_eligibility_question(lower)
    side_effect = is_side_effect_question(lower)
    health_safety = (
        is_health_safety_question(lower)
        and not age_eligibility
        and not side_effect
    )
    bpom = (
        bool(re.search(r"\b(bpom|aman|legal|izin|terdaftar)\b", lower))
        and not side_effect
        and not health_safety
    )

    return {
        "benefit": bool(re.search(r"\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b", lower)),
        "composition": bool(re.search(r"\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b", lower)),
        "price": bool(re.search(r"\b(harga|promo|berapa\s+harg|paket|diskon|price)\b", lower)),
        "halal": bool(re.search(r"\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b", lower)),
        "side_effect": side_effect,
        "age_eligibility": age_eligibility,
        "health_safety": health_safety,
        "bpom": bpom,
        "dosage": is_dosage_question(lower),
        "consumption": is_consumption_question(lower) and not is_dosage_question(lower),
        "shipping_cost": bool(re.search(r"(ongkir(?:nya)?|ongkos +kirim|biaya +kirim)", lower)),
        "courier": bool(re.search(
            r"\b(kurir(?:nya)?|ekspedisi(?:nya)?|jasa\s+(?:kirim|pengiriman)|"
            r"pengiriman\s+(?:apa|pakai\s+apa)|jne|jnt|j&t|sicepat|anteraja)\b",
            lower,
        )),
        "shipping_estimate": bool(
            re.search(
                r"\b(berapa\s+lama|estimasi|kapan.{0,30}sampai|sampai\s+berapa\s+hari|"
                r"lama\s+pengiriman|pengiriman\s+berapa\s+hari|dikirim|sampainya)\b",
                lower,
            )
            and re.search(r"\b(kirim|pengiriman|sampai|paket|barang|pesanan|dikirim)\b", lower)
        ),
        "testimony": is_testimonial_request(lower),
    }


def count_product_topics(topics):
    return sum(bool(value) for value in (topics or {}).values())
