"""Male-health agent with deterministic-first and LLM fallback behavior."""

import html
import re
from dataclasses import dataclass
from typing import Callable

from .consultation_policy import (
    build_consultation_generation_context,
    llm_first_prompt_note,
    should_use_llm_first,
)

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



    bp = deps.extract_blood_pressure(msg)
    if bp:
        return deps.deterministic_safe_reply(msg, 'male_health', profile, history)

    if deps.is_consultation_request(msg) and not deps.has_male_health_signal(msg):
        return (
            "Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? "
            "Nanti Syifa arahin dari kondisinya dulu."
        )

    generation_context = build_consultation_generation_context(msg, history, profile)
    llm_first = should_use_llm_first(generation_context)
    deterministic_reply = deps.deterministic_consult_reply(msg, history, profile)
    if deterministic_reply and not llm_first:
        return deterministic_reply

    # Hardcoded regexes for mual, pusing, begadang removed to allow LLM to handle nuanced context natively.

    has_known_complaint = (
        bool(profile.get('complaint') or profile.get('complaint_detail'))
        or deps.has_male_health_signal(msg)
    )
    if not has_known_complaint and (
        deps.is_short_acknowledgement(msg)
        or re.search(r'\b(tensi|hipertensi|darah tinggi|diabetes|gula darah|jantung|rokok|merokok|tidak|nggak|gak|ga)\b', lower)
    ):
        return "Siap Kak. Supaya Syifa arahin tepat, keluhan utama yang ingin dibantu apa dan sudah berapa lama?"

    if deps.has_male_health_signal(msg) and not profile.get('duration') and not llm_first:
        return "Syifa paham Kak, vitalitas/ereksi terasa kurang maksimal. Usia Kakak berapa, dan keluhan ini sudah berapa lama?"

    product_info = deps.get_product_info()
    profile_context = deps.profile_to_prompt(profile)
    active_context = deps.active_context_prompt(msg, profile, history)
    red_flag_note = ""
    nerve_context_note = llm_first_prompt_note(generation_context)
    if deps.detect_red_flags(msg):
        red_flag_note = (
            "\nCustomer menyebut red flag. Sarankan cek dokter/tenaga medis "
            "dan tawarkan sambungkan ke CS manusia."
        )

    existing_summary = profile.get('summary', '') if isinstance(profile, dict) else ''
    summary_note = f"\nRingkasan Percakapan Sebelumnya (History Jangka Panjang):\n{existing_summary}\n" if existing_summary else ""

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

Penanganan Khusus (Konteks Random & Keluhan Umum):
- Jika user menanyakan hal di luar topik (misal: politik, puisi, hal random), tolak dengan sangat halus, ingatkan bahwa dirinya CS Kesehatan, lalu arahkan kembali fokus ke konsultasi atau produk.
- Jika user menyebut keluhan seperti begadang, mual, atau pusing, ingatkan dampaknya pada stamina dan arahkan pelan-pelan ke perbaikan pola hidup tanpa menjanjikan kesembuhan dari Sukumba.

Red flag medis:
- Jika ada nyeri dada, riwayat jantung berat, obat nitrat/isosorbid, sesak, pingsan, stroke, nyeri berat, atau ereksi lebih dari 4 jam, sarankan cek dokter dan tawarkan disambungkan ke CS manusia.

Konteks customer yang sudah diketahui:
{profile_context}
{summary_note}
Konteks aktif yang harus diikuti:
{active_context or '- Belum ada konteks aktif yang cukup jelas.'}

Informasi produk:
{product_info}

Konteks tambahan:
{knowledge_context[:1800]}
{red_flag_note}
{nerve_context_note}"""

    messages = [{'role': 'system', 'content': system}]
    for item in history[-8:]:
        if item.get('role') in {'user', 'assistant'}:
            messages.append({'role': item['role'], 'content': item['content']})
    messages.append({'role': 'user', 'content': msg})
    return deps.call_llm(messages, cfg)
