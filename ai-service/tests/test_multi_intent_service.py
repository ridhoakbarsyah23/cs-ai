import unittest

from sukumba_core import multi_intent_service


class MultiIntentServiceTest(unittest.TestCase):
    def test_detects_product_and_order_question(self):
        result = multi_intent_service.detect_multi_intent(
            "manfaatnya apa kak terus cara ordernya gimana?"
        )

        self.assertTrue(result["is_multi_intent"])
        self.assertIn("benefit", result["product_topics"])
        self.assertEqual(result["order_route"]["route_type"], "order_step")

    def test_detects_price_and_payment_question(self):
        result = multi_intent_service.detect_multi_intent("harga berapa dan bisa COD?")

        self.assertTrue(result["is_multi_intent"])
        self.assertIn("price", result["product_topics"])
        self.assertEqual(result["payment"], "COD")

    def test_detects_safety_and_order_question(self):
        result = multi_intent_service.detect_multi_intent(
            "aman buat diabetes nggak terus kalau order gimana?"
        )

        self.assertTrue(result["is_multi_intent"])
        self.assertTrue(result["has_safety"])


if __name__ == "__main__":
    unittest.main()
