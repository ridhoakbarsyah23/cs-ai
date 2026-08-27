"""Operational complaint classifiers and deterministic replies."""

import html
import re


def complaint_type_from_text(text):
    lower = html.unescape(str(text or '')).lower()
    operational_context = re.search(
        r'\b(paket|barang|pesanan|order|kiriman|resi|tracking|pengiriman|kurir|ekspedisi)\b',
        lower,
    )
    patterns = (
        ('wrong_item', r'\b(salah\s+kirim|barang\s+salah|produk\s+salah|tidak\s+sesuai\s+pesanan)\b'),
        ('damaged_item', r'\b(rusak|pecah|bocor|sobek|penyok|cacat|expired|kadaluarsa|kedaluwarsa|tidak\s+lengkap|gak\s+lengkap|nggak\s+lengkap)\b'),
        ('delivery', r'\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat\s+(?:sampai|datang|kirim|dikirim)|nyasar|hilang|tertahan|resi|tracking)\b'),
        ('refund', r'\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b'),
        ('payment', r'\b(transfer|bayar|pembayaran|saldo|uang)\b.{0,60}\b(gagal|terpotong|kepotong|dua\s+kali|dobel|double|belum\s+masuk)\b'),
    )
    for category, pattern in patterns:
        if category == 'delivery' and not operational_context:
            continue
        if re.search(pattern, lower):
            return category
    return ''


def is_operational_complaint(text):
    lower = html.unescape(str(text or '')).lower().strip()
    if not lower:
        return False

    health_red_flag_context = re.search(
        r'\b(bengkak|kemerahan|kesemutan|kebas|baal|nyeri\s+tajam|sakit\s+tajam|menusuk|susah\s+jalan|sulit\s+jalan|mengganggu\s+jalan|susah\s+duduk|sulit\s+duduk|mengganggu\s+duduk)\b',
        lower,
    )
    operational_context = re.search(r'\b(paket|barang|pesanan|order|kiriman|resi|tracking|pengiriman|kurir|ekspedisi)\b', lower)
    if health_red_flag_context and not operational_context:
        return False

    explicit_complaint = re.search(
        r'\b(komplain|complain|kecewa|marah|tidak\s+puas|ga\s+puas|gak\s+puas|nggak\s+puas|buruk|parah|kapok|mengecewakan)\b',
        lower,
    )
    delivery_issue = (
        re.search(
            r'\b(paket|barang|pesanan|order|kiriman)\b.{0,60}\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat|nyasar|hilang|tertahan)\b',
            lower,
        )
        or re.search(
            r'\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai)\b.{0,60}\b(paket|barang|pesanan|order|kiriman)\b',
            lower,
        )
    )
    item_issue = re.search(
        r'\b(rusak|pecah|bocor|sobek|penyok|cacat|salah\s+kirim|barang\s+salah|kurang|tidak\s+lengkap|ga\s+lengkap|gak\s+lengkap|expired|kadaluarsa|kedaluwarsa)\b',
        lower,
    ) and re.search(r'\b(paket|barang|produk|pesanan|order|sukumba|box|kemasan)\b', lower)
    refund_issue = re.search(r'\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b', lower)
    return bool(explicit_complaint or delivery_issue or item_issue or refund_issue or complaint_type_from_text(lower))




def extract_order_reference(text):
    raw = html.unescape(str(text or '')).strip()
    match = re.search(r'(?i)#?\b(?:oid|order|ord)[-\s]*[a-z0-9-]{4,}\b', raw)
    if match:
        return match.group(0).strip()
    match = re.search(r'(?i)\b[A-Z]{2,}\d{4,}[A-Z0-9-]*\b', raw)
    if match:
        return match.group(0).strip()
    return ''


def has_recent_complaint_context(history=None, profile=None):
    profile = profile if isinstance(profile, dict) else {}
    if profile.get('active_flow') == 'complaint' or profile.get('pending_slot') in {'complaint_detail', 'complaint_evidence', 'complaint_order_ref'}:
        return True
    recent = list(history or [])[-8:]
    haystack = ' '.join(str(item.get('content', '')) for item in recent if isinstance(item, dict))
    return bool(re.search(
        r'(?i)(mohon maaf.+kendala|solusi klaim|foto produk|video unboxing|nomor order/nama penerima|posisi paket|retur/refund|teruskan ke admin)',
        haystack,
    ))


def operational_complaint_followup_reply(text, history=None, profile=None):
    if not has_recent_complaint_context(history, profile):
        return None
    lower = html.unescape(str(text or '')).lower().strip()
    complaint_context = ' '.join(str(item.get('content', '')) for item in list(history or [])[-8:] if isinstance(item, dict))
    complaint_type = complaint_type_from_text(f"{complaint_context} {lower}") or 'general'
    order_ref = extract_order_reference(text)
    if order_ref:
        if complaint_type == 'delivery':
            reply = (
                f"Terima kasih Kak, nomor ordernya sudah Syifa terima: {order_ref}. "
                "Kalau nomor resinya sudah ada, boleh kirim juga ya. CS Syifa teruskan ke admin untuk cek posisi paketnya."
            )
            updates = {
                'active_flow': 'complaint',
                'active_stage': 'awaiting_tracking',
                'last_question_id': 'ask_complaint_tracking',
                'pending_slot': 'complaint_tracking',
                'last_offer_type': 'complaint_followup',
                'state_confidence': 'high',
                'complaint_order_ref': order_ref,
                'complaint_type': complaint_type,
            }
            return reply, updates
        if complaint_type == 'payment':
            reply = (
                f"Terima kasih Kak, nomor ordernya sudah Syifa terima: {order_ref}. "
                "Boleh kirim bukti pembayaran serta waktu dan nominal transaksinya agar admin bisa mencocokkannya? "
                "PIN atau OTP tidak perlu dikirim ya."
            )
            updates = {
                'active_flow': 'complaint',
                'active_stage': 'awaiting_payment_evidence',
                'last_question_id': 'ask_complaint_payment_evidence',
                'pending_slot': 'complaint_payment_evidence',
                'last_offer_type': 'complaint_followup',
                'state_confidence': 'high',
                'complaint_order_ref': order_ref,
                'complaint_type': complaint_type,
            }
            return reply, updates
        reply = (
            f"Terima kasih Kak, nomor ordernya sudah Syifa terima: {order_ref}. "
            "Untuk bantu cek komplain produk rusak, boleh kirim foto produk/kemasan dan video unboxing kalau ada ya? "
            "CS Syifa teruskan ke admin supaya bisa dicek solusi klaimnya."
        )
        updates = {
            'active_flow': 'complaint',
            'active_stage': 'awaiting_evidence',
            'last_question_id': 'ask_complaint_evidence',
            'pending_slot': 'complaint_evidence',
            'last_offer_type': 'complaint_followup',
            'state_confidence': 'high',
            'complaint_order_ref': order_ref,
        }
        return reply, updates
    if re.search(r'\b(foto|photo|gambar|video|unboxing|bukti|lampiran|sudah\s+kirim|saya\s+kirim)\b', lower):
        reply = (
            "Baik Kak, terima kasih bukti kendalanya. "
            "CS Syifa teruskan ke admin untuk dicek lebih lanjut ya. Mohon tunggu follow up dari tim kami."
        )
        updates = {
            'active_flow': 'complaint',
            'active_stage': 'submitted',
            'last_question_id': 'complaint_submitted',
            'pending_slot': 'none',
            'last_offer_type': 'complaint_followup',
            'state_confidence': 'high',
        }
        return reply, updates
    if re.fullmatch(r'(ok|oke|baik|siap|iya|ya|sip|noted|terima\s*kasih|terimakasih|trimakasih|trima\s*kasih|trims?|makasih|makasi|mksh|mks|mksi|thanks?|thank\s*you|thx|tks|nuhun|hatur\s*nuhun|suwun|matur\s*suwun|matursuwun)[.!\s]*', lower):
        if complaint_type == 'delivery':
            reply = "Siap Kak. Ditunggu nomor order atau nomor resinya ya, supaya admin bisa cek posisi paketnya."
            updates = {
                'active_flow': 'complaint',
                'active_stage': 'awaiting_tracking',
                'last_question_id': 'ask_complaint_tracking',
                'pending_slot': 'complaint_tracking',
                'last_offer_type': 'complaint_followup',
                'state_confidence': 'high',
                'complaint_type': complaint_type,
            }
            return reply, updates
        reply = (
            "Siap Kak. Ditunggu foto produk/kemasan atau video unboxingnya ya "
            "supaya admin bisa cek kendalanya lebih lengkap."
        )
        updates = {
            'active_flow': 'complaint',
            'active_stage': 'awaiting_evidence',
            'last_question_id': 'ask_complaint_evidence',
            'pending_slot': 'complaint_evidence',
            'last_offer_type': 'complaint_followup',
            'state_confidence': 'high',
        }
        return reply, updates
    if len(lower) <= 80 and re.search(r'\b(ini|nih|berikut|nomor|order|id|resi)\b', lower):
        reply = (
            "Baik Kak, Syifa bantu teruskan detailnya ke admin. "
            "Kalau ada foto produk/kemasan atau video unboxing, boleh kirim juga supaya pengecekannya lebih lengkap ya."
        )
        updates = {
            'active_flow': 'complaint',
            'active_stage': 'awaiting_evidence',
            'last_question_id': 'ask_complaint_evidence',
            'pending_slot': 'complaint_evidence',
            'last_offer_type': 'complaint_followup',
            'state_confidence': 'medium',
        }
        return reply, updates
    return None

def operational_complaint_reply(text):
    lower = html.unescape(str(text or '')).lower()
    if complaint_type_from_text(lower) == 'payment':
        return (
            "Mohon maaf ya Kak atas kendala pembayarannya. Boleh kirim nomor order, waktu dan nominal transaksi, "
            "serta bukti pembayaran? Data sensitif seperti PIN, OTP, dan nomor kartu tidak perlu dikirim ya."
        )
    if re.search(
        r'\b(rusak|pecah|bocor|sobek|penyok|cacat|salah\s+kirim|barang\s+salah|kurang|tidak\s+lengkap|ga\s+lengkap|gak\s+lengkap|expired|kadaluarsa|kedaluwarsa)\b',
        lower,
    ):
        return (
            "Mohon maaf ya Kak, CS Syifa bantu cek kendalanya. "
            "Boleh kirim nomor order/nama penerima, foto produk atau kemasan, dan video unboxing kalau ada? "
            "Syifa teruskan ke admin agar bisa dicek untuk solusi klaimnya."
        )
    if re.search(r'\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat\s+(?:sampai|datang|kirim|dikirim)|nyasar|hilang|tertahan|resi|tracking)\b', lower):
        return (
            "Mohon maaf ya Kak kalau pengirimannya belum nyaman. "
            "Boleh kirim nomor order/nama penerima dan nomor resi kalau sudah ada? "
            "CS Syifa teruskan ke admin untuk dicek posisi paketnya."
        )
    if re.search(r'\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b', lower):
        return (
            "Baik Kak, mohon maaf atas kendalanya. "
            "Untuk pengajuan retur/refund/klaim, boleh kirim nomor order, nama penerima, alasan kendala, "
            "dan foto atau video pendukungnya ya. CS Syifa teruskan ke admin untuk dicek sesuai prosedur."
        )
    return (
        "Mohon maaf ya Kak atas kendalanya. "
        "Boleh ceritakan detail masalahnya dan kirim nomor order/nama penerima jika ada? "
        "CS Syifa teruskan ke admin supaya bisa dibantu cek dan follow up."
    )
