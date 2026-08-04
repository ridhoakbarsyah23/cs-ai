"""Male-health agent with deterministic-first and LLM fallback behavior."""

import html
import re
from dataclasses import dataclass
from typing import Callable


@dataclass(frozen=True)
class MaleHealthAgentDeps:
    normalize_profile: Callable
    deterministic_consult_reply: Callable
    extract_blood_pressure: Callable
    deterministic_safe_reply: Callable
    is_consultation_request: Callable
    has_male_health_signal: Callable
    has_consultation_context: Callable
    is_short_acknowledgement: Callable
    get_product_info: Callable
    profile_to_prompt: Callable
    active_context_prompt: Callable
    detect_red_flags: Callable
    call_llm: Callable
    tone_guide: str
    contextual_reply_guide: str


def reply(msg, history, cfg, profile=None, knowledge_context='', deps=None):
    """Handle a health consultation, falling back to the configured LLM."""

    if deps is None:
        raise ValueError('MaleHealthAgentDeps is required')

    lower = html.unescape(str(msg or '')).lower().strip()
    profile = deps.normalize_profile(profile)

    deterministic_reply = deps.deterministic_consult_reply(msg, history, profile)
    if deterministic_reply:
        return deterministic_reply

    bp = deps.extract_blood_pressure(msg)
    if bp:
        return deps.deterministic_safe_reply(msg, 'male_health', profile, history)

    if deps.is_consultation_request(msg) and not deps.has_male_health_signal(msg):
        return (
            "Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? "
            "Nanti saya arahin dari kondisinya dulu."
        )

    if re.search(r'\b(mual|pusing|sakit\s+kepala)\b', lower):
        return (
            "Saya pahami Kak. Kalau mual dan pusing sering muncul, apalagi ada riwayat tensi atau sering begadang, "
            "lebih aman cek tekanan darah dan pola makannya dulu. Biasanya keluhan muncul kapan, dan tensi terakhir berapa?"
        )

    if re.search(r'\b(begadang|kurang\s+tidur|susah\s+tidur)\b', lower) and deps.has_consultation_context(history, profile):
        return (
            "Baik Kak, sering begadang bisa ikut memengaruhi stamina dan vitalitas. "
            "Pola tidur Kakak biasanya berapa jam, merokok atau tidak, dan akhir-akhir ini banyak stres?"
        )

    if re.search(r'\b(begadang|kurang\s+tidur|susah\s+tidur)\b', lower):
        return (
            "Begadang memang bisa bikin badan drop, pusing, dan gampang tidak enak badan, Kak. "
            "Untuk sekarang fokusnya mual/pusing dulu ya, sambil pelan-pelan perbaiki tidur dan makan teratur."
        )

    has_known_complaint = (
        bool(profile.get('complaint') or profile.get('complaint_detail'))
        or deps.has_male_health_signal(msg)
    )
    if not has_known_complaint and (
        deps.is_short_acknowledgement(msg)
        or re.search(r'\b(tensi|hipertensi|darah tinggi|diabetes|gula darah|jantung|rokok|merokok|tidak|nggak|gak|ga)\b', lower)
    ):
        return "Siap Kak. Supaya saya arahin tepat, keluhan utama yang ingin dibantu apa dan sudah berapa lama?"

    if deps.has_male_health_signal(msg) and not profile.get('duration'):
        return "Saya pahami Kak, vitalitas/ereksi terasa kurang maksimal. Usia Kakak berapa, dan keluhan ini sudah berapa lama?"

    product_info = deps.get_product_info()
    profile_context = deps.profile_to_prompt(profile)
    active_context = deps.active_context_prompt(msg, profile, history)
    red_flag_note = ''
    if deps.detect_red_flags(msg):
        red_flag_note = (
            "\nCustomer menyebut red flag. Sarankan cek dokter/tenaga medis "
            "dan tawarkan sambungkan ke CS manusia."
        )

    system = f"""{deps.tone_guide}
{deps.contextual_reply_guide}
Kamu adalah "CS Herbal Pria" untuk {cfg['name']}, produk susu kuda Sumbawa/herbal stamina.
Tugas utama: konsultasi kesehatan pria dengan sopan, natural, dan baru arahkan ke penjualan setelah konteks cukup.

Gaya bahasa:
- Panggil customer "Kak".
- Pahami slang customer seperti "burung loyo", "letoy", "kurang greng"; jangan ikut terlalu vulgar.
- Setelah memahami slang, gunakan bahasa elegan: ereksi, vitalitas pria, stamina hubungan, gairah, ejakulasi cepat.
- Jangan pernah bilang "aku catat", "saya catat", atau memberi tahu ada memory permanent.
- Jawaban singkat, hangat, tidak menggurui. Maksimal 3 kalimat.
- Kalau customer hanya bilang "kesehatan pria" atau "stamina pria", jangan langsung asumsi masalah ereksi. Tanyakan dulu bagian yang ingin dibantu.
- Kalau keluhan customer mual, pusing, begadang, tensi, atau keluhan umum, jangan geser paksa ke ereksi/vitalitas.
- Jangan klaim Sukumba mengurangi/menyembuhkan mual, pusing, hipertensi, diabetes, atau penyakit tertentu.

Flow konsultasi natural:
- Tanya maksimal 1-2 hal per balasan.
- Prioritas data: usia, keluhan utama, durasi, diabetes/tensi/jantung/obat rutin, pola tidur, rokok, stres.
- Ikuti fakta customer apa adanya. Jika customer bilang 1 minggu, jangan ubah menjadi bulanan/tahunan; jika durasi belum disebut, jangan menebak durasi.
- Jangan menyebut keluhan baru yang belum customer sebut. Gunakan keluhan utama dan durasi dari konteks customer.
- Kalau data belum cukup, jangan langsung jualan keras.
- Kalau konteks sudah cukup, berikan edukasi ringan lalu rekomendasi direct.
- Jangan tanya data order satu per satu. Kalau customer siap order, kirim form order lengkap dan minta customer mengisinya.

Aturan klaim:
- Jangan overclaim. Hindari kata: menyembuhkan, pasti sembuh, dijamin keras, obat kuat, impoten sembuh total.
- Boleh gunakan: membantu stamina, energi, vitalitas, pemulihan tubuh, dan kondisi tubuh lebih prima.
- Aturan konsumsi resmi: 2x sehari sesudah makan.
- Jika customer siap order, jangan kumpulkan semua data sekaligus. Order flow terstruktur akan meminta data satu per satu.
- Untuk promo seperti gratis ongkir, free konsultasi, dan bonus produk lain, sampaikan bahwa CS manusia bisa bantu cek detail promo aktif.

Red flag medis:
- Jika ada nyeri dada, riwayat jantung berat, obat nitrat/isosorbid, sesak, pingsan, stroke, nyeri berat, atau ereksi lebih dari 4 jam, sarankan cek dokter dan tawarkan disambungkan ke CS manusia.

Konteks customer yang sudah diketahui:
{profile_context}

Konteks aktif yang harus diikuti:
{active_context or '- Belum ada konteks aktif yang cukup jelas.'}

Informasi produk:
{product_info}

Konteks tambahan:
{knowledge_context[:1800]}
{red_flag_note}"""

    messages = [{'role': 'system', 'content': system}]
    for item in history[-8:]:
        if item.get('role') in {'user', 'assistant'}:
            messages.append({'role': item['role'], 'content': item['content']})
    messages.append({'role': 'user', 'content': msg})
    return deps.call_llm(messages, cfg)
