"""Admin settings fetch helpers for the AI service."""

import requests


PAYMENT_INFO_UNCONFIGURED = (
    'Informasi rekening belum dikonfigurasi. '
    'CS Syifa akan bantu konfirmasi rekening pembayaran yang aktif ya Kak.'
)


def get_settings(admin_api, internal_api_key='', default_llm_api_url='', default_llm_model='', llm_api_key='', logger=None):
    headers = {'X-Internal-Key': internal_api_key} if internal_api_key else {}
    try:
        cfg = requests.get(admin_api, timeout=5, headers=headers).json()
        return {
            'name':              cfg.get('company_name', 'Sukumba'),
            'location':          cfg.get('company_location', 'Sumbawa, NTB'),
            'hours':             cfg.get('company_hours', 'Senin-Sabtu 08:00-17:00'),
            'payment_info':      cfg.get('payment_info') or PAYMENT_INFO_UNCONFIGURED,
            'llm_provider':      cfg.get('llm_provider', 'groq'),
            'llm_api_url':       cfg.get('llm_api_url') or default_llm_api_url,
            'llm_api_key':       cfg.get('llm_api_key') or cfg.get('groq_api_key') or llm_api_key,
            'ai_model':          cfg.get('ai_model') or default_llm_model or 'llama-3.1-8b-instant',
            'groq_api_key':      cfg.get('llm_api_key') or cfg.get('groq_api_key') or llm_api_key,
            'temperature':       float(cfg.get('ai_temperature', 0.7)),
            'max_tokens':        int(cfg.get('ai_max_tokens', 600)),
            'knowledge':         cfg.get('knowledge_context', ''),
            'prompt_greeting':   cfg.get('prompt_greeting', ''),
            'prompt_product':    cfg.get('prompt_product', ''),
            'prompt_order':      cfg.get('prompt_order', ''),
            'prompt_escalation': cfg.get('prompt_escalation', ''),
        }
    except Exception as exc:
        if logger:
            logger.warning(f"Cannot fetch settings from admin panel: {exc}. Using defaults.")
        return {
            'name': 'Sukumba',
            'location': 'Sumbawa, NTB',
            'hours': 'Senin-Sabtu 08:00-17:00',
            'payment_info': PAYMENT_INFO_UNCONFIGURED,
            'llm_provider': 'groq',
            'llm_api_url': default_llm_api_url,
            'llm_api_key': llm_api_key,
            'ai_model': default_llm_model or 'llama-3.1-8b-instant',
            'groq_api_key': llm_api_key,
            'temperature': 0.7,
            'max_tokens': 600,
            'knowledge': '',
            'prompt_greeting': '',
            'prompt_product': '',
            'prompt_order': '',
            'prompt_escalation': '',
        }
