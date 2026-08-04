import unittest

import ai_service_v2
from sukumba_core.http_routes import normalize_closing


class ServiceRoutesTest(unittest.TestCase):
    def setUp(self):
        self.client = ai_service_v2.app.test_client()
        self.headers = {'X-Internal-Key': ai_service_v2.INTERNAL_API_KEY}

    def test_expected_routes_are_registered(self):
        rules = {rule.rule for rule in ai_service_v2.app.url_map.iter_rules()}
        self.assertTrue({
            '/ai-chat',
            '/detect-intent',
            '/parse-closing',
            '/parse-bulk',
            '/notify-order',
            '/health',
        }.issubset(rules))

    def test_application_factory_builds_isolated_apps(self):
        first = ai_service_v2.create_app({'TESTING': True})
        second = ai_service_v2.create_app()

        self.assertIsNot(first, second)
        self.assertTrue(first.config['TESTING'])
        self.assertFalse(second.config['TESTING'])
        self.assertIsInstance(
            first.extensions['service_container'],
            ai_service_v2.ServiceContainer,
        )
        self.assertEqual(
            {rule.rule for rule in first.url_map.iter_rules()},
            {rule.rule for rule in second.url_map.iter_rules()},
        )

    def test_service_container_has_explicit_route_dependencies(self):
        container = ai_service_v2.build_service_container()

        self.assertIsInstance(
            container.chat_routes,
            ai_service_v2.ChatRouteDeps,
        )
        self.assertIsInstance(
            container.service_routes,
            ai_service_v2.ServiceRouteDeps,
        )

    def test_health_contract(self):
        response = self.client.get('/health')
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload['status'], 'ok')
        self.assertEqual(payload['active_file'], 'ai_service_v2.py')
        self.assertEqual(payload['version'], ai_service_v2.SERVICE_VERSION)

    def test_detect_intent_contract(self):
        response = self.client.post(
            '/detect-intent',
            json={'message': 'halo kak', 'history': []},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()['intent'], 'greeting')

    def test_parser_validation_contracts(self):
        single = self.client.post(
            '/parse-closing',
            json={'text': 'abc'},
            headers=self.headers,
        )
        bulk = self.client.post(
            '/parse-bulk',
            json={'text': ''},
            headers=self.headers,
        )
        self.assertEqual(single.status_code, 400)
        self.assertEqual(single.get_json()['error'], 'Teks terlalu pendek')
        self.assertEqual(bulk.status_code, 400)
        self.assertEqual(bulk.get_json()['error'], 'Teks kosong')

    def test_normalize_closing_reuses_one_mapping(self):
        result = normalize_closing({
            'nama': 'Rina',
            'alamat': 'Bogor',
            'telepon': '+62 812-3456-7890',
            'produk': 'Sukumba',
            'qty': 2,
            'pembayaran': 'COD',
            'total': 159000,
        })
        self.assertEqual(result['telepon'], '081234567890')
        self.assertEqual(result['qty'], '2')
        self.assertEqual(result['harga_non_cod'], '')
        self.assertEqual(result['nilai_cod'], '159000')


if __name__ == '__main__':
    unittest.main()
