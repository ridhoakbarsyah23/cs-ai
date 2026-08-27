"""Deterministic processing pipeline for the /ai-chat endpoint."""

from dataclasses import dataclass
from typing import Any, Callable, Optional

from .chat_models import ChatResult


@dataclass
class ChatContext:
    raw_content: str
    content: str
    history: list
    profile: dict
    knowledge_context: str
    settings: dict
    early_profile_updates: dict
    known_name: str
    existing_summary: str


@dataclass(frozen=True)
class ChatPipelineDeps:
    extract_memory_updates: Callable
    extract_state_slot_updates: Callable
    enrich_consultation_state: Callable
    get_memory_summary: Callable
    is_test_probe: Callable
    is_greeting_message: Callable
    deterministic_safe_reply: Callable
    is_conversation_wrap_up: Callable
    conversation_wrap_up_reply: Callable
    is_clear_closing: Callable
    decision_delay_objection_reply: Callable
    customer_objection_reply: Callable
    contextual_price_reply: Callable
    product_context_updates: Callable
    update_memory_summary: Callable
    is_high_priority_product_request: Callable
    syifa_template_router: Callable
    deterministic_product_reply: Callable
    route_order: Callable
    operational_complaint_followup_reply: Callable
    shipping_location_reply: Callable
    is_identity_plus_consultation: Callable
    should_write_summary: Callable
    is_identity_question: Callable
    is_name_question: Callable
    state_updates_for_reply: Callable
    orchestrator: Callable
    guard_reply: Callable
    avoid_unsupported_duration_reply: Callable
    anti_repeat_question_reply: Callable
    log_reply: Callable


def build_context(
    raw_content,
    content,
    history,
    profile,
    knowledge_context,
    settings,
    deps,
):
    updates = deps.extract_memory_updates(raw_content, 'general')
    updates.update(
        deps.extract_state_slot_updates(raw_content, profile, history, 'general')
    )
    updates = deps.enrich_consultation_state(
        profile, updates, raw_content, 'general'
    )
    return ChatContext(
        raw_content=raw_content,
        content=content,
        history=history,
        profile=profile,
        knowledge_context=knowledge_context,
        settings=settings,
        early_profile_updates=updates,
        known_name=updates.get('name') or profile.get('name') or '',
        existing_summary=deps.get_memory_summary(profile),
    )


def _result(
    *,
    reply,
    intent,
    agent,
    profile_updates,
    summary='',
    needs_handoff=False,
    extra_meta=None,
):
    return ChatResult(
        reply=reply,
        intent=intent,
        agent=agent,
        profile_updates=profile_updates,
        summary=summary,
        needs_handoff=needs_handoff,
        extra_meta=extra_meta or {},
    )


def handle_test_probe(context, deps):
    if not deps.is_test_probe(context.raw_content):
        return None
    reply = deps.deterministic_safe_reply(
        context.raw_content, 'conversation', context.profile, context.history
    )
    return _result(
        reply=reply,
        intent='conversation',
        agent='test_probe_agent',
        profile_updates={
            'active_flow': 'triage',
            'active_stage': 'idle',
            'last_question_id': 'none',
            'pending_slot': 'none',
            'last_offer_type': 'none',
            'state_confidence': 'high',
        },
        summary=context.existing_summary,
    )


def handle_customer_objection(context, deps):
    reply = deps.customer_objection_reply(
        context.raw_content, context.history, context.profile
    )
    if not reply:
        return None
    updates = {
        "active_flow": context.profile.get("active_flow") or "follow_up",
        "active_stage": "customer_objection",
        "last_question_id": "none",
        "pending_slot": "none",
        "last_offer_type": "soft_follow_up",
        "state_confidence": "high",
        "objection": "sales_objection",
    }
    summary = deps.update_memory_summary(
        context.existing_summary,
        context.raw_content,
        reply,
        updates,
        "conversation",
        "customer_objection_agent",
        context.settings,
    )
    return _result(
        reply=reply,
        intent="conversation",
        agent="customer_objection_agent",
        profile_updates=updates,
        summary=summary,
    )


def handle_decision_delay_objection(context, deps):
    reply = deps.decision_delay_objection_reply(context.raw_content)
    if not reply:
        return None
    updates = {
        "active_flow": "follow_up",
        "active_stage": "customer_delaying_decision",
        "last_question_id": "none",
        "pending_slot": "none",
        "last_offer_type": "soft_follow_up",
        "state_confidence": "high",
        "objection": "delay_decision",
    }
    summary = deps.update_memory_summary(
        context.existing_summary,
        context.raw_content,
        reply,
        updates,
        "conversation",
        "decision_delay_objection_agent",
        context.settings,
    )
    return _result(
        reply=reply,
        intent="conversation",
        agent="decision_delay_objection_agent",
        profile_updates=updates,
        summary=summary,
    )


def handle_wrap_up(context, deps):
    if not deps.is_conversation_wrap_up(
        context.raw_content, context.history, context.profile
    ):
        return None
    is_closing = deps.is_clear_closing(context.raw_content)
    return _result(
        reply=deps.conversation_wrap_up_reply(context.raw_content, context.profile, context.history),
        intent='closing' if is_closing else 'conversation',
        agent='closing_agent' if is_closing else 'ack_agent',
        profile_updates={
            'active_flow': 'conversation',
            'active_stage': 'closed',
            'last_question_id': 'conversation_closed',
            'pending_slot': 'none',
            'last_offer_type': 'closing',
            'state_confidence': 'high',
        },
        summary=context.existing_summary,
    )


def handle_multi_intent_priority(context, deps):
    if not deps.is_high_priority_product_request(context.raw_content):
        return None

    template = deps.syifa_template_router(
        context.raw_content, context.history, context.profile
    )
    if not template:
        return None

    reply, intent, agent, updates = template
    if agent != 'syifa_multi_intent_template':
        return None
    if not isinstance(updates, dict):
        updates = deps.product_context_updates('high')

    reply = deps.guard_reply(reply, intent)
    reply = deps.avoid_unsupported_duration_reply(
        reply, context.raw_content, context.profile, context.history
    )
    reply = deps.anti_repeat_question_reply(
        reply, context.raw_content, context.profile, context.history
    )
    summary = deps.update_memory_summary(
        context.existing_summary,
        context.raw_content,
        reply,
        updates,
        intent,
        agent,
        context.settings,
    )
    return _result(
        reply=reply,
        intent=intent,
        agent=agent,
        profile_updates=updates,
        summary=summary,
    )


def handle_product_priority(context, deps):
    price_reply = deps.contextual_price_reply(
        context.raw_content, context.profile, context.history
    )
    if price_reply:
        updates = deps.product_context_updates('high')
        updates.update({
            'active_flow': context.profile.get('active_flow') or 'consultation',
            'last_offer_type': 'contextual_price',
            'state_confidence': 'high',
        })
        price_reply = deps.guard_reply(price_reply, 'product_info')
        price_reply = deps.avoid_unsupported_duration_reply(
            price_reply, context.raw_content, context.profile, context.history
        )
        price_reply = deps.anti_repeat_question_reply(
            price_reply, context.raw_content, context.profile, context.history
        )
        summary = deps.update_memory_summary(
            context.existing_summary,
            context.raw_content,
            price_reply,
            updates,
            'product_info',
            'contextual_price_agent',
            context.settings,
        )
        return _result(
            reply=price_reply,
            intent='product_info',
            agent='contextual_price_agent',
            profile_updates=updates,
            summary=summary,
        )

    if not deps.is_high_priority_product_request(context.raw_content):
        return None

    template = deps.syifa_template_router(
        context.raw_content, context.history, context.profile
    )
    if template:
        reply, intent, agent, updates = template
    else:
        reply = deps.deterministic_product_reply(
            context.raw_content, context.profile, context.history
        )
        intent = 'product_info'
        agent = 'high_priority_product_agent'
        updates = deps.product_context_updates('high')
    if not isinstance(updates, dict):
        updates = deps.product_context_updates('high')
    reply = deps.guard_reply(reply, intent)
    reply = deps.avoid_unsupported_duration_reply(
        reply, context.raw_content, context.profile, context.history
    )
    reply = deps.anti_repeat_question_reply(
        reply, context.raw_content, context.profile, context.history
    )
    summary = deps.update_memory_summary(
        context.existing_summary,
        context.raw_content,
        reply,
        updates,
        intent,
        agent,
        context.settings,
    )
    return _result(
        reply=reply,
        intent=intent,
        agent=agent,
        profile_updates=updates,
        summary=summary,
    )


def handle_operational(context, deps):
    complaint = deps.operational_complaint_followup_reply(
        context.raw_content, context.history, context.profile
    )
    if complaint:
        reply, updates = complaint
        summary = deps.update_memory_summary(
            context.existing_summary,
            context.raw_content,
            reply,
            updates,
            'complaint',
            'operational_complaint_followup_agent',
            context.settings,
        )
        return _result(
            reply=reply,
            intent='complaint',
            agent='operational_complaint_followup_agent',
            profile_updates=updates,
            summary=summary,
            needs_handoff=True,
        )

    shipping = deps.shipping_location_reply(
        context.raw_content, context.history, context.profile
    )
    if shipping:
        reply, updates = shipping
        return _result(
            reply=reply,
            intent='shipping_quote',
            agent='shipping_quote_agent',
            profile_updates=updates,
            summary=context.existing_summary,
        )
    return None


def handle_identity(context, deps):
    if deps.is_identity_plus_consultation(context.raw_content):
        reply = (
            "Syifa dari CS Sukumba, Kak. Boleh, ceritain pelan-pelan dulu "
            "keluhan atau tujuan konsultasinya apa?"
        )
        updates = deps.extract_memory_updates(
            context.raw_content, 'male_health'
        )
        updates = deps.enrich_consultation_state(
            context.profile, updates, context.raw_content, 'male_health'
        )
        updates.update({
            'active_flow': 'consultation',
            'active_stage': 'complaint',
            'last_question_id': 'ask_complaint',
            'pending_slot': 'complaint',
            'last_offer_type': 'none',
            'state_confidence': 'high',
        })
        context.early_profile_updates.update(updates)
        summary = context.existing_summary
        if deps.should_write_summary(
            'male_health', context.early_profile_updates
        ):
            summary = deps.update_memory_summary(
                context.existing_summary,
                context.raw_content,
                reply,
                context.early_profile_updates,
                'male_health',
                'identity_consultation_agent',
                context.settings,
            )
        return _result(
            reply=reply,
            intent='male_health',
            agent='identity_consultation_agent',
            profile_updates=context.early_profile_updates,
            summary=summary,
        )

    if deps.is_identity_question(context.raw_content):
        reply = (
            "Syifa dari CS Sukumba, Kak. Syifa bantu info produk dan konsultasi "
            "seputar stamina/kesehatan pria dengan bahasa yang tetap nyaman."
        )
        context.early_profile_updates.update(
            deps.state_updates_for_reply(
                reply,
                'identity',
                'identity_agent',
                context.raw_content,
                context.early_profile_updates,
            )
        )
        return _result(
            reply=reply,
            intent='identity',
            agent='identity_agent',
            profile_updates=context.early_profile_updates,
            summary=None,
        )

    if not deps.is_name_question(context.raw_content):
        return None

    if context.known_name:
        reply = (
            f"Ingat Kak, nama Kakak {context.known_name}. "
            "Ada yang mau dibantu lagi?"
        )
    else:
        reply = "Belum tahu Kak. Boleh sebutkan nama Kakak dulu?"
    context.early_profile_updates.update(
        deps.state_updates_for_reply(
            reply,
            'memory_lookup',
            'memory_agent',
            context.raw_content,
            context.early_profile_updates,
        )
    )
    return _result(
        reply=reply,
        intent='memory_lookup',
        agent='memory_agent',
        profile_updates=context.early_profile_updates,
        summary=None,
    )


def handle_orchestrator(context, deps):
    reply, intent, agent, extra_meta = deps.orchestrator(
        context.content,
        context.history,
        context.settings,
        context.profile,
        context.knowledge_context,
    )
    extra_meta = dict(extra_meta or {})
    extra_updates = extra_meta.pop('profile_updates', {})
    reply = deps.guard_reply(reply, intent)
    reply = deps.avoid_unsupported_duration_reply(
        reply, context.raw_content, context.profile, context.history
    )
    reply = deps.anti_repeat_question_reply(
        reply, context.raw_content, context.profile, context.history
    )

    updates = deps.extract_memory_updates(context.raw_content, intent)
    updates.update(
        deps.extract_state_slot_updates(
            context.raw_content, context.profile, context.history, intent
        )
    )
    if isinstance(extra_updates, dict):
        updates.update(extra_updates)
    updates = deps.enrich_consultation_state(
        context.profile, updates, context.raw_content, intent
    )
    updates.update(
        deps.state_updates_for_reply(
            reply, intent, agent, context.raw_content, updates
        )
    )

    summary = context.existing_summary
    if deps.should_write_summary(intent, updates):
        summary = deps.update_memory_summary(
            context.existing_summary,
            context.raw_content,
            reply,
            updates,
            intent,
            agent,
            context.settings,
        )
    needs_handoff = bool(updates.get('red_flags')) or intent in {
        'complaint', 'escalation', 'order', 'awaiting_order_form', 'package_choice'
    }
    deps.log_reply(reply)
    return _result(
        reply=reply,
        intent=intent,
        agent=agent,
        profile_updates=updates,
        summary=summary,
        needs_handoff=needs_handoff,
        extra_meta=extra_meta,
    )


def run_chat_pipeline(context, deps):
    """Run ordered handlers and return the first completed chat result."""

    handlers_first = (
        handle_test_probe,
    )
    for handler in handlers_first:
        result = handler(context, deps)
        if result:
            return result

    # Greetings must stay greetings even when a previous turn left order state active.
    if deps.is_greeting_message(context.raw_content):
        return handle_orchestrator(context, deps)

    multi_intent_result = handle_multi_intent_priority(context, deps)
    if multi_intent_result:
        return multi_intent_result

    order_result = deps.route_order(context)
    if order_result:
        return order_result

    handlers_rest = (
        handle_customer_objection,
        handle_decision_delay_objection,
        handle_wrap_up,
        handle_product_priority,
    )
    for handler in handlers_rest:
        result = handler(context, deps)
        if result:
            return result

    for handler in (handle_operational, handle_identity):
        result = handler(context, deps)
        if result:
            return result

    return handle_orchestrator(context, deps)
