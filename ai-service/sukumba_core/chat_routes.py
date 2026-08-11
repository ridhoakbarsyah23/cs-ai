"""Flask transport layer for the AI chat endpoint."""

from dataclasses import dataclass
import json
import time
from typing import Any, Callable

from flask import Blueprint, jsonify, request

from .chat_pipeline import build_context, run_chat_pipeline


@dataclass(frozen=True)
class ChatRouteDeps:
    require_internal_auth: Callable
    sanitize_input: Callable
    normalize_profile: Callable
    get_settings: Callable
    pipeline_deps_factory: Callable
    chat_response: Callable
    deterministic_intent: Callable
    deterministic_male_consult_reply: Callable
    deterministic_safe_reply: Callable
    log_preview: Callable
    logger: Any


def _log_event(logger, event, **fields):
    payload = {'service': 'ai-service', 'event': event, **fields}
    logger.info(json.dumps(payload, ensure_ascii=False, default=str))


def create_chat_blueprint(deps):
    """Create the chat Blueprint with explicitly supplied dependencies."""

    if deps is None:
        raise ValueError('ChatRouteDeps is required')

    bp = Blueprint('ai_chat_routes', __name__)

    @bp.route('/ai-chat', methods=['POST'])
    @deps.require_internal_auth
    def ai_chat():
        started_at = time.monotonic()
        raw_content = ''
        history = []
        profile = {}
        user_number = ''
        try:
            data = request.get_json(silent=True) or {}
            raw_content = data.get('content', '')
            content = deps.sanitize_input(raw_content)
            history = data.get('history', [])
            profile = deps.normalize_profile(data.get('profile', {}))
            user_number = str(data.get('userNumber') or data.get('user_number') or '')
            knowledge_context = str(
                data.get('knowledgeContext', '') or ''
            )[:2500]

            deps.logger.info(f"AI Chat: {deps.log_preview(content)}")
            pipeline_deps = deps.pipeline_deps_factory()
            context = build_context(
                raw_content,
                content,
                history,
                profile,
                knowledge_context,
                deps.get_settings(),
                pipeline_deps,
            )
            result = run_chat_pipeline(context, pipeline_deps)
            _log_event(
                deps.logger,
                'ai_route',
                userNumber=user_number,
                intent=result.intent,
                agent=result.agent,
                activeFlow=result.profile_updates.get('active_flow'),
                pendingSlot=result.profile_updates.get('pending_slot'),
                needsHandoff=result.needs_handoff,
                historyCount=len(history) if isinstance(history, list) else 0,
                latencyMs=int((time.monotonic() - started_at) * 1000),
            )
            return deps.chat_response(result)
        except Exception:
            deps.logger.exception("AI Chat error")
            fallback_intent, _ = deps.deterministic_intent(
                raw_content, history, profile
            )
            if fallback_intent == 'male_health':
                fallback_reply = (
                    deps.deterministic_male_consult_reply(
                        raw_content, history, profile
                    )
                    or deps.deterministic_safe_reply(
                        raw_content, fallback_intent, profile, history
                    )
                )
            else:
                fallback_reply = deps.deterministic_safe_reply(
                    raw_content, fallback_intent, profile, history
                )
            _log_event(
                deps.logger,
                'ai_route_error',
                userNumber=user_number,
                intent=fallback_intent,
                agent='deterministic_fallback',
                historyCount=len(history) if isinstance(history, list) else 0,
                latencyMs=int((time.monotonic() - started_at) * 1000),
            )
            return jsonify({
                'choices': [{
                    'message': {
                        'role': 'assistant',
                        'content': fallback_reply,
                    }
                }],
                '_meta': {
                    'intent': fallback_intent,
                    'agent': 'deterministic_fallback',
                    'llm_error': True,
                },
            })

    return bp
