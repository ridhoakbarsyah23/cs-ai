"""Reusable assertions for CS-style AI response quality tests."""


SYSTEM_LEAK_PHRASES = [
    "knowledge base",
    "klik faq",
    "kami tidak menjual produk secara langsung",
    "sebagai ai",
]


def assert_cs_safe_reply(testcase, content, max_chars=1200):
    text = str(content or "")
    lower = text.lower()

    testcase.assertLessEqual(
        len(text),
        max_chars,
        f"Reply is too long for WhatsApp-style CS chat: {len(text)} chars",
    )
    for phrase in SYSTEM_LEAK_PHRASES:
        testcase.assertNotIn(phrase, lower)


def assert_answers_topics(testcase, content, expected_topics, forbidden_topics=None):
    lower = str(content or "").lower()
    for topic in expected_topics:
        testcase.assertIn(str(topic).lower(), lower)
    for topic in forbidden_topics or []:
        testcase.assertNotIn(str(topic).lower(), lower)


def assert_not_context_confused(testcase, content, forbidden_contexts):
    lower = str(content or "").lower()
    for phrase in forbidden_contexts:
        testcase.assertNotIn(str(phrase).lower(), lower)
