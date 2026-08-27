"""Top-level chat orchestration independent from Flask transport."""

from dataclasses import dataclass
from typing import Callable, Any


@dataclass(frozen=True)
class OrchestratorDeps:
    is_open_question_request: Callable
    open_question_reply: Callable
    is_operational_complaint: Callable
    operational_complaint_reply: Callable
    syifa_template_router: Callable
    faq_direct_reply: Callable
    state_engine_precheck: Callable
    deterministic_intent: Callable
    is_test_probe: Callable
    deterministic_safe_reply: Callable
    is_short_acknowledgement: Callable
    is_followup_reaction: Callable
    has_consultation_context: Callable
    is_explicit_order_request: Callable
    is_offer_acceptance: Callable
    clean_person_name: Callable
    normalize_profile: Callable
    greeting_agent: Callable
    closing_agent: Callable
    cancel_agent: Callable
    male_health_agent: Callable
    order_agent: Callable
    escalation_agent: Callable
    product_agent: Callable
    last_assistant_message: Callable
    conversation_agent: Callable
    logger: Any


def route(msg, history, cfg, profile=None, knowledge_context='', deps=None):
    """Route a chat message to the appropriate agent and return legacy tuple output."""

    if deps is None:
        raise ValueError('OrchestratorDeps is required')

    if deps.is_open_question_request(msg):
        return (
            deps.open_question_reply(),
            'conversation',
            'open_question_clarifier',
            {
                'profile_updates': {
                    'active_flow': 'triage',
                    'active_stage': 'awaiting_question_topic',
                    'last_question_id': 'choose_question_topic',
                    'pending_slot': 'question_topic',
                    'last_offer_type': 'choice',
                    'state_confidence': 'high',
                }
            },
        )

    if deps.is_operational_complaint(msg):
        deps.logger.info("Operational complaint priority route")
        return deps.operational_complaint_reply(msg), 'complaint', 'operational_complaint_agent', {}

    syifa_template = deps.syifa_template_router(msg, history, profile)
    if syifa_template:
        reply, intent, agent, profile_updates = syifa_template
        deps.logger.info(f"Syifa Template Router: {intent} | Agent: {agent}")
        meta = {}
        if isinstance(profile_updates, dict):
            profile_updates = dict(profile_updates)
            if profile_updates.pop('start_order', False):
                meta['start_order'] = True
            if 'order_prefill' in profile_updates:
                meta['order_prefill'] = profile_updates.pop('order_prefill')
            meta['profile_updates'] = profile_updates
        else:
            meta['profile_updates'] = {}
        return reply, intent, agent, meta

    faq_reply = deps.faq_direct_reply(msg, knowledge_context)
    if faq_reply:
        deps.logger.info("FAQ direct route")
        return faq_reply, 'product_info', 'faq_direct_agent', {}

    state_result = deps.state_engine_precheck(msg, history, cfg, profile, knowledge_context)
    if state_result:
        reply, intent, agent, meta = state_result
        deps.logger.info(f"State Engine: {intent} | Agent: {agent}")
        return reply, intent, agent, meta

    intent, confidence = deps.deterministic_intent(msg, history, profile)
    if intent == 'conversation' and deps.is_test_probe(msg):
        return (
            deps.deterministic_safe_reply(msg, intent, profile, history),
            intent,
            'test_probe_agent',
            {},
        )
    if intent == 'conversation' and not deps.has_consultation_context(history, profile) and (
        deps.is_short_acknowledgement(msg) or deps.is_followup_reaction(msg)
    ):
        return (
            deps.deterministic_safe_reply(msg, intent, profile, history),
            intent,
            'deterministic_ack_agent',
            {},
        )
    if (
        intent == 'order'
        and deps.has_consultation_context(history, profile)
        and not (
            deps.is_explicit_order_request(msg)
            or deps.is_offer_acceptance(msg, history)
        )
    ):
        deps.logger.info("Order intent held: continuing male_health consultation")
        intent = 'male_health'

    deps.logger.info(f"Intent: {intent} ({confidence}%) | Agent: START")

    if intent == 'name_capture':
        name = deps.clean_person_name(msg)
        if name:
            return (
                f"Siap {name}, senang kenal ya. Mau lanjut tanya produk Sukumba atau konsultasi dulu?",
                intent,
                'memory_agent',
                {'profile_updates': {'name': name}},
            )
        return (
            "Siap Kak. Mau lanjut tanya produk Sukumba atau konsultasi dulu?",
            intent,
            'conversation_agent',
            {},
        )

    if intent == 'identity':
        return (
            "Syifa dari CS Sukumba, Kak. Syifa bantu info produk dan konsultasi seputar stamina/kesehatan pria dengan bahasa yang tetap nyaman.",
            intent,
            'identity_agent',
            {},
        )

    if intent == 'memory_lookup':
        known_name = deps.normalize_profile(profile).get('name')
        if known_name:
            return (
                f"Ingat Kak, nama Kakak {known_name}. Ada yang mau dibantu lagi?",
                intent,
                'memory_agent',
                {},
            )
        return "Belum tahu Kak. Boleh sebutkan nama Kakak dulu?", intent, 'memory_agent', {}

    if intent == 'out_of_scope':
        return (
            deps.conversation_agent(msg, history, cfg, profile, knowledge_context),
            intent,
            'conversation_agent',
            {},
        )

    if intent == 'closing':
        deps.logger.info("closing_agent")
        return deps.closing_agent(msg, cfg, profile, history), intent, 'closing_agent', {}

    if intent == 'greeting':
        deps.logger.info("greeting_agent")
        return deps.greeting_agent(msg, cfg, profile, history), intent, 'greeting_agent', {}

    simple_agents = {
        'cancel': (deps.cancel_agent, 'cancel_agent'),
    }
    if intent in simple_agents:
        agent_fn, agent_name = simple_agents[intent]
        deps.logger.info(agent_name)
        return agent_fn(msg, cfg), intent, agent_name, {}

    if intent == 'male_health':
        deps.logger.info("male_health_consultant_agent")
        return (
            deps.male_health_agent(msg, history, cfg, profile, knowledge_context),
            intent,
            'male_health_consultant_agent',
            {},
        )

    if intent == 'order':
        deps.logger.info("order_agent")
        return deps.order_agent(msg, history, cfg, profile), intent, 'order_agent', {'start_order': True}

    if intent == 'post_order':
        deps.logger.info("post_order_ack_agent")
        return (
            "Siap Kak, terima kasih. Tim kami akan segera menghubungi untuk pesanan Kakak.",
            intent,
            'post_order_ack_agent',
            {},
        )

    if intent == 'complaint':
        deps.logger.info("operational_complaint_agent")
        return deps.operational_complaint_reply(msg), intent, 'operational_complaint_agent', {}

    if intent in {'order_status', 'escalation'}:
        deps.logger.info("escalation_agent")
        return deps.escalation_agent(msg, history, cfg), intent, 'escalation_agent', {}

    if intent == 'product_info':
        deps.logger.info("product_agent_deterministic_first")
        return deps.product_agent(msg, history, cfg), intent, 'product_agent', {}

    last_ai = deps.last_assistant_message(history).lower()
    if deps.is_followup_reaction(msg):
        if deps.has_consultation_context(history, profile):
            deps.logger.info("Followup reaction with consultation context, routing to LLM")
            return (
                deps.conversation_agent(msg, history, cfg, profile, knowledge_context),
                intent,
                'conversation_agent',
                {},
            )
        if 'cs sukumba' in last_ai or 'saya cs' in last_ai:
            return (
                "Iya Kak, Syifa dari CS Sukumba. Boleh, mau tanya produk atau konsultasi dulu?",
                'conversation',
                'conversation_agent',
                {},
            )
        return (
            "Iya Kak. Mau Syifa jelaskan bagian mana, atau Kakak mau konsultasi dulu?",
            'conversation',
            'conversation_agent',
            {},
        )
    if deps.is_short_acknowledgement(msg):
        if deps.has_consultation_context(history, profile):
            deps.logger.info("Short acknowledgement with consultation context, routing to LLM")
            return (
                deps.conversation_agent(msg, history, cfg, profile, knowledge_context),
                intent,
                'conversation_agent',
                {},
            )
        return (
            "Siap Kak. Mau lanjut tanya produk Sukumba atau konsultasi dulu?",
            'conversation',
            'ack_agent',
            {},
        )

    deps.logger.info("conversation_agent")
    return (
        deps.conversation_agent(msg, history, cfg, profile, knowledge_context),
        intent,
        'conversation_agent',
        {},
    )
