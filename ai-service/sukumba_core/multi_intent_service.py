"""Helpers for detecting customer messages with more than one intent domain."""

from . import order_intent_service, product_intent_service


def active_product_topics(topics):
    return [key for key, value in (topics or {}).items() if value]


def detect_multi_intent(raw_text, product_topics=None, order_route=None):
    """Return routing signals when one message asks across product/order domains."""
    topics = product_topics or product_intent_service.detect_product_topics(raw_text)
    route = order_route or order_intent_service.detect_order_route(raw_text)
    payment = order_intent_service.detect_payment_method(raw_text)
    product_keys = active_product_topics(topics)
    has_product = bool(product_keys)
    has_order = bool(route.get("route_type") or payment)

    return {
        "is_multi_intent": has_product and has_order,
        "product_topics": product_keys,
        "order_route": route,
        "payment": payment,
        "has_safety": any(
            topics.get(key)
            for key in ("health_safety", "age_eligibility", "side_effect", "bpom")
        ),
    }


def order_summary_for_multi_intent(order_route, payment=""):
    order_route = order_route or {}
    order_intent = order_route.get("order_intent") or ""
    route_type = order_route.get("route_type") or ""
    payment = payment or order_route.get("payment") or ""

    if route_type == "package_choice":
        return ""
    if order_intent == "order_how_to":
        return (
            "Cara ordernya mudah ya Kak: pilih paket 1 box atau 2 box, isi nama, HP, "
            "alamat lengkap, lalu pilih pembayaran COD atau transfer."
        )
    if payment == "COD":
        return "Untuk pembayaran COD bisa ya Kak, nanti bayarnya ke kurir saat paket sampai."
    if payment == "TRF":
        return "Untuk pembayaran transfer juga bisa ya Kak. Nanti CS Syifa bantu arahkan rekening dan totalnya."
    if route_type == "order_step":
        return (
            "Kalau mau lanjut order, Kakak bisa pilih paket 1 box atau 2 box dulu. "
            "Setelah itu Syifa bantu data nama, HP, alamat lengkap, dan pembayaran."
        )
    return ""
