import sys
sys.path.insert(0, '/home/mjoteam/app/deploy/cs-ai-sukumba/ai-service')

from ai_service_v2 import orchestrator

history = [
    {"role": "user", "content": "akhir akhir ini punggung saya sering pegal pegal kak"},
    {"role": "assistant", "content": "Baik Kak, saya pahami pegal/linunya terasa di punggung ya. Keluhan ini sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?"}
]

profile = {
    "active_flow": "consultation",
    "consultation_topic": "general_health",
    "complaint": "pegal pegal punggung",
    "last_question_id": "ask_age_duration",
    "pending_slot": "age_duration"
}

msg = "sudah seminggu kak, biasanya setelah bekerja kak"

import unittest.mock
with unittest.mock.patch('ai_service_v2.call_groq', return_value="[MOCKED LLM RESPONSE]"):
    reply, intent, agent, extra = orchestrator(
        msg=msg,
        history=history,
        cfg={'name': 'Sukumba', 'location': 'Jakarta', 'hours': '08.00-16.00', 'knowledge': '', 'prompt_male_health': 'You are male health AI', 'prompt_conversation': 'You are conv AI', 'prompt_product': 'You are product AI'},
        profile=profile,
        knowledge_context=''
    )
    print(f"Intent: {intent}")
    print(f"Agent: {agent}")
    print(f"Reply: {reply}")
