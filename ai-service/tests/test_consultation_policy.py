import unittest

from sukumba_core import consultation_policy


class ConsultationPolicyTest(unittest.TestCase):
    def test_nerve_duration_followup_uses_llm_first(self):
        context = consultation_policy.build_consultation_generation_context(
            "sudah 5 minggu kak",
            history=[
                {"role": "user", "content": "kalo saraf kejepit gimana min?"},
                {"role": "assistant", "content": "Sudah berapa lama dan bagian mana yang terasa?"},
            ],
            profile={"active_flow": "consultation", "complaint": "saraf kejepit"},
        )

        self.assertTrue(context.nerve_context)
        self.assertTrue(context.duration_only)
        self.assertTrue(consultation_policy.should_use_llm_first(context))
        self.assertIn("Jangan menebak lokasi", consultation_policy.llm_first_prompt_note(context))

    def test_plain_duration_without_nerve_context_does_not_force_llm(self):
        context = consultation_policy.build_consultation_generation_context(
            "sudah 5 minggu kak",
            history=[],
            profile={},
        )

        self.assertFalse(context.nerve_context)
        self.assertTrue(context.duration_only)
        self.assertFalse(consultation_policy.should_use_llm_first(context))


if __name__ == "__main__":
    unittest.main()
