"""Fallback CS Syifa message templates.

Dynamic templates from the admin panel still take precedence in ai_service_v2.py.
This module only stores stable fallback copy so routing code does not have to
own long message bodies.
"""

import re


PROMO_GREETING_BODY = """Kakak bisa otomatis mendapatkan PROMO kami jika melengkapi data di bawah ini ya.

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

Cukup klik iklan 1 kali saja ya Kak, agar tidak terjadi error/double data.

Kalau boleh tahu, keluhan Kakak apa ya?..."""


def promo_greeting_opening(raw_text):
    if re.search(r'assalamu?alaikum|assalamualaikum', str(raw_text or ''), re.IGNORECASE):
        return "Waalaikumsalam Kak, salam kenal ini dengan CS Syifa."
    return "Hallo Kak, salam kenal ini dengan CS Syifa."


def promo_greeting_form(raw_text=''):
    return f"{promo_greeting_opening(raw_text)}\n\n{PROMO_GREETING_BODY}"


def greeting(raw_text, greeting_label):
    label = str(greeting_label or 'Halo').strip().lower()
    if label == 'salam':
        opening = "Waalaikumsalam Kak, salam kenal ini dengan CS Syifa."
    elif label == 'pagi':
        opening = "Pagi Kak, salam kenal ini dengan CS Syifa."
    elif label == 'siang':
        opening = "Siang Kak, salam kenal ini dengan CS Syifa."
    elif label == 'sore':
        opening = "Sore Kak, salam kenal ini dengan CS Syifa."
    elif label == 'malam':
        opening = "Malam Kak, salam kenal ini dengan CS Syifa."
    else:
        opening = "Halo Kak, salam kenal ini dengan CS Syifa."

    return f"{opening} Ada yang bisa saya bantu?"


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
    opening = intro or "Baik Kak, untuk order silakan lengkapi datanya ya."
    return (
        f"{opening}\n\n"
        "Nama:\n"
        "Alamat lengkap (nama jalan, No. rumah, patokan):\n"
        "RT/RW:\n"
        "Kelurahan:\n"
        "Kecamatan:\n"
        "Kabupaten/Kota:\n"
        "Provinsi:\n"
        "Usia:\n"
        "Keluhan/sakit yang dirasakan:\n"
        "Paket (1 box/2 box):\n"
        "No. Hp:\n\n"
        "TF/COD:\n\n"
        "Terima kasih."
    )


def transfer_info(payment_info='BCA a.n. ARYANNA HASNA KHUMAIRA\n0463343991'):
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
        "Baik Kak, saya bisa memahami keluhan yang Kakak alami.\n\n"
        "Saya doakan semoga ini bisa menjadi ikhtiar yang baik dan cocok untuk membantu kondisi Kakak yaa\U0001f932"
    )


def order_success():
    return (
        "Terima kasih sudah order, Kak. Pesanan langsung kami proses yaa \U0001f60a\n\n"
        "1. Harap lakukan pembayaran sebelum paket dibuka sesuai peraturan ekspedisi.\n"
        "2. Video saat Kakak buka paket untuk klaim garansi jika toko kami salah kirim produk. Video buka paket wajib ada ya Kak.\n"
        "3. Resi akan dikirim H+3 setelah melakukan pemesanan.\n"
        "4. Orderan tidak bisa dibatalkan karena telah ada akad jual-beli.\n"
        "5. Estimasi sampai 4-7 hari.\n"
        "6. Resi akan dikirim oleh CS Syifa.\n"
        "7. Dapatkan harga lebih murah setelah Kakak menerima paket pertama ini ya.\n\n"
        "Tidak perlu khawatir belanja di toko kami. Kami berjualan sudah dari tahun 2019 dan Alhamdulillah selalu amanah \U0001f495\n\n"
        "Terima kasih Kakak. Sehat selalu dan semoga dilimpahkan rezekinya."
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
        "Untuk isi/berat per box SUKUMBA, data gramnya belum tercantum di sistem saya, Kak. "
        "Supaya tidak salah info, saya cekkan dulu ke admin ya."
    )


def estimasi_pengiriman():
    return (
        "Untuk pengiriman biasanya memakai JNE REG ya Kak, estimasi sampai sekitar 4-7 hari kerja setelah paket diproses.\n\n"
        "Kalau Kakak ingin cek ongkir, boleh kirim kecamatan, kabupaten/kota, dan provinsinya dulu ya."
    )


def ongkir_info():
    return (
        "Boleh Kak, saya bantu cek ongkirnya ya. "
        "Boleh kirim kecamatan, kabupaten/kota, dan provinsi tujuan dulu? "
        "Contoh: Cibinong, Kabupaten Bogor, Jawa Barat."
    )


def kurir_info():
    return "Untuk pengiriman kami biasanya memakai JNE REG."


def kurir_ongkir():
    return ongkir_info()


def testimoni_offer():
    return (
        "Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.\n\n"
        "Kalau Kakak mau, setelah itu saya bantu jelaskan manfaat atau aturan minumnya."
    )
