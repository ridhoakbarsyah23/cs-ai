import sys
sys.path.insert(0, '/home/mjoteam/app/deploy/cs-ai-sukumba/ai-service')

from ai_service_v2 import orchestrator

msg = "akhir akhir ini punggung saya sering pegal pegal kak"
history = []
profile = {"active_flow": "", "consultation_topic": ""}

import unittest.mock
with unittest.mock.patch('ai_service_v2.call_groq', return_value="[MOCKED]"):
    reply, intent, agent, extra = orchestrator(
        msg=msg, history=history, profile=profile, cfg={}, knowledge_context=''
    )
    print(f"Reply: {reply}")
    print(f"Extra Updates: {extra.get('profile_updates')}")
