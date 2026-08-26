"""Regression tests for LLM client provider payloads."""

import unittest
from unittest.mock import patch

from sukumba_core import llm_client


class FakeResponse:
    ok = True
    text = '{"choices":[{"message":{"content":"Siap Kak."}}]}'

    def json(self):
        return {"choices": [{"message": {"content": "Siap Kak."}}]}


class LlmClientPayloadTest(unittest.TestCase):
    def test_gemini_payload_uses_low_reasoning_and_safe_token_floor(self):
        captured = {}

        def fake_post(url, headers=None, json=None, timeout=None):
            captured.update({"url": url, "headers": headers, "json": json, "timeout": timeout})
            return FakeResponse()

        cfg = {
            "llm_api_key": "test-key",
            "llm_provider": "gemini",
            "llm_api_url": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            "ai_model": "gemini-3.5-flash",
            "temperature": 0.4,
            "max_tokens": 200,
        }
        with patch("sukumba_core.llm_client.requests.post", fake_post):
            reply = llm_client.call_chat_completion(
                [{"role": "user", "content": "halo"}],
                cfg,
                "https://api.groq.com/openai/v1/chat/completions",
                max_tokens=260,
            )

        self.assertEqual(reply, "Siap Kak.")
        self.assertEqual(captured["json"]["reasoning_effort"], "low")
        self.assertEqual(captured["json"]["max_tokens"], 500)

    def test_length_finish_reason_is_rejected(self):
        class LengthResponse:
            ok = True
            text = '{"choices":[{"finish_reason":"length","message":{"content":"Boleh Kak, biar"}}]}'

            def json(self):
                return {"choices": [{"finish_reason": "length", "message": {"content": "Boleh Kak, biar"}}]}

        cfg = {
            "llm_api_key": "test-key",
            "llm_provider": "gemini",
            "llm_api_url": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            "ai_model": "gemini-3.5-flash",
            "temperature": 0.4,
            "max_tokens": 200,
        }
        with patch("sukumba_core.llm_client.requests.post", lambda *args, **kwargs: LengthResponse()):
            with self.assertRaisesRegex(Exception, "terpotong"):
                llm_client.call_chat_completion(
                    [{"role": "user", "content": "halo"}],
                    cfg,
                    "https://api.groq.com/openai/v1/chat/completions",
                )


if __name__ == "__main__":
    unittest.main()
