import re
import html

raw_text = """
Nama: gondromg
Alamat lengkap (nama jalan, No. rumah, patokan): jalan perwira nomor 255
RT/RW: 02/08
Kelurahan: benua melayu darat
Kecamatan: pontianak selatan
Kabupaten/Kota: pontianak
Provinsi: kalimantan barat
Usia: 35 tahun
Keluhan/sakit yang dirasakan: pegal linu
Paket (1 box/2 box): 2 box
No. Hp: 085113622286
TF/COD: COD
"""

lower = html.unescape(str(raw_text or '')).lower()
compact = re.sub(r'\s+', ' ', lower)
signals = [
    r'\bnama\s*:',
    r'alamat\s+lengkap|alamat\s+jalan',
    r'\brt\s*/?\s*rw\s*:',
    r'kelurahan\s*:',
    r'kecamatan\s*:',
    r'kabupaten\s*/?\s*kota\s*:',
    r'provinsi\s*:',
    r'no\.?\s*hp\s*:',
    r'\btf\s*/?\s*cod\s*:',
    r'pembayaran\s*:',
    r'paket\s*\(',
    r'produk\s*/\s*paket\s*:',
]
matched = sum(1 for pattern in signals if re.search(pattern, compact, re.IGNORECASE))
has_package = bool(re.search(r'\b(1|2|satu|dua)\s*(?:box|bok|paket)\b', compact, re.IGNORECASE))
has_phone = bool(re.search(r'\b(?:62|0)\d{9,14}\b', compact))
has_name_label = bool(re.search(r'\b(nama|nama\s+penerima|nama\s+pemesan)\b\s*[:：-]?\s*\S+', compact, re.IGNORECASE))
has_address_label = bool(re.search(r'\b(alamat|alamat\s+lengkap|alamat\s+jalan|jl|jln|jalan)\b\s*[:：-]?\s*\S+', compact, re.IGNORECASE))
has_payment = bool(re.search(r'\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', compact, re.IGNORECASE))
has_address_parts = bool(re.search(r'\b(rt\b|rw\b|kecamatan|kec\b|kelurahan|kel\b|kabupaten|kab\b|kota\b|provinsi|prov\b)\b', compact, re.IGNORECASE))

print("Matched:", matched)
print("has_package:", has_package)
print("has_phone:", has_phone)
print("has_name_label:", has_name_label)
print("has_address_label:", has_address_label)
print("has_payment:", has_payment)
print("has_address_parts:", has_address_parts)
print("Result:", (matched >= 4 and (has_phone or has_package)))
