"""Notification helpers."""

import requests


def send_telegram(text, telegram_api='', telegram_chat_id='', telegram_bot_token='', logger=None):
    if not telegram_bot_token or not telegram_chat_id:
        return
    try:
        requests.post(
            f"{telegram_api}/sendMessage",
            json={'chat_id': telegram_chat_id, 'text': text[:4096], 'parse_mode': 'HTML'},
            timeout=10,
        )
    except Exception as exc:
        if logger:
            logger.error(f"Telegram error: {exc}")
