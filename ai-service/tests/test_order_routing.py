import unittest

import ai_service_v2
from sukumba_core import order_helpers, order_form_service


class OrderRoutingRegressionTest(unittest.TestCase):
    def setUp(self):
        self.client = ai_service_v2.app.test_client()

    def ask(self, content, profile=None, history=None):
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

    def assert_order_form_reply(self, payload, package, payment=None):
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "order")
        self.assertTrue(meta["start_order"])
        self.assertEqual(meta["profile_updates"]["pending_slot"], "order_form")
        self.assertEqual(meta["order_prefill"]["quantity"], "2" if package == "2 box" else "1")
        self.assertIn(package, meta["order_prefill"]["product"])
        if payment:
            self.assertEqual(meta["order_prefill"]["payment"], payment)
        if payment:
            self.assertIn("Siap Kak", content)
        self.assertIn(package, content)
        self.assertIn("nama penerima", content.lower())
        self.assertIn("nomor HP", content)
        self.assertIn("alamat lengkap", content.lower())
        self.assertNotIn("Nama:\n", content)

        if payment:
            self.assertIn(payment, content)
        else:
            self.assertIn("COD", content)
            self.assertIn("transfer", content.lower())

    def test_generic_order_interest_uses_promo_order_form(self):
        for message in ["mau order kak", "kak, mau order sukumba"]:
            with self.subTest(message=message):
                payload = self.ask(message)
                content = payload["choices"][0]["message"]["content"]

                self.assertEqual(payload["_meta"]["intent"], "order")
                self.assertTrue(payload["_meta"]["start_order"])
                self.assertIn("Nama:", content)
                self.assertIn("Alamat Jalan:", content)
                self.assertIn("Pembayaran: COD/TRF", content)
                self.assertIn("Paket: 1 box / 2 box", content)

    def test_order_how_to_with_nya_goes_to_order_form(self):
        for message in ["terus cara ordernya gimana?", "cara pesannya gimana kak?"]:
            with self.subTest(message=message):
                payload = self.ask(message)
                content = payload["choices"][0]["message"]["content"]

                self.assertEqual(payload["_meta"]["intent"], "order")
                self.assertTrue(payload["_meta"].get("start_order"))
                self.assertIn("cara ordernya mudah", content)
                self.assertIn("Nama:", content)
                self.assertIn("Pembayaran: COD/TRF", content)
                self.assertNotIn("support stamina", content.lower())

    def test_package_and_payment_order_goes_straight_to_form(self):
        cases = [
            ("mau order 1 box COD", "1 box", "COD"),
            ("mau order 1 box TF", "1 box", "TRF"),
            ("mau order 2 box COD", "2 box", "COD"),
            ("mau order 2 box TF", "2 box", "TRF"),
        ]
        for message, package, payment in cases:
            with self.subTest(message=message):
                self.assert_order_form_reply(self.ask(message), package, payment)

    def test_package_only_order_goes_straight_to_form(self):
        cases = [
            ("mau order 1 box", "1 box"),
            ("mau order 2 box", "2 box"),
        ]
        for message, package in cases:
            with self.subTest(message=message):
                payload = self.ask(message)
                self.assert_order_form_reply(payload, package)
                content = payload["choices"][0]["message"]["content"]
                self.assertIn("COD", content)
                self.assertIn("transfer", content.lower())

    def test_payment_only_still_asks_for_package(self):
        for message in ["COD bisa kak?", "halo kak\nbisa COD ngga kak?"]:
            with self.subTest(message=message):
                payload = self.ask(message)
                content = payload["choices"][0]["message"]["content"]
                self.assertEqual(payload["_meta"]["intent"], "payment_info")
                self.assertIn("Bisa COD", content)
                self.assertIn("boleh pilih paket 1 box atau 2 box", content)
                self.assertNotIn("pilihan paket: 2 box", payload["_meta"]["summary"])

    def test_cod_question_does_not_crash_product_fallback(self):
        payload = self.ask("Kalau COD gimana kak?")
        content = payload["choices"][0]["message"]["content"]

        self.assertEqual(payload["_meta"]["intent"], "payment_info")
        self.assertIn("Bisa COD", content)
        self.assertNotIn("error", content.lower())

    def test_norek_question_returns_transfer_account(self):
        payload = self.ask("baik kak, boleh minta norek nya")
        content = payload["choices"][0]["message"]["content"]
        self.assertEqual(payload["_meta"]["intent"], "payment_info")
        self.assertEqual(payload["_meta"]["agent"], "payment_method_agent")
        self.assertIn("rekening belum dikonfigurasi", content.lower())

    def test_order_form_requests_confirmation_then_accepts_yes(self):
        form = """Nama: Agus Harimurti Yudhoyono
HP: 6281390277240
Pembayaran: TRF
Produk: SUKUMBA 2 box - Rp 159.000
Total: Rp 169.000
Alamat lengkap: Jakarta
Kecamatan: Menteng
Kabupaten/Kota: Jakarta Pusat
Provinsi: DKI Jakarta"""
        payload = self.ask(form)
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]
        self.assertEqual(meta["agent"], "order_form_confirmation_agent")
        self.assertEqual(meta["profile_updates"]["pending_slot"], "order_confirmation")
        self.assertIn("KONFIRMASI PESANAN", content)
        self.assertIn("**Nama** : Agus Harimurti Yudhoyono", content)
        self.assertIn("**Total**", content)
        self.assertIn("Total belum termasuk ongkir", content)
        self.assertIn("setelah alamat dikonfirmasi", content)
        self.assertIn("balas **Konfirmasi** atau **Setuju**", content)

        profile = dict(meta["profile_updates"])
        confirmed = self.ask("Setuju", profile=profile)
        final = confirmed["choices"][0]["message"]["content"]
        self.assertEqual(confirmed["_meta"]["agent"], "order_confirmation_yes_agent")
        self.assertTrue(
            ("Total Transfer" in final and "rekening belum dikonfigurasi" in final.lower())
            or "CS Syifa cekkan manual dulu" in final
        )
        self.assertIn("lanjutkan untuk diproses", final)


    def test_free_text_order_update_after_package_choice_becomes_confirmation(self):
        first = self.ask("Mau order 1 box Cod min")
        first_meta = first["_meta"]
        self.assertEqual(first_meta["profile_updates"]["pending_slot"], "order_form")
        self.assertEqual(first_meta["profile_updates"]["pending_order_payment"], "COD")
        self.assertIn("SUKUMBA 1 box", first_meta["profile_updates"]["pending_order_product"])

        profile = dict(first_meta["profile_updates"])
        payload = self.ask(
            "Ridho 081390277240 jalan perwira nomor 22 kec pwt timur kab banyumas prov jateng",
            profile=profile,
        )
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]
        updates = meta["profile_updates"]

        self.assertEqual(meta["intent"], "order_form")
        self.assertEqual(meta["agent"], "order_form_update_agent")
        self.assertEqual(updates["pending_slot"], "order_confirmation")
        self.assertEqual(updates["pending_order_name"], "Ridho")
        self.assertEqual(updates["pending_order_phone"], "6281390277240")
        self.assertEqual(updates["pending_order_district"], "Purwokerto Timur")
        self.assertEqual(updates["pending_order_city"], "Banyumas")
        self.assertEqual(updates["pending_order_province"], "Jawa Tengah")
        self.assertIn("Jalan Perwira Nomor 22", content)
        self.assertIn("SUKUMBA 1 box", content)
        self.assertIn("COD", content)
        self.assertIn("Kalau sudah benar", content)

    def test_compact_direct_order_goes_to_confirmation(self):
        payload = self.ask("Nama Rina HP 08123456789 Alamat Cibinong Bogor Jawa Barat mau 2 box transfer")
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "order_form")
        self.assertEqual(meta["agent"], "order_form_confirmation_agent")
        self.assertEqual(meta["profile_updates"]["pending_slot"], "order_confirmation")
        self.assertIn("KONFIRMASI PESANAN", content)
        self.assertIn("**Nama** : Rina", content)
        self.assertIn("628123456789", content)
        self.assertIn("Cibinong Bogor Jawa Barat", content)
        self.assertIn("SUKUMBA 2 box", content)
        self.assertIn("Transfer Bank", content)

    def test_plain_unpunctuated_order_form_still_parses(self):
        payload = self.ask("nama rina hp 08123456789 alamat cibinong bogor jawa barat mau 2 box transfer")
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "order_form")
        self.assertEqual(meta["agent"], "order_form_confirmation_agent")
        self.assertIn("KONFIRMASI PESANAN", content)
        self.assertIn("rina", content.lower())
        self.assertIn("628123456789", content)
        self.assertIn("cibinong bogor jawa barat", content.lower())
        self.assertIn("SUKUMBA 2 box", content)
        self.assertIn("Transfer Bank", content)

    def test_compact_direct_order_without_payment_asks_payment_first(self):
        payload = self.ask("Nama Rina HP 08123456789 Alamat Cibinong Bogor Jawa Barat mau 2 box")
        content = payload["choices"][0]["message"]["content"]
        meta = payload["_meta"]

        self.assertEqual(meta["intent"], "order_form")
        self.assertEqual(meta["agent"], "order_form_confirmation_agent")
        self.assertEqual(meta["profile_updates"]["pending_slot"], "order_payment")
        self.assertIn("KONFIRMASI PESANAN", content)
        self.assertIn("**Nama** : Rina", content)
        self.assertIn("Belum dipilih", content)
        self.assertIn("Balas **COD**", content)
        self.assertIn("**Transfer**", content)
        self.assertNotIn("balas **Konfirmasi** atau **Setuju**", content)

        profile = dict(meta["profile_updates"])
        premature = self.ask("Setuju", profile=profile)
        self.assertEqual(premature["_meta"]["agent"], "order_payment_required_agent")
        self.assertIn("COD", premature["choices"][0]["message"]["content"])
        self.assertIn("Transfer", premature["choices"][0]["message"]["content"])

        profile.update(premature["_meta"]["profile_updates"])
        chosen = self.ask("Transfer", profile=profile)
        self.assertEqual(chosen["_meta"]["agent"], "order_payment_answer_agent")
        self.assertEqual(chosen["_meta"]["profile_updates"]["pending_order_payment"], "TRF")
        self.assertEqual(chosen["_meta"]["profile_updates"]["pending_slot"], "order_confirmation")
        self.assertIn("pembayaran syifa catat", chosen["choices"][0]["message"]["content"].lower())

    def test_order_confirmation_no_asks_for_revision(self):
        profile = {
            "active_flow": "order",
            "active_stage": "awaiting_order_confirmation",
            "pending_slot": "order_confirmation",
            "pending_order_name": "Agus Harimurti Yudhoyono",
            "pending_order_phone": "6281390277240",
            "pending_order_payment": "TRF",
            "pending_order_product": "SUKUMBA 2 box - Rp 159.000",
            "pending_order_total": "Rp 169.000",
        }
        payload = self.ask("tidak kak ada revisi", profile=profile)
        content = payload["choices"][0]["message"]["content"]
        self.assertEqual(payload["_meta"]["agent"], "order_confirmation_no_agent")
        self.assertIn("kirimkan kembali data revisinya", content)
        self.assertEqual(payload["_meta"]["profile_updates"]["pending_slot"], "order_form")


class ClosingRoutingRegressionTest(unittest.TestCase):
    def setUp(self):
        self.client = ai_service_v2.app.test_client()

    def ask(self, content, profile=None):
        response = self.client.post(
            "/ai-chat",
            json={
                "content": content,
                "history": [],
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

    def test_thank_you_variants_route_to_closing(self):
        for message in ["terimakasih", "trims", "tks", "tq", "tengkyu", "maaciw kak", "maksih", "nuhun", "hatur nuhun", "suwun", "matur suwun", "mksh", "mks", "makasi", "cukup dulu kak", "nanti saya chat lagi"]:
            with self.subTest(message=message):
                payload = self.ask(message)
                content = payload["choices"][0]["message"]["content"]
                self.assertEqual(payload["_meta"]["intent"], "closing")
                self.assertEqual(payload["_meta"]["agent"], "closing_agent")
                self.assertIn("Sama-sama Kak", content)
                self.assertNotIn("Hallo Kak, salam kenal", content)

    def test_thank_you_after_greeting_uses_chat_context(self):
        history = [
            {"role": "user", "content": "assalamualaikum"},
            {"role": "assistant", "content": "Waalaikumsalam Kak, dengan Syifa dari CS Sukumba ya. Mau tanya info produk atau konsultasi keluhan dulu?"},
        ]
        response = self.client.post(
            "/ai-chat",
            json={
                "content": "terimakasih",
                "history": history,
                "profile": {"active_flow": "triage", "active_stage": "awaiting_choice"},
                "userNumber": "6281390277240",
                "knowledgeContext": "",
                "companyInfo": {},
                "photoCatalog": [],
            },
            headers={"X-Internal-Key": ai_service_v2.INTERNAL_API_KEY},
        )
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        content = payload["choices"][0]["message"]["content"]

        self.assertEqual(payload["_meta"]["intent"], "closing")
        self.assertEqual(payload["_meta"]["agent"], "closing_agent")
        self.assertIn("Sama-sama Kak", content)
        self.assertIn("Ada lagi yang bisa dibantu", content)
        self.assertNotIn("Pesanan Kakak Syifa teruskan untuk diproses", content)
        self.assertNotIn("form order", content.lower())

    def test_batched_salam_and_thanks_replies_with_salam_and_context(self):
        payload = self.ask("assalamualaikum\nterimakasih", profile={"active_flow": "triage"})
        content = payload["choices"][0]["message"]["content"]

        self.assertEqual(payload["_meta"]["intent"], "closing")
        self.assertIn("Waalaikumsalam Kak", content)
        self.assertIn("Sama-sama Kak", content)
        self.assertNotIn("Pesanan Kakak Syifa teruskan untuk diproses", content)

    def test_thank_you_reply_matches_active_flow(self):
        cases = [
            ({"active_flow": "consultation"}, "Semoga penjelasannya membantu"),
            ({"active_flow": "male_health"}, "Semoga penjelasannya membantu"),
            ({"active_flow": "order"}, "Kalau mau lanjut order"),
            ({"active_flow": "product_info"}, "Ada lagi yang bisa dibantu"),
        ]
        for profile, expected in cases:
            with self.subTest(profile=profile):
                content = self.ask("terimakasih", profile=profile)["choices"][0]["message"]["content"]
                self.assertIn(expected, content)

    def test_thank_you_reply_infers_context_from_history(self):
        history = [
            {"role": "assistant", "content": "Baik Kak, pesanan Kakak sedang kami proses."},
        ]
        payload = self.client.post(
            "/ai-chat",
            json={
                "content": "terimakasih",
                "history": history,
                "profile": {},
                "userNumber": "6281390277240",
                "knowledgeContext": "",
                "companyInfo": {},
                "photoCatalog": [],
            },
            headers={"X-Internal-Key": ai_service_v2.INTERNAL_API_KEY},
        ).get_json()
        self.assertIn("Pesanan Kakak Syifa teruskan untuk diproses", payload["choices"][0]["message"]["content"])

    def test_thank_you_does_not_claim_processing_for_order_flow_without_completion(self):
        content = self.ask("makasi kak", profile={"active_flow": "order"})["choices"][0]["message"]["content"]
        self.assertIn("Sama-sama Kak", content)
        self.assertIn("Kalau mau lanjut order", content)
        self.assertNotIn("Pesanan Kakak Syifa teruskan untuk diproses", content)

    def test_thank_you_does_not_claim_processing_when_order_form_is_pending(self):
        profile = {
            "active_flow": "order",
            "active_stage": "awaiting_order_form",
            "last_question_id": "ask_order_form",
            "pending_slot": "order_form",
        }
        content = self.ask("terimakasih", profile=profile)["choices"][0]["message"]["content"]
        self.assertIn("Sama-sama Kak", content)
        self.assertIn("lanjut order", content)
        self.assertIn("kirim data", content)
        self.assertNotIn("Pesanan Kakak Syifa teruskan untuk diproses", content)

    def test_thank_you_does_not_claim_processing_when_package_choice_is_pending(self):
        profile = {
            "active_flow": "order",
            "active_stage": "package_choice",
            "last_question_id": "ask_package_choice",
            "pending_slot": "package_choice",
        }
        content = self.ask("makasih kak", profile=profile)["choices"][0]["message"]["content"]
        self.assertIn("pilih paket 1 box atau 2 box", content)
        self.assertNotIn("Pesanan Kakak Syifa teruskan untuk diproses", content)

    def test_thank_you_keeps_processing_reply_after_completed_order(self):
        profile = {
            "active_flow": "post_order",
            "active_stage": "completed",
            "last_question_id": "post_order_complete",
            "pending_slot": "none",
        }
        content = self.ask("terimakasih", profile=profile)["choices"][0]["message"]["content"]
        self.assertIn("Pesanan Kakak Syifa teruskan untuk diproses", content)


class GreetingRoutingRegressionTest(unittest.TestCase):
    def setUp(self):
        self.client = ai_service_v2.app.test_client()

    def ask(self, content, profile=None):
        response = self.client.post(
            "/ai-chat",
            json={
                "content": content,
                "history": [],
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

    def assert_human_greeting(self, content, opening="Halo Kak, dengan Syifa dari CS Sukumba ya."):
        self.assertIn(opening, content)
        self.assertIn("Mau tanya info produk atau konsultasi keluhan dulu?", content)
        self.assertNotIn("PROMO", content)
        self.assertNotIn("Alamat Jalan:", content)
        self.assertNotIn("Pembayaran: COD/TRF", content)

    def test_short_greetings_use_human_greeting(self):
        cases = [
            ("P", "Halo Kak, dengan Syifa dari CS Sukumba ya."),
            ("Halo kak", "Halo Kak, dengan Syifa dari CS Sukumba ya."),
            ("hai", "Halo Kak, dengan Syifa dari CS Sukumba ya."),
            ("pagi", "Pagi Kak, dengan Syifa dari CS Sukumba ya."),
            ("siang", "Siang Kak, dengan Syifa dari CS Sukumba ya."),
            ("sore", "Sore Kak, dengan Syifa dari CS Sukumba ya."),
            ("malam", "Malam Kak, dengan Syifa dari CS Sukumba ya."),
            ("selamat pagi", "Pagi Kak, dengan Syifa dari CS Sukumba ya."),
            ("selamat siang", "Siang Kak, dengan Syifa dari CS Sukumba ya."),
            ("selamat sore", "Sore Kak, dengan Syifa dari CS Sukumba ya."),
            ("selamat malam", "Malam Kak, dengan Syifa dari CS Sukumba ya."),
            ("min", "Halo Kak, dengan Syifa dari CS Sukumba ya."),
        ]
        for message, opening in cases:
            with self.subTest(message=message):
                payload = self.ask(message)
                self.assertEqual(payload["_meta"]["intent"], "greeting")
                self.assert_human_greeting(payload["choices"][0]["message"]["content"], opening)

    def test_assalamualaikum_min_uses_context_after_shipping_state(self):
        payload = self.ask(
            "assalamualaikum min",
            profile={"active_flow": "shipping", "pending_slot": "shipping_location"},
        )
        self.assertEqual(payload["_meta"]["intent"], "greeting")
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Waalaikumsalam Kak", content)
        self.assertIn("lanjut order", content)
        self.assertIn("data yang kurang", content)
        self.assertNotIn("salam kenal", content.lower())
        self.assertNotIn("Alamat Jalan:", content)

    def test_time_greeting_uses_order_context_after_order_state(self):
        for message, opening in [
            ("pagi", "Pagi Kak."),
            ("siang", "Siang Kak."),
            ("sore", "Sore Kak."),
            ("malam", "Malam Kak."),
        ]:
            with self.subTest(message=message):
                payload = self.ask(
                    message,
                    profile={
                        "active_flow": "order",
                        "active_stage": "awaiting_order_form",
                        "pending_slot": "order_form",
                    },
                )
                content = payload["choices"][0]["message"]["content"]
                self.assertEqual(payload["_meta"]["intent"], "greeting")
                self.assertIn(opening, content)
                self.assertIn("lanjut order", content)
                self.assertIn("data yang kurang", content)
                self.assertNotIn("salam kenal", content.lower())

    def test_greeting_uses_consultation_and_product_context(self):
        consult = self.ask(
            "halo",
            profile={
                "active_flow": "consultation",
                "pending_slot": "pain_detail",
                "last_question_id": "ask_pain_detail",
            },
        )
        consult_content = consult["choices"][0]["message"]["content"]
        self.assertEqual(consult["_meta"]["intent"], "greeting")
        self.assertIn("lanjutin konsultasinya", consult_content)
        self.assertNotIn("salam kenal", consult_content.lower())

        product = self.ask("hai", profile={"active_flow": "product_info"})
        product_content = product["choices"][0]["message"]["content"]
        self.assertEqual(product["_meta"]["intent"], "greeting")
        self.assertIn("info Sukumba", product_content)
        self.assertNotIn("form order", product_content.lower())


class ProductInfoRoutingRegressionTest(unittest.TestCase):
    def setUp(self):
        self.client = ai_service_v2.app.test_client()

    def ask(self, content, history=None):
        response = self.client.post(
            "/ai-chat",
            json={
                "content": content,
                "history": history or [],
                "profile": {},
                "userNumber": "6281390277240",
                "knowledgeContext": "",
                "companyInfo": {},
                "photoCatalog": [],
            },
            headers={"X-Internal-Key": ai_service_v2.INTERNAL_API_KEY},
        )
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def test_separate_composition_question_after_benefit_answers_latest_question(self):
        payload = self.ask(
            "komposisi nya apa kak?",
            history=[
                {"role": "user", "content": "manfaat nya apa kak"},
                {"role": "assistant", "content": "SUKUMBA dapat menjadi ikhtiar untuk membantu mendukung kenyamanan sendi dan otot, menunjang fleksibilitas gerak, membantu badan terasa lebih nyaman saat pegal/linu, serta mendukung stamina tubuh."},
            ],
        )
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Komposisi Sukumba", content)
        self.assertIn("Susu Kuda Sumbawa", content)
        self.assertNotIn("mau info manfaat", content.lower())
        self.assertNotIn("konsultasi dulu", content.lower())

    def test_combined_composition_and_halal_question_answers_both(self):
        payload = self.ask("komposisinya apa kak?\nhalal ngga kak?")
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Komposisi Sukumba", content)
        self.assertIn("Susu Kuda Sumbawa", content)
        self.assertIn("halal", content.lower())
        self.assertNotIn("mau info manfaat", content.lower())

    def test_combined_benefit_and_price_question_answers_both(self):
        payload = self.ask("manfaat nya apa kak\nharga sukumba berapa?")
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Manfaat Sukumba", content)
        self.assertIn("Rp 99.000", content)
        self.assertIn("Rp 159.000", content)
        self.assertNotIn("konsultasi dulu", content.lower())

    def test_unpunctuated_combined_product_question_answers_both(self):
        payload = self.ask("manfaat nya apa kak harga sukumba berapa")
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Manfaat Sukumba", content)
        self.assertIn("Rp 99.000", content)
        self.assertIn("Rp 159.000", content)
        self.assertNotIn("konsultasi dulu", content.lower())

    def test_price_question_routes_to_product_info(self):
        payload = self.ask("info harga sukumba kak")
        content = payload["choices"][0]["message"]["content"]
        self.assertEqual(payload["_meta"]["intent"], "product_info")
        self.assertEqual(
            content,
            "Harga promo Sukumba:\n1 box Rp 99.000\n2 box Rp 159.000",
        )

    def test_price_question_stays_concise_after_consultation(self):
        payload = self.ask(
            "harga sukumba berapa?",
            history=[
                {"role": "user", "content": "pinggang saya sering pegal"},
                {"role": "assistant", "content": "Sudah berapa lama, Kak?"},
            ],
        )
        self.assertEqual(
            payload["choices"][0]["message"]["content"],
            "Harga promo Sukumba:\n1 box Rp 99.000\n2 box Rp 159.000",
        )

    def test_combined_benefit_and_composition_question_answers_both(self):
        payload = self.ask("manfaat nya apa kak\nkomposisi nya apa kak?")
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Manfaat Sukumba", content)
        self.assertIn("komposisi", content.lower())
        self.assertIn("Susu Kuda Sumbawa", content)
        self.assertNotIn("mau info manfaat", content.lower())
        self.assertNotIn("konsultasi dulu", content.lower())

    def test_benefit_question_does_not_fall_to_generic_definition(self):
        payload = self.ask("manfaat nya apa kak")
        content = payload["choices"][0]["message"]["content"]
        self.assertIn("Manfaat Sukumba", content)
        self.assertIn("mendukung kenyamanan sendi", content)
        self.assertIn("mendukung stamina tubuh", content)
        self.assertNotIn("mau info manfaat", content.lower())

    def test_benefit_and_order_how_to_question_answers_both(self):
        payload = self.ask("manfaatnya apa kak terus cara ordernya gimana?")
        content = payload["choices"][0]["message"]["content"]

        self.assertIn("Manfaat Sukumba", content)
        self.assertIn("Cara ordernya mudah", content)
        self.assertIn("pilih paket 1 box atau 2 box", content)

    def test_price_and_cod_question_answers_both(self):
        payload = self.ask("harga berapa dan bisa COD kak?")
        content = payload["choices"][0]["message"]["content"]

        self.assertIn("Rp 99.000", content)
        self.assertIn("Rp 159.000", content)
        self.assertIn("COD bisa", content)

    def test_safety_and_order_question_answers_safety_first_then_order(self):
        payload = self.ask("aman buat diabetes nggak terus kalau order gimana?")
        content = payload["choices"][0]["message"]["content"]

        self.assertIn("diabetes", content.lower())
        self.assertIn("lebih hati-hati", content.lower())
        self.assertIn("Cara ordernya mudah", content)


class OrderHelperRegressionTest(unittest.TestCase):
    def test_prefill_for_package_choice(self):
        self.assertEqual(
            order_helpers.order_prefill_for_choice("mau order 2 box COD", "COD"),
            {
                "product": "SUKUMBA 2 box - Rp 159.000",
                "quantity": "2",
                "payment": "COD",
                "subtotal": "Rp 159.000",
            },
        )

    def test_price_question_is_not_forced_into_order_form(self):
        self.assertTrue(order_helpers.is_package_choice_request("1 box harga berapa"))
        self.assertFalse(order_helpers.is_payment_method_question("1 box harga berapa"))

    def test_free_text_order_form_parsing_with_label_variants(self):
        text = (
            "Nama Pemesan Agus Harimurti\n"
            "No WA 081234567890\n"
            "Alamat Jalan Jl. Sudirman No 1\n"
            "RT/RW 01/02\n"
            "Kelurahan Menteng\n"
            "Kecamatan Menteng\n"
            "Kota Jakarta\n"
            "Provinsi DKI Jakarta\n"
            "Pembayaran TRF\n"
            "Produk SUKUMBA 2 box - Rp 159.000\n"
            "Total Rp 169.000\n"
        )
        order = order_form_service.parse_order_confirmation(text, order_helpers.detect_package_choice)
        self.assertEqual(order['name'], 'Agus Harimurti')
        self.assertEqual(order['phone'], '6281234567890')
        self.assertEqual(order['address'], 'Jl. Sudirman No 1\nDesa/Kel. Menteng\nKec. Menteng\nJakarta, DKI Jakarta\nRT 01 / RW 02')
        self.assertEqual(order['payment'], 'TRF')
        self.assertEqual(order['product'], 'SUKUMBA 2 box - Rp 159.000')
        self.assertEqual(order['total'], 'Rp 169.000')

    def test_compact_single_line_order_parsing(self):
        text = "Nama Rina HP 08123456789 Alamat Cibinong Bogor Jawa Barat mau 2 box transfer"
        order = order_form_service.parse_order_confirmation(text, order_helpers.detect_package_choice)
        self.assertEqual(order['name'], 'Rina')
        self.assertEqual(order['phone'], '628123456789')
        self.assertEqual(order['address'], 'Cibinong Bogor Jawa Barat')
        self.assertEqual(order['payment'], 'TRF')
        self.assertEqual(order['product'], 'SUKUMBA 2 box - Rp 159.000')

    def test_label_without_colon_parsing(self):
        text = (
            "nama Agus Harimurti Yudhoyono\n"
            "hp 081234567890\n"
            "alamat lengkap Jl. Merdeka No 5\n"
            "kecamatan Menteng\n"
            "kabupaten/kota Jakarta Pusat\n"
            "provinsi DKI Jakarta\n"
            "pembayaran COD\n"
            "produk SUKUMBA 1 box - Rp 99.000\n"
            "total Rp 109.000\n"
        )
        order = order_form_service.parse_order_confirmation(text, order_helpers.detect_package_choice)
        self.assertEqual(order['name'], 'Agus Harimurti Yudhoyono')
        self.assertEqual(order['payment'], 'COD')
        self.assertEqual(order['product'], 'SUKUMBA 1 box - Rp 99.000')
        self.assertEqual(order['total'], 'Rp 109.000')

    def test_produk_paket_label_parsing(self):
        text = (
            "Nama: Pedro Porro\n"
            "Alamat Jalan: Jl. H. R. Rasuna Said No.Kav. 3 4, RT.6/RW.7, Kuningan, Karet Kuningan, Setiabudi, South Jakarta City, Jakarta\n"
            "Patokan: -\n"
            "RT: 006\n"
            "RW: 007\n"
            "Desa/Kelurahan: Karet Kuningan\n"
            "Kecamatan: Setiabudi\n"
            "Kab/Kota: Jakarta Selatan\n"
            "Provinsi: DKI Jakarta\n"
            "No. Hp: 081390277240\n"
            "Produk/Paket: 1 Box\n"
            "Pembayaran: COD\n"
        )
        self.assertTrue(order_form_service.looks_like_order_form(text))
        order = order_form_service.parse_order_confirmation(text, order_helpers.detect_package_choice)
        self.assertEqual(order['name'], 'Pedro Porro')
        self.assertEqual(order['phone'], '6281390277240')
        self.assertEqual(order['payment'], 'COD')
        self.assertEqual(order['product'], 'SUKUMBA 1 box - Rp 99.000')
        self.assertEqual(order['quantity'], '1 Box')


if __name__ == "__main__":
    unittest.main()
