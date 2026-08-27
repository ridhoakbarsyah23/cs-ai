"""Regression tests for natural conversation helper replies."""

import unittest

from sukumba_core import consultation_replies, deterministic_replies, health_helpers, order_helpers
from sukumba_core import conversation_helpers, templates


class ConversationHelpersNaturalCopyTest(unittest.TestCase):
    def test_greeting_continues_consultation_without_stiff_copy(self):
        content = conversation_helpers.greeting_contextual_reply(
            "halo",
            profile={
                "active_flow": "consultation",
                "pending_slot": "pain_detail",
                "last_question_id": "ask_pain_detail",
            },
        )

        self.assertIn("Kita lanjutin konsultasinya", content)
        self.assertIn("Syifa bantu", content)
        self.assertNotIn("Kita lanjut dari konsultasi tadi", content)
        self.assertNotIn("salam kenal", content.lower())

    def test_default_greeting_uses_syifa_identity_without_saya(self):
        content = conversation_helpers.greeting_contextual_reply("halo")

        self.assertIn("Syifa dari CS Sukumba", content)
        self.assertIn("Mau tanya info produk", content)
        self.assertNotIn("saya", content.lower())

    def test_completed_order_thanks_mentions_forwarded_for_processing(self):
        content = conversation_helpers.closing_thank_you_reply(
            "terima kasih",
            profile={"active_flow": "post_order", "active_stage": "completed"},
        )

        self.assertIn("Syifa teruskan untuk diproses", content)
        self.assertNotIn("segera kami proses", content.lower())

    def test_pending_order_thanks_does_not_claim_processing(self):
        content = conversation_helpers.closing_thank_you_reply(
            "makasih",
            profile={
                "active_flow": "order",
                "active_stage": "awaiting_order_form",
                "pending_slot": "order_form",
            },
        )

        self.assertIn("lanjut order", content)
        self.assertIn("kirim data", content)
        self.assertNotIn("diproses", content.lower())

    def test_clear_closing_accepts_natural_variants_and_explicit_stop(self):
        closing_messages = [
            "makasih ya kak",
            "thanks min",
            "tq kak",
            "tengkyu",
            "maaciw kak",
            "maksih",
            "hatur nuhun",
            "cukup dulu kak",
            "sudah cukup ya",
            "nanti saya chat lagi",
        ]
        for message in closing_messages:
            with self.subTest(message=message):
                self.assertTrue(conversation_helpers.is_clear_closing(message))

    def test_clear_closing_does_not_swallow_next_customer_action(self):
        action_messages = [
            "makasih mau order 1 box cod",
            "thanks ongkir berapa kak",
            "makasih harga 2 box berapa",
            "tq kak bisa transfer?",
        ]
        for message in action_messages:
            with self.subTest(message=message):
                self.assertFalse(conversation_helpers.is_clear_closing(message))

    def test_product_and_shipping_templates_use_syifa_persona(self):
        for content in (templates.ongkir_info(), templates.testimoni_offer(), templates.isi_box('')):
            with self.subTest(content=content):
                self.assertIn("Syifa", content)
                self.assertNotIn("saya", content.lower())


    def test_package_recommendation_uses_syifa_persona(self):
        content = order_helpers.package_recommendation_reply(
            "maag saya sering kambuh kalau telat makan, rekomendasi paketnya apa?"
        )

        self.assertIn("Syifa posisikan Sukumba", content)
        self.assertIn("Mau Syifa bantu", content)
        self.assertNotIn("Sukumba saya posisikan", content)
        self.assertNotIn("Sukumba Syifa posisikan", content)
        self.assertNotIn("Mau saya", content)

    def test_consultation_recommendation_uses_syifa_persona(self):
        content = consultation_replies.male_vitality_recommendation_reply(
            {"duration": "2 bulan", "consultation_topic": "male_vitality"},
            "cepat keluar sudah 2 bulan",
        )

        self.assertIn("Syifa bisa bantu", content)
        self.assertNotIn("saya bisa bantu", content.lower())

    def test_health_reply_uses_syifa_persona(self):
        content = health_helpers.general_health_reply(
            "asam lambung sering naik dan mulut pahit",
            profile={},
            history=[],
        )

        self.assertIn("Syifa paham", content)
        self.assertNotIn("Saya pahami", content)


    def test_deterministic_safe_fallback_uses_syifa_persona(self):
        deps = deterministic_replies.SafeReplyDeps(
            deterministic_male_consult_reply=lambda *args: "",
            deterministic_product_reply=lambda *args: "",
            deterministic_order_reply=lambda *args: "",
            is_test_probe=lambda text: False,
            is_short_acknowledgement=lambda text: False,
            is_followup_reaction=lambda text: False,
            extract_blood_pressure=lambda text: None,
            format_blood_pressure_reply=lambda bp: "",
        )
        content = deterministic_replies.deterministic_safe_reply(
            "mual dan pusing kak",
            "conversation",
            profile={},
            history=[],
            deps=deps,
        )

        self.assertIn("Syifa paham", content)
        self.assertNotIn("Saya", content)
        self.assertNotIn("saya", content)

    def test_contextual_price_reply_includes_nominal_prices(self):
        content = order_helpers.contextual_price_reply(
            "berapa harganya kak?",
            profile={"active_flow": "consultation"},
            history=[],
        )

        self.assertIn("1 box Rp 99.000", content)
        self.assertIn("2 box Rp 159.000", content)
        self.assertNotEqual(
            content.strip(),
            "Harga promo Sukumba:\n1 box\n2 box",
        )


if __name__ == "__main__":
    unittest.main()
