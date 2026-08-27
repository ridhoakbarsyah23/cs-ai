"""Small agent wrappers shared by the chat service wiring."""


def intent_agent(msg, history, cfg, deterministic_intent_fn):
    intent, confidence = deterministic_intent_fn(msg, history)
    return {"intent": intent, "confidence": confidence}


def greeting_agent(msg, cfg, greeting_renderer):
    return greeting_renderer(msg)


def closing_agent(msg, cfg):
    return "Siap Kak, terima kasih. Kalau butuh bantuan lagi, tinggal chat saja."


def cancel_agent(msg, cfg):
    return "Tidak apa-apa Kak. Kalau mau tanya-tanya dulu atau konsultasi, Syifa bantu pelan-pelan."


def _append_recent_messages(messages, history, limit=5):
    for item in (history or [])[-limit:]:
        if item.get("role") in ["user", "assistant"]:
            messages.append({"role": item["role"], "content": item["content"]})


def product_agent(
    msg,
    history,
    cfg,
    *,
    deterministic_product_reply_fn,
    get_product_info_fn,
    clean_panel_prompt_fn,
    call_llm_fn,
    logger,
    persona_contract,
    contextual_reply_guide,
):
    deterministic_reply = deterministic_product_reply_fn(msg, history=history)
    if deterministic_reply:
        return deterministic_reply

    product_info = get_product_info_fn()
    base = clean_panel_prompt_fn(cfg.get("prompt_product")) or (
        f"Kamu CS {cfg['name']}. Jawab pertanyaan produk dengan informatif, hangat, "
        "dan tidak memaksa order. Maksimal 3 kalimat."
    )
    system = f"""{persona_contract}
{contextual_reply_guide}
{base}

Aturan produk:
- Jawab hanya sesuai pertanyaan customer.
- Jangan menutup semua jawaban dengan ajakan order. Ajakan order hanya kalau customer bertanya harga/cara pesan atau sudah tampak minat beli.
- Kalau customer cuma bertanya ringan, akhiri dengan pertanyaan konsultatif yang natural.
- Jangan minta nama/HP/alamat satu per satu di Product Agent. Kalau customer sudah ingin order, kirim form order lengkap.
- Kalau customer bertanya halal, jawab meyakinkan sesuai data: bahan pangan/herbal dan BPOM RI MD 071182004300360. Jangan mengarang nomor sertifikat halal/MUI jika tidak tersedia; tawarkan kirim foto label kemasan/izin produk yang tersedia.
- Jika user bertanya hal 100% random di luar konteks produk (contoh: politik, coding, candaan, puisi), tolak dengan sangat halus, beri tahu bahwa dirinya CS Sukumba yang fokus pada informasi produk, lalu arahkan kembali fokus ke produk.

{product_info}

Toko: {cfg['name']} | {cfg['location']} | {cfg['hours']}
{cfg['knowledge']}"""
    messages = [{"role": "system", "content": system}]
    _append_recent_messages(messages, history, limit=5)
    messages.append({"role": "user", "content": msg})
    try:
        return call_llm_fn(messages, cfg)
    except Exception as exc:
        logger.error(f"Product Agent LLM fallback: {exc}")
        return deterministic_product_reply_fn(msg, history=history)


def order_agent(msg, history, cfg, profile=None, *, deterministic_order_reply_fn):
    return deterministic_order_reply_fn(msg, profile, history)


def escalation_agent(
    msg,
    history,
    cfg,
    *,
    clean_panel_prompt_fn,
    call_llm_fn,
    tone_guide,
    contextual_reply_guide,
):
    base = clean_panel_prompt_fn(cfg.get("prompt_escalation")) or (
        "Kamu Customer Care. Tangani komplain dengan empati. Minta maaf, "
        "kumpulkan detail masalah, informasikan tim akan follow up. Maksimal 3 kalimat."
    )
    system = f"{tone_guide}\n{contextual_reply_guide}\n{base}\nJam: {cfg['hours']}."
    messages = [{"role": "system", "content": system}]
    _append_recent_messages(messages, history, limit=5)
    messages.append({"role": "user", "content": msg})
    return call_llm_fn(messages, cfg)
