import unittest

import ai_service_v2


class ConsultationRoutingRegressionTest(unittest.TestCase):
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

    def test_direct_consultation_request_asks_for_complaint(self):
        for message in ["saya mau konsul", "mau konsultasi kak", "boleh konsul dulu"]:
            with self.subTest(message=message):
                payload = self.ask(message)
                content = payload["choices"][0]["message"]["content"]

                self.assertEqual(payload["_meta"]["intent"], "male_health")
                self.assertIn("keluhan apa", content.lower())
                self.assertNotIn("alamat jalan", content.lower())
                self.assertNotIn("mendapatkan promo", content.lower())

    def test_current_chest_pain_and_shortness_of_breath_precede_stale_pain_flow(self):
        payload = self.ask(
            "oiya kak, akhir akhir ini saya juga ngerasa dada sakit dan sesak napas",
            history=[
                {"role": "user", "content": "pegal linu di kaki kak"},
                {"role": "assistant", "content": "Paling terasa di bagian mana dan sudah berapa lama Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di kaki",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("dokter", content)
        self.assertIn("fasilitas kesehatan", content)
        self.assertNotIn("bagian mana", content)

    def test_tingling_as_main_complaint_uses_tingling_label(self):
        payload = self.ask("ada kesemutan kak")
        content = payload["choices"][0]["message"]["content"]

        self.assertIn("kesemutan", content.lower())
        self.assertIn("bagian mana", content.lower())
        self.assertIn("berapa lama", content.lower())
        self.assertNotIn("keluhan pegal/linu", content.lower())

    def test_short_nerve_complaint_starts_contextual_consultation(self):
        payload = self.ask("saraf kejepit")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "male_health")
        self.assertIn("saraf kejepit", content)
        self.assertIn("sudah berapa lama", content)
        self.assertIn("kesemutan/kebas", content)
        self.assertNotIn("sukumba bisa dibantu sebagai support", content)

    def test_long_nerve_complaint_keeps_location_and_duration(self):
        payload = self.ask(
            "saya mau tanya, sudah 2 minggu terasa seperti saraf terjepit di pinggang setelah duduk lama"
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "male_health")
        self.assertIn("saraf kejepit", content)
        self.assertIn("pinggang", content)
        self.assertIn("2 minggu", content)
        self.assertIn("nyeri menjalar", content)

    def test_nerve_complaint_overrides_stale_male_vitality_context(self):
        payload = self.ask(
            "saraf kejepit di pinggang, stamina saya juga sedang turun",
            history=[
                {"role": "assistant", "content": "Untuk vitalitas pria, usia Kakak berapa?"},
            ],
            profile={
                "active_flow": "consultation",
                "consultation_topic": "male_vitality",
                "pending_slot": "age_duration",
                "complaint": "vitalitas pria menurun",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "male_health")
        self.assertIn("saraf kejepit", content)
        self.assertIn("pinggang", content)
        self.assertNotIn("vitalitas pria terasa", content)

    def test_new_same_family_complaint_does_not_inherit_old_duration(self):
        stale_profile = {
            "active_flow": "consultation",
            "conversation_mode": "consultation",
            "consultation_topic": "general_health",
            "complaint": "pegal/linu di betis",
            "complaint_detail": "pegal linu di betis",
            "duration": "5 hari",
            "last_question_id": "ask_pain_detail",
            "pending_slot": "pain_detail",
        }
        payload = self.ask(
            "Saya akhir akhir ini pegal linu di bagian punggung kak",
            history=[
                {"role": "user", "content": "pegal linu di betis kak"},
                {"role": "assistant", "content": "Sudah berapa lama dan biasanya muncul kapan?"},
                {"role": "user", "content": "5 hari, pas bangun tidur pagi"},
            ],
            profile=stale_profile,
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("punggung", content)
        self.assertIn("berapa lama", content)
        self.assertNotIn("5 hari", content)
        self.assertNotIn("bangun tidur", content)
        self.assertNotIn("betis", updates.get("complaint_detail", "").lower())
        self.assertEqual(updates.get("duration"), "")

    def test_new_complaints_do_not_inherit_old_duration(self):
        stale_profile = {
            "active_flow": "consultation",
            "conversation_mode": "consultation",
            "consultation_topic": "general_health",
            "complaint": "pusing dan mual",
            "complaint_detail": "pusing dan mual setelah begadang",
            "duration": "2 minggu",
            "age": "35",
            "last_question_id": "ask_pain_detail",
            "pending_slot": "pain_detail",
        }

        for message in [
            "saya ada asam lambung kak",
            "sekarang saya pegal linu kak",
            "gairah saya menurun kak",
        ]:
            with self.subTest(message=message):
                payload = self.ask(message, profile=stale_profile)
                content = payload["choices"][0]["message"]["content"].lower()
                updates = payload["_meta"]["profile_updates"]

                self.assertNotIn("2 minggu", content)
                self.assertIn("berapa lama", content)
                self.assertEqual(updates.get("duration"), "")

    def test_magg_typo_routes_to_digestive_consultation(self):
        payload = self.ask("magg saya kambuh kak")
        content = payload["choices"][0]["message"]["content"].lower()
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "male_health")
        self.assertIn(meta["profile_updates"].get("pending_slot"), {"digestive_detail", "consultation_context"})
        self.assertIn("maag", content)
        self.assertNotEqual(meta["agent"], "conversation_agent")

    def test_generic_stamina_drop_is_not_male_vitality(self):
        payload = self.ask("stamina saya turun kak")
        content = payload["choices"][0]["message"]["content"].lower()
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "male_health")
        self.assertNotIn("ereksi", content)
        self.assertNotIn("cepat keluar", content)
        self.assertNotIn("gairah", content)
        self.assertTrue("stamina" in content or "capek" in content or "kurang tenaga" in content)

    def test_male_stamina_phrase_still_routes_to_vitality(self):
        payload = self.ask("stamina pria saya turun kak")
        content = payload["choices"][0]["message"]["content"].lower()
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "male_health")
        self.assertIn("vitalitas", content)
        self.assertTrue("ereksi" in content or "cepat keluar" in content or "stamina hubungan" in content)

    def test_customer_asks_product_review_gets_testimony_not_order_contact(self):
        payload = self.ask(
            "mau review nya dong kak",
            history=[
                {"role": "assistant", "content": "Boleh Kak, mau lanjut order atau mau lihat info produk dulu?"},
            ],
            profile={
                "active_flow": "order",
                "active_stage": "awaiting_order_form",
                "last_question_id": "ask_order_form",
                "pending_slot": "order_form",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("testimoni", content.lower())
        self.assertIn("SUKUMBA", content)
        self.assertNotIn("Nomor HP", content)
        self.assertNotIn("CS Syifa hubungi", content)

    def test_customer_asks_price_during_order_state_gets_price_not_order_contact(self):
        payload = self.ask(
            "mau harga nya kak",
            history=[
                {"role": "assistant", "content": "Boleh Kak, mau lanjut order atau mau lihat info produk dulu?"},
            ],
            profile={
                "active_flow": "order",
                "active_stage": "awaiting_order_form",
                "last_question_id": "ask_order_form",
                "pending_slot": "order_form",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Rp", content)
        self.assertIn("box", content.lower())
        self.assertNotIn("Nomor HP", content)
        self.assertNotIn("CS Syifa hubungi", content)

    def test_customer_asks_1_box_price_gets_price_not_packaging(self):
        payload = self.ask(
            "Harga 1 box berapa kak?",
            history=[],
            profile={},
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Rp 99.000", content)
        self.assertNotIn("Isi 1 box", content)
        self.assertNotIn("200 gram", content)

    def test_customer_asks_benefit_during_order_state_gets_benefit_not_order_contact(self):
        payload = self.ask(
            "mau manfaatnya dong kak",
            history=[
                {"role": "assistant", "content": "Boleh Kak, mau lanjut order atau mau lihat info produk dulu?"},
            ],
            profile={
                "active_flow": "order",
                "active_stage": "awaiting_order_form",
                "last_question_id": "ask_order_form",
                "pending_slot": "order_form",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("SUKUMBA", content)
        self.assertIn("pegal linu", content.lower())
        self.assertNotIn("Nomor HP", content)
        self.assertNotIn("CS Syifa hubungi", content)

    def test_customer_gives_review_is_not_treated_as_testimony_request(self):
        payload = self.ask(
            "saya mau kasih review kak",
            history=[],
            profile={},
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertNotIn("saya kirimkan testimoni", content.lower())

    def test_age_duration_answer_does_not_repeat_duration_question(self):
        payload = self.ask(
            "35 tahun, 2 mingguan",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {
                    "role": "assistant",
                    "content": "Baik Kak, pegal/linu di badan ya. Supaya arahnya lebih tepat, keluhan ini sudah berapa lama, dan sakitnya lebih terasa di sendi atau otot?",
                },
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_age_duration",
                "pending_slot": "age_duration",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("usia 35 tahun", content)
        self.assertIn("2 minggu", content)
        self.assertIn("sendi atau otot", content)
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_duration_only_answer_stays_in_pain_context(self):
        payload = self.ask(
            "Kurang lebih 2 mingguan kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("2 minggu", content)
        self.assertIn("bagian mana", content.lower())
        self.assertNotIn("ceritakan sedikit lagi", content.lower())
        self.assertNotIn("tujuan konsultasinya", content.lower())

    def test_duration_only_with_known_area_asks_quality_not_area(self):
        payload = self.ask(
            "kurang lebih 2 mingguan kak",
            history=[
                {"role": "user", "content": "lutut kak"},
                {"role": "assistant", "content": "Untuk lututnya, biasanya lebih terasa saat ditekuk, naik-turun tangga, atau setelah jalan jauh? Sudah berapa lama keluhannya terasa?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di lutut",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di lutut", content)
        self.assertIn("2 minggu", content)
        self.assertIn("ditekuk", content)
        self.assertIn("naik-turun tangga", content)
        self.assertNotIn("bagian mana", content.lower())

    def test_pain_movement_answer_stays_contextual(self):
        payload = self.ask(
            "saat digerakkan kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Baik Kak, usia 35 tahun dan keluhannya sudah sekitar 2 minggu ya. Pegal/linunya lebih terasa di sendi atau otot, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "age": "35",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("saat digerakkan", content)
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("ceritakan sedikit lagi", content.lower())

    def test_pain_location_answer_stays_contextual(self):
        payload = self.ask(
            "di kaki kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Bagian mana yang paling terasa, dan ada bengkak, kemerahan, kesemutan, atau nyeri tajam tidak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("paling terasa di kaki", content)
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("ceritakan sedikit lagi", content.lower())

    def test_pain_activity_pattern_answer_stays_contextual(self):
        payload = self.ask(
            "habis aktivitas kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegal/linunya lebih terasa di sendi atau otot, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("setelah banyak aktivitas", content)
        self.assertIn("bagian mana", content)
        self.assertIn("sudah berapa lama", content.lower())
        self.assertNotIn("pegal, nyeri, kaku, atau linu", content.lower())
        self.assertNotIn("ceritakan sedikit lagi", content.lower())

    def test_tingling_after_location_duration_activity_does_not_restart_questions(self):
        payload = self.ask(
            "biasa nya kesemutan kak",
            history=[
                {"role": "user", "content": "saya pegal linu kak"},
                {"role": "assistant", "content": "Paling terasa di bagian mana, sudah berapa lama, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
                {"role": "user", "content": "sudah 1 minggu kak, lebih sering berasa setelah aktivitas bekerja kak"},
                {"role": "assistant", "content": "pegal/linu di kaki dan pinggang sudah sekitar 1 minggu dan biasanya terasa setelah banyak aktivitas ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di kaki dan pinggang",
                "duration": "1 minggu",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("kaki dan pinggang", content)
        self.assertIn("kesemutan", content)
        self.assertIn("hilang-timbul", content)
        self.assertNotIn("paling terasa di bagian mana", content.lower())
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_unpunctuated_duration_activity_answer_stays_contextual(self):
        payload = self.ask(
            "sudah 1 minggu kak lebih sering berasa setelah aktivitas bekerja kak",
            history=[
                {"role": "user", "content": "saya pegal linu kak"},
                {"role": "assistant", "content": "Paling terasa di bagian mana, sudah berapa lama, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di kaki dan pinggang",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        updates = payload["_meta"]["profile_updates"]
        self.assertIn("1 minggu", content)
        self.assertIn("aktivitas kerja", content)
        self.assertIn("kaki dan pinggang", content)
        self.assertIn("bengkak", content)
        self.assertEqual(updates.get("duration"), "1 minggu")

    def test_pain_duration_activity_followup_ignores_stale_digestive_context(self):
        payload = self.ask(
            "sudah satu bulan dan biasa muncul setelah aktivitas kak",
            history=[
                {"role": "user", "content": "maag saya kadang kambuh kak"},
                {"role": "assistant", "content": "Keluhan maag/asam lambungnya sudah berapa lama?"},
                {"role": "user", "content": "saya pegal linu kak"},
                {"role": "assistant", "content": "Baik Kak, untuk keluhan pegal/linu saya bantu arahkan pelan-pelan ya. Paling terasa di bagian mana, sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus sepanjang hari?"},
                {"role": "user", "content": "dibagian kaki kak"},
                {"role": "assistant", "content": "Baik Kak, saya pahami pegal/linunya terasa di kaki ya. Keluhan ini sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung pegal/linu di kaki",
                "complaint_detail": "maag/asam lambung dibagian kaki kak",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("kaki", content)
        self.assertIn("1 bulan", content)
        self.assertIn("aktivitas", content)
        self.assertIn("bengkak", content)
        self.assertNotIn("maag/asam lambung", content)
        self.assertEqual(updates.get("duration"), "1 bulan")

    def test_duration_only_pain_followup_ignores_stale_digestive_profile(self):
        payload = self.ask(
            "sudah 1 minggu kak",
            history=[
                {"role": "user", "content": "maag saya kadang kambuh kak"},
                {"role": "assistant", "content": "Keluhan maag/asam lambungnya sudah berapa lama?"},
                {"role": "user", "content": "akhir akhir ini saya ngerasa pegal linu di kaki kak"},
                {"role": "assistant", "content": "Baik Kak, saya pahami pegal/linunya terasa di kaki ya. Keluhan ini sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "maag/asam lambung",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("kaki", content)
        self.assertIn("1 minggu", content)
        self.assertNotIn("maag/asam lambung", content)
        self.assertNotIn("telat makan", content)
        self.assertEqual(updates.get("duration"), "1 minggu")

    def test_screenshot_pain_followup_does_not_fall_back_to_stale_digestive_profile(self):
        payload = self.ask(
            "sudah seminggu kak, muncul nya setelah aktivitas kak",
            history=[
                {"role": "user", "content": "maag saya kadang kambuh kak"},
                {"role": "assistant", "content": "Keluhan maag/asam lambungnya sudah berapa lama?"},
                {"role": "user", "content": "akhir akhir ini saya ngerasa pegal linu di kaki kak"},
                {"role": "assistant", "content": "Baik Kak, saya pahami pegal/linunya terasa di kaki ya. Keluhan ini sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "maag/asam lambung",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("kaki", content)
        self.assertIn("1 minggu", content)
        self.assertIn("aktivitas", content)
        self.assertIn("bengkak", content)
        self.assertNotIn("maag/asam lambung", content)
        self.assertNotIn("telat makan", content)
        self.assertEqual(updates.get("duration"), "1 minggu")

    def test_duration_answer_does_not_use_stale_order_form_state(self):
        payload = self.ask(
            "6 bulan kak",
            history=[
                {"role": "user", "content": "akhir akhir ini pinggang saya linu kak"},
                {"role": "assistant", "content": "Pinggangnya terasa sejak kapan, Kak?"},
            ],
            profile={
                "active_flow": "order",
                "active_stage": "awaiting_order_form",
                "pending_slot": "order_form",
                "last_question_id": "ask_order_form",
                "last_offer_type": "order_form",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di pinggang",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "male_health")
        self.assertIn("6 bulan", content)
        self.assertNotIn("alamat jalan", content)
        self.assertNotIn("form order", content)

    def test_two_specific_areas_asks_priority_and_area_triggers(self):
        payload = self.ask(
            "lutut dan pinggang kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di lutut dan pinggang", content)
        self.assertIn("mana yang paling mengganggu", content)
        self.assertIn("ditekuk", content)
        self.assertIn("duduk lama", content)
        self.assertIn("sudah berapa lama", content.lower())

    def test_two_specific_areas_with_duration_asks_priority_not_duration(self):
        payload = self.ask(
            "lutut dan pinggang linu sudah 2 minggu",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("linu di lutut dan pinggang", content)
        self.assertIn("2 minggu", content)
        self.assertIn("mana yang paling mengganggu", content)
        self.assertIn("ditekuk", content)
        self.assertIn("duduk lama", content)
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_customer_natural_phrase_di_bagian_betis_terasanya(self):
        payload = self.ask(
            "Di bagian betis terasanya kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di betis", content)
        self.assertIn("jalan/berdiri lama", content)
        self.assertIn("sudah berapa lama", content.lower())
        self.assertNotIn("ceritakan sedikit lagi", content.lower())
        self.assertNotIn("tujuan konsultasinya", content.lower())

    def test_customer_location_phrase_dibagian_betis_stays_contextual(self):
        payload = self.ask(
            "Dibagian betis kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di betis", content)
        self.assertIn("jalan/berdiri lama", content)
        self.assertIn("sudah berapa lama", content.lower())
        self.assertNotIn("ceritakan sedikit lagi", content.lower())
        self.assertNotIn("tujuan konsultasinya", content.lower())

    def test_specific_lutut_area_asks_lutut_trigger(self):
        payload = self.ask(
            "lutut kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di lutut", content)
        self.assertIn("ditekuk", content)
        self.assertIn("naik-turun tangga", content)
        self.assertIn("sudah berapa lama", content.lower())

    def test_specific_pinggang_area_asks_pinggang_trigger(self):
        payload = self.ask(
            "pinggang kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di pinggang", content)
        self.assertIn("duduk lama", content)
        self.assertIn("membungkuk", content)
        self.assertIn("angkat berat", content)

    def test_specific_telapak_kaki_keeps_specific_area(self):
        payload = self.ask(
            "telapak kaki linu kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegalnya paling terasa di bagian mana, dan sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di telapak kaki", content)
        self.assertIn("pertama menapak", content)
        self.assertNotIn("untuk kakinya", content.lower())

    def test_specific_pain_phrase_with_location_duration_goes_to_red_flags(self):
        payload = self.ask(
            "pinggang nyeri sudah 2 minggu",
            history=[],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("nyeri di pinggang", content)
        self.assertIn("2 minggu", content)
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("bagian mana", content.lower())

    def test_slang_pain_phrase_cekot_is_understood(self):
        payload = self.ask(
            "lutut cekot cekot sudah 1 bulan",
            history=[],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("nyeri di lutut", content)
        self.assertIn("1 bulan", content)
        self.assertIn("bengkak", content)
        self.assertNotIn("ceritakan sedikit lagi", content.lower())

    def test_activity_specific_pain_phrase_goes_to_red_flags(self):
        payload = self.ask(
            "bahu kaku habis angkat barang",
            history=[],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "duration": "1 minggu",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("kaku di bahu", content)
        self.assertIn("angkat berat", content)
        self.assertIn("bengkak", content)
        self.assertNotIn("biasanya lebih terasa", content.lower())

    def test_direct_betis_duration_uses_context_not_repeat_area_duration(self):
        payload = self.ask(
            "Pegal linu di betis sudah 2 minggu",
            history=[],
            profile={},
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("pegal/linu di betis", content.lower())
        self.assertIn("2 minggu", content)
        self.assertIn("Untuk betisnya", content)
        self.assertNotIn("bagian mana", content.lower())
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_negative_red_flag_with_profile_context_recommends_not_generic(self):
        payload = self.ask(
            "Tidak ada kak",
            history=[],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("tidak ada bengkak", content)
        self.assertIn("di betis", content)
        self.assertIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("ceritakan sedikit lagi", content.lower())

    def test_kram_answer_after_known_betis_duration_asks_red_flags_not_repeat(self):
        payload = self.ask(
            "Terasa kram kak",
            history=[
                {"role": "user", "content": "Pegal linu"},
                {"role": "assistant", "content": "Baik Kak, pegal/linu memang bisa mengganggu aktivitas. Usia Kakak berapa, dan keluhan pegalnya sudah berapa lama?"},
                {"role": "user", "content": "Usia 60 tahun, sudah 1 bulan"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di betis, sudah sekitar 1 bulan ya. Untuk betisnya, biasanya lebih terasa setelah jalan/berdiri lama, kram, atau terasa ketarik?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "1 bulan",
                "age": "60",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("kram di betis", content)
        self.assertIn("1 bulan", content)
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("biasanya lebih terasa setelah jalan/berdiri lama", content.lower())
        self.assertNotIn("bagian mana", content.lower())
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_trigger_answer_after_known_betis_duration_asks_red_flags_not_area(self):
        payload = self.ask(
            "Setelah jalan kak",
            history=[
                {"role": "user", "content": "Kurang lebih 2 mingguan kak"},
                {"role": "assistant", "content": "Baik Kak, berarti keluhannya sudah sekitar 2 minggu ya. Boleh tahu yang terasa bagian mana Kak?"},
                {"role": "user", "content": "Dibagian betis kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di betis, sudah sekitar 2 minggu ya. Untuk betisnya, biasanya lebih terasa setelah jalan/berdiri lama, kram, atau terasa ketarik?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di betis", content)
        self.assertIn("2 minggu", content)
        self.assertIn("setelah jalan", content.lower())
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("bagian mana", content.lower())

    def test_stair_trigger_after_known_foot_duration_recommends_not_generic_question(self):
        payload = self.ask(
            "saat naik turun tangga kak",
            history=[
                {"role": "user", "content": "dibagian kaki kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di kaki biasanya terasa setelah banyak aktivitas ya. Keluhan ini sudah berapa lama Kak?"},
                {"role": "user", "content": "sudah satu bulan kak"},
                {"role": "assistant", "content": "pegal/linu di kaki sudah sekitar 1 bulan ya. Untuk kakinya, biasanya lebih terasa setelah jalan/berdiri lama, naik-turun tangga, atau saat istirahat?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di kaki",
                "complaint_detail": "pegal/linu di kaki sudah satu bulan",
                "duration": "1 bulan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        lower = content.lower()
        self.assertIn("kaki", lower)
        self.assertIn("1 bulan", lower)
        self.assertIn("naik-turun tangga", lower)
        self.assertIn("sukumba bisa dibantu sebagai support", lower)
        self.assertNotIn("bisa ceritakan sedikit lagi", lower)
        self.assertNotIn("tujuan konsultasinya", lower)
        self.assertNotIn("sudah berapa lama", lower)
        self.assertNotIn("tidak kak?", lower)

    def test_negative_red_flag_after_betis_context_recommends_betis(self):
        payload = self.ask(
            "Tidak ada kak",
            history=[
                {"role": "user", "content": "Dibagian betis kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di betis, sudah sekitar 2 minggu ya. Untuk betisnya, biasanya lebih terasa setelah jalan/berdiri lama, kram, atau terasa ketarik?"},
                {"role": "user", "content": "Setelah jalan kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di betis sudah sekitar 2 minggu dan biasanya terasa setelah jalan jauh ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("tidak ada bengkak", content)
        self.assertIn("di betis", content)
        self.assertIn("Sukumba bisa dibantu sebagai support", content)
        self.assertIn("1 box", content)
        self.assertNotIn("sendi atau otot", content.lower())

    def test_pain_activity_with_location_only_asks_missing_duration(self):
        payload = self.ask(
            "di lutut kak, terasa setelah jalan jauh",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegal/linunya lebih terasa di sendi atau otot, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di lutut", content)
        self.assertIn("setelah jalan jauh", content)
        self.assertIn("sudah berapa lama", content.lower())
        self.assertNotIn("bagian mana", content.lower())

    def test_pain_activity_complete_context_asks_red_flags_only(self):
        payload = self.ask(
            "pinggang linu sudah 2 minggu, biasanya habis kerja",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegal/linunya lebih terasa di sendi atau otot, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("linu di pinggang", content)
        self.assertIn("2 minggu", content)
        self.assertIn("aktivitas kerja", content)
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("bagian mana", content.lower())
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_joint_tingling_answer_warns_without_recommending_product(self):
        payload = self.ask(
            "bagian paling terasa di sendi dan kdang kesemutan",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Baik Kak, pegal/linu di badan ya. Supaya arahnya lebih tepat, keluhan ini sudah berapa lama, dan sakitnya lebih terasa di sendi atau otot?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di sendi", content)
        self.assertIn("kesemutan", content)
        self.assertIn("dipantau", content)
        self.assertNotIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("1 box", content)
        self.assertNotIn("2 box", content)
        self.assertNotIn("lebih terasa di sendi atau otot", content.lower())
        self.assertNotIn("sudah berapa lama", content.lower())

    def test_product_recommendation_uses_previous_complaint_context(self):
        payload = self.ask(
            "cukup, bisa tolong rekomendasikan produk?",
            history=[
                {"role": "user", "content": "sendi kak"},
                {"role": "assistant", "content": "Baik Kak, berarti paling terasa di sendi ya. Ada bengkak, kemerahan, kesemutan, atau nyeri tajam tidak?"},
                {"role": "user", "content": "tidak ada kak"},
                {"role": "assistant", "content": "Baik Kak, berarti tidak ada bengkak, kemerahan, kesemutan, atau nyeri tajam ya. Kalau keluhannya masih pegal/linu ringan sampai sedang di sendi, arahnya bisa dibantu dari support badan dan aktivitas harian."},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di sendi",
                "last_question_id": "ask_product_offer",
                "pending_slot": "none",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("keluhan pegal/linu", content)
        self.assertIn("1 box", content)
        self.assertIn("2 box", content)
        self.assertIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("mau info manfaat", content.lower())
        self.assertNotIn("konsultasi dulu", content.lower())

    def test_operational_slang_badan_remuk_starts_pain_flow(self):
        payload = self.ask("badan saya remuk pegel semua kak")
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("pegal", content)
        self.assertIn("sudah berapa lama", content)
        self.assertIn("bagian", content)
        self.assertEqual(updates.get("pending_slot"), "pain_detail")

    def test_operational_habis_kerja_stays_in_pain_context(self):
        payload = self.ask(
            "habis kerja kak",
            history=[
                {"role": "user", "content": "pinggang saya pegel kak"},
                {"role": "assistant", "content": "Baik Kak, pegal di pinggang ya. Sudah berapa lama terasa Kak? Untuk pinggangnya, biasanya lebih terasa setelah duduk lama, membungkuk, angkat berat, atau bangun tidur?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di pinggang",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("pinggang", content)
        self.assertIn("aktivitas kerja", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("ceritakan", content)

    def test_operational_malam_answer_stays_in_pain_context(self):
        payload = self.ask(
            "biasanya malam kak",
            history=[
                {"role": "user", "content": "lutut linu kak"},
                {"role": "assistant", "content": "Baik Kak, linu di lutut ya. Sudah berapa lama terasa Kak? Untuk lututnya, biasanya lebih terasa saat ditekuk, naik-turun tangga, atau setelah jalan jauh?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "linu di lutut",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("lutut", content)
        self.assertIn("malam", content)
        self.assertIn("sudah berapa lama", content)

    def test_negative_red_flag_answer_continues_to_recommendation(self):
        payload = self.ask(
            "tidak ada kak",
            history=[
                {"role": "user", "content": "sendi kak"},
                {"role": "assistant", "content": "Baik Kak, berarti paling terasa di sendi ya. Ada bengkak, kemerahan, kesemutan, atau nyeri tajam tidak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di sendi",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("tidak ada bengkak", content)
        self.assertIn("sendi", content)
        self.assertIn("Sukumba bisa dibantu sebagai support", content)
        self.assertIn("1 box", content)
        self.assertNotIn("sudah berapa lama", content.lower())
        self.assertNotIn("sendi atau otot", content.lower())

    def test_negative_red_flag_without_profile_question_id_uses_last_reply_context(self):
        payload = self.ask(
            "Tidak ada kak",
            history=[
                {"role": "user", "content": "Terasa kram kak"},
                {"role": "assistant", "content": "Baik Kak, berarti kram di lutut dan betis, sudah sekitar 2 minggu ya. Di area lutut dan betis, saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "kram di lutut dan betis",
                "duration": "2 minggu",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("tidak ada bengkak", content)
        self.assertIn("lutut dan betis", content)
        self.assertIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("ceritakan sedikit lagi", content.lower())
        self.assertNotIn("tujuan konsultasinya", content.lower())

    def test_red_flag_bengkak_warns_without_product_offer(self):
        payload = self.ask(
            "Ada bengkak kak",
            history=[
                {"role": "user", "content": "Setelah jalan kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di betis sudah sekitar 2 minggu dan biasanya terasa setelah jalan jauh ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("di betis", content)
        self.assertIn("bengkak", content)
        self.assertIn("jangan dipaksa aktivitas berat", content)
        self.assertNotIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("1 box", content)

    def test_red_flag_kesemutan_warns_without_product_offer(self):
        payload = self.ask(
            "Ada kesemutan dan kebas kak",
            history=[
                {"role": "assistant", "content": "Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("kesemutan/kebas", content)
        self.assertIn("saraf", content)
        self.assertNotIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("1 box", content)

    def test_red_flag_nyeri_tajam_warns_without_product_offer(self):
        payload = self.ask(
            "Nyeri tajam sampai menusuk kak",
            history=[
                {"role": "assistant", "content": "Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("nyeri tajam", content)
        self.assertIn("tenaga medis", content)
        self.assertNotIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("1 box", content)

    def test_red_flag_sulit_jalan_warns_without_product_offer(self):
        payload = self.ask(
            "Susah jalan kak",
            history=[
                {"role": "assistant", "content": "Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("mengganggu jalan/duduk", content)
        self.assertIn("tenaga medis", content)
        self.assertNotIn("Sukumba bisa dibantu sebagai support", content)
        self.assertNotIn("1 box", content)

    def test_multiple_severe_pain_red_flags_answer_contextually_without_reasking(self):
        payload = self.ask(
            "Ada bengkak besar, kesemutan/kebas, nyeri tajam, sampai susah jalan dan duduk kak",
            history=[
                {"role": "user", "content": "Pegal linu di betis sudah 2 minggu"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di betis sudah sekitar 2 minggu dan biasanya terasa setelah jalan jauh ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu di betis",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        lower = content.lower()

        self.assertIn("di betis", content)
        self.assertIn("bengkak", lower)
        self.assertIn("kesemutan/kebas", lower)
        self.assertIn("nyeri tajam", lower)
        self.assertIn("mengganggu jalan/duduk", lower)
        self.assertIn("tenaga medis", lower)
        self.assertNotIn("ada bengkak", lower.split("ya.", 1)[-1])
        self.assertNotIn("sukumba bisa dibantu sebagai support", lower)
        self.assertNotIn("1 box", lower)

    def test_pain_morning_pattern_answer_stays_contextual(self):
        payload = self.ask(
            "pas bangun tidur kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegal/linunya lebih terasa di sendi atau otot, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("bangun tidur", content)
        self.assertIn("membaik", content)
        self.assertNotIn("ceritakan sedikit lagi", content.lower())

    def test_pain_flow_from_complaint_to_package_choice(self):
        history = []
        profile = {}

        first = self.ask("badan pegal linu kak", history=history, profile=profile)
        first_reply = first["choices"][0]["message"]["content"]
        self.assertIn("bagian mana", first_reply.lower())
        self.assertIn("berapa lama", first_reply.lower())
        profile.update(first["_meta"]["profile_updates"])
        history.extend([
            {"role": "user", "content": "badan pegal linu kak"},
            {"role": "assistant", "content": first_reply},
        ])

        second = self.ask("di punggung kak", history=history, profile=profile)
        second_reply = second["choices"][0]["message"]["content"]
        self.assertIn("punggung", second_reply.lower())
        self.assertIn("berapa lama", second_reply.lower())
        profile.update(second["_meta"]["profile_updates"])
        history.extend([
            {"role": "user", "content": "di punggung kak"},
            {"role": "assistant", "content": second_reply},
        ])

        third = self.ask("sudah 5 hari, habis bangun tidur", history=history, profile=profile)
        third_reply = third["choices"][0]["message"]["content"]
        self.assertIn("5 hari", third_reply)
        self.assertIn("bangun tidur", third_reply.lower())
        self.assertIn("bengkak", third_reply.lower())
        profile.update(third["_meta"]["profile_updates"])
        history.extend([
            {"role": "user", "content": "sudah 5 hari, habis bangun tidur"},
            {"role": "assistant", "content": third_reply},
        ])

        fourth = self.ask("tidak ada kak", history=history, profile=profile)
        fourth_reply = fourth["choices"][0]["message"]["content"]
        updates = fourth["_meta"]["profile_updates"]
        self.assertIn("Sukumba bisa dibantu sebagai support", fourth_reply)
        self.assertIn("Mau ambil 1 box", fourth_reply)
        self.assertIn("2 box promo", fourth_reply)
        self.assertEqual(updates.get("active_flow"), "consultation")
        self.assertEqual(updates.get("last_question_id"), "ask_product_info")
        self.assertEqual(updates.get("pending_slot"), "consultation_followup")




    def test_full_negative_red_flag_answer_recommends_instead_of_reasking(self):
        payload = self.ask(
            "Tidak ada bengkak, tidak kesemutan, tidak nyeri tajam, dan tidak sampai susah jalan kak",
            history=[
                {"role": "user", "content": "Saya mau konsultasi, badan saya pegal linu kak"},
                {"role": "assistant", "content": "Paling terasa di bagian mana, sudah berapa lama?"},
                {"role": "user", "content": "di punggung kak"},
                {"role": "assistant", "content": "Untuk punggungnya, keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "sudah tujuh hari kak"},
                {"role": "assistant", "content": "Punggungnya sudah sekitar 7 hari ya. Biasanya muncul setelah aktivitas, saat bangun tidur, atau terasa terus?"},
                {"role": "user", "content": "Biasanya muncul setelah aktivitas kak"},
                {"role": "assistant", "content": "Berarti pegal/linu di punggung sudah sekitar 7 hari dan biasanya terasa setelah banyak aktivitas ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di punggung",
                "complaint_detail": "pegal linu di punggung sudah tujuh hari biasanya muncul setelah aktivitas",
                "duration": "7 hari",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("tidak ada bengkak", content)
        self.assertIn("sukumba", content)
        self.assertIn("mau ambil 1 box", content)
        self.assertNotIn("berarti kesemutan/kebas", content)
        self.assertNotIn("saat keluhannya muncul, ada bengkak", content)
        self.assertEqual(updates.get("active_flow"), "consultation")
        self.assertEqual(updates.get("last_question_id"), "ask_product_info")
        self.assertEqual(updates.get("pending_slot"), "consultation_followup")

    def test_short_recommendation_request_uses_existing_pain_context(self):
        payload = self.ask(
            "rekomendasinya kak",
            history=[
                {"role": "user", "content": "lutut saya pegal linu kak"},
                {"role": "assistant", "content": "Baik Kak, pegal/linu di lutut sudah sekitar 2 minggu dan biasanya terasa setelah banyak aktivitas ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
                {"role": "user", "content": "tidak ada kak cuma pegal biasa"},
                {"role": "assistant", "content": "Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk; keluhannya lebih ke pegal biasa ya."},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut",
                "complaint_detail": "pegal/linu di lutut sudah 2 minggu setelah aktivitas tidak ada tanda berat",
                "duration": "2 minggu",
                "last_question_id": "ask_product_info",
                "pending_slot": "consultation_followup",
                "last_offer_type": "product_recommendation",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("1 box", content)
        self.assertIn("2 box", content)
        self.assertIn("pegal", content)
        self.assertNotIn("ceritakan", content)
        self.assertNotIn("tujuan konsultasi", content)

    def test_recommendation_is_specific_for_lutut_context(self):
        payload = self.ask(
            "saran paketnya kak",
            history=[
                {"role": "user", "content": "lutut saya pegal linu sudah 2 minggu"},
                {"role": "assistant", "content": "Untuk lututnya, biasanya lebih terasa saat ditekuk, naik-turun tangga, atau setelah jalan jauh?"},
                {"role": "user", "content": "lebih terasa saat naik turun tangga"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di lutut sudah sekitar 2 minggu dan biasanya terasa saat naik-turun tangga ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
                {"role": "user", "content": "tidak ada kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut",
                "complaint_detail": "pegal/linu di lutut sudah 2 minggu saat naik-turun tangga tidak ada tanda berat",
                "duration": "2 minggu",
                "last_question_id": "ask_product_info",
                "pending_slot": "consultation_followup",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("di lutut", content)
        self.assertIn("naik-turun tangga", content)
        self.assertIn("1 box", content)
        self.assertIn("2 box", content)
        self.assertNotIn("ceritakan", content)

    def test_recommendation_is_specific_for_pinggang_context(self):
        payload = self.ask(
            "rekomendasinya kak",
            history=[
                {"role": "user", "content": "pinggang saya pegal sudah 1 bulan"},
                {"role": "assistant", "content": "Untuk pinggangnya, biasanya lebih terasa setelah duduk lama, membungkuk, angkat berat, atau bangun tidur?"},
                {"role": "user", "content": "habis duduk lama kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal di pinggang sudah sekitar 1 bulan dan biasanya terasa setelah duduk lama ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
                {"role": "user", "content": "tidak ada kak cuma pegal biasa"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di pinggang",
                "complaint_detail": "pegal di pinggang sudah 1 bulan setelah duduk lama tidak ada tanda berat",
                "duration": "1 bulan",
                "last_question_id": "ask_product_info",
                "pending_slot": "consultation_followup",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("di pinggang", content)
        self.assertIn("duduk lama", content)
        self.assertIn("jangan angkat berat", content)
        self.assertIn("1 box", content)
        self.assertIn("2 box", content)
        self.assertNotIn("tujuan konsultasi", content)

    def test_mild_negative_red_flag_answer_uses_dynamic_recommendation(self):
        payload = self.ask(
            "tidak ada kak, cuma pegal biasa",
            history=[
                {"role": "user", "content": "lutut saya pegal linu kak"},
                {"role": "assistant", "content": "Baik Kak, pegal/linu di lutut sudah sekitar 2 minggu dan biasanya terasa setelah banyak aktivitas ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut",
                "complaint_detail": "pegal/linu di lutut sudah 2 minggu setelah aktivitas",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("tidak ada bengkak", content)
        self.assertIn("pegal biasa", content)
        self.assertIn("di lutut", content)
        self.assertIn("2 minggu", content)
        self.assertIn("sukumba", content)
        self.assertNotIn("saat keluhannya muncul, ada bengkak", content)

    def test_customer_timing_answer_without_quote_stays_in_pain_context(self):
        payload = self.ask(
            "lebih terasa saat naik turun tangga",
            history=[
                {"role": "user", "content": "pegal linu di lutut dan kaki kak"},
                {"role": "assistant", "content": "Pegal/linu di lutut dan kaki sudah sekitar 2 minggu ya. Dari area lutut dan kaki, mana yang paling mengganggu dulu Kak?"},
                {"role": "assistant", "content": "Apakah lutut lebih terasa saat ditekuk atau naik-turun tangga?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut dan kaki",
                "complaint_detail": "pegal/linu di lutut dan kaki",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("naik-turun tangga", content)
        self.assertIn("bengkak", content)
        self.assertIn("kesemutan", content)
        self.assertNotIn("hasil dapat bervariasi", content)
        self.assertNotIn("konsumsi rutin", content)

    def test_comma_separated_negative_red_flags_are_understood(self):
        payload = self.ask(
            "tidak ada bengkak, kesemutan, nyeri tajam dan tidak mengganggu jalan atau pun duduk",
            history=[
                {"role": "user", "content": "di kaki kak"},
                {"role": "user", "content": "sudah satu bulan kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di kaki sudah sekitar 1 bulan dan biasanya terasa saat naik-turun tangga ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di kaki",
                "complaint_detail": "pegal/linu di kaki sudah satu bulan saat naik-turun tangga",
                "duration": "1 bulan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        lower = content.lower()
        self.assertIn("tidak ada bengkak", lower)
        self.assertIn("sukumba", lower)
        self.assertIn("mau ambil 1 box", lower)
        self.assertIn("\n.\n", content)
        self.assertNotIn("disertai kesemutan", lower)
        self.assertNotIn("disertai nyeri tajam", lower)
        self.assertNotIn("cek ke tenaga medis", lower)
        self.assertEqual(payload["_meta"]["profile_updates"].get("active_flow"), "consultation")
        self.assertEqual(payload["_meta"]["profile_updates"].get("pending_slot"), "consultation_followup")

    def test_duration_words_are_parsed_for_pain_consultation(self):
        profile = {
            "active_flow": "consultation",
            "conversation_mode": "consultation",
            "consultation_topic": "general_health",
            "complaint": "pegal/linu di punggung",
            "complaint_detail": "pegal linu di punggung",
            "last_question_id": "ask_pain_detail",
            "pending_slot": "pain_detail",
        }
        for message, expected in [
            ("sudah tujuh hari kak, habis bangun tidur", "7 hari"),
            ("kurang lebih dua minggu kak", "2 minggu"),
            ("sekitar sebulan kak", "1 bulan"),
            ("seminggu kak", "1 minggu"),
        ]:
            with self.subTest(message=message):
                payload = self.ask(message, profile=profile)
                updates = payload["_meta"]["profile_updates"]
                content = payload["choices"][0]["message"]["content"].lower()

                self.assertEqual(updates.get("duration"), expected)
                self.assertNotIn("berapa lama", content)

    def test_duration_words_are_parsed_for_vitality_consultation(self):
        profile = {
            "active_flow": "consultation",
            "conversation_mode": "consultation",
            "consultation_topic": "male_vitality",
            "last_question_id": "ask_age_duration",
            "pending_slot": "age_duration",
        }
        payload = self.ask("usia 35 tahun, sudah tiga minggu kak", profile=profile)
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(updates.get("age"), "35")
        self.assertEqual(updates.get("duration"), "3 minggu")

    def test_vitality_duration_only_after_opening_stays_in_vitality_context(self):
        payload = self.ask(
            "sudah seminggu kak",
            history=[
                {"role": "user", "content": "akhir akhir ini vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Saya pahami Kak, vitalitas pria terasa kurang maksimal. Supaya arahnya lebih pas, usia Kakak berapa dan keluhan ini sudah berapa lama?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint_detail": "akhir akhir ini vitalitas saya menurun kak",
                "last_question_id": "ask_age_duration",
                "pending_slot": "age_duration",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("vitalitas", content)
        self.assertIn("usia", content)
        self.assertNotIn("paling terasa di bagian mana", content)
        self.assertNotIn("kaki", content)
        self.assertNotIn("pinggang", content)
        self.assertEqual(updates.get("duration"), "1 minggu")
        self.assertEqual(updates.get("consultation_topic"), "male_vitality")
        self.assertEqual(updates.get("pending_slot"), "age_duration")

    def test_pain_consultation_state_machine_tracks_stage_progression(self):
        profile = {}
        history = []

        first = self.ask("badan pegal linu kak", history=history, profile=profile)
        first_reply = first["choices"][0]["message"]["content"]
        first_updates = first["_meta"]["profile_updates"]
        self.assertEqual(first_updates.get("consultation_stage"), "collect_location")
        self.assertEqual(first_updates.get("next_question"), "lokasi keluhan yang paling terasa")
        profile.update(first_updates)
        history.extend([
            {"role": "user", "content": "badan pegal linu kak"},
            {"role": "assistant", "content": first_reply},
        ])

        second = self.ask("di punggung kak", history=history, profile=profile)
        second_reply = second["choices"][0]["message"]["content"]
        second_updates = second["_meta"]["profile_updates"]
        self.assertEqual(second_updates.get("consultation_stage"), "collect_duration")
        self.assertEqual(second_updates.get("next_question"), "durasi keluhan")
        profile.update(second_updates)
        history.extend([
            {"role": "user", "content": "di punggung kak"},
            {"role": "assistant", "content": second_reply},
        ])

        third = self.ask("sudah 5 hari, habis bangun tidur", history=history, profile=profile)
        third_reply = third["choices"][0]["message"]["content"]
        third_updates = third["_meta"]["profile_updates"]
        self.assertEqual(third_updates.get("consultation_stage"), "screen_red_flags")
        self.assertIn("bengkak", third_updates.get("next_question", ""))
        profile.update(third_updates)
        history.extend([
            {"role": "user", "content": "sudah 5 hari, habis bangun tidur"},
            {"role": "assistant", "content": third_reply},
        ])

        fourth = self.ask("tidak ada kak", history=history, profile=profile)
        fourth_updates = fourth["_meta"]["profile_updates"]
        self.assertEqual(fourth_updates.get("consultation_stage"), "product_recommendation")
        self.assertEqual(fourth_updates.get("next_question"), "rekomendasi produk dan pilihan paket")
        self.assertEqual(fourth_updates.get("active_flow"), "consultation")
        self.assertEqual(fourth_updates.get("pending_slot"), "consultation_followup")

    def test_pain_package_choice_goes_to_order_form(self):
        payload = self.ask(
            "mau 1 box COD",
            history=[
                {"role": "assistant", "content": "Mau ambil 1 box dulu atau 2 box promo, Kak?"},
            ],
            profile={
                "active_flow": "order",
                "active_stage": "package_choice",
                "pending_slot": "package_choice",
                "last_question_id": "ask_package_choice",
                "last_offer_type": "order",
                "complaint": "pegal/linu di punggung",
            },
        )
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]
        self.assertEqual(meta["intent"], "order")
        self.assertTrue(meta["start_order"])
        self.assertIn("1 box COD", content)
        self.assertIn("Nama:", content)
        self.assertIn("Pembayaran: COD", content)

    def test_end_to_end_pain_consultation_to_confirmed_order(self):
        profile = {}
        history = []

        def ask_turn(message):
            nonlocal profile, history
            payload = self.ask(message, history=history, profile=profile)
            reply = payload["choices"][0]["message"]["content"]
            profile.update(payload["_meta"].get("profile_updates") or {})
            history.extend([
                {"role": "user", "content": message},
                {"role": "assistant", "content": reply},
            ])
            return payload, reply

        first, first_reply = ask_turn("Saya mau konsultasi, badan saya pegal linu kak")
        self.assertEqual(first["_meta"]["intent"], "male_health")
        self.assertEqual(first["_meta"]["profile_updates"].get("consultation_stage"), "collect_location")
        self.assertIn("bagian mana", first_reply.lower())
        self.assertNotIn("alamat jalan", first_reply.lower())

        second, second_reply = ask_turn("Paling terasa di punggung kak")
        self.assertEqual(second["_meta"]["profile_updates"].get("consultation_stage"), "collect_duration")
        self.assertIn("punggung", second_reply.lower())
        self.assertIn("berapa lama", second_reply.lower())

        third, third_reply = ask_turn("sudah tujuh hari dan biasanya muncul setelah aktivitas kak")
        third_updates = third["_meta"]["profile_updates"]
        self.assertEqual(third_updates.get("duration"), "7 hari")
        self.assertEqual(third_updates.get("consultation_stage"), "screen_red_flags")
        self.assertIn("bengkak", third_reply.lower())
        self.assertIn("nyeri tajam", third_reply.lower())

        fourth, fourth_reply = ask_turn("Tidak ada bengkak, tidak kesemutan, tidak nyeri tajam, dan tidak sampai susah jalan kak")
        fourth_updates = fourth["_meta"]["profile_updates"]
        self.assertEqual(fourth_updates.get("consultation_stage"), "product_recommendation")
        self.assertEqual(fourth_updates.get("active_flow"), "consultation")
        self.assertEqual(fourth_updates.get("pending_slot"), "consultation_followup")
        self.assertIn("sukumba", fourth_reply.lower())
        self.assertIn("mau ambil 1 box", fourth_reply.lower())
        self.assertNotIn("disertai nyeri tajam", fourth_reply.lower())
        self.assertNotIn("mengganggu jalan", fourth_reply.lower())

        fifth, fifth_reply = ask_turn("saya mau 1 box COD kak")
        fifth_meta = fifth["_meta"]
        self.assertEqual(fifth_meta["intent"], "order")
        self.assertTrue(fifth_meta["start_order"])
        self.assertEqual(fifth_meta["order_prefill"].get("quantity"), "1")
        self.assertEqual(fifth_meta["order_prefill"].get("payment"), "COD")
        self.assertIn("1 box COD", fifth_reply)
        self.assertIn("Nama:", fifth_reply)
        self.assertIn("Pembayaran: COD", fifth_reply)

        form = """Nama: Ramadhan Cahaya
HP: 081234567890
Alamat lengkap: Gedong Residence 2 RT 002 RW 015 Kelurahan Gedong Kecamatan Pasar Rebo Kota Jakarta Timur DKI Jakarta
Produk: SUKUMBA 1 box
Pembayaran: COD"""
        sixth, sixth_reply = ask_turn(form)
        sixth_meta = sixth["_meta"]
        self.assertEqual(sixth_meta["intent"], "order_form")
        self.assertEqual(sixth_meta["agent"], "order_form_confirmation_agent")
        self.assertEqual(sixth_meta["profile_updates"].get("pending_slot"), "order_confirmation")
        self.assertEqual(sixth_meta["profile_updates"].get("pending_order_name"), "Ramadhan Cahaya")
        self.assertEqual(sixth_meta["profile_updates"].get("pending_order_price"), "Rp 99.000")
        self.assertIn("KONFIRMASI PESANAN", sixth_reply)
        self.assertIn("Ramadhan Cahaya", sixth_reply)
        self.assertIn("Gedong Residence 2", sixth_reply)
        self.assertIn("SUKUMBA 1 box", sixth_reply)
        self.assertIn("Harga: Rp 99.000", sixth_reply)
        self.assertIn("COD", sixth_reply)
        self.assertNotIn("Agus Test E2E", sixth_reply)
        self.assertNotIn("Rp 159.000", sixth_reply)

        seventh, seventh_reply = ask_turn("Konfirmasi")
        seventh_updates = seventh["_meta"]["profile_updates"]
        self.assertEqual(seventh["_meta"]["agent"], "order_confirmation_yes_agent")
        self.assertEqual(seventh_updates.get("active_flow"), "post_order")
        self.assertEqual(seventh_updates.get("active_stage"), "completed")
        self.assertIn("Pesanan", seventh_reply)
        self.assertIn("proses", seventh_reply.lower())

    def test_end_to_end_digestive_consultation_stays_in_health_context(self):
        profile = {}
        history = []

        def ask_turn(message):
            nonlocal profile, history
            payload = self.ask(message, history=history, profile=profile)
            reply = payload["choices"][0]["message"]["content"]
            profile.update(payload["_meta"].get("profile_updates") or {})
            history.extend([
                {"role": "user", "content": message},
                {"role": "assistant", "content": reply},
            ])
            return payload, reply

        first, first_reply = ask_turn("saya ada asam lambung kak")
        self.assertEqual(first["_meta"]["intent"], "male_health")
        self.assertIn("asam lambung", first_reply.lower())
        self.assertIn("berapa lama", first_reply.lower())
        self.assertNotIn("nomor order", first_reply.lower())

        second, second_reply = ask_turn("sudah tujuh hari kak, biasanya telat makan dan kopi")
        self.assertEqual(second["_meta"]["intent"], "male_health")
        self.assertEqual(second["_meta"]["profile_updates"].get("duration"), "7 hari")
        self.assertIn("telat makan", second_reply.lower())
        self.assertIn("kopi", second_reply.lower())
        self.assertNotIn("pengiriman", second_reply.lower())
        self.assertNotIn("nomor order", second_reply.lower())

        third, third_reply = ask_turn("tidak ada sesak muntah darah atau BAB hitam kak")
        self.assertEqual(third["_meta"]["intent"], "male_health")
        self.assertIn("tidak ada tanda berat", third_reply.lower())
        self.assertIn("muntah darah", third_reply.lower())
        self.assertIn("bab hitam", third_reply.lower())
        self.assertNotIn("ceritakan sedikit lagi", third_reply.lower())

        fourth, fourth_reply = ask_turn("Boleh rekomendasikan produknya kak?")
        self.assertEqual(fourth["_meta"]["agent"], "state_package_recommendation")
        self.assertIn("asam lambung", fourth_reply.lower())
        self.assertIn("1 box", fourth_reply.lower())
        self.assertIn("sesudah makan", fourth_reply.lower())
        self.assertNotIn("libido", fourth_reply.lower())
        self.assertNotIn("gairah", fourth_reply.lower())

    def test_digestive_consultation_understands_step_by_step_answers(self):
        profile = {}
        history = []

        def ask_turn(message):
            nonlocal profile, history
            payload = self.ask(message, history=history, profile=profile)
            reply = payload["choices"][0]["message"]["content"]
            profile.update(payload["_meta"].get("profile_updates") or {})
            history.extend([
                {"role": "user", "content": message},
                {"role": "assistant", "content": reply},
            ])
            return payload, reply

        first, first_reply = ask_turn("maag saya kambuh kak")
        self.assertIn("maag", first_reply.lower())
        self.assertIn("berapa lama", first_reply.lower())
        self.assertEqual(first["_meta"]["profile_updates"].get("consultation_topic"), "general_health")

        second, second_reply = ask_turn("sudah tujuh hari kak")
        self.assertEqual(second["_meta"]["profile_updates"].get("duration"), "7 hari")
        self.assertIn("7 hari", second_reply.lower())
        self.assertIn("telat makan", second_reply.lower())
        self.assertIn("muntah darah", second_reply.lower())
        self.assertNotIn("keluhan ini sudah berapa lama", second_reply.lower())
        self.assertNotIn("keluhan apa", second_reply.lower())
        self.assertNotIn("gairah", second_reply.lower())
        self.assertNotIn("libido", second_reply.lower())

        third, third_reply = ask_turn("biasanya karena telat makan dan kopi kak")
        self.assertIn("telat makan", third_reply.lower())
        self.assertIn("kopi", third_reply.lower())
        self.assertIn("muntah darah", third_reply.lower())
        self.assertNotIn("berapa lama", third_reply.lower())

        fourth, fourth_reply = ask_turn("tidak ada sesak, tidak muntah darah, dan tidak BAB hitam kak")
        self.assertIn("tidak ada tanda berat", fourth_reply.lower())
        self.assertIn("maag/asam lambung", fourth_reply.lower())
        self.assertNotIn("keluhan ini sudah berapa lama", fourth_reply.lower())

        fifth, fifth_reply = ask_turn("boleh rekomendasikan produknya kak")
        self.assertIn("asam lambung", fifth_reply.lower())
        self.assertIn("1 box", fifth_reply.lower())
        self.assertNotIn("gairah", fifth_reply.lower())
        self.assertNotIn("libido", fifth_reply.lower())

    def test_new_pain_complaint_does_not_reuse_old_duration_same_number(self):
        payload = self.ask(
            "badan pegal linu kak",
            history=[
                {"role": "user", "content": "di kaki kak"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama Kak?"},
                {"role": "user", "content": "sudah satu bulan kak"},
                {"role": "assistant", "content": "Baik Kak, berarti pegal/linu di kaki sudah sekitar 1 bulan ya."},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di kaki",
                "complaint_detail": "pegal/linu di kaki sudah satu bulan",
                "duration": "1 bulan",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("pegal/linu", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("di kaki", content)
        self.assertNotIn("1 bulan", content)
        self.assertNotIn("satu bulan", content)
        self.assertEqual(updates.get("duration"), "")
        self.assertEqual(updates.get("pending_slot"), "pain_detail")

    def test_digestive_opening_asks_digestive_details_not_body_location(self):
        payload = self.ask("kak saya sering asam lambung naik")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("asam lambung", content)
        self.assertIn("sudah berapa lama", content)
        self.assertIn("telat makan", content)
        self.assertNotIn("paling terasa di bagian mana", content)
        self.assertNotIn("pegal", content)

    def test_new_pain_complaint_does_not_inherit_old_digestive_duration(self):
        payload = self.ask(
            "badan saya remuk pegel semua kak",
            history=[
                {"role": "user", "content": "asam lambung saya naik kak"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "sudah 3 hari kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "asam lambung naik sudah 3 hari",
                "duration": "3 hari",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("pegal", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("3 hari", content)
        self.assertEqual(updates.get("duration"), "")

    def test_new_digestive_complaint_does_not_inherit_old_duration(self):
        payload = self.ask(
            "saya sering asam lambung naik",
            history=[
                {"role": "user", "content": "pegal linu di lutut kak"},
                {"role": "assistant", "content": "Pegal/linu di lutut sudah berapa lama Kak?"},
                {"role": "user", "content": "sudah 2 minggu kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut",
                "complaint_detail": "pegal/linu di lutut sudah 2 minggu",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("asam lambung", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("2 minggu", content)
        self.assertNotIn("lutut", content)
        self.assertEqual(updates.get("duration"), "")


    def test_fresh_digestive_complaint_ignores_stale_profile_duration(self):
        payload = self.ask(
            "asam lambung saya akhir akhir ini sering naik kak",
            history=[
                {"role": "user", "content": "halo"},
                {"role": "user", "content": "mau konsul dulu ya"},
                {"role": "assistant", "content": "Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "",
                "complaint_detail": "",
                "duration": "3 hari",
                "last_question_id": "ask_complaint",
                "pending_slot": "complaint",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("asam lambung", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("3 hari", content)
        self.assertEqual(updates.get("duration"), "")

    def test_operational_digestive_symptom_without_maag_starts_flow(self):
        payload = self.ask("mulut pahit dan sering sendawa kak")
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("maag", content)
        self.assertIn("mulut pahit", content)
        self.assertIn("sudah berapa lama", content)
        self.assertEqual(updates.get("pending_slot"), "digestive_detail")

    def test_operational_begah_eneg_starts_digestive_flow(self):
        payload = self.ask("perut begah eneg kak")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("maag", content)
        self.assertIn("kembung", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("pegal", content)

    def test_new_digestive_symptom_does_not_inherit_old_pain_duration(self):
        payload = self.ask(
            "mulut pahit sering sendawa kak",
            history=[
                {"role": "user", "content": "lutut saya linu kak"},
                {"role": "assistant", "content": "Keluhan lututnya sudah berapa lama?"},
                {"role": "user", "content": "sudah 2 minggu kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut",
                "complaint_detail": "linu di lutut sudah 2 minggu",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("maag", content)
        self.assertIn("mulut pahit", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("2 minggu", content)
        self.assertNotIn("lutut", content)
        detail = updates.get("complaint_detail", "").lower()
        self.assertIn("mulut pahit", detail)
        self.assertNotIn("lutut", detail)
        self.assertNotIn("2 minggu", detail)
        self.assertEqual(updates.get("duration"), "")

    def test_digestive_location_reply_keeps_digestive_context(self):
        payload = self.ask(
            "di perut kak",
            history=[
                {"role": "user", "content": "kak saya sering asam lambung naik"},
                {"role": "assistant", "content": "Saya pahami Kak, keluhan maag/asam lambung ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "asam lambung naik",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("asam lambung", content)
        self.assertIn("perut", content)
        self.assertIn("sudah berapa lama", content)
        self.assertNotIn("paling terasa di bagian mana", content)
        self.assertNotIn("pegal", content)
        self.assertIn("perut", updates.get("complaint_detail", "").lower())

    def test_digestive_duration_answer_asks_symptom_and_trigger(self):
        payload = self.ask(
            "sudah 1 minggu kak",
            history=[
                {"role": "user", "content": "saya sering asam lambung naik"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "asam lambung naik",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("1 minggu", content)
        self.assertIn("paling sering kepicu", content)
        self.assertIn("kopi", content)
        self.assertNotIn("paling terasa di bagian mana", content)

    def test_digestive_trigger_answer_asks_duration_and_symptom(self):
        payload = self.ask(
            "biasanya setelah kopi kak",
            history=[
                {"role": "user", "content": "maag saya kambuh kak"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "maag kambuh",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("kopi", content)
        self.assertIn("sudah berapa lama", content)
        self.assertIn("yang paling terasa", content)

    def test_digestive_complete_context_asks_red_flags(self):
        payload = self.ask(
            "sering setelah kopi kak",
            history=[
                {"role": "user", "content": "asam lambung saya naik mulut pahit"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "sudah 1 minggu kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "asam lambung naik mulut pahit sudah 1 minggu",
                "duration": "1 minggu",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("1 minggu", content)
        self.assertIn("mulut pahit", content)
        self.assertIn("kopi", content)
        self.assertIn("tanda berat", content)
        self.assertIn("sesak", content)

    def test_digestive_short_no_red_flag_answer_is_understood(self):
        payload = self.ask(
            "tidak ada kak",
            history=[
                {"role": "user", "content": "saya ada asam lambung kak"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres?"},
                {"role": "user", "content": "sudah tujuh hari kak biasanya telat makan dan kopi"},
                {"role": "assistant", "content": "Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "maag/asam lambung sudah tujuh hari telat makan dan kopi",
                "duration": "7 hari",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("tidak ada tanda berat", content)
        self.assertIn("kopi", content)
        self.assertIn("jangan rebahan", content)
        self.assertNotIn("ceritakan", content)

    def test_digestive_mild_answer_does_not_repeat_red_flag_question(self):
        payload = self.ask(
            "cuma perih biasa kak",
            history=[
                {"role": "user", "content": "maag saya kambuh kak"},
                {"role": "assistant", "content": "Maag/asam lambungnya sudah sekitar 7 hari ya. Ada sesak, nyeri dada berat, muntah darah, BAB hitam, atau muntah terus tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "maag/asam lambung sudah 7 hari",
                "duration": "7 hari",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("ringan", content)
        self.assertIn("makan porsi kecil", content)
        self.assertNotIn("tidak kak?", content)
        self.assertNotIn("ceritakan", content)

    def test_digestive_recommendation_mentions_specific_symptoms_and_trigger(self):
        payload = self.ask(
            "rekomendasinya kak",
            history=[
                {"role": "user", "content": "asam lambung saya naik, mulut pahit, sering karena kopi"},
                {"role": "assistant", "content": "Ada tanda berat seperti sesak, muntah darah, BAB hitam tidak Kak?"},
                {"role": "user", "content": "tidak ada kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "asam naik mulut pahit sering karena kopi tidak ada tanda berat",
                "duration": "7 hari",
                "last_question_id": "ask_product_info",
                "pending_slot": "consultation_followup",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("asam naik", content)
        self.assertIn("mulut pahit", content)
        self.assertIn("kopi", content)
        self.assertIn("bukan pengganti obat lambung", content)
        self.assertIn("1 box", content)

    def test_digestive_complaint_overrides_old_vitality_context(self):
        payload = self.ask(
            "saya ada asam lambung kak",
            history=[
                {"role": "user", "content": "gairah saya menurun kak"},
                {"role": "assistant", "content": "Baik Kak, gairah/libido terasa menurun ya. Usia Kakak berapa?"},
                {"role": "user", "content": "usia 35 tahun sudah tiga minggu kak"},
                {"role": "assistant", "content": "Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "gairah/libido turun",
                "duration": "3 minggu",
                "last_question_id": "ask_risk_factors",
                "pending_slot": "risk_factors",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("asam lambung", content)
        self.assertIn("berapa lama", content)
        self.assertNotIn("gairah", content)
        self.assertNotIn("libido", content)
        self.assertNotIn("vitalitas", content)
        self.assertEqual(updates.get("duration"), "")
        self.assertEqual(updates.get("consultation_topic"), "general_health")

    def test_digestive_package_recommendation_ignores_old_vitality_history(self):
        payload = self.ask(
            "Boleh rekomendasikan produknya kak?",
            history=[
                {"role": "user", "content": "gairah saya menurun kak"},
                {"role": "assistant", "content": "Baik Kak, gairah/libido terasa menurun ya."},
                {"role": "user", "content": "saya ada asam lambung kak"},
                {"role": "assistant", "content": "Saya pahami Kak, keluhan maag/asam lambung ya. Keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "sudah tujuh hari kak, biasanya telat makan dan kopi"},
                {"role": "assistant", "content": "Untuk maag/asam lambung, coba makan porsi kecil tapi lebih sering."},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "sudah tujuh hari kak, biasanya telat makan dan kopi",
                "duration": "7 hari",
                "last_question_id": "ask_product_offer",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("asam lambung", content)
        self.assertIn("1 box", content)
        self.assertIn("sesudah makan", content)
        self.assertNotIn("libido", content)
        self.assertNotIn("gairah", content)
        self.assertNotIn("2 box", content)

    def test_pain_negative_red_flags_without_commas_are_understood(self):
        payload = self.ask(
            "tidak ada bengkak kesemutan nyeri tajam atau susah jalan kak",
            history=[
                {"role": "user", "content": "Saya mau konsultasi, badan saya pegal linu kak"},
                {"role": "assistant", "content": "Paling terasa di bagian mana, sudah berapa lama, dan biasanya muncul setelah aktivitas?"},
                {"role": "user", "content": "di punggung kak"},
                {"role": "assistant", "content": "Berarti pegal/linu di punggung ya. Sudah berapa lama?"},
                {"role": "user", "content": "sudah tujuh hari, setelah aktivitas kak"},
                {"role": "assistant", "content": "pegal/linu di punggung sudah sekitar 7 hari dan biasanya terasa setelah banyak aktivitas ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di punggung",
                "complaint_detail": "pegal linu di punggung sudah tujuh hari setelah aktivitas",
                "duration": "7 hari",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("tidak ada bengkak", content)
        self.assertIn("nyeri tajam", content)
        self.assertNotIn("disertai kesemutan", content)
        self.assertNotIn("sulit jalan", content)
        self.assertNotIn("cek ke tenaga medis", content)

    def test_digestive_followup_after_old_vitality_context_stays_digestive(self):
        payload = self.ask(
            "sudah dua hari telat makan dan kopi kak",
            history=[
                {"role": "user", "content": "gairah saya menurun kak"},
                {"role": "assistant", "content": "gairah/libido terasa menurun ya. Usia Kakak berapa dan kondisi ini sudah berapa lama?"},
                {"role": "user", "content": "usia 35 tahun sudah tiga minggu kak"},
                {"role": "assistant", "content": "gairah/libido menurun, usia 35, sudah 3 minggu ya. Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"},
                {"role": "user", "content": "sekarang saya ada asam lambung kak"},
                {"role": "assistant", "content": "Saya pahami Kak, keluhan maag/asam lambung ya. Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres? Ada nyeri dada berat, sesak, muntah darah, atau BAB hitam tidak Kak? Boleh tahu keluhan ini sudah berapa lama, Kak?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "sekarang saya ada asam lambung kak",
                "duration": "",
                "age": "35",
                "last_question_id": "ask_digestive_detail",
                "pending_slot": "digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("maag/asam lambung", content)
        self.assertIn("2 hari", content)
        self.assertIn("telat makan", content)
        self.assertIn("muntah darah", content)
        self.assertNotIn("gairah", content)
        self.assertNotIn("libido", content)
        self.assertNotIn("riwayat diabetes", content)
        self.assertEqual(updates.get("consultation_topic"), "general_health")



    def test_new_vitality_complaint_does_not_inherit_old_pain_duration(self):
        payload = self.ask(
            "vitalitas saya menurun kak",
            history=[
                {"role": "user", "content": "lutut saya linu kak"},
                {"role": "assistant", "content": "Keluhan lututnya sudah berapa lama?"},
                {"role": "user", "content": "sudah 2 minggu kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "pegal/linu di lutut",
                "complaint_detail": "lutut linu sudah 2 minggu",
                "duration": "2 minggu",
                "pending_slot": "pain_detail",
                "last_question_id": "ask_pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("vitalitas", content)
        self.assertIn("usia", content)
        self.assertIn("berapa lama", content)
        self.assertNotIn("2 minggu", content)
        self.assertNotIn("lutut", content)
        self.assertEqual(updates.get("consultation_topic"), "male_vitality")
        self.assertEqual(updates.get("duration"), "")
        detail = updates.get("complaint_detail", "").lower()
        self.assertIn("vitalitas", detail)
        self.assertNotIn("lutut", detail)
        self.assertNotIn("2 minggu", detail)

    def test_new_vitality_complaint_does_not_inherit_old_digestive_duration(self):
        payload = self.ask(
            "akhir akhir ini kurang greng kak",
            history=[
                {"role": "user", "content": "asam lambung saya naik kak"},
                {"role": "assistant", "content": "Keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "sudah 3 hari kak"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung",
                "complaint_detail": "asam lambung naik sudah 3 hari",
                "duration": "3 hari",
                "pending_slot": "digestive_detail",
                "last_question_id": "ask_digestive_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("vitalitas", content)
        self.assertIn("usia", content)
        self.assertIn("berapa lama", content)
        self.assertNotIn("3 hari", content)
        self.assertNotIn("asam lambung", content)
        self.assertEqual(updates.get("consultation_topic"), "male_vitality")
        self.assertEqual(updates.get("duration"), "")
        detail = updates.get("complaint_detail", "").lower()
        self.assertIn("greng", detail)
        self.assertNotIn("asam lambung", detail)
        self.assertNotIn("3 hari", detail)

    def test_vitality_age_duration_answer_prefers_latest_duration_over_stale_profile(self):
        stale_profile = {
            "active_flow": "consultation",
            "conversation_mode": "consultation",
            "consultation_topic": "male_vitality",
            "complaint": "stamina/vitalitas hubungan",
            "complaint_detail": "keluhan vitalitas lama",
            "duration": "2 bulan",
            "last_question_id": "ask_age_duration",
            "pending_slot": "age_duration",
        }
        payload = self.ask(
            "usia 35 tahun, sudah tiga minggu kak",
            history=[
                {"role": "user", "content": "masalah vitalitas kak"},
                {"role": "assistant", "content": "Saya pahami Kak, vitalitas pria terasa kurang maksimal ya. Supaya arahnya lebih pas, usia Kakak berapa dan keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "dulu pernah 2 bulan kak"},
            ],
            profile=stale_profile,
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertIn("usia 35", reply)
        self.assertIn("3 minggu", reply)
        self.assertNotIn("2 bulan", reply)
        self.assertEqual(updates.get("duration"), "3 minggu")

    def test_vitality_broad_opening_sets_age_duration_state(self):
        payload = self.ask("vitalitas saya menurun kak")
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(payload["_meta"].get("intent"), "male_health")
        self.assertEqual(updates.get("consultation_topic"), "male_vitality")
        self.assertEqual(updates.get("last_question_id"), "ask_age_duration")
        self.assertEqual(updates.get("pending_slot"), "age_duration")
        self.assertIn("vitalitas", reply)
        self.assertIn("usia", reply)
        self.assertIn("berapa lama", reply)
        self.assertIn("ereksi", reply)
        self.assertIn("cepat keluar", reply)

    def test_vitality_slang_greng_starts_vitality_flow(self):
        payload = self.ask("akhir akhir ini kurang greng kak")
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(payload["_meta"].get("intent"), "male_health")
        self.assertEqual(updates.get("consultation_topic"), "male_vitality")
        self.assertEqual(updates.get("pending_slot"), "age_duration")
        self.assertIn("vitalitas", updates.get("complaint", "").lower())
        self.assertNotIn("ereksi/vitalitas kurang maksimal", updates.get("complaint", "").lower())
        self.assertIn("stamina hubungan", reply)
        self.assertIn("usia", reply)
        self.assertIn("berapa lama", reply)



    def test_vitality_ambiguous_first_option_maps_to_erection_detail(self):
        payload = self.ask(
            "yang pertama kak",
            history=[
                {"role": "user", "content": "vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Yang paling terasa lebih ke ereksi, cepat keluar, gairah, atau stamina hubungan?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "pending_slot": "age_duration",
                "last_question_id": "ask_age_duration",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(updates.get("complaint"), "ereksi kurang maksimal")
        self.assertIn("ereksi", reply)
        self.assertIn("usia", reply)
        self.assertIn("berapa lama", reply)

    def test_vitality_ambiguous_fast_answer_maps_to_ejaculation_detail(self):
        payload = self.ask(
            "cepet kak",
            history=[
                {"role": "user", "content": "vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Yang paling terasa lebih ke ereksi, cepat keluar, gairah, atau stamina hubungan?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "pending_slot": "age_duration",
                "last_question_id": "ask_age_duration",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(updates.get("complaint"), "ejakulasi cepat")
        self.assertIn("cepat", reply)
        self.assertIn("usia", reply)
        self.assertIn("berapa lama", reply)

    def test_vitality_ambiguous_multiple_answer_stays_broad_vitality(self):
        payload = self.ask(
            "dua duanya kak",
            history=[
                {"role": "user", "content": "vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Yang paling terasa lebih ke ereksi, cepat keluar, gairah, atau stamina hubungan?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "pending_slot": "age_duration",
                "last_question_id": "ask_age_duration",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(updates.get("complaint"), "vitalitas pria")
        self.assertIn("vitalitas", reply)
        self.assertIn("usia", reply)
        self.assertIn("berapa lama", reply)

    def test_vitality_short_no_history_answer_moves_to_lifestyle(self):
        payload = self.ask(
            "tidak ada riwayat kak",
            history=[
                {"role": "user", "content": "vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Usia Kakak berapa dan kondisi ini sudah berapa lama?"},
                {"role": "user", "content": "usia 35 sudah 3 minggu kak"},
                {"role": "assistant", "content": "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "vitalitas pria",
                "age": "35",
                "duration": "3 minggu",
                "pending_slot": "risk_factors",
                "last_question_id": "ask_risk_factors",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(updates.get("diabetes"), "tidak")
        self.assertEqual(updates.get("hypertension"), "tidak")
        self.assertEqual(updates.get("heart_issue"), "tidak")
        self.assertEqual(updates.get("medication"), "tidak ada")
        self.assertEqual(updates.get("pending_slot"), "lifestyle")
        self.assertIn("pola tidur", reply)
        self.assertNotIn("ada riwayat diabetes", reply)



    def test_vitality_package_recommendation_stays_specific_for_erection(self):
        payload = self.ask(
            "rekomendasinya apa kak",
            history=[
                {"role": "user", "content": "burung saya kurang keras kak"},
                {"role": "assistant", "content": "Usia Kakak berapa dan keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "usia 42 sudah 2 bulan"},
                {"role": "assistant", "content": "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin?"},
                {"role": "user", "content": "tidak ada"},
                {"role": "assistant", "content": "pola tidur, rokok, stres gimana?"},
                {"role": "user", "content": "sering begadang"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "ereksi/vitalitas kurang maksimal",
                "complaint_detail": "burung saya kurang keras kak",
                "age": "42",
                "duration": "2 bulan",
                "diabetes": "tidak",
                "hypertension": "tidak",
                "heart_issue": "tidak",
                "medication": "tidak ada",
                "sleep": "sering begadang",
                "pending_slot": "consultation_followup",
                "last_question_id": "ask_product_info",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"].get("agent"), "state_package_recommendation")
        self.assertIn("ereksi", reply)
        self.assertIn("vitalitas pria", reply)
        self.assertIn("bukan obat kuat instan", reply)
        self.assertNotIn("program stamina/pemulihan", reply)

    def test_vitality_package_recommendation_stays_specific_for_fast_ejaculation(self):
        payload = self.ask(
            "rekomendasinya apa kak",
            history=[
                {"role": "user", "content": "cepat keluar kak"},
                {"role": "assistant", "content": "Usia Kakak berapa dan keluhan ini sudah berapa lama?"},
                {"role": "user", "content": "usia 35 sudah 1 bulan"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "ejakulasi cepat",
                "complaint_detail": "cepat keluar kak",
                "age": "35",
                "duration": "1 bulan",
                "diabetes": "tidak",
                "hypertension": "tidak",
                "heart_issue": "tidak",
                "medication": "tidak ada",
                "sleep": "cukup",
                "pending_slot": "consultation_followup",
                "last_question_id": "ask_product_info",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("cepat keluar", reply)
        self.assertIn("stamina hubungan", reply)
        self.assertIn("bukan obat kuat instan", reply)
        self.assertNotIn("program stamina/pemulihan", reply)

    def test_vitality_consultation_recommendation_mentions_libido_context(self):
        payload = self.ask(
            "sering begadang dan stres kak",
            history=[
                {"role": "user", "content": "gairah saya menurun kak"},
                {"role": "assistant", "content": "Usia Kakak berapa dan kondisi ini sudah berapa lama?"},
                {"role": "user", "content": "usia 35 sudah 3 minggu"},
                {"role": "assistant", "content": "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin?"},
                {"role": "user", "content": "tidak ada"},
                {"role": "assistant", "content": "pola tidur, rokok, stres gimana?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "gairah/libido turun",
                "complaint_detail": "gairah saya menurun kak",
                "age": "35",
                "duration": "3 minggu",
                "diabetes": "tidak",
                "hypertension": "tidak",
                "heart_issue": "tidak",
                "medication": "tidak ada",
                "pending_slot": "lifestyle",
                "last_question_id": "ask_lifestyle",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertEqual(updates.get("pending_slot"), "consultation_followup")
        self.assertIn("gairah", reply)
        self.assertIn("libido", reply)
        self.assertIn("capek", reply)
        self.assertIn("sukumba", reply)

    def test_vitality_heart_history_triggers_medical_warning(self):
        payload = self.ask(
            "saya ada riwayat jantung kak",
            history=[
                {"role": "user", "content": "vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "vitalitas pria",
                "age": "45",
                "duration": "2 bulan",
                "pending_slot": "risk_factors",
                "last_question_id": "ask_risk_factors",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertTrue(payload["_meta"].get("needs_handoff"))
        self.assertIn("jantung", updates.get("red_flags", "").lower())
        self.assertIn("dokter", reply)
        self.assertIn("tidak sarankan lanjut rekomendasi produk", reply)
        self.assertNotIn("sukumba bisa", reply)

    def test_vitality_isosorbide_triggers_medical_warning(self):
        payload = self.ask(
            "saya minum isosorbid kak",
            history=[
                {"role": "user", "content": "ereksi kurang keras kak"},
                {"role": "assistant", "content": "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "ereksi kurang maksimal",
                "age": "50",
                "duration": "1 bulan",
                "pending_slot": "risk_factors",
                "last_question_id": "ask_risk_factors",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertTrue(payload["_meta"].get("needs_handoff"))
        self.assertIn("isosorbid", updates.get("red_flags", "").lower())
        self.assertIn("dokter", reply)
        self.assertNotIn("pilihan paket", reply)

    def test_vitality_negative_heart_history_continues_normally(self):
        payload = self.ask(
            "tidak ada diabetes tensi jantung atau obat rutin kak",
            history=[
                {"role": "user", "content": "vitalitas saya menurun kak"},
                {"role": "assistant", "content": "Ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "male_vitality",
                "complaint": "vitalitas pria",
                "age": "35",
                "duration": "3 minggu",
                "pending_slot": "risk_factors",
                "last_question_id": "ask_risk_factors",
            },
        )
        reply = payload["choices"][0]["message"]["content"].lower()
        updates = payload["_meta"]["profile_updates"]

        self.assertFalse(payload["_meta"].get("needs_handoff"))
        self.assertFalse(updates.get("red_flags"))
        self.assertEqual(updates.get("pending_slot"), "lifestyle")
        self.assertIn("pola tidur", reply)

    def test_end_to_end_vitality_consultation_to_package_choice(self):
        profile = {}
        history = []

        def ask_turn(message):
            nonlocal profile, history
            payload = self.ask(message, history=history, profile=profile)
            reply = payload["choices"][0]["message"]["content"]
            profile.update(payload["_meta"].get("profile_updates") or {})
            history.extend([
                {"role": "user", "content": message},
                {"role": "assistant", "content": reply},
            ])
            return payload, reply

        first, first_reply = ask_turn("vitalitas saya menurun kak")
        self.assertEqual(first["_meta"]["intent"], "male_health")
        self.assertEqual(first["_meta"]["profile_updates"].get("consultation_topic"), "male_vitality")
        self.assertIn("usia", first_reply.lower())
        self.assertIn("vitalitas", first_reply.lower())

        second, second_reply = ask_turn("usia 35 tahun sudah tiga minggu kak")
        second_updates = second["_meta"]["profile_updates"]
        self.assertEqual(second_updates.get("age"), "35")
        self.assertEqual(second_updates.get("duration"), "3 minggu")
        self.assertEqual(second_updates.get("pending_slot"), "risk_factors")
        self.assertIn("diabetes", second_reply.lower())
        self.assertNotIn("cepat keluar yang sudah", second_reply.lower())

        third, third_reply = ask_turn("tidak ada diabetes tensi jantung atau obat rutin kak")
        third_updates = third["_meta"]["profile_updates"]
        self.assertEqual(third_updates.get("diabetes"), "tidak")
        self.assertEqual(third_updates.get("hypertension"), "tidak")
        self.assertEqual(third_updates.get("heart_issue"), "tidak")
        self.assertEqual(third_updates.get("medication"), "tidak ada")
        self.assertEqual(third_updates.get("pending_slot"), "lifestyle")
        self.assertIn("pola tidur", third_reply.lower())
        self.assertNotIn("tensi terakhir", third_reply.lower())

        fourth, fourth_reply = ask_turn("sering begadang dan stres kak")
        fourth_updates = fourth["_meta"]["profile_updates"]
        self.assertEqual(fourth_updates.get("active_flow"), "consultation")
        self.assertEqual(fourth_updates.get("pending_slot"), "consultation_followup")
        self.assertIn("vitalitas pria", fourth_reply.lower())
        self.assertIn("sukumba", fourth_reply.lower())
        self.assertNotIn("pusing/mual", fourth_reply.lower())

        fifth, fifth_reply = ask_turn("saya mau 2 box transfer kak")
        self.assertEqual(fifth["_meta"]["intent"], "order")
        self.assertTrue(fifth["_meta"].get("start_order"))
        self.assertEqual(fifth["_meta"]["order_prefill"].get("quantity"), "2")
        self.assertEqual(fifth["_meta"]["order_prefill"].get("payment"), "TRF")
        self.assertIn("2 box transfer", fifth_reply)
        self.assertIn("Nama:", fifth_reply)


    def test_active_context_prompt_locks_pain_topic_for_llm_fallback(self):
        context = ai_service_v2.active_consultation_context_prompt(
            "sudah satu bulan dan biasa muncul setelah aktivitas kak",
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_health",
                "complaint": "maag/asam lambung pegal/linu di kaki",
                "complaint_detail": "dibagian kaki kak",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
            history=[
                {"role": "user", "content": "maag saya kadang kambuh kak"},
                {"role": "user", "content": "saya pegal linu kak"},
                {"role": "user", "content": "dibagian kaki kak"},
            ],
        ).lower()

        self.assertIn("topik aktif: pegal/linu", context)
        self.assertIn("lokasi keluhan: kaki", context)
        self.assertIn("durasi yang disebut: 1 bulan", context)
        self.assertIn("setelah banyak aktivitas", context)
        self.assertIn("jangan geser ke maag", context)



    def test_hilang_timbul_answer_stays_in_pain_consultation(self):
        payload = self.ask(
            "hilang timbul kak",
            history=[
                {"role": "user", "content": "badan pegal linu kak"},
                {"role": "assistant", "content": "Pegal/linunya lebih terasa di sendi atau otot, dan biasanya muncul setelah aktivitas, bangun tidur, atau terasa terus sepanjang hari?"},
            ],
            profile={
                "active_flow": "consultation",
                "conversation_mode": "consultation",
                "consultation_topic": "general_stamina",
                "complaint": "pegal/linu badan",
                "duration": "2 minggu",
                "last_question_id": "ask_pain_detail",
                "pending_slot": "pain_detail",
            },
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "male_health")
        self.assertIn("hilang-timbul", content)
        self.assertNotIn("nomor order", content)
        self.assertNotIn("resi", content)



    def test_pregnancy_safety_question_gets_medical_caution_reply(self):
        payload = self.ask("aman untuk ibu hamil minum sukumba?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "product_safety")
        self.assertIn("hamil", content)
        self.assertIn("konsultasi", content)
        self.assertIn("dokter", content)
        self.assertNotIn("mau ambil", content)

    def test_heart_or_doctor_medicine_question_gets_caution_reply(self):
        payload = self.ask("saya punya jantung dan minum obat dokter, boleh konsumsi sukumba?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "product_safety")
        self.assertIn("jantung", content)
        self.assertIn("obat dokter", content)
        self.assertIn("jeda 1-2 jam", content)

    def test_diabetes_safety_question_gets_caution_reply(self):
        payload = self.ask("diabetes boleh minum sukumba aman tidak?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "product_safety")
        self.assertIn("diabetes", content)
        self.assertIn("gula darah", content)
        self.assertIn("dokter", content)

    def test_overclaim_question_does_not_promise_cure(self):
        payload = self.ask("sukumba bisa menyembuhkan diabetes total kak?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertEqual(payload["_meta"]["intent"], "product_safety")
        self.assertIn("bukan obat", content)
        self.assertNotIn("pasti sembuh", content)
        self.assertNotIn("jamin sembuh", content)

    def test_age_eligibility_question_gets_direct_minimum_age_reply(self):
        payload = self.ask("umur berapa boleh minum sukumba?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("mulai umur 12 tahun", content)
        self.assertNotIn("pemulihan", content)
        self.assertNotIn("penjagaan", content)

    def test_under_12_age_eligibility_warns_not_yet(self):
        payload = self.ask("anak saya umur 8 tahun boleh konsumsi?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("umur 8 tahun", content)
        self.assertIn("jangan dulu", content)
        self.assertIn("mulai umur 12 tahun", content)

    def test_eligible_age_question_confirms_allowed(self):
        payload = self.ask("umur 15 tahun boleh minum?")
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertIn("boleh", content)
        self.assertIn("mulai umur 12 tahun", content)
        self.assertIn("usia 15 tahun", content)

    def test_consultation_age_question_is_not_age_eligibility(self):
        payload = self.ask(
            "usia kakak berapa dan keluhan sudah berapa lama?",
            profile={"active_flow": "consultation", "conversation_mode": "consultation"},
        )
        content = payload["choices"][0]["message"]["content"].lower()

        self.assertNotIn("mulai umur 12 tahun", content)


if __name__ == "__main__":
    unittest.main()
