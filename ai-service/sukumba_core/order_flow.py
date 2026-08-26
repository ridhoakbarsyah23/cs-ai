"""High-confidence order state transitions for the chat service."""

import re
from dataclasses import dataclass
from typing import Any, Callable, Optional

from .chat_models import ChatResult


@dataclass(frozen=True)
class OrderFlowContext:
    raw_content: str
    profile: dict[str, Any]
    existing_summary: str
    settings: dict[str, Any]


@dataclass(frozen=True)
class OrderFlowDeps:
    is_package_choice_request: Callable
    looks_like_order_form: Callable
    package_choice_reply: Callable
    order_prefill_for_choice: Callable
    is_awaiting_order_confirmation: Callable
    is_missing_pending_order_payment: Callable
    order_payment_answer: Callable
    order_payment_updated_reply: Callable
    order_confirmation_answer: Callable
    order_payment_required_reply: Callable
    order_total_after_confirmation_reply: Callable
    order_cancelled_reply: Callable
    order_revision_request_reply: Callable
    order_confirmation_prompt: Callable
    order_form_update_prompt: Callable
    is_payment_method_question: Callable
    payment_method_reply: Callable
    update_memory_summary: Callable


def _result(
    context: OrderFlowContext,
    deps: OrderFlowDeps,
    *,
    reply: str,
    intent: str,
    agent: str,
    profile_updates: dict[str, Any],
    extra_meta: Optional[dict[str, Any]] = None,
) -> ChatResult:
    summary = deps.update_memory_summary(
        context.existing_summary,
        context.raw_content,
        reply,
        profile_updates,
        intent,
        agent,
        context.settings,
    )
    return ChatResult(
        reply=reply,
        intent=intent,
        agent=agent,
        profile_updates=profile_updates,
        summary=summary,
        extra_meta=extra_meta or {},
    )


def route_order_flow(context: OrderFlowContext, deps: OrderFlowDeps) -> Optional[ChatResult]:
    """Return an order result when the message belongs to an order flow."""

    raw_content = context.raw_content
    profile = context.profile
    payment_signal = re.search(
        r'\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b', raw_content, re.IGNORECASE
    )
    order_signal = re.search(
        r'\b(mau|mo|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b',
        raw_content,
        re.IGNORECASE,
    )

    waiting_order_form = (
        profile.get('pending_slot') == 'order_form'
        or profile.get('active_stage') == 'awaiting_order_form'
        or profile.get('last_question_id') == 'ask_order_form'
    )
    has_pending_order_data = any(
        profile.get(key) and profile.get(key) != '-'
        for key in ('pending_order_name', 'pending_order_address', 'pending_order_product', 'pending_order_payment')
    )
    followup_order_data = bool(re.search(
        r'\b(?:62|0)\d{9,14}\b|\b(cod|tf|trf|transfer|bayar\s+di\s+tempat)\b|\b(jalan|jln|jl\.?|kecamatan|kelurahan|desa|kabupaten|kota|provinsi)\b',
        raw_content,
        re.IGNORECASE,
    ))
    if waiting_order_form and has_pending_order_data and followup_order_data:
        reply, updates = deps.order_form_update_prompt(raw_content, profile)
        return _result(
            context,
            deps,
            reply=reply,
            intent='order_form',
            agent='order_form_update_agent',
            profile_updates=updates,
        )

    if (
        deps.is_package_choice_request(raw_content)
        and not deps.looks_like_order_form(raw_content)
        and (payment_signal or order_signal)
    ):
        payment = ''
        if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', raw_content, re.IGNORECASE):
            payment = 'COD'
        elif re.search(r'\b(tf|trf|transfer)\b', raw_content, re.IGNORECASE):
            payment = 'TRF'
        reply = deps.package_choice_reply(raw_content, payment)
        order_prefill = deps.order_prefill_for_choice(raw_content, payment)
        updates = {
            'active_flow': 'order',
            'active_stage': 'awaiting_order_form',
            'last_question_id': 'ask_order_form',
            'pending_slot': 'order_form',
            'last_offer_type': 'order_form',
            'state_confidence': 'high',
        }
        if order_prefill:
            updates.update({
                'pending_order_product': order_prefill.get('product') or '',
                'pending_order_quantity': order_prefill.get('quantity') or '',
                'pending_order_payment': order_prefill.get('payment') or '',
                'pending_order_price': order_prefill.get('subtotal') or '',
                'pending_order_total': '-',
            })
        return _result(
            context,
            deps,
            reply=reply,
            intent='order',
            agent='package_choice_pre_payment_agent',
            profile_updates=updates,
            extra_meta={
                'start_order': True,
                'order_prefill': order_prefill,
            },
        )

    if deps.is_awaiting_order_confirmation(profile):
        missing_payment = deps.is_missing_pending_order_payment(profile)
        payment_answer = deps.order_payment_answer(raw_content) if missing_payment else ''
        if payment_answer:
            updates = {
                'active_flow': 'order',
                'active_stage': 'awaiting_order_confirmation',
                'last_question_id': 'ask_order_confirmation',
                'pending_slot': 'order_confirmation',
                'last_offer_type': 'order_form',
                'state_confidence': 'high',
                'pending_order_payment': payment_answer,
            }
            return _result(
                context,
                deps,
                reply=deps.order_payment_updated_reply(payment_answer),
                intent='order_form',
                agent='order_payment_answer_agent',
                profile_updates=updates,
            )

        answer = deps.order_confirmation_answer(raw_content)
        if missing_payment and answer == 'yes':
            updates = {
                'active_flow': 'order',
                'active_stage': 'awaiting_order_payment',
                'last_question_id': 'ask_order_payment',
                'pending_slot': 'order_payment',
                'last_offer_type': 'order_form',
                'state_confidence': 'high',
            }
            return _result(
                context,
                deps,
                reply=deps.order_payment_required_reply(),
                intent='order_form',
                agent='order_payment_required_agent',
                profile_updates=updates,
            )
        if answer == 'yes':
            reply, total_updates = deps.order_total_after_confirmation_reply(profile)
            updates = {
                'active_flow': 'post_order',
                'active_stage': 'completed',
                'last_question_id': 'post_order_complete',
                'pending_slot': 'none',
                'last_offer_type': 'none',
                'state_confidence': 'high',
                **total_updates,
            }
            return _result(
                context,
                deps,
                reply=reply,
                intent='order_form',
                agent='order_confirmation_yes_agent',
                profile_updates=updates,
            )
        if answer == 'cancel':
            updates = {
                'active_flow': 'none',
                'active_stage': 'cancelled',
                'last_question_id': 'order_cancelled',
                'pending_slot': 'none',
                'last_offer_type': 'none',
                'state_confidence': 'high',
            }
            return _result(
                context,
                deps,
                reply=deps.order_cancelled_reply(),
                intent='order_form',
                agent='order_confirmation_cancel_agent',
                profile_updates=updates,
            )
        if answer == 'no':
            updates = {
                'active_flow': 'order',
                'active_stage': 'awaiting_order_revision',
                'last_question_id': 'ask_order_revision',
                'pending_slot': 'order_form',
                'last_offer_type': 'order_form',
                'state_confidence': 'high',
            }
            return _result(
                context,
                deps,
                reply=deps.order_revision_request_reply(),
                intent='order_form',
                agent='order_confirmation_no_agent',
                profile_updates=updates,
            )

    if deps.looks_like_order_form(raw_content):
        reply, updates = deps.order_confirmation_prompt(raw_content)
        return _result(
            context,
            deps,
            reply=reply,
            intent='order_form',
            agent='order_form_confirmation_agent',
            profile_updates=updates,
        )

    if deps.is_payment_method_question(raw_content):
        updates = {
            'active_flow': 'order',
            'active_stage': 'payment_info',
            'last_question_id': 'ask_payment_method',
            'pending_slot': 'none',
            'last_offer_type': 'payment_info',
            'state_confidence': 'high',
        }
        return _result(
            context,
            deps,
            reply=deps.payment_method_reply(raw_content),
            intent='payment_info',
            agent='payment_method_agent',
            profile_updates=updates,
        )

    return None
