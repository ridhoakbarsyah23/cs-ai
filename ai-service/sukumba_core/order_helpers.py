"""Small order/package helpers shared by routing code."""

import html
import re

from . import templates as fallback_templates


PAYMENT_INFO_UNCONFIGURED = (
    'Informasi rekening belum dikonfigurasi. '
    'Syifa akan bantu konfirmasi rekening pembayaran yang aktif ya Kak.'
)


def compact_text(raw_text):
    text = html.unescape(str(raw_text or '')).lower().strip()
    text = re.sub(r'\s+', ' ', text)
    return re.sub(r'[.!?]+$', '', text)


def detect_package_choice(raw_text):
    lower = compact_text(raw_text)
    lower = re.sub(r'\(?1\s*box\s*/\s*2\s*box\)?', '', lower)
    if re.search(r'\b(?:2|dua)\s*(?:box|bok|paket)\b|\bpaket\s*(?:2|dua)\b|\b159(?:\.?000)?\b|\byang\s+(?:2|dua)\b|\b(?:2|dua)\s+(?:aja|saja)\b', lower):
        return '2 box', 'Rp 159.000'
    if re.search(r'\b(?:1|satu)\s*(?:box|bok|paket)\b|\bpaket\s*(?:1|satu)\b|\b99(?:\.?000)?\b|\byang\s+(?:1|satu)\b|\b(?:1|satu)\s+(?:aja|saja)\b', lower):
        return '1 box', 'Rp 99.000'
    return None, None


def order_prefill_for_choice(raw_text, payment=''):
    package, price = detect_package_choice(raw_text)
    if not package:
        return {}

    quantity = '2' if package == '2 box' else '1'
    payment = (payment or '').upper()
    return {
        'product': f'SUKUMBA {package} - {price}',
        'quantity': quantity,
        'payment': payment,
        'subtotal': price,
    }


def is_payment_method_question(raw_text):
    lower = compact_text(raw_text)
    has_payment = re.search(r'\b(cod|tf|transfer|trf|bayar|bayaran|bayar\s+di\s+tempat|rekening|rek|norek|no\s*rek|nomor\s*rekening|pembayaran)\b', lower)
    if not has_payment:
        return False
    has_question_style = '?' in lower or re.search(
        r'\b(bisa|boleh|minta|mintak|kirim|kirimkan|share|tersedia|ada|support|pakai|menerima|terima|pembayaran|bayar|untuk|kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|gimana|bagaimana|gmn|gmna|baik|ok|oke|siap|iya|ya|segera|nanti|besok|akan|sudah|udah|mau)\b',
        lower,
    )
    return bool(
        has_question_style
        or re.fullmatch(r'((untuk|mau)\s+)?(cod|tf|transfer|trf|bayar|pembayaran|cod bisa|tf bisa|transfer bisa)( kak)?', lower)
    )

def transfer_info_reply(payment_info=PAYMENT_INFO_UNCONFIGURED):
    payment_info = payment_info or PAYMENT_INFO_UNCONFIGURED
    return (
        "Bisa transfer ke rekening berikut ya Kak:\n\n"
        f"{payment_info}\n\n"
        "Kalau sudah transfer, boleh kirim bukti transaksinya di sini ya Kak."
    )


def transfer_followup_reply():
    return (
        "Siap Kak, terima kasih. Setelah transfer, boleh kirim bukti transaksinya di sini ya. "
        "Nanti Syifa bantu teruskan untuk diproses."
    )


def payment_method_reply(raw_text, payment_info=PAYMENT_INFO_UNCONFIGURED):
    payment_info = payment_info or PAYMENT_INFO_UNCONFIGURED
    lower = compact_text(raw_text)
    asks_cod = re.search(r'\b(cod|bayar\s+di\s+tempat)\b', lower)
    asks_transfer = re.search(r'\b(tf|transfer|trf|rekening|rek|norek|no\s*rek|nomor\s*rekening)\b', lower)
    asks_account = re.search(r'[?]|\b(kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|no\s*rek|nomor\s*rekening)\b', lower)
    transfer_followup = asks_transfer and re.search(r'\b(habis\s+ini|setelah\s+ini|sudah|udah)\b', lower)
    if transfer_followup and not asks_account:
        return transfer_followup_reply()

    if asks_cod and asks_transfer:
        return (
            "Bisa Kak, pembayaran tersedia COD dan transfer. Untuk COD, bayarnya ke kurir saat paket sampai; "
            "total akhirnya Syifa bantu hitungkan setelah alamat lengkap karena ongkir dan biaya COD menyesuaikan wilayah.\n\n"
            + transfer_info_reply(payment_info)
        )
    if asks_cod:
        return (
            "Bisa COD ya Kak. Nanti bayarnya ke kurir saat paket sampai. "
            "Total akhirnya Syifa bantu hitungkan setelah alamat lengkap, karena ongkir dan biaya COD menyesuaikan wilayah.\n\n"
            "Kalau mau lanjut, Kakak boleh pilih paket 1 box atau 2 box, lalu kirim alamat lengkap dulu ya."
        )
    if asks_transfer:
        return transfer_info_reply(payment_info)
    return (
        "Bisa Kak, pembayaran tersedia COD dan transfer. "
        "Kalau Kakak mau order, Syifa bantu arahkan pilih paket dan cek totalnya."
    )


def is_package_choice_request(raw_text):
    package, _ = detect_package_choice(raw_text)
    if not package:
        return False

    lower = compact_text(raw_text)
    return bool(re.search(r'\b(yang|ambil|mau|pilih|pesan|order|paket|box|bok|aja|saja|cod|tf|transfer)\b', lower))


def is_package_recommendation_request(raw_text):
    lower = compact_text(raw_text)
    return bool(re.search(
        r'\b('
        r'pilihan(?:\s*nya)?\s+(apa|apa\s+saja|apa\s+aja|gimana|bagaimana)|'
        r'opsi(?:\s*nya)?\s+(apa|apa\s+saja|apa\s+aja|gimana|bagaimana)|'
        r'ada\s+pilihan\s+(apa|apa\s+saja|apa\s+aja)|'
        r'pilih(?:kan)?\s+(paket|produk)(?:nya)?|pilihan\s+paket|rekomendasi(?:nya)?(?:\s+(paket|produk))?|'
        r'rekomendasikan(?:\s+(paket|produk)(?:nya)?)?|saran(?:nya)?(?:\s+(paket|produk))?|'
        r'(rekomendasi|rekomendasinya|saran|sarannya).{0,30}(apa|gimana|bagaimana|dong|kak|ambil|diambil|pilih|dibeli|pesan)?|'
        r'(sebaiknya|bagusnya|mending|baiknya).{0,30}(ambil|pilih|pesan|beli)|'
        r'(yang\s+)?bisa\s+diambil|'
        r'(paket|produk)(?:nya)?\s+(yang\s+)?(pas|cocok|bagus|recommended|rekomendasi)|'
        r'bagusnya\s+(ambil|pilih)\s+(yang\s+)?mana|'
        r'enaknya\s+(ambil|pilih)\s+(yang\s+)?mana|'
        r'ambil\s+paket\s+(yang\s+)?mana|'
        r'diarah(?:kan|in)\s+(ke\s+)?(pilihan\s+)?paket'
        r')\b',
        lower
    ))


def _context_text(profile=None, history=None, raw_text=''):
    parts = [str(raw_text or '')]
    if isinstance(profile, dict):
        for key in (
            'summary', 'complaint', 'complaint_detail', 'consultation_topic', 'consultation_goal',
            'duration', 'diabetes', 'hypertension', 'heart_issue', 'medication',
        ):
            value = profile.get(key)
            if value:
                parts.append(str(value))
    for item in history or []:
        if isinstance(item, dict):
            content = item.get('content')
            if content:
                parts.append(str(content))
    return compact_text(' '.join(parts))



def _consultation_family_from_text(text):
    lower = compact_text(text)
    if re.search(r'\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|kembung|begah|mual|enek|eneg|asam\s+naik|sendawa|mulut\s+pahit)\b', lower):
        return 'digestive'
    if re.search(r'\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|keram|sendi|otot|kesemutan|kebas|lutut|betis|pinggang|punggung|bahu|kaki|telapak\s+kaki)\b', lower):
        return 'pain'
    if re.search(r'\b(vitalitas|ereksi|gairah|libido|cepat\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang)|loyo|letoy)\b', lower):
        return 'male_vitality'
    if re.search(r'\b(stamina|capek|lelah|lemes|kurang\s+tenaga|drop)\b', lower):
        return 'stamina'
    return ''


def _active_consultation_family(profile=None, history=None, raw_text=''):
    profile = profile if isinstance(profile, dict) else {}
    direct_family = _consultation_family_from_text(' '.join([
        str(raw_text or ''),
        str(profile.get('complaint') or ''),
        str(profile.get('complaint_detail') or ''),
        str(profile.get('consultation_goal') or ''),
    ]))
    if direct_family:
        return direct_family

    topic = str(profile.get('consultation_topic') or '').lower()
    if topic == 'male_vitality':
        return 'male_vitality'
    if topic in {'general_health', 'stamina_general', 'digestive'}:
        return topic

    for item in reversed(history or []):
        if not isinstance(item, dict) or item.get('role') != 'user':
            continue
        family = _consultation_family_from_text(item.get('content', ''))
        if family:
            return family
    return ''


def _digestive_package_recommendation(context):
    lower = compact_text(context)
    detail = ''
    if re.search(r'\b(perih|ulu\s+hati|dada\s+panas|heartburn)\b', lower):
        detail = 'perih/nyeri ulu hati atau dada panas'
    elif re.search(r'\b(asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas)\b', lower):
        detail = 'asam naik, sendawa, atau mulut pahit'
    elif re.search(r'\b(kembung|begah)\b', lower):
        detail = 'kembung/begah'
    elif re.search(r'\b(mual|enek|eneg)\b', lower):
        detail = 'mual/enek'
    trigger = ''
    if re.search(r'\btelat\s+makan|belum\s+makan\b', lower):
        trigger = 'telat makan'
    elif re.search(r'\bkopi\b', lower):
        trigger = 'kopi'
    elif re.search(r'\bpedas|makanan\s+asam|minuman\s+asam\b', lower):
        trigger = 'makanan pedas/asam'
    elif re.search(r'\bstres|stress\b', lower):
        trigger = 'stres'
    detail_text = f' dengan keluhan {detail}' if detail else ''
    trigger_text = f' yang sering kepicu {trigger}' if trigger else ''
    return (
        f"Kalau konteksnya maag/asam lambung{detail_text}{trigger_text}, Syifa posisikan Sukumba sebagai support stamina dan daya tahan tubuh ya Kak, bukan pengganti obat lambung.\n\n"
        "Untuk mulai coba, lebih aman 1 box dulu dan diminum 2x sehari sesudah makan. Tetap jaga makan teratur, kurangi kopi/pedas/asam dulu, dan jangan rebahan 2-3 jam setelah makan. "
        "Kalau ada sesak, muntah darah, BAB hitam, muntah terus, nyeri berat, atau berat badan turun, sebaiknya periksa ke tenaga medis. Mau Syifa bantu proses 1 box dulu, Kak?"
    )


def _pain_area_from_context(context):
    lower = compact_text(context)
    checks = [
        ('lutut', r'\blutut\b|\bdengkul\b'),
        ('pinggang', r'\bpinggang\b|\bpinggul\b'),
        ('punggung', r'\bpunggung\b'),
        ('betis', r'\bbetis\b'),
        ('telapak kaki', r'\btelapak\s+kaki\b'),
        ('kaki', r'\bkaki\b|\bpaha\b'),
        ('bahu/tangan', r'\bbahu\b|\bpundak\b|\btangan\b'),
        ('sendi', r'\bsendi\b'),
        ('otot', r'\botot\b'),
    ]
    for label, pattern in checks:
        if re.search(pattern, lower):
            return label
    return ''


def _pain_timing_hint(context):
    lower = compact_text(context)
    if re.search(r'\bnaik\s*turun\s*tangga|\btangga\b|\bditekuk\b|\bmenekuk\b|\bjongkok\b', lower):
        return 'gerakan seperti naik-turun tangga/ditekuk'
    if re.search(r'\bduduk\s+lama|\bhabis\s+duduk|\bkelamaan\s+duduk', lower):
        return 'duduk lama'
    if re.search(r'\bberdiri\s+lama|\bhabis\s+berdiri|\bjalan\s+jauh|\bhabis\s+jalan', lower):
        return 'jalan atau berdiri lama'
    if re.search(r'\bangkat\s+berat|\bmembungkuk|\bbungkuk', lower):
        return 'membungkuk atau angkat berat'
    if re.search(r'\bsetelah\s+(aktivitas|aktifitas|kerja)|\bhabis\s+(aktivitas|aktifitas|kerja)', lower):
        return 'setelah aktivitas'
    if re.search(r'\bbangun\s+tidur|\bpagi\b', lower):
        return 'pagi/bangun tidur'
    return ''


def _male_vitality_package_recommendation(context):
    lower = compact_text(context)
    if re.search(r'\b(cepat\s+keluar|cepet\s+keluar|ejakulasi|keluar\s+cepat|gampang\s+keluar)\b', lower):
        detail = 'keluhan cepat keluar/stamina hubungan'
        focus = 'support stamina hubungan, kondisi badan lebih prima, dan pemakaian rutin'
    elif re.search(r'\b(ereksi|kurang\s+keras|tidak\s+keras|gak\s+keras|ga\s+keras|loyo|letoy|burung|mr\.?\s*p|alat\s+vital)\b', lower):
        detail = 'ereksi/keras yang kurang maksimal'
        focus = 'support stamina, energi, dan vitalitas pria'
    elif re.search(r'\b(gairah|libido|kurang\s+bergairah|malas\s+hubungan)\b', lower):
        detail = 'gairah/libido yang menurun'
        focus = 'support stamina, energi, dan kondisi tubuh lebih prima'
    elif re.search(r'\b(stamina\s+(pria|hubungan|ranjang)|kurang\s+greng|kurang\s+joss|kurang\s+jos|kurang\s+mantap|kurang\s+perkasa|greng|joss|jos|mantap|perkasa)\b', lower):
        detail = 'stamina hubungan/vitalitas pria'
        focus = 'support stamina, pemulihan tenaga, dan vitalitas pria'
    else:
        detail = 'vitalitas pria'
        focus = 'support stamina dan vitalitas pria'
    return (
        f"Kalau konteksnya {detail}, Syifa posisikan Sukumba untuk {focus}, bukan obat kuat instan ya Kak.\n\n"
        "Untuk program rutin, Syifa lebih rekomendasikan 2 box promo supaya stoknya cukup dan lebih hemat. "
        "Kalau Kakak mau coba ringan dulu, 1 box juga bisa. Mau Syifa bantu arahkan 1 box dulu atau 2 box promo?"
    )


def _pain_package_recommendation(context):
    area = _pain_area_from_context(context)
    timing = _pain_timing_hint(context)
    timing_text = f' terutama saat {timing}' if timing else ''
    long_or_frequent = bool(re.search(r'\b\d{1,2}\s*(minggu|bulan|tahun|thn|th)\b|\bsering\b|\brutin\b|\bkambuh\b', context))
    if area == 'lutut':
        package_line = 'Untuk awal, Syifa sarankan 1 box dulu, Kak. Kalau lututnya sudah sering kambuh atau aktivitas harian banyak naik-turun tangga, 2 box promo lebih pas untuk pemakaian lanjutan.'
        return (
            f"Kalau fokusnya pegal/linu di lutut{timing_text} dan tidak ada tanda berat, arahnya bisa mulai dari support pemulihan badan sambil aktivitas lutut jangan dipaksa dulu.\n\n"
            f"{package_line} Sukumba diminum 2x sehari sesudah makan. Mau mulai 1 box dulu atau ambil 2 box promo?"
        )
    if area in {'pinggang', 'punggung'}:
        return (
            f"Kalau keluhannya di {area}{timing_text} dan tidak ada tanda berat, biasanya perlu dibantu dari istirahat cukup, kurangi posisi yang memicu, dan jangan angkat berat dulu.\n\n"
            "Saran Syifa, mulai 1 box dulu untuk lihat respons badan. Kalau keluhannya sering muncul saat kerja/aktivitas atau sudah beberapa minggu, 2 box promo lebih hemat untuk pemakaian rutin. Mau mulai 1 box dulu atau 2 box promo?"
        )
    if area in {'betis', 'kaki', 'telapak kaki'}:
        return (
            f"Kalau pegal/linunya lebih terasa di {area}{timing_text} dan tidak ada tanda berat, bisa dibantu dari istirahat cukup, jangan terlalu dipaksa berdiri/jalan jauh dulu, dan support stamina tubuh.\n\n"
            "Untuk mulai, 1 box dulu sudah cukup untuk coba rutin. Kalau aktivitas harian banyak jalan/berdiri atau keluhan sering kambuh, 2 box promo lebih hemat. Mau ambil 1 box dulu atau 2 box promo?"
        )
    if area == 'bahu/tangan':
        return (
            f"Kalau keluhannya di bahu/tangan{timing_text} dan tidak ada tanda berat, sementara hindari beban berlebih dan gerakan yang memicu dulu ya Kak.\n\n"
            "Sukumba bisa jadi support stamina dan badan terasa lebih enak saat aktivitas. Syifa sarankan 1 box dulu; kalau keluhan sering berulang, 2 box promo lebih hemat untuk rutin. Mau mulai yang 1 box dulu?"
        )
    if area in {'sendi', 'otot'}:
        return (
            f"Kalau keluhan pegal/linu lebih terasa di {area}{timing_text} dan tidak ada tanda berat, arahnya bisa dibantu dari istirahat cukup, aktivitas jangan dipaksa, dan support pemulihan badan.\n\n"
            "Sukumba bisa jadi support stamina, daya tahan tubuh, dan membantu badan terasa lebih enak saat aktivitas. Untuk awal, Syifa sarankan 1 box dulu. Kalau keluhan sering kambuh atau sudah beberapa minggu, 2 box promo lebih pas untuk pemakaian lanjutan. Mau mulai 1 box atau 2 box promo?"
        )
    return (
        "Kalau dari keluhan pegal/linu tadi dan tidak ada tanda berat, Syifa sarankan mulai dari 1 box dulu, Kak, untuk coba rutin sambil lihat respons badan.\n\n"
        "Sukumba bisa jadi support stamina, daya tahan tubuh, dan membantu badan terasa lebih enak saat aktivitas. "
        "Kalau keluhannya sudah sering atau mau stok lebih hemat, 2 box promo juga lebih pas untuk pemakaian lanjutan. Mau mulai 1 box dulu atau ambil 2 box promo?"
    )


def package_recommendation_reply(raw_text, profile=None, history=None):
    context = _context_text(profile, history, raw_text)
    profile = profile if isinstance(profile, dict) else {}
    active_family = _active_consultation_family(profile, history, raw_text)
    risk_values = [
        str(profile.get('diabetes') or '').lower(),
        str(profile.get('hypertension') or '').lower(),
        str(profile.get('heart_issue') or '').lower(),
        str(profile.get('medication') or '').lower(),
    ]
    has_positive_risk = any(value and not re.search(r'\b(tidak|tdk|gak|ga|nggak|ngga|belum|normal|aman)\b', value) for value in risk_values)
    has_unknown_risk_context = (
        not any(risk_values)
        and re.search(r'\b(diabetes|gula\s+darah|tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|obat\s+dokter)\b', context)
    )
    has_risk = has_positive_risk or has_unknown_risk_context
    has_clear_need = re.search(
        r'\b(stamina|vitalitas|loyo|kurang\s+tenaga|pegal|linu|nyeri|sendi|otot|kesemutan|kebas|capek|lelah|pemulihan|program|keluhan)\b',
        context,
    )
    duration_text = str(profile.get('duration') or '').lower()
    if not duration_text:
        match = re.search(r'\b(\d{1,2})\s*(hari|harian|minggu|mingguan|bulan|bulanan|tahun|tahunan|thn|th)\b', context)
        if match:
            unit = match.group(2)
            duration_text = f"{match.group(1)} {unit}"
    has_short_duration = re.search(r'\b\d{1,2}\s*hari', duration_text)
    has_longer_duration = re.search(r'\b\d{1,2}\s*(minggu|bulan|tahun|thn|th)', duration_text)
    has_strong_program_need = re.search(
        r'\b(vitalitas|loyo|kurang\s+tenaga|pemulihan|program|sudah\s+lama|minggu|bulan|tahun|rutin)\b',
        context,
    ) or has_longer_duration
    has_pain_need = re.search(r'\b(pegal|linu|nyeri|sendi|otot|kesemutan|kebas)\b', context)
    has_digestive_need = active_family == 'digestive' or re.search(r'\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|kembung|begah|mual|enek|eneg|asam\s+naik|sendawa|mulut\s+pahit)\b', context)

    if has_risk:
        return (
            "Kalau ada riwayat tensi, diabetes, jantung, atau obat rutin, Syifa sarankan mulai lebih hati-hati ya Kak.\n\n"
            "Untuk awal bisa ambil 1 box dulu sambil lihat kecocokan tubuh, dan kalau kondisi sedang tidak stabil lebih aman konsultasi tenaga medis dulu."
        )

    if has_digestive_need:
        return _digestive_package_recommendation(context)

    if active_family == 'pain' or has_pain_need:
        return _pain_package_recommendation(context)

    if active_family == 'male_vitality' or has_strong_program_need:
        return _male_vitality_package_recommendation(context)

    if has_short_duration and has_clear_need:
        return (
            "Kalau keluhannya masih hitungan hari, bisa mulai dari 1 box dulu ya Kak untuk lihat kecocokan tubuh.\n\n"
            "1 box. Kalau Kakak mau stok lebih hemat untuk konsumsi rutin, 2 box juga bisa. "
            "Mau Syifa bantu proses yang 1 box atau 2 box?"
        )

    if has_clear_need:
        return (
            "Kalau melihat kebutuhan Kakak, paling pas mulai dari 2 box supaya pemakaiannya lebih rutin dan lebih hemat.\n\n"
            "Tapi kalau Kakak baru mau coba dulu, 1 box juga aman untuk awal. Mau Syifa bantu proses yang 1 box atau 2 box?"
        )

    return (
        "Biar Syifa rekomendasikan lebih pas, Kakak mau pakai Sukumba untuk stamina/vitalitas, badan pegal-capek, atau sekadar penjagaan tubuh?\n\n"
        "Patokannya: 1 box cocok untuk coba dulu, 2 box lebih hemat untuk pemakaian rutin."
    )



def contextual_price_reply(raw_text, profile=None, history=None):
    """Return the fixed price list when a consultation is already active."""
    lower = compact_text(raw_text)
    if not re.search(r'\b(harga|harganya|berapa\s+harg|promo|paket|price|biaya)\b|\b(paket(?:nya)?\s*berapa|berapa\s+paket)\b', lower):
        return ''

    context = _context_text(profile, history, raw_text)
    profile = profile if isinstance(profile, dict) else {}
    consultation_active = (
        profile.get('active_flow') == 'consultation'
        or profile.get('conversation_mode') == 'consultation'
        or bool(profile.get('consultation_topic'))
        or bool(profile.get('complaint'))
        or bool(profile.get('complaint_detail'))
        or re.search(r'\b(keluhan|konsultasi|pegal|linu|nyeri|sendi|otot|capek|lelah|stamina|vitalitas|ereksi|loyo|cepat\s+keluar|diabetes|tensi|jantung)\b', context)
    )
    if not consultation_active:
        return ''
    return fallback_templates.promo_sukumba()

def _prefill_order_form(form, package='', payment=''):
    result = str(form or '')
    if package:
        if 'Paket (1 box/2 box):\r\n' in result:
            result = result.replace('Paket (1 box/2 box):\r\n', f'Paket (1 box/2 box): {package}\r\n')
        elif 'Paket (1 box/2 box):\n' in result:
            result = result.replace('Paket (1 box/2 box):\n', f'Paket (1 box/2 box): {package}\n')
        elif 'Paket (1 box/2 box):' in result:
            result = result.replace('Paket (1 box/2 box):', f'Paket (1 box/2 box): {package}', 1)
    if payment:
        if 'TF/COD:\r\n' in result:
            result = result.replace('TF/COD:\r\n', f'TF/COD: {payment}\r\n')
        elif 'TF/COD:\n' in result:
            result = result.replace('TF/COD:\n', f'TF/COD: {payment}\n')
        elif 'TF/COD:' in result:
            result = result.replace('TF/COD:', f'TF/COD: {payment}', 1)
        result = result.replace('Pembayaran: COD/TRF', f'Pembayaran: {payment}')
    return result

def _natural_order_data_prompt(payment_label=''):
    payment_hint = ''
    if payment_label:
        payment_hint = f" Pembayaran Syifa catat {payment_label.upper()}."
    else:
        payment_hint = " Pembayarannya boleh sekalian ditulis COD atau transfer."

    return (
        "Biar Syifa rapikan ordernya, Kakak cukup kirim nama penerima, nomor HP, "
        "dan alamat lengkapnya ya: jalan/patokan, kecamatan, kab/kota, provinsi."
        f"{payment_hint}\n\n"
        "Boleh diketik bebas, contoh:\n"
        "Ridho 0813xxxx jalan perwira no 22 kec purwokerto timur kab banyumas prov jateng"
    )


def package_choice_reply(raw_text, order_form_renderer, default_payment=''):
    package, price = detect_package_choice(raw_text)
    if not package:
        return order_form_renderer("Siap Kak, Syifa bantu pemesanan ya. Boleh lengkapi form berikut, termasuk pilihan paket 1 box atau 2 box di bagian keluhan/catatan.")

    lower = compact_text(raw_text)
    payment = default_payment.lower()
    if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', lower) or payment == 'cod':
        return (
            f"Siap Kak, {package} COD ya.\n\n"
            f"Untuk {package} harganya {price}. "
            "Total COD nanti dihitung setelah alamat lengkap karena ongkir menyesuaikan wilayah.\n\n"
            + _natural_order_data_prompt("COD")
        )

    if re.search(r'\b(tf|transfer)\b', lower) or payment in {'tf', 'transfer'}:
        return (
            f"Siap Kak, {package} transfer ya.\n\n"
            f"Untuk {package} harganya {price}. "
            "Ongkir menyesuaikan alamat tujuan.\n\n"
            + _natural_order_data_prompt("TRF")
        )

    return (
        f"Siap Kak, ambil {package} ya. Untuk {package} harganya {price}.\n\n"
        + _natural_order_data_prompt("")
    )
