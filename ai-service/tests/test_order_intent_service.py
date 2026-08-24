import unittest

from sukumba_core import order_intent_service


class OrderIntentServiceTest(unittest.TestCase):
    def test_detect_order_intent_returns_type_without_reply_text(self):
        cases = {
            "terus cara ordernya gimana?": "order_how_to",
            "cara pesannya gimana kak?": "order_how_to",
            "mau order kak": "order_interest",
            "order sekarang kak": "order_interest",
            "checkout kak": "order_general",
        }
        for message, expected in cases.items():
            with self.subTest(message=message):
                self.assertEqual(order_intent_service.detect_order_intent(message), expected)

    def test_build_order_reply_uses_renderer_and_cs_style(self):
        def render_order_form(opening):
            return f"{opening}\n\nNama:\nHP:\nAlamat lengkap:"

        reply = order_intent_service.build_order_reply(
            "order_how_to",
            "cara ordernya gimana?",
            render_order_form,
        )

        self.assertIn("cara ordernya mudah", reply)
        self.assertIn("COD atau transfer", reply)
        self.assertIn("Nama:", reply)
        self.assertNotIn("support stamina", reply.lower())

    def test_order_interest_can_use_custom_renderer(self):
        reply = order_intent_service.build_order_reply(
            "order_interest",
            "mau order kak",
            lambda opening: opening,
            order_interest_renderer=lambda raw_text: f"interest: {raw_text}",
        )

        self.assertEqual(reply, "interest: mau order kak")

    def test_detect_order_route_returns_structured_router_data(self):
        cases = {
            "mau ambil 2 box cod": ("package_choice", "COD", False),
            "yang 1 aja kak": ("package_choice", "", True),
            "pesennya gimana": ("order_step", "", False),
            "lanjut order kak": ("order_step", "", False),
            "co 2 box transfer": ("package_choice", "TRF", False),
        }
        for message, expected in cases.items():
            with self.subTest(message=message):
                route = order_intent_service.detect_order_route(message)

                self.assertEqual(route["route_type"], expected[0])
                self.assertEqual(route["payment"], expected[1])
                self.assertEqual(route["is_bare_package_choice"], expected[2])

    def test_price_question_with_box_is_not_order_route(self):
        route = order_intent_service.detect_order_route("1 box harga berapa")

        self.assertEqual(route["route_type"], "")
        self.assertEqual(route["payment"], "")


if __name__ == "__main__":
    unittest.main()
