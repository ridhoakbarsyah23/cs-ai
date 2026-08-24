import unittest

from sukumba_core import objection_service


class ObjectionServiceTest(unittest.TestCase):
    def test_detect_decision_delay_objection_returns_type_without_reply_text(self):
        cases = {
            "nanti ya kak, saya tanya istri dulu kak": "family_discussion",
            "oke nanti saya kabari lagi": "general_delay",
        }
        for message, expected in cases.items():
            with self.subTest(message=message):
                self.assertEqual(
                    objection_service.detect_decision_delay_objection(message),
                    expected,
                )

    def test_build_decision_delay_reply_uses_cs_style(self):
        reply = objection_service.build_decision_delay_reply("family_discussion")

        self.assertIn("Ngga apa-apa", reply)
        self.assertIn("didiskusikan", reply)
        self.assertIn("Syifa", reply)
        self.assertNotIn("vitalitas", reply.lower())

    def test_detect_customer_objection_returns_type_without_reply_text(self):
        cases = {
            "mahal ya kak": "price_expensive",
            "takut penipuan kak": "trust_scam",
            "oke, nunggu gajian ya min": "budget_delay",
            "takut nggak cocok ada efek samping": "fit_side_effect",
            "aman nggak kak?": "general_safety",
        }
        for message, expected in cases.items():
            with self.subTest(message=message):
                self.assertEqual(
                    objection_service.detect_customer_objection(message),
                    expected,
                )

    def test_medical_safety_question_is_not_general_objection(self):
        self.assertEqual(
            objection_service.detect_customer_objection(
                "diabetes boleh minum sukumba aman tidak?"
            ),
            "",
        )

    def test_build_customer_objection_reply_uses_cs_style(self):
        reply = objection_service.build_customer_objection_reply("budget_delay")

        self.assertIn("Ngga apa-apa", reply)
        self.assertIn("Syifa", reply)
        self.assertNotIn("ceritakan", reply.lower())
        self.assertNotIn("konsultasi", reply.lower())


if __name__ == "__main__":
    unittest.main()
