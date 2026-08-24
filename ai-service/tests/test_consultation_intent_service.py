import unittest

from sukumba_core import consultation_intent_service


class ConsultationIntentServiceTest(unittest.TestCase):
    def test_detects_male_vitality_detail_without_duration(self):
        self.assertTrue(
            consultation_intent_service.is_male_vitality_detail_request("cepat keluar kak")
        )
        self.assertTrue(
            consultation_intent_service.is_male_vitality_detail_request("ereksi kurang keras")
        )

    def test_male_vitality_ignores_negated_and_nerve_pain_context(self):
        self.assertFalse(
            consultation_intent_service.is_male_vitality_detail_request(
                "pegal linu kaki bukan masalah vitalitas"
            )
        )
        self.assertFalse(
            consultation_intent_service.is_male_vitality_broad_request(
                "saraf kejepit di pinggang, stamina saya turun"
            )
        )

    def test_detects_pain_context_and_location(self):
        self.assertTrue(
            consultation_intent_service.has_pain_signal("di bagian betis terasanya kak")
        )
        self.assertEqual(
            consultation_intent_service.pain_location("di bagian betis terasanya kak"),
            "betis",
        )

    def test_detects_duration_activity_and_red_flag_detail(self):
        self.assertTrue(
            consultation_intent_service.has_duration_or_trigger(
                "sudah 1 minggu, biasanya setelah aktivitas"
            )
        )
        self.assertTrue(
            consultation_intent_service.has_pain_red_flag_detail("biasanya kesemutan kak")
        )

    def test_general_stamina_ignores_duration_answer(self):
        self.assertTrue(
            consultation_intent_service.is_general_stamina_request("stamina saya turun kak")
        )
        self.assertFalse(
            consultation_intent_service.is_general_stamina_request("stamina turun 2 minggu")
        )


if __name__ == "__main__":
    unittest.main()
