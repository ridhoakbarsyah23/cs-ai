"""LLM HTTP client helpers for Sukumba AI service."""

import json
import requests


def normalize_chat_completion_url(api_url, provider=''):
    """Return an OpenAI-compatible chat completions endpoint."""
    url = str(api_url or '').strip()
    if not url:
        return url

    normalized = url.rstrip('/')
    provider = str(provider or '').lower()
    if normalized.endswith('/chat/completions'):
        return normalized
    if normalized.endswith('/v1') or normalized.endswith('/v1beta') or normalized.endswith('/openai'):
        return f"{normalized}/chat/completions"
    if provider == 'gemini' and normalized.endswith('/openai/v1beta'):
        return f"{normalized}/chat/completions"
    return url


def parse_llm_response_json(response, logger=None, preview_fn=None):
    """Parse OpenAI-style JSON, concatenated JSON, or SSE/NDJSON chunks."""
    text = response.text.strip()
    try:
        return response.json()
    except ValueError as exc:
        decoder = json.JSONDecoder()
        payloads = []
        index = 0

        while index < len(text):
            while index < len(text) and text[index].isspace():
                index += 1
            if index >= len(text):
                break
            try:
                payload, next_index = decoder.raw_decode(text, index)
                payloads.append(payload)
                index = next_index
            except ValueError:
                break

        if not payloads:
            for line in text.splitlines():
                line = line.strip()
                if not line:
                    continue
                if line.startswith('data:'):
                    line = line[5:].strip()
                if line == '[DONE]':
                    continue
                try:
                    payloads.append(json.loads(line))
                except ValueError:
                    continue

        if payloads:
            streamed_parts = []
            for payload in payloads:
                choice = (payload.get('choices') or [{}])[0] if isinstance(payload, dict) else {}
                delta = choice.get('delta') or {}
                message = choice.get('message') or {}
                content = delta.get('content') or message.get('content') or choice.get('text')
                if content:
                    streamed_parts.append(str(content))
            if streamed_parts:
                return {'choices': [{'message': {'content': ''.join(streamed_parts)}}]}
            return payloads[-1]

        if logger:
            preview = preview_fn(text, 240) if preview_fn else text[:240]
            logger.error(f"LLM raw response parse failed: {preview}")
        raise exc


def call_chat_completion(messages, cfg, default_api_url, logger=None, preview_fn=None, max_tokens=None):
    api_key = cfg.get('llm_api_key') or cfg.get('groq_api_key', '')
    if not api_key:
        raise Exception("LLM API key tidak tersedia")

    provider = str(cfg.get('llm_provider') or '').lower()
    api_url = normalize_chat_completion_url(cfg.get('llm_api_url') or default_api_url, provider)
    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json',
    }
    if 'openrouter.ai' in api_url or provider == 'openrouter':
        headers['HTTP-Referer'] = 'https://sukumba.com'
        headers['X-OpenRouter-Title'] = 'Sukumba Closingin AI by MJO Labs'

    token_budget = max_tokens or cfg['max_tokens']
    payload = {
        'model': cfg['ai_model'],
        'messages': messages,
        'temperature': cfg['temperature'],
        'max_tokens': token_budget,
    }
    if provider == 'gemini':
        payload['reasoning_effort'] = 'low'
        payload['max_tokens'] = max(int(token_budget or 0), 500)

    response = requests.post(
        api_url,
        headers=headers,
        json=payload,
        timeout=30,
    )
    result = parse_llm_response_json(response, logger=logger, preview_fn=preview_fn)
    if not response.ok:
        error_msg = result.get('error', {}).get('message', str(result)) if isinstance(result, dict) else str(result)
        if logger:
            logger.error(f"LLM HTTP {response.status_code}: {error_msg}")
        raise Exception(f"LLM HTTP {response.status_code}: {error_msg}")
    if 'choices' not in result:
        error_msg = result.get('error', {}).get('message', str(result))
        if logger:
            logger.error(f"LLM error: {error_msg}")
        raise Exception(f"LLM error: {error_msg}")

    choice = result['choices'][0] or {}
    finish_reason = str(choice.get('finish_reason') or '').lower()
    if finish_reason in {'length', 'max_tokens'}:
        raise Exception('LLM response terpotong karena token limit')
    message = choice.get('message') or {}
    content = message.get('content') or choice.get('text') or (choice.get('delta') or {}).get('content')
    if not content:
        raise Exception(f"LLM response tidak berisi content: {result}")
    return content
