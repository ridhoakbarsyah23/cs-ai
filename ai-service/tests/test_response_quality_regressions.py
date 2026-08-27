import unittest
from unittest.mock import patch

import ai_service_v2
from tests.response_quality_helpers import (
    assert_answers_topics,
    assert_cs_safe_reply,
    assert_not_context_confused,
)


class ResponseQualityRegressionTest(unittest.TestCase):
    def setUp(self):
        self.client = ai_service_v2.app.test_client()

    def ask(self, content, history=None, profile=None):
        response = self.client.post(
            "/ai-chat",
            json={
                "content": content,
                "history": history or [],
                "profile": profile or {},
                "userNumber": "6281390277240",
                "knowledgeContext": "",
                "companyInfo": {},
                "photoCatalog": [],
            },
            headers={"X-Internal-Key": ai_service_v2.INTERNAL_API_KEY},
        )
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def reply_text(self, payload):
        return payload["choices"][0]["message"]["content"]

    @patch("sukumba_core.shipping_service.fetch_shipping_quote")
    def test_shipping_quote_is_simple_and_clean(self, mock_fetch_shipping_quote):
        mock_fetch_shipping_quote.return_value = (
            {
                "shipping_cost": 19000,
                "rate": {"courier": "JNE"},
            },
            None,
        )
        payload = self.ask(
            "kalau ke kecamatan cilacap selatan kabupaten cilacap provinsi jawa tengah berapa ongkir nya?",
            history=[
                {
                    "role": "assistant",
                    "content": "Boleh Kak, saya bantu cek ongkirnya ya. Boleh kirim kecamatan, kabupaten/kota, dan provinsi tujuan dulu?",
                }
            ],
            profile={"active_flow": "shipping", "pending_slot": "shipping_location"},
        )
        content = self.reply_text(payload)

        self.assertEqual(payload["_meta"]["agent"], "shipping_quote_agent")
        self.assertIn("Ongkir ke Cilacap Selatan, Cilacap, Jawa Tengah sekitar", content)
        self.assertNotIn("Jawa Tengah ?", content)
        self.assertNotIn("Berapa Nya", content)
        self.assertNotIn("gudang", content.lower())
        self.assertNotIn("perkiraan total", content.lower())

    def test_contextual_price_reply_in_consultation_includes_nominal_prices(self):
        payload = self.ask(
            "berapa harganya kak?",
            history=[
                {"role": "user", "content": "pegal linu di kaki kak"},
                {"role": "assistant", "content": "Baik Kak, sudah berapa lama keluhannya?"},
            ],
            profile={
                "active_flow": "consultation",
                "complaint": "pegal/linu di kaki",
                "last_question_id": "ask_age_duration",
                "pending_slot": "age_duration",
            },
        )
        content = self.reply_text(payload)

        self.assertEqual(payload["_meta"].get("agent"), "contextual_price_agent")
        self.assertIn("1 box Rp 99.000", content)
        self.assertIn("2 box Rp 159.000", content)
        self.assertNotEqual(content.strip(), "Harga promo Sukumba:\n1 box\n2 box")

    def test_composition_answer_uses_numbered_list(self):
        payload = self.ask("komposisinya apa kak?")
        content = self.reply_text(payload)

        self.assertEqual(payload["_meta"]["agent"], "syifa_composition_template")
        self.assertIn("Komposisi Sukumba", content)
        for item in [
            "1. Susu Kuda Sumbawa",
            "2. Krimer Nabati",
            "3. Padatan Susu",
            "4. Ekstrak Jahe",
            "5. Ekstrak Sereh",
            "6. Ekstrak Kayu Manis",
            "7. Ekstrak Kunyit",
        ]:
            self.assertIn(item, content)
        self.assertNotIn("- Susu Kuda", content)

    def test_multi_intent_question_answers_product_and_order_topics(self):
        payload = self.ask("manfaatnya apa kak terus cara ordernya gimana?")
        content = self.reply_text(payload)
        updates = payload["_meta"].get("profile_updates", {})

        self.assertEqual(payload["_meta"].get("agent"), "syifa_multi_intent_template")
        assert_answers_topics(self, content, ["manfaat sukumba", "cara ordernya mudah", "pilih paket"])
        self.assertEqual(updates.get("active_flow"), "order")
        self.assertEqual(updates.get("pending_slot"), "package_choice")
        assert_not_context_confused(self, content, ["ceritakan sedikit lagi keluhannya"])
        assert_cs_safe_reply(self, content)

    def test_separate_customer_bubbles_are_understood_as_multi_topic_context(self):
        payload = self.ask("manfaatnya apa kak\nkomposisinya apa kak")
        content = self.reply_text(payload)

        self.assertEqual(payload["_meta"].get("agent"), "syifa_multi_topic_template")
        assert_answers_topics(
            self,
            content,
            ["manfaat sukumba", "komposisi sukumba", "1. susu kuda sumbawa", "7. ekstrak kunyit"],
            forbidden_topics=["cara order"],
        )
        assert_cs_safe_reply(self, content)

    def test_separate_customer_bubbles_can_mix_price_and_cod_intents(self):
        payload = self.ask("harga berapa kak\nbisa COD?")
        content = self.reply_text(payload)
        updates = payload["_meta"].get("profile_updates", {})

        self.assertEqual(payload["_meta"].get("agent"), "syifa_multi_intent_template")
        assert_answers_topics(self, content, ["harga promo sukumba", "1 box", "2 box", "cod bisa"])
        self.assertEqual(updates.get("active_flow"), "order")
        self.assertEqual(updates.get("pending_slot"), "none")
        assert_cs_safe_reply(self, content)

    def test_generic_order_interest_starts_fresh_order_form(self):
        payload = self.ask(
            "mau order kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Paling terasa di bagian mana, Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "complaint": "pegal/linu di kaki",
                "duration": "1 bulan",
            },
        )
        content = self.reply_text(payload)
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(payload["_meta"]["intent"], "order")
        self.assertTrue(payload["_meta"].get("start_order"))
        self.assertEqual(updates.get("active_flow"), "order")
        self.assertEqual(updates.get("pending_slot"), "package_choice")
        self.assertIn("Nama:", content)
        self.assertIn("Pembayaran: COD/TRF", content)
        self.assertNotIn("sudah sekitar 1 bulan", content.lower())

    def test_consult_only_request_does_not_reuse_stale_pain_history(self):
        payload = self.ask(
            "mau konsul dulu kak",
            history=[
                {"role": "user", "content": "pegal linu di kaki kak"},
                {"role": "assistant", "content": "Sudah berapa lama Kak?"},
                {"role": "user", "content": "sudah satu bulan kak"},
            ],
            profile={
                "active_flow": "consultation",
                "complaint": "pegal/linu di kaki",
                "duration": "1 bulan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = self.reply_text(payload).lower()
        updates = payload["_meta"].get("profile_updates", {})

        self.assertIn("ceritain", content)
        self.assertNotIn("pegal/linu", content)
        self.assertNotIn("1 bulan", content)
        self.assertEqual(updates.get("complaint"), "")
        self.assertEqual(updates.get("duration"), "")




    def test_short_ack_after_product_does_not_repeat_vitality_claim(self):
        payload = self.ask(
            "oke",
            history=[
                {"role": "assistant", "content": "Harga Sukumba 1 box 175 ribu ya Kak. Kalau mau, Syifa bisa bantu order."},
            ],
            profile={"active_flow": "product", "last_question_id": "ask_product_info"},
        )
        content = self.reply_text(payload).lower()

        self.assertEqual(payload["_meta"].get("agent"), "state_product_reaction")
        self.assertIn("syifa bisa bantu", content)
        self.assertNotIn("vitalitas", content)
        self.assertNotIn("support stamina", content)

    def test_short_ack_while_package_choice_reasks_package_options(self):
        for message in ["oke", "iya", "siap"]:
            with self.subTest(message=message):
                payload = self.ask(
                    message,
                    history=[{"role": "assistant", "content": "Kakak mau pilih paket 1 box atau 2 box ya?"}],
                    profile={
                        "active_flow": "order",
                        "pending_slot": "package_choice",
                        "last_question_id": "ask_package_choice",
                    },
                )
                content = self.reply_text(payload).lower()

                self.assertEqual(payload["_meta"].get("agent"), "state_package_choice_prompt")
                self.assertIn("1 box", content)
                self.assertIn("2 box", content)
                self.assertNotIn("vitalitas", content)

    def test_short_yes_in_consultation_answers_yes_no_context(self):
        payload = self.ask(
            "iya",
            history=[
                {
                    "role": "assistant",
                    "content": "Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?",
                }
            ],
            profile={
                "active_flow": "consultation",
                "pending_slot": "consultation_followup",
                "last_question_id": "ask_pain_detail",
                "complaint": "pegal linu",
                "duration": "2 minggu",
            },
        )
        content = self.reply_text(payload).lower()

        self.assertEqual(payload["_meta"].get("agent"), "state_consultation_short_reply")
        self.assertIn("salah satu tanda", content)
        self.assertIn("bengkak", content)
        self.assertNotIn("mau lanjut info produk", content)
        self.assertNotIn("konsultasi dulu", content)


    def test_common_customer_objections_get_cs_style_replies(self):
        cases = [
            ("mahal ya kak", ["syifa paham", "1 box", "2 box"], ["support stamina", "mau lanjut info produk"]),
            ("takut penipuan kak", ["wajar", "cod", "bpom"], ["vitalitas", "konsultasi dulu"]),
            ("belum ada uang kak nunggu gajian", ["jangan dipaksakan", "gajian", "syifa"], ["langsung order", "support stamina"]),
            ("oke, nunggu gajian ya min", ["santai", "gajian", "syifa"], ["ceritakan", "keluhan", "konsultasi"]),
            ("pas tanggal muda aja kak", ["santai", "siap", "syifa"], ["ceritakan", "konsultasi"]),
            ("takut nggak cocok ada efek samping", ["wajar", "1 box", "aturan"], ["langsung beli", "vitalitas"]),
        ]
        history = [
            {"role": "assistant", "content": "Harga Sukumba 1 box 175 ribu dan 2 box lebih hemat ya Kak."},
        ]
        profile = {"active_flow": "product", "last_question_id": "ask_product_info"}
        for message, expected_parts, forbidden_parts in cases:
            with self.subTest(message=message):
                payload = self.ask(message, history=history, profile=profile)
                content = self.reply_text(payload).lower()

                self.assertEqual(payload["_meta"].get("agent"), "customer_objection_agent")
                assert_answers_topics(self, content, expected_parts, forbidden_parts)
                assert_cs_safe_reply(self, content)

    def test_delay_decision_objection_does_not_reuse_vitality_context(self):
        history = [
            {"role": "user", "content": "stamina pria menurun kak"},
            {"role": "assistant", "content": "Untuk vitalitas pria yang sudah 1 minggu, bisa dibantu dari tidur cukup."},
        ]
        profile = {
            "active_flow": "consultation",
            "consultation_topic": "male_vitality",
            "complaint": "vitalitas pria",
            "duration": "1 minggu",
            "pending_slot": "consultation_followup",
        }
        for message in ["okee nanti tanya istri dulu ya", "nanti ya kak, saya tanya istri dulu kak"]:
            with self.subTest(message=message):
                payload = self.ask(message, history=history, profile=profile)
                content = self.reply_text(payload).lower()

                self.assertEqual(payload["_meta"].get("agent"), "decision_delay_objection_agent")
                assert_answers_topics(self, content, ["ngga apa-apa", "didiskusikan", "syifa"])
                assert_not_context_confused(self, content, ["vitalitas", "konsultasi", "support stamina"])
                assert_cs_safe_reply(self, content)


    def test_pain_correction_with_negated_vitality_stays_general_health(self):
        profile = {
            "active_flow": "consultation",
            "conversation_mode": "consultation",
            "consultation_topic": "male_vitality",
            "topic": "male_vitality",
            "complaint": "",
            "complaint_detail": "tapi saya keluhannya sendi",
            "last_question_id": "ask_age_duration",
            "pending_slot": "age_duration",
        }
        history = [
            {"role": "user", "content": "Untuk keluhan saya nyeri sendi kak"},
            {"role": "assistant", "content": "nyeri di sendi ya. Sudah berapa lama terasa Kak?"},
            {"role": "user", "content": "sudah 1 bulan dan terasa pas pagi hari"},
            {"role": "assistant", "content": "nyeri di sendi sudah sekitar 1 bulan ya. Ada bengkak atau kesemutan tidak Kak?"},
            {"role": "user", "content": "tapi saya keluhannya sendi"},
            {"role": "assistant", "content": "pegal/linu di sendi ya. Boleh tahu keluhan ini sudah berapa lama, Kak?"},
        ]

        payload = self.ask("saya keluhannya sendi bukan vitalitas", history=history, profile=profile)
        content = self.reply_text(payload).lower()
        updates = payload["_meta"].get("profile_updates", {})

        self.assertIn("sendi", content)
        self.assertNotIn("vitalitas pria", content)
        self.assertNotIn("ereksi", content)
        self.assertNotIn("cepat keluar", content)
        self.assertNotIn("gairah", content)
        self.assertNotIn("stamina hubungan", content)
        self.assertEqual(updates.get("consultation_topic"), "general_health")
        self.assertEqual(updates.get("pending_slot"), "pain_detail")

    def test_pain_timing_followup_does_not_jump_to_vitality(self):
        payload = self.ask(
            "Biasanya terasa saat naik turun tangga kak",
            history=[
                {"role": "user", "content": "Badan pegel pegel bisa?"},
                {"role": "assistant", "content": "Baik Kak, untuk keluhan pegal saya bantu arahkan ya. Paling terasa di bagian mana dan sudah berapa lama Kak?"},
                {"role": "user", "content": "Bagian kaki dan sudah 5 hari"},
                {"role": "assistant", "content": "Baik Kak, pegal/linu di kaki sudah sekitar 5 hari ya. Untuk kakinya, biasanya lebih terasa setelah jalan/berdiri lama, naik-turun tangga, atau saat istirahat?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "pegal/linu di kaki",
                "complaint_detail": "pegal/linu di kaki sudah 5 hari",
                "duration": "5 hari",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = self.reply_text(payload).lower()
        updates = payload["_meta"].get("profile_updates", {})

        self.assertEqual(payload["_meta"].get("intent"), "male_health")
        self.assertIn("kaki", content)
        self.assertIn("naik-turun tangga", content)
        self.assertIn("bengkak", content)
        self.assertNotIn("vitalitas pria", content)
        self.assertNotIn("ereksi", content)
        self.assertNotIn("stamina hubungan", content)
        self.assertEqual(updates.get("consultation_topic"), "general_health")
        self.assertEqual(updates.get("pending_slot"), "pain_detail")


    def test_product_priority_template_reply_is_guarded(self):
        def raw_template(*_args, **_kwargs):
            return (
                "Kami tidak menjual produk secara langsung",
                "product_info",
                "raw_product_template",
                {"active_flow": "product"},
            )

        with patch("sukumba_core.ai_service_logic.syifa_template_router", side_effect=raw_template):
            payload = self.ask("manfaat sukumba kak")

        content = self.reply_text(payload)
        self.assertEqual(payload["_meta"]["agent"], "raw_product_template")
        self.assertNotIn("Kami tidak menjual produk secara langsung", content)
        self.assertIn("Mau lanjut tanya produk Sukumba atau konsultasi dulu", content)


    def test_health_hilang_timbul_is_not_delivery_complaint(self):
        from sukumba_core import operational_helpers

        self.assertFalse(operational_helpers.is_operational_complaint("hilang timbul kak"))
        self.assertEqual(operational_helpers.complaint_type_from_text("hilang timbul kak"), "")
        self.assertTrue(operational_helpers.is_operational_complaint("paket saya hilang kak"))
        self.assertEqual(operational_helpers.complaint_type_from_text("paket saya hilang kak"), "delivery")


if __name__ == "__main__":
    unittest.main()
