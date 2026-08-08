"""Product-related text classifiers."""

import html
import re


def normalize_text(raw_text):
    return html.unescape(str(raw_text or '')).lower().strip()



def is_price_question(raw_text):
    lower = normalize_text(raw_text)
    return bool(re.search(r'\b(harga|harganya|promo|diskon|price)\b', lower))



def is_specific_box_price_question(raw_text):
    lower = normalize_text(raw_text)
    if re.search(r'\b(isi|netto|berat|gram|gr|sachet|bungkus|takaran)\b', lower):
        return False
    return bool(re.search(
        r'\b(harga|harganya|promo|price|berapa)\b.{0,40}\b(1|satu|2|dua)\s*(box|bok|paket)\b|'
        r'\b(1|satu|2|dua)\s*(box|bok|paket)\b.{0,40}\b(harga|harganya|promo|price|berapa)\b',
        lower
    ))



def assistant_text_has_product_context(text):
    return bool(re.search(
        r'sukumba|susu\s+kuda|info\s+manfaat|cara\s+minum|vitalitas|stamina|produk',
        str(text or ''),
        re.IGNORECASE,
    ))


def is_product_question(raw_text):
    lower = normalize_text(raw_text)
    return is_age_eligibility_question(lower) or is_testimonial_request(lower) or bool(re.search(
        r'\b(jualan|produk|jual\s+apa|menjual|harga|harganya|khasiat(nya)?|manfaat(nya)?|fungsi(nya)?|kegunaan(nya)?|kandungan|komposisi|cara\s+minum|aturan\s+minum|dosis|promo|ongkir|cod|bpom|halal|aman|efek\s+samping(nya)?|sukumba|isi|netto|berat|gram|gr|sachet|bungkus|box)\b',
        lower
    ))



def is_testimonial_request(raw_text):
    lower = normalize_text(raw_text)
    if not lower:
        return False
    if re.search(r'\b(kasih|beri|memberi|ngasih|kirim|mengirim|isi|tulis)\s+(review|ulasan|testimoni|testimonial|testi)\b', lower):
        return False
    return bool(re.search(
        r'\b(mau|minta|lihat|liat|ada|punya|boleh|kirim|share|tunjukin|tampilkan|info)\b.{0,30}\b(testimoni|testimonial|testi|review(?:nya)?|ulasan|bukti|hasil)\b|'
        r'\b(testimoni|testimonial|testi|review(?:nya)?|ulasan)\b.{0,30}\b(dong|kak|ada|nya|produk|customer|pelanggan)\b|'
        r'\b(bukti|hasil)\b.{0,30}\b(pemakaian|customer|pelanggan|produk|sukumba)\b|'
        r'\b(testimoni|testimonial|testi)\b',
        lower
    ))



def is_high_priority_product_request(raw_text):
    lower = normalize_text(raw_text)
    if not lower:
        return False
    if is_age_eligibility_question(lower) or is_testimonial_request(lower) or is_specific_box_price_question(lower):
        return True
    return bool(re.search(
        r'\b(harga|harganya|promo|diskon|price|berapa\s+harg|'
        r'manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?|'
        r'komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari|'
        r'bpom|legal|izin|terdaftar|halal|haram|mui|sertifikat\s+halal|label\s+halal|'
        r'aturan\s+(minum|pakai|konsumsi)(nya)?|dosis(nya)?|cara\s+(minum|konsumsi|pakai|seduh)(nya)?)\b',
        lower
    ))


def is_product_packaging_question(raw_text):
    lower = normalize_text(raw_text)
    if is_price_question(lower) or is_specific_box_price_question(lower) or re.search(r'\b(harga|harganya|promo|paket|berapa\s+harga)\b', lower):
        return False
    return bool(re.search(
        r'\b(isi|netto|berat|gram|gr|berapa\s+gram|sachet|bungkus|takaran)\b|\b(1|satu)\s*box\b.*\b(berapa|isi|gram|gr|netto|berat)\b',
        lower
    ))


def age_eligibility_reply(raw_text):
    lower = normalize_text(raw_text)
    age_match = re.search(r'\b(?:umur|usia|anak(?:\s+saya)?)\s*(\d{1,2})\s*(?:tahun|thn|th)?\b|\b(\d{1,2})\s*(?:tahun|thn|th)\b', lower)
    age_value = None
    if age_match:
        age_value = int(age_match.group(1) or age_match.group(2))
    if age_value is not None and age_value < 12:
        return f"Untuk umur {age_value} tahun sebaiknya jangan dulu ya Kak, karena Sukumba dianjurkan mulai umur 12 tahun. Kalau untuk anak, lebih aman konsultasi dulu ke dokter atau tenaga kesehatan."
    if age_value is not None and age_value >= 12:
        return f"Boleh Kak, karena Sukumba bisa dikonsumsi mulai umur 12 tahun. Untuk usia {age_value} tahun, tetap diminum sesuai aturan dan sesudah makan ya."
    return "Sukumba boleh dikonsumsi mulai umur 12 tahun ya Kak. Untuk usia di bawah 12 tahun, ibu hamil/menyusui, atau punya riwayat penyakit dan sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis."


def is_age_eligibility_question(raw_text):
    lower = normalize_text(raw_text)
    if not lower:
        return False
    has_age_word = bool(re.search(r'\b(umur|usia|anak|remaja|dewasa|minimal\s+umur|batas\s+umur)\b', lower))
    has_product_or_consume = bool(re.search(r'\b(sukumba|minum|konsumsi|dikonsumsi|boleh\s+minum|boleh\s+konsumsi|diperbolehkan)\b', lower))
    has_question_style = bool(re.search(r'\b(berapa|boleh|bisa|aman|diperbolehkan|minimal|mulai)\b', lower)) or '?' in lower
    return has_age_word and has_product_or_consume and has_question_style


def is_health_safety_question(raw_text):
    lower = normalize_text(raw_text)
    if not lower:
        return False
    has_product_context = bool(re.search(r'\b(sukumba|produk|susu\s+kuda|minum|konsumsi|dikonsumsi|aman|boleh|efek\s+samping|bpom)\b', lower))
    sensitive_topic = bool(re.search(
        r'\b(hamil|mengandung|program\s+hamil|promil|menyusui|busui|diabetes|gula\s+darah|kencing\s+manis|'
        r'jantung|tensi|hipertensi|darah\s+tinggi|ginjal|liver|hati|asam\s+lambung|maag\s+parah|gerd|'
        r'alergi|obat\s+dokter|obat\s+rutin|minum\s+obat|efek\s+samping|bahaya|sembuh|menyembuhkan|'
        r'pasti\s+sembuh|jamin\s+sembuh|sembuh\s+total)\b',
        lower,
    ))
    question_or_claim = bool(re.search(r'\b(aman|boleh|bisa|apakah|apa|gimana|bagaimana|efek|bahaya|sembuh|menyembuhkan)\b', lower)) or '?' in lower
    return sensitive_topic and (has_product_context or question_or_claim)


def health_safety_reply(raw_text):
    lower = normalize_text(raw_text)
    if re.search(r'\b(pasti\s+sembuh|jamin\s+sembuh|sembuh\s+total|menyembuhkan|obat\s+(diabetes|jantung|tensi|hipertensi|ginjal|liver))\b', lower):
        return 'Sukumba bukan obat dan tidak boleh dijanjikan menyembuhkan penyakit ya Kak. Sukumba bisa diposisikan sebagai ikhtiar/support tubuh. Kalau ada penyakit medis seperti diabetes, jantung, tensi, ginjal/liver, atau sedang terapi dokter, lebih aman konsultasi dulu ke tenaga medis.'
    if re.search(r'\b(hamil|mengandung|program\s+hamil|promil|menyusui|busui)\b', lower):
        return 'Untuk ibu hamil, program hamil, atau menyusui, sebaiknya konsultasi dulu ke dokter/bidan sebelum konsumsi Sukumba ya Kak, supaya disesuaikan dengan kondisi ibu dan bayi.'
    if re.search(r'\b(jantung|tensi|hipertensi|darah\s+tinggi|ginjal|liver|hati|obat\s+dokter|obat\s+rutin|minum\s+obat)\b', lower):
        return 'Kalau Kakak punya riwayat jantung, tensi tinggi, ginjal/liver, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis ya Kak. Kalau tetap ingin konsumsi, jangan menggantikan obat dokter dan beri jeda 1-2 jam dari obat.'
    if re.search(r'\b(diabetes|gula\s+darah|kencing\s+manis)\b', lower):
        return 'Untuk diabetes atau gula darah, sebaiknya lebih hati-hati ya Kak. Sukumba mengandung bahan susu dan ada kandungan alami, jadi porsinya perlu diperhatikan dan lebih aman konsultasi dulu ke dokter, terutama kalau gula darah sedang tidak stabil atau rutin minum obat.'
    if re.search(r'\b(alergi|efek\s+samping|bahaya|reaksi)\b', lower):
        return 'Secara umum Sukumba sudah BPOM dan aman dikonsumsi sesuai aturan ya Kak. Tapi kalau Kakak punya alergi susu/bahan tertentu, riwayat penyakit, atau muncul reaksi yang tidak nyaman setelah konsumsi, sebaiknya hentikan dulu dan konsultasi ke tenaga medis.'
    return 'Secara umum Sukumba aman dikonsumsi sesuai aturan dan sudah BPOM ya Kak. Untuk anak di bawah 12 tahun, ibu hamil/menyusui, riwayat penyakit serius, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis.'

def is_consumption_question(raw_text):
    lower = normalize_text(raw_text)
    return bool(re.search(
        r'\b(cara\s+(minum|konsumsi|pakai|seduh)(nya)?|'
        r'(minum|konsumsi|pakai|seduh)(nya)?\s+(gimana|bagaimana|gmn|gmna|caranya|cara|bagaimananya)|'
        r'cara\s+penyajian|penyajian(nya)?|sajikan|diseduh|'
        r'berapa\s+(sendok|takaran)|takaran(nya)?)\b',
        lower
    ))


def is_dosage_question(raw_text):
    lower = normalize_text(raw_text)
    return bool(re.search(
        r'\b(aturan\s+(minum|pakai|konsumsi)(nya)?|'
        r'dosis(nya)?|'
        r'(minum|konsumsi)(nya)?\s+(berapa\s+kali|sehari\s+berapa|berapa\s+hari|kapan)|'
        r'berapa\s+kali\s+(minum|konsumsi)|'
        r'kapan\s+(minum|konsumsi)(nya)?)\b',
        lower
    ))
