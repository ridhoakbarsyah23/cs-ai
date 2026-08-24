import unittest

from sukumba_core import product_intent_service


class ProductIntentServiceTest(unittest.TestCase):
    def test_detect_product_topics_returns_flags_without_reply_text(self):
        topics = product_intent_service.detect_product_topics(
            "manfaat nya apa kak harga sukumba berapa"
        )

        self.assertTrue(topics["benefit"])
        self.assertTrue(topics["price"])
        self.assertFalse(topics["composition"])
        self.assertEqual(product_intent_service.count_product_topics(topics), 2)

    def test_detects_safety_topics_with_priority(self):
        health = product_intent_service.detect_product_topics(
            "diabetes boleh minum sukumba aman tidak?"
        )
        bpom = product_intent_service.detect_product_topics("sukumba sudah bpom aman kak?")
        side_effect = product_intent_service.detect_product_topics("ada efek samping nggak kak?")
        overclaim = product_intent_service.detect_product_topics(
            "sukumba bisa menyembuhkan diabetes total kak?"
        )

        self.assertTrue(health["health_safety"])
        self.assertFalse(health["bpom"])
        self.assertTrue(bpom["bpom"])
        self.assertFalse(bpom["health_safety"])
        self.assertTrue(side_effect["side_effect"])
        self.assertTrue(overclaim["health_safety"])
        self.assertFalse(overclaim["bpom"])

    def test_detects_shipping_and_testimony_topics(self):
        topics = product_intent_service.detect_product_topics(
            "ada testimoni dan ongkirnya berapa kak?"
        )

        self.assertTrue(topics["testimony"])
        self.assertTrue(topics["shipping_cost"])


if __name__ == "__main__":
    unittest.main()
