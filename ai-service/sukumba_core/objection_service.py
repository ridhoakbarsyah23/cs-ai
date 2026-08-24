"""Customer objection detection and reply builders."""

import re


def detect_decision_delay_objection(lower_text):
    lower = str(lower_text or "")
    if not re.search(
        r"\b(nanti|ntar|besok|lain\s+waktu|tunda|pending|pikir(?:in)?\s+dulu|"
        r"dipikir(?:in)?\s+dulu|tanya\s+(?:istri|suami|keluarga|orang\s+rumah)\s+dulu|"
        r"kabari|kabarin)\b",
        lower,
    ):
        return ""
    if re.search(r"\b(istri|suami|keluarga|orang\s+rumah)\b", lower):
        return "family_discussion"
    return "general_delay"


def build_decision_delay_reply(delay_type, raw_text="", history=None, profile=None):
    if delay_type == "family_discussion":
        return "Ngga apa-apa banget Kak, silakan didiskusikan dulu ya 🙏 Kalau nanti Kakak sudah cocok, tinggal kabari Syifa aja biar dibantu pilih paket dan cek promonya"
    if delay_type == "general_delay":
        return "Siap Kak, ngga apa-apa. Kalau nanti mau lanjut atau masih ada yang mau ditanyakan, tinggal kabari Syifa ya 🙏"
    return ""


def decision_delay_objection_reply(lower_text, raw_text="", history=None, profile=None):
    delay_type = detect_decision_delay_objection(lower_text)
    return build_decision_delay_reply(delay_type, raw_text, history, profile)


def detect_customer_objection(lower_text):
    lower = str(lower_text or "")
    if not lower:
        return ""

    if re.search(
        r"\b(mahal|kemahalan|mahal\s+ya|kok\s+mahal|harga\s+tinggi|"
        r"nggak\s+murah|ngga\s+murah|ga\s+murah|gak\s+murah)\b",
        lower,
    ):
        return "price_expensive"

    if re.search(
        r"\b(takut|khawatir|was[-\s]?was|ragu)\b.*\b(tipu|penipuan|scam|bohong|amanah)\b|"
        r"\b(tipu|penipuan|scam)\b",
        lower,
    ):
        return "trust_scam"

    budget_delay = re.search(
        r"\b(belum|blm|nggak|ngga|ga|gak)\s+(ada\s+)?(uang|budget|dana|duit|biaya)|"
        r"\b(uang|budget|dana|duit|biaya)(nya)?\s+(belum|blm)\s+(ada|siap)|"
        r"\b(nunggu|menunggu|tunggu|nungguin|pas|abis|habis|setelah)\s+(gajian|gaji)|"
        r"\b(gajian|gaji|budget)\s+(dulu|belum|nanti)|"
        r"\b(bulan\s+depan|tanggal\s+muda|belum\s+pegang\s+uang|belum\s+ada\s+rezeki)\b",
        lower,
    )
    if budget_delay:
        return "budget_delay"

    if re.search(
        r"\b(takut|khawatir|ragu)\b.*\b(cocok|nggak\s+cocok|ngga\s+cocok|"
        r"ga\s+cocok|gak\s+cocok|efek|reaksi|alergi)\b|"
        r"\b(cocok\s+nggak|cocok\s+ga|cocok\s+ngga|efek\s+samping)\b",
        lower,
    ):
        return "fit_side_effect"

    if re.search(
        r"\b(aman\s+nggak|aman\s+ngga|aman\s+ga|aman\s+gak|aman\s+tidak|beneran\s+aman)\b",
        lower,
    ):
        if re.search(
            r"\b(diabetes|gula\s+darah|kencing\s+manis|jantung|tensi|darah\s+tinggi|"
            r"hipertensi|hamil|menyusui|obat\s+dokter|obat\s+rutin|alergi)\b",
            lower,
        ):
            return ""
        return "general_safety"

    return ""


def build_customer_objection_reply(objection_type, raw_text="", history=None, profile=None):
    if objection_type == "price_expensive":
        return (
            "Syifa paham Kak, kalau dilihat sekali bayar memang terasa lumayan. "
            "Kalau Kakak mau coba dulu, bisa mulai 1 box dulu. Kalau mau lebih hemat untuk rutin, 2 box biasanya lebih worth it. "
            "Syifa bantu hitungkan paket yang paling pas ya Kak?"
        )
    if objection_type == "trust_scam":
        return (
            "Syifa paham banget Kak, wajar kok kalau belanja online pengin hati-hati dulu. "
            "Biar lebih tenang, Kakak bisa pilih COD, jadi bayarnya ke kurir saat paket sampai. "
            "Sukumba juga sudah BPOM, jadi Syifa bantu prosesnya pelan-pelan ya Kak."
        )
    if objection_type == "budget_delay":
        return (
            "Ngga apa-apa Kak, santai aja ya, jangan dipaksakan. "
            "Kalau nanti sudah gajian atau sudah siap, tinggal kabari Syifa aja. "
            "Nanti Syifa bantu arahin lagi dari paket yang paling pas buat Kakak."
        )
    if objection_type == "fit_side_effect":
        return (
            "Wajar Kak kalau mau hati-hati dulu. Tiap tubuh bisa beda responsnya, jadi kalau mau coba Syifa sarankan mulai 1 box dulu dan minum sesuai aturan, 2x sehari sesudah makan. "
            "Kalau Kakak punya alergi susu, riwayat penyakit tertentu, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis ya."
        )
    if objection_type == "general_safety":
        return (
            "Secara umum Sukumba aman dikonsumsi sesuai aturan dan sudah BPOM ya Kak. "
            "Tapi kalau Kakak punya alergi susu, riwayat penyakit tertentu, hamil/menyusui, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis."
        )
    return ""


def customer_objection_reply(lower_text, raw_text="", history=None, profile=None):
    objection_type = detect_customer_objection(lower_text)
    return build_customer_objection_reply(objection_type, raw_text, history, profile)
