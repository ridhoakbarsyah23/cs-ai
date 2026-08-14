import os
import tempfile
import unittest


_tmpdir = tempfile.TemporaryDirectory()
os.environ['DB_PATH'] = os.path.join(_tmpdir.name, 'admin_panel_test.db')
os.environ['SECRET_KEY'] = 'test-secret-key'
os.environ['ADMIN_PASSWORD'] = 'test-password'
os.environ['INTERNAL_API_KEY'] = 'test-internal-key'
os.environ['AI_URL'] = 'http://ai-service-test:6001'
os.environ['WA_GATEWAY_URL'] = 'http://wa-gateway-test:8001'

import app as admin_app  # noqa: E402


class AdminHealthTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        admin_app.init_db()
        cls.client = admin_app.app.test_client()

    def test_health_ok_when_dependencies_are_ok(self):
        original_probe = admin_app._probe_json
        admin_app._probe_json = lambda url, timeout=2: {'ok': True, 'status': 200}
        try:
            response = self.client.get('/health')
        finally:
            admin_app._probe_json = original_probe

        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertEqual(payload['status'], 'ok')
        self.assertTrue(payload['checks']['database']['ok'])
        self.assertTrue(payload['checks']['ai_service']['ok'])
        self.assertTrue(payload['checks']['wa_gateway']['ok'])

    def test_health_degraded_when_dependency_fails(self):
        def fake_probe(url, timeout=2):
            if 'ai-service' in url:
                return {'ok': False, 'error': 'timeout'}
            return {'ok': True, 'status': 200}

        original_probe = admin_app._probe_json
        admin_app._probe_json = fake_probe
        try:
            response = self.client.get('/health')
        finally:
            admin_app._probe_json = original_probe

        self.assertEqual(response.status_code, 503)
        payload = response.get_json()
        self.assertEqual(payload['status'], 'degraded')
        self.assertFalse(payload['checks']['ai_service']['ok'])
        self.assertTrue(payload['checks']['database']['ok'])


if __name__ == '__main__':
    unittest.main()
