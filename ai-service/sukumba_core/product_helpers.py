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
    return is_testimonial_request(lower) or bool(re.search(
        r'\b(jualan|produk|jual\s+apa|menjual|harga|harganya|khasiat(nya)?|manfaat(nya)?|fungsi(nya)?|kegunaan(nya)?|kandungan|komposisi|cara\s+minum|aturan\s+minum|dosis|promo|ongkir|cod|bpom|halal|aman|efek\s+samping(nya)?|sukumba|isi|netto|berat|gram|gr|sachet|bungkus|box)\b',
        lower
    ))



def is_testimonial_request(raw_text):
    lower = normalize_text(raw_text)
    if not lower:
        return False
    if re.search(r'\b(kasih|beri|memberi|ngasih|kirim|mengirim|isi|tulis)\s+(review|ulasan|testimoni|testimonial)\b', lower):
        return False
    return bool(re.search(
        r'\b(mau|minta|lihat|liat|ada|punya|boleh|kirim|share|tunjukin|tampilkan|info)\b.{0,30}\b(testimoni|testimonial|review(?:nya)?|ulasan|bukti|hasil)\b|'
        r'\b(testimoni|testimonial|review(?:nya)?|ulasan)\b.{0,30}\b(dong|kak|ada|nya|produk|customer|pelanggan)\b|'
        r'\b(bukti|hasil)\b.{0,30}\b(pemakaian|customer|pelanggan|produk|sukumba)\b',
        lower
    ))



def is_high_priority_product_request(raw_text):
    lower = normalize_text(raw_text)
    if not lower:
        return False
    if is_testimonial_request(lower) or is_specific_box_price_question(lower):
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
