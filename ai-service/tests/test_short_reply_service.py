import unittest

from sukumba_core import short_reply_service


class ShortReplyServiceTest(unittest.TestCase):
    def test_order_short_reply_words_include_ack_yes_and_continue(self):
        for message in ["oke", "iya", "siap", "boleh", "boleh kak", "lanjut"]:
            with self.subTest(message=message):
                self.assertTrue(short_reply_service.is_order_short_reply(message))

    def test_package_and_payment_prompts_use_cs_style(self):
        self.assertIn("1 box atau 2 box", short_reply_service.package_choice_prompt())
        self.assertIn("COD atau transfer", short_reply_service.payment_choice_prompt())

    def test_consultation_yes_after_red_flag_question_asks_specific_detail(self):
        reply = short_reply_service.consultation_short_reply(
            "iya",
            {
                "active_flow": "consultation",
                "pending_slot": "consultation_followup",
                "last_question_id": "ask_pain_detail",
            },
            [
                {
                    "role": "assistant",
                    "content": "Ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan tidak Kak?",
                }
            ],
        )

        self.assertIn("salah satu tanda", reply)
        self.assertIn("bengkak", reply)
        self.assertNotIn("vitalitas", reply.lower())

    def test_consultation_ack_keeps_waiting_for_detail(self):
        reply = short_reply_service.consultation_short_reply(
            "oke",
            {
                "active_flow": "consultation",
                "pending_slot": "pain_detail",
                "last_question_id": "ask_pain_detail",
            },
            [],
        )

        self.assertIn("dijawab pelan-pelan", reply)


if __name__ == "__main__":
    unittest.main()
