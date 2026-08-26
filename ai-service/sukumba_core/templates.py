"""Fallback CS Syifa message templates.

Dynamic templates from the admin panel still take precedence in ai_service_v2.py.
This module only stores stable fallback copy so routing code does not have to
own long message bodies.
"""

import re


PROMO_GREETING_BODY = """Buat dapetin PROMO khusus hari ini, Kakak boleh langsung isi data pengirimannya di bawah ini ya 👇

Nama:
Alamat Jalan:
Patokan:
RT:
RW:
Desa/Kelurahan:
Kecamatan:
Kab/Kota:
Provinsi:
Paket (1 box/2 box):

No. Hp:
Pembayaran: COD/TRF

Sambil nunggu Syifa hitungin total sama ongkirnya, kalau boleh tahu Kakak ada keluhan apa nih sebelumnya? 😊"""


def promo_greeting_opening(raw_text):
    if re.search(r'assalamu?alaikum|assalamualaikum', str(raw_text or ''), re.IGNORECASE):
        return "Waalaikumsalam Kak, dengan Syifa dari CS Sukumba ya. 👋"
    return "Halo Kak, dengan Syifa dari CS Sukumba ya. 👋"


def promo_greeting_form(raw_text=''):
    return f"{promo_greeting_opening(raw_text)}\n\n{PROMO_GREETING_BODY}"


def greeting(raw_text, greeting_label):
    label = str(greeting_label or 'Halo').strip().lower()
    if label == 'salam':
        opening = "Waalaikumsalam Kak, dengan Syifa dari CS Sukumba ya. 👋"
    elif label == 'pagi':
        opening = "Pagi Kak, dengan Syifa dari CS Sukumba ya. 👋"
    elif label == 'siang':
        opening = "Siang Kak, dengan Syifa dari CS Sukumba ya. 👋"
    elif label == 'sore':
        opening = "Sore Kak, dengan Syifa dari CS Sukumba ya. 👋"
    elif label == 'malam':
        opening = "Malam Kak, dengan Syifa dari CS Sukumba ya. 👋"
    else:
        opening = "Halo Kak, dengan Syifa dari CS Sukumba ya. 👋"

    return f"{opening} Mau tanya info produk atau konsultasi keluhan dulu?"


def ask_complaint_general():
    return (
        "Kalau boleh tahu keluhan yang Kakak rasakan lebih ke mana ya?\n\n"
        "Apakah untuk bantu stamina yang mudah drop, badan pegal/linu, atau vitalitas pria? "
        "Boleh sekalian info usia Kakak dan keluhan ini sudah berapa lama, supaya CS Syifa bisa arahkan lebih pas."
    )


def known_general_complaint():
    return (
        "Baik Kak, pegal/linu memang bisa mengganggu aktivitas ya.\n\n"
        "Usia Kakak berapa, dan keluhan pegalnya sudah berapa lama?"
    )


def ask_complaint_male_vitality():
    return (
        "Kalau boleh tahu keluhan yang Kakak rasakan lebih ke stamina mudah drop, badan pegal/linu, atau vitalitas pria ya?\n\n"
        "Boleh info usia Kakak dan keluhan ini sudah berapa lama, supaya CS Syifa bisa bantu arahkan dengan lebih pas."
    )


def promo_sukumba():
    return "Harga promo Sukumba:\n1 box Rp 99.000\n2 box Rp 159.000"


def cara_konsumsi():
    return (
        "- Larutkan sekitar 2–3 sendok makan ke dalam 150–200 ml air hangat.\n"
        "- Aduk hingga rata.\n"
        "- Minum 1–2 kali sehari, pagi dan malam hari.\n"
        "- Hindari menggunakan air yang terlalu panas agar kandungan nutrisinya tetap terjaga."
    )


def aturan_minum():
    return (
        "Berikut untuk aturan minum SUKUMBA ya Kak.\n\n"
        "Pemulihan: 2 x 2 sendok makan per hari, sesudah makan.\n\n"
        "Penjagaan: 1 x 2 sendok makan per hari.\n\n"
        "Jika sedang minum obat dokter, beri jeda 1-2 jam ya Kak."
    )


def ask_ever_consumed():
    return "Btw sebelumnya apakah Kakak sudah pernah konsumsi Susu SUKUMBA, Kak?"


def order_form(intro=None):
    prefix = intro if intro else "Siap Kak, biar cepat diproses boleh isi datanya di bawah ini ya 👇"
    return (
        f"{prefix}\n\n"
        "Nama:\n"
        "Alamat Jalan:\n"
        "Patokan:\n"
        "RT:\n"
        "RW:\n"
        "Desa/Kelurahan:\n"
        "Kecamatan:\n"
        "Kab/Kota:\n"
        "Provinsi:\n\n"
        "No. Hp:\n"
        "Pembayaran: COD/TRF\n"
        "Paket: 1 box / 2 box\n\n"
        "Nanti Syifa bantu totalin sekalian sama ongkirnya ya Kak 😊"
    )


PAYMENT_INFO_UNCONFIGURED = (
    'Informasi rekening belum dikonfigurasi. '
    'CS Syifa akan bantu konfirmasi rekening pembayaran yang aktif ya Kak.'
)


def transfer_info(payment_info=PAYMENT_INFO_UNCONFIGURED):
    payment_info = payment_info or PAYMENT_INFO_UNCONFIGURED
    return (
        f"{payment_info}\n\n"
        "Kalau sudah transfer, sertakan bukti transaksinya di sini ya Kak.\n"
        "Kira-kira mau TF jam berapa ya Kak?"
    )


def cod_1_box():
    return (
        "Siap Kak, 1 box SUKUMBA COD ya.\n\n"
        "Harga Rp 99.000\n"
        "Ongkir menyesuaikan alamat tujuan\n\n"
        "Totalnya dihitung setelah alamat lengkap, nanti dibayarkan saat paket sampai lewat JNE REG.\n\n"
        + order_form("Boleh lengkapi form order berikut ya, Kak.")
    )


def empathy_reply():
    return (
        "Waduh, pasti ngga nyaman banget ya Kak rasanya 🥺 Syifa ngerti banget keluhannya.\n\n"
        "Semoga dengan ikhtiar minum Sukumba, kondisinya bisa cepat membaik dan fit lagi ya Kak 🤲"
    )


def order_success():
    return (
        "Makasih banyak ya Kak udah order 🥰 Pesanannya Syifa proses hari ini ya biar bisa cepat dikirim.\n\n"
        "Penting ya Kak:\n"
        "📦 Nanti pas paketnya sampai, tolong divideoin pas unboxing (buka paket) ya. Buat jaga-jaga aja kalau ada apa-apa biar gampang klaimnya.\n"
        "💳 Buat pesanan COD, pembayarannya langsung ke kurir ya Kak sebelum paketnya dibuka.\n\n"
        "Untuk nomor resinya nanti Syifa infoin menyusul ya Kak. Ditunggu paketnya! ✨"
    )


def bpom_safe():
    return (
        "SUKUMBA sudah terdaftar BPOM ya Kak.\n\n"
        "Produk kami sudah terdaftar BPOM RI MD 071182004300360.\n"
        "SUKUMBA dibuat dari bahan pangan/herbal dan dikonsumsi sesuai aturan minum. "
        "Kalau Kakak punya riwayat penyakit atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis."
    )


def health_risk_warning():
    return (
        "SUKUMBA sudah terdaftar BPOM, Kak. Tapi kalau Kakak punya riwayat tensi tinggi, diabetes, jantung, "
        "atau sedang minum obat rutin dari dokter, sebaiknya lebih hati-hati ya.\n\n"
        "Beri jeda 1-2 jam dari obat dokter, dan kalau kondisi sedang tidak stabil lebih aman konsultasi dulu ke tenaga medis."
    )


def halal_info():
    return (
        "InsyaAllah halal untuk dikonsumsi ya Kak.\n\n"
        "SUKUMBA dibuat dari bahan pangan seperti susu kuda Sumbawa, krimer nabati, padatan susu, dan ekstrak herbal. "
        "Produknya juga sudah terdaftar BPOM RI MD 071182004300360.\n\n"
    )


def diabetes_warning():
    return (
        "SUKUMBA sudah BPOM, Kak, tapi kalau Kakak punya diabetes sebaiknya tetap lebih hati-hati.\n\n"
        "Karena ada kandungan gula alami/laktosa dan karbohidrat, porsinya perlu diatur dan lebih aman konsultasi dulu ke tenaga medis kalau gula darah sedang tidak stabil atau sedang minum obat rutin \U0001f60a"
    )


def komposisi():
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

def isi_box(gram):
    gram = str(gram or '').strip()
    if gram:
        gram_text = gram if re.search(r'\b(gr|gram)\b', gram, re.IGNORECASE) else f"{gram} gram"
        return f"Isi 1 box SUKUMBA {gram_text}, Kak. Aturan minumnya 2 x 2 sendok makan per hari sesudah makan untuk pemulihan."
    return (
        "Untuk isi/berat per box SUKUMBA, data gramnya belum tercantum di sistem Syifa, Kak. "
        "Supaya tidak salah info, Syifa cekkan dulu ke admin ya."
    )


def estimasi_pengiriman():
    return (
        "Untuk pengiriman biasanya memakai JNE REG ya Kak, estimasi sampai sekitar 4-7 hari kerja setelah paket diproses.\n\n"
        "Kalau Kakak ingin cek ongkir, boleh kirim kecamatan, kabupaten/kota, dan provinsinya dulu ya."
    )


def ongkir_info():
    return (
        "Boleh Kak, Syifa bantu cek ongkirnya ya. "
        "Boleh kirim kecamatan, kabupaten/kota, dan provinsi tujuan dulu? "
        "Contoh: Cibinong, Kabupaten Bogor, Jawa Barat."
    )


def kurir_info():
    return "Untuk pengiriman kami biasanya memakai JNE REG."


def kurir_ongkir():
    return ongkir_info()


def testimoni_offer():
    return (
        "Boleh Kak, Syifa kirimkan testimoni customer SUKUMBA ya.\n\n"
        "Kalau Kakak mau, setelah itu Syifa bantu jelaskan manfaat atau aturan minumnya."
    )
