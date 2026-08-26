"""Regression tests for CS reply safety and humanization."""

import unittest

from sukumba_core import reply_safety


class ReplySafetyHumanizeTest(unittest.TestCase):
    def test_guard_reply_uses_syifa_persona_not_saya(self):
        content = reply_safety.guard_reply(
            "Saya pahami Kak. Saya bantu jelaskan manfaatnya ya Kak.",
            "product_info",
        )
        self.assertIn("Syifa paham", content)
        self.assertNotIn("Syifa pahami", content)
        self.assertNotIn("Saya", content)
        self.assertNotIn("saya", content)

    def test_guard_reply_softens_context_template_phrasing(self):
        content = reply_safety.guard_reply(
            "Waalaikumsalam Kak. Kita lanjut dari konsultasi tadi ya Kak. Boleh ceritakan jawabannya, nanti CS Syifa bantu arahkan pelan-pelan.",
            "greeting",
        )
        self.assertIn("Kita lanjutin konsultasinya", content)
        self.assertIn("Syifa bantu", content)
        self.assertNotIn("Kita lanjut dari konsultasi tadi", content)
        self.assertNotIn("CS Syifa bantu", content)

    def test_guard_reply_preserves_order_form_fields(self):
        content = reply_safety.guard_reply(
            "Siap Kak, boleh isi data berikut.\n\nNama:\nAlamat Jalan:\nNo. Hp:\nPembayaran: COD/TRF\nPaket: 1 box / 2 box",
            "order",
        )
        self.assertIn("Nama:", content)
        self.assertIn("Alamat Jalan:", content)
        self.assertIn("Pembayaran: COD/TRF", content)
        self.assertIn("Paket: 1 box / 2 box", content)

    def test_malformed_llm_reply_detection_catches_fragment_output(self):
        self.assertTrue(reply_safety.looks_malformed_llm_reply('" / "Kakak".\n *'))
        self.assertTrue(reply_safety.looks_malformed_llm_reply('Sini, santai aja Kak, biar Sy'))
        self.assertTrue(reply_safety.looks_malformed_llm_reply('Boleh banget Kak, Syifa bantu jelasin pakai bahasa yang paling g'))
        self.assertFalse(reply_safety.looks_malformed_llm_reply('Siap Kak, santai dulu ya. Kakak mau tanya info produk atau konsultasi keluhan dulu?'))


if __name__ == "__main__":
    unittest.main()
