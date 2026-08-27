import unittest

from sukumba_core import agent_service, male_health_agent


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
            "Tidak apa-apa Kak. Kalau mau tanya-tanya dulu atau konsultasi, Syifa bantu pelan-pelan.",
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


    def test_nerve_consultation_uses_llm_before_deterministic_template(self):
        calls = []

        deps = male_health_agent.MaleHealthAgentDeps(
            normalize_profile=lambda profile: profile or {},
            deterministic_consult_reply=lambda *args: "deterministic saraf template",
            extract_blood_pressure=lambda msg: None,
            deterministic_safe_reply=lambda *args: "safe fallback",
            is_consultation_request=lambda msg: False,
            has_male_health_signal=lambda msg: True,
            has_consultation_context=lambda history, profile: True,
            is_short_acknowledgement=lambda msg: False,
            get_product_info=lambda: "Harga promo Sukumba:\n1 box Rp 99.000\n2 box Rp 159.000",
            profile_to_prompt=lambda profile: "- Keluhan: saraf kejepit",
            active_context_prompt=lambda msg, profile, history: "- Customer menjawab durasi 5 minggu. Lokasi belum disebut.",
            detect_red_flags=lambda msg: [],
            call_llm=lambda messages, cfg: calls.append(messages) or "LLM reply saraf",
            tone_guide="persona",
            contextual_reply_guide="guide",
        )

        reply = male_health_agent.reply(
            "sudah 5 minggu kak",
            history=[
                {"role": "user", "content": "kalo saraf kejepit gimana min?"},
                {"role": "assistant", "content": "Sudah berapa lama dan bagian mana yang terasa?"},
            ],
            cfg={"name": "Sukumba"},
            profile={"active_flow": "consultation", "complaint": "saraf kejepit"},
            deps=deps,
        )

        self.assertEqual(reply, "LLM reply saraf")
        self.assertTrue(calls)
        system_prompt = calls[0][0]["content"]
        self.assertIn("Konteks khusus saraf kejepit", system_prompt)
        self.assertIn("Jangan menebak lokasi", system_prompt)
        self.assertIn("pertanyaan screening", system_prompt)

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
