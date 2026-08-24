import unittest

from sukumba_core import agent_service


class AgentServiceTest(unittest.TestCase):
    def test_intent_agent_returns_intent_payload(self):
        def fake_intent(msg, history):
            return "product_info", 88

        self.assertEqual(
            agent_service.intent_agent("harga kak", [], {}, fake_intent),
            {"intent": "product_info", "confidence": 88},
        )

    def test_greeting_agent_uses_renderer(self):
        self.assertEqual(
            agent_service.greeting_agent("pagi", {}, lambda msg: "Halo " + msg),
            "Halo pagi",
        )

    def test_closing_and_cancel_agents_keep_existing_copy(self):
        self.assertEqual(
            agent_service.closing_agent("makasih", {}),
            "Siap Kak, terima kasih. Kalau butuh bantuan lagi, tinggal chat saja.",
        )
        self.assertEqual(
            agent_service.cancel_agent("batal", {}),
            "Tidak apa-apa Kak. Kalau mau tanya-tanya dulu atau konsultasi, saya bantu pelan-pelan.",
        )

    def test_order_agent_delegates_to_deterministic_order_reply(self):
        calls = []

        def fake_order(msg, profile, history):
            calls.append((msg, profile, history))
            return "order reply"

        profile = {"pending_slot": "package_choice"}
        self.assertEqual(
            agent_service.order_agent(
                "mau order", [], {}, profile, deterministic_order_reply_fn=fake_order
            ),
            "order reply",
        )
        self.assertEqual(calls, [("mau order", profile, [])])

    def test_product_agent_returns_deterministic_reply_first(self):
        def fail_llm(messages, cfg):
            raise AssertionError("LLM should not be called")

        reply = agent_service.product_agent(
            "manfaat kak",
            [],
            {"name": "Sukumba", "location": "ID", "hours": "09-17", "knowledge": ""},
            deterministic_product_reply_fn=lambda msg, history=None: "deterministic product",
            get_product_info_fn=lambda: "product info",
            clean_panel_prompt_fn=lambda value: "",
            call_llm_fn=fail_llm,
            logger=type("Logger", (), {"error": lambda self, msg: None})(),
            persona_contract="persona",
            contextual_reply_guide="guide",
        )

        self.assertEqual(reply, "deterministic product")

    def test_product_agent_falls_back_to_deterministic_reply_on_llm_error(self):
        class Logger:
            def __init__(self):
                self.messages = []
            def error(self, msg):
                self.messages.append(msg)

        logger = Logger()
        reply = agent_service.product_agent(
            "produk random",
            [],
            {"name": "Sukumba", "location": "ID", "hours": "09-17", "knowledge": ""},
            deterministic_product_reply_fn=lambda msg, history=None: "fallback product" if logger.messages else "",
            get_product_info_fn=lambda: "product info",
            clean_panel_prompt_fn=lambda value: "",
            call_llm_fn=lambda messages, cfg: (_ for _ in ()).throw(RuntimeError("boom")),
            logger=logger,
            persona_contract="persona",
            contextual_reply_guide="guide",
        )

        self.assertEqual(reply, "fallback product")
        self.assertTrue(logger.messages)

    def test_escalation_agent_builds_prompt_and_calls_llm(self):
        captured = {}

        def fake_llm(messages, cfg):
            captured["messages"] = messages
            captured["cfg"] = cfg
            return "escalation reply"

        cfg = {"prompt_escalation": "", "hours": "09-17"}
        reply = agent_service.escalation_agent(
            "paket bermasalah",
            [{"role": "assistant", "content": "Ada kendala apa Kak?"}],
            cfg,
            clean_panel_prompt_fn=lambda value: "",
            call_llm_fn=fake_llm,
            tone_guide="tone",
            contextual_reply_guide="guide",
        )

        self.assertEqual(reply, "escalation reply")
        self.assertEqual(captured["cfg"], cfg)
        self.assertIn("Customer Care", captured["messages"][0]["content"])
        self.assertEqual(captured["messages"][-1], {"role": "user", "content": "paket bermasalah"})


if __name__ == "__main__":
    unittest.main()
