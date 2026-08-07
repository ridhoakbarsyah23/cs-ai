#!/usr/bin/env python3
"""
Sukumba AI Service v2 - Refactored
Fitur: Multi-Agent AI + Input Sanitasi + Secure Credentials

Deploy:
    1. cp .env /home/tunet/ai-service/.env
    2. pip install flask python-dotenv requests
    3. python3 ai_service_v2.py
"""

import os
from sukumba_core.ai_service_logic import app, logger, SERVICE_VERSION

# ------------------------------------------------------------------
# 9. MAIN
# ------------------------------------------------------------------
if __name__ == '__main__':
    port = int(os.getenv('AI_SERVICE_PORT', os.getenv('PORT', '6001')))
    logger.info(f'Sukumba AI Service {SERVICE_VERSION} starting on port {port}...')
    try:
        from waitress import serve
        serve(app, host='0.0.0.0', port=port, threads=6)
    except ImportError:
        logger.warning('waitress tidak terinstall, menggunakan development server')
        app.run(host='0.0.0.0', port=port, debug=False)
