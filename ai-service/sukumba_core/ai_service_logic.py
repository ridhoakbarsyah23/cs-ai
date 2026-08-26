#!/usr/bin/env python3
"""
Sukumba AI Service v2 - Refactored
Fitur: Multi-Agent AI + Input Sanitasi + Secure Credentials

Deploy:
    1. cp .env /home/tunet/ai-service/.env
    2. pip install flask python-dotenv requests
    3. python3 ai_service_v2.py
"""

from flask import request, jsonify
from functools import wraps
import os
import re
import logging
import html
import sys
import requests

# ------------------------------------------------------------------
# 0. ENVIRONMENT SETUP
# ------------------------------------------------------------------
from dotenv import load_dotenv
load_dotenv()

from sukumba_core.config import load_service_config
from sukumba_core import consultation_helpers
from sukumba_core.deterministic_replies import ProductReplyDeps, SafeReplyDeps
from sukumba_core import deterministic_replies
from sukumba_core import order_helpers
from sukumba_core import product_helpers
from sukumba_core import state_helpers
from sukumba_core import agent_service, templates as fallback_templates
from sukumba_core.patterns import (
    CONSULT_QUESTION_IDS,
    CONSULTATION_PATTERNS,
    GENERAL_HEALTH_PATTERNS,
    MALE_HEALTH_PATTERNS,
    MALE_VITALITY_TERMS,
    ORDER_PATTERNS,
    RED_FLAG_PATTERNS,
    SHORT_CONFIRM_WORDS,
    SHORT_REACTION_WORDS,
)
from sukumba_core.persona import SUKUMBA_PERSONA_CONTRACT as CORE_PERSONA_CONTRACT
from sukumba_core.security import sanitize_input as sanitize_customer_input
from sukumba_core.state_helpers import (
    infer_question_id_from_reply,
    product_context_updates,
    state_updates_for_reply,
)
from sukumba_core.state_router import StateRouterDeps, route_state_precheck
from sukumba_core.syifa_router import SyifaRouterDeps, route_syifa_template
from sukumba_core.template_service import TemplateService
from sukumba_core.template_store import DynamicTemplateStore
from sukumba_core.llm_client import call_chat_completion
from sukumba_core.chat_models import ChatResult
from sukumba_core.chat_pipeline import ChatPipelineDeps
from sukumba_core.chat_routes import ChatRouteDeps
from sukumba_core.application import ServiceContainer, create_application
from sukumba_core.order_flow import OrderFlowContext, OrderFlowDeps, route_order_flow
from sukumba_core.consultation_flow import ConsultationFlowDeps, route_consultation_reply
from sukumba_core.male_health_agent import MaleHealthAgentDeps, reply as male_health_reply
from sukumba_core.orchestrator import OrchestratorDeps, route as route_orchestrator
from sukumba_core.http_routes import ServiceRouteDeps
from sukumba_core import shipping_service
from sukumba_core import memory_service
from sukumba_core import catalog_service
from sukumba_core import order_form_service
from sukumba_core import settings_service
from sukumba_core import notification_service
from sukumba_core import operational_helpers
from sukumba_core import reply_safety
from sukumba_core import profile_helpers
from sukumba_core import conversation_helpers
from sukumba_core import health_helpers
from sukumba_core import consultation_replies

CONFIG = load_service_config()
BASE_DIR = CONFIG.base_dir
SERVICE_VERSION = CONFIG.service_version

SUKUMBA_PERSONA_CONTRACT = CORE_PERSONA_CONTRACT
CS_TONE_GUIDE = SUKUMBA_PERSONA_CONTRACT
CONTEXTUAL_REPLY_GUIDE = """
Aturan wajib agar balasan nyambung:
- Baca riwayat chat dan pahami pesan terakhir customer sebelum menjawab.
- Jawab maksud pesan terakhir customer secara langsung; jangan pindah topik.
- Jangan mengulang info yang sudah dijelaskan kecuali customer meminta ulang.
- Kalau customer bertanya harga, jawab harga. Kalau bertanya manfaat, jawab manfaat. Kalau bertanya testimoni, tawarkan/kirim testimoni.
- Kalau customer menanyakan BEBERAPA pertanyaan sekaligus, jawab semuanya. Pisahkan jawaban untuk tiap pertanyaan menggunakan persis "\n.\n" (baris baru, titik, baris baru) agar sistem bisa mengirimkannya sebagai chat (bubble) yang terpisah.
- Kalau customer menyampaikan keluhan, respon keluhannya dulu lalu lanjutkan konsultasi.
- Kalau customer memberi jawaban lanjutan seperti "iya", "boleh", "sering capek", atau data singkat, sambungkan dengan pertanyaan/balasan CS sebelumnya.
- Jangan menganggap opsi dari pertanyaan CS sebagai jawaban customer. Contoh: jika CS bertanya "setelah aktivitas, bangun tidur, atau terasa terus?" dan customer hanya menjawab lokasi + durasi, jangan menyimpulkan salah satu opsi itu.
- Untuk keluhan pegal/linu, hanya sebut pemicu/waktu muncul jika customer eksplisit menyebutnya, misalnya "habis kerja", "bangun tidur", "malam", atau "terus-terusan".
- Jika maksud customer belum jelas, tanyakan 1 klarifikasi singkat.
"""

DEFAULT_LLM_API_URL = CONFIG.default_llm_api_url
DEFAULT_LLM_MODEL = CONFIG.default_llm_model
ADMIN_API = CONFIG.admin_api
PRODUCTS_API = CONFIG.products_api
FAQS_API = CONFIG.faqs_api
CS_TEMPLATES_API = CONFIG.cs_templates_api
ADMIN_BASE_URL = ADMIN_API.split('/api/', 1)[0]
SHIPPING_CALCULATE_API = f"{ADMIN_BASE_URL}/api/calculate-shipping"
DEFAULT_SHIPPING_COURIER = os.getenv('DEFAULT_SHIPPING_COURIER', 'JNE')
DEFAULT_SHIPPING_SERVICE = os.getenv('DEFAULT_SHIPPING_SERVICE', 'REG')
DEFAULT_SHIPPING_WEIGHT = int(os.getenv('DEFAULT_SHIPPING_WEIGHT', '500') or 500)
DEFAULT_PRODUCT_SUBTOTAL = int(os.getenv('DEFAULT_PRODUCT_SUBTOTAL', '99000') or 99000)

GROQ_API_KEY = CONFIG.groq_api_key
LLM_API_KEY = CONFIG.llm_api_key
INTERNAL_API_KEY = CONFIG.internal_api_key

TELEGRAM_BOT_TOKEN = CONFIG.telegram_bot_token
TELEGRAM_CHAT_ID = CONFIG.telegram_chat_id
TELEGRAM_API = CONFIG.telegram_api

# ------------------------------------------------------------------
# 1. LOGGING
# ------------------------------------------------------------------
for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, 'reconfigure'):
        try:
            stream.reconfigure(encoding='utf-8', errors='replace')
        except Exception:
            pass

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    handlers=[
        logging.FileHandler(os.path.join(BASE_DIR, 'ai_service.log'), encoding='utf-8'),
        logging.StreamHandler()
    ]
)
logger = logging.getLogger(__name__)

def has_pattern(text, patterns):
    lower = html.unescape(str(text or '')).lower()
    return any(re.search(pattern, lower, re.IGNORECASE) for pattern in patterns)

def has_male_health_signal(text):
    return has_pattern(text, MALE_HEALTH_PATTERNS)

def has_general_health_signal(text):
    return has_pattern(text, GENERAL_HEALTH_PATTERNS)

def is_consultation_request(text):
    return has_pattern(text, CONSULTATION_PATTERNS)

def is_open_question_request(text):
    lower = html.unescape(str(text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    lower = re.sub(r'\b(kak|kakak|min|admin|cs|ya|yah|dulu|dl|aja|dong|nih|sih|boleh)\b', ' ', lower)
    lower = re.sub(r'\s+', ' ', lower).strip()
    if not re.fullmatch(r'(mau|mo|boleh|izin|ijin)?\s*(tanya|nanya|bertanya)', lower):
        return False
    return not (
        is_product_question(text)
        or is_explicit_order_request(text)
        or has_male_health_signal(text)
        or has_general_health_signal(text)
        or re.search(r'\b(harga|promo|paket|ongkir|cod|transfer|bpom|halal|komposisi|aturan|minum|cara|manfaat|khasiat|produk|keluhan|stamina|vitalitas|ereksi|pusing|mual|tensi)\b', html.unescape(str(text or '')).lower())
    )

def is_out_of_scope_question(text):
    lower = html.unescape(str(text or "")).lower().strip()
    if not lower:
        return False
    if (
        is_product_question(lower)
        or is_explicit_order_request(lower)
        or is_operational_complaint(lower)
        or is_consultation_request(lower)
        or has_male_health_signal(lower)
        or has_general_health_signal(lower)
        or is_open_question_request(lower)
    ):
        return False
    if re.search(r"(^|[^a-z0-9_])(harga|promo|paket|ongkir|cod|transfer|tf|bpom|halal|komposisi|aturan +minum|cara +(minum|konsumsi|pesan|order|beli)|manfaat|khasiat|produk|sukumba|pesan|order|beli|resi|tracking|pengiriman|kurir|ekspedisi)([^a-z0-9_]|$)", lower):
        return False
    return bool(re.search(
        r"(^|[^a-z0-9_])(presiden|menteri|gubernur|politik|pemilu|partai|berita|news|cuaca|saham|crypto|bitcoin|kurs|dollar|usd|sejarah|geografi|matematika|fisika|kimia|programming|coding|install|windows|linux|android|iphone|laptop|komputer|puisi|pantun|cerpen|lagu|film|game|resep|masak|translate|terjemah|bahasa +inggris)([^a-z0-9_]|$)",
        lower,
    ))

def is_explicit_order_request(text):
    lower = html.unescape(str(text or '')).lower().strip()
    return (
        re.search(r'(\bmau\b|\bmo\b|\bingin\b|\bpengen\b|\bjadi\b|\blanjut\b|\bgas\b)\s+(beli|pesan|pesen|order)\b', lower)
        or re.search(r'\blangsung\s+(beli|pesan|pesen|order|checkout|co)\b', lower)
        or re.search(r'\b(ya|iya|ok|oke|baik|siap)\s+(beli|pesan|pesen|order)\b', lower)
        or re.search(r'\b(order|pesan|beli)\s+sekarang\b', lower)
        or re.search(r'\bcara\s+(beli|pesan|pesen|order|pemesanan)(?:nya)?\b', lower)
        or re.search(r'\b(beli|pesan|pesen|order|pemesanan)(?:nya)?\s+(gimana|bagaimana|gmn|gmna|caranya)\b', lower)
        or re.search(r'\bambil\s+\d+\s*(box|botol|pcs)?\b', lower)
        or re.search(r'\b(cod|transfer|tf)\b.*\b(bisa|mau|order|pesan|beli)\b', lower)
    )

def is_offer_acceptance(text, history):
    lower = html.unescape(str(text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    lower = re.sub(r'\b(kak|ya|yah)\b', '', lower)
    lower = re.sub(r'\s+', ' ', lower).strip()
    accepted = (
        lower in ['ok coba', 'oke coba', 'iya coba', 'ya coba', 'boleh coba', 'saya coba', 'coba', 'coba dulu', 'boleh', 'ok', 'oke', 'ya', 'iya', 'lanjut', 'siap', 'ya beli', 'iya beli', 'ok beli', 'oke beli']
        or re.search(r'\b(coba|boleh|ok|oke|iya|ya)\b.*\b(sukumba|produk|paket|beli|pesan|order)\b', lower)
    )
    if not accepted:
        return False
    for h in reversed(history[-8:]):
        if h.get('role') == 'assistant' and re.search(
            r'mau\s+saya\s+bantu\s+(order|pesan|pemesanan)|saya\s+bantu\s+(order|pesan|pemesanan)|bisa\s+bantu\s+proses|lanjut\s+(order|pesan)|proses\s+(order|pesanan|pemesanan)|boleh\s+nama\s+penerima|siap.*(mencoba|membeli|beli)|mau\s+(order|pesan|beli)|ingin\s+(order|pesan|beli|memesan)|bantu\s+pilihkan\s+paket|pilihkan\s+paket|paket\s+yang\s+pas',
            h.get('content', ''), re.IGNORECASE
        ):
            return True
    return False

def is_product_info_acceptance(text, history):
    lower = html.unescape(str(text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    if lower not in {'ya', 'iya', 'ok', 'oke', 'boleh', 'lanjut'} and not is_product_positive_reaction(lower):
        return False
    last = last_assistant_message(history)
    if last_assistant_has_product_context(history) and is_product_positive_reaction(lower):
        return True
    if re.search(r'mau\s+saya\s+bantu\s+(order|pesan|pemesanan)|bisa\s+bantu\s+proses|siap.*(mencoba|membeli|beli)|boleh\s+nama\s+penerima', last, re.IGNORECASE):
        return False
    if re.search(r'(mau|boleh)\s+(saya\s+)?(jelaskan|terangkan).{0,30}(produk|sukumba|manfaat|aturan|minum|paket)|tertarik\s+tahu\s+lebih\s+lanjut', last, re.IGNORECASE):
        return True
    return False

CONSULTATION_CONTEXT_RE = re.compile(
    r'\b(konsultasi|konsul|keluhan|pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas|saraf\s+(?:ke)?jepit|saraf\s+terjepit|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|vitalitas|ereksi|loyo|cepat\s+keluar|ejakulasi|diabetes|tensi|jantung|pola\s+tidur|rokok|stres|stress)\b|berapa\s+lama|paling\s+terasa|bagian\s+mana|bangun\s+tidur|naik\s*turun|tangga',
    re.IGNORECASE,
)

FOLLOWUP_DURATION_TIMING_RE = re.compile(
    r'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|\b(?:sudah|udah|udh|selama|sekitar|kurang\s+lebih|kira\s*kira|kurleb)?\s*\d{1,2}\s*(?:hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b|\b(bangun\s+tidur|baru\s+bangun|pagi|malam|malem|sore|menjelang\s+tidur|setelah|sesudah|habis|abis|aktivitas|aktifitas|jalan|berdiri|duduk|naik\s*turun|tangga|sepanjang\s+hari|seharian|terus(?:-|\s+)terusan)\b',
    re.IGNORECASE,
)


def has_male_health_consultation_context(history, profile):
    profile = normalize_profile(profile)
    if profile.get('active_flow') == 'consultation':
        return True
    if profile.get('conversation_mode') == 'consultation' and profile.get('last_question_id') in CONSULT_QUESTION_IDS:
        return True
    if profile.get('consultation_topic') and profile.get('last_question_id') in CONSULT_QUESTION_IDS:
        return True
    return consultation_history_signal(history, profile)

def detect_red_flags(text):
    return health_helpers.detect_red_flags(text, RED_FLAG_PATTERNS)

def extract_blood_pressure(text):
    return health_helpers.extract_blood_pressure(text)

def is_consultation_context_continuation(raw_text, profile=None, history=None):
    return health_helpers.is_consultation_context_continuation(
        raw_text,
        profile,
        history,
        is_test_probe_fn=is_test_probe,
        is_consultation_request_fn=is_consultation_request,
        has_male_health_signal_fn=has_male_health_signal,
        has_general_health_signal_fn=has_general_health_signal,
        is_short_acknowledgement_fn=is_short_acknowledgement,
        is_followup_reaction_fn=is_followup_reaction,
        normalize_profile_fn=normalize_profile,
        infer_question_id_from_reply_fn=infer_question_id_from_reply,
        last_assistant_message_fn=last_assistant_message,
    )

def is_operational_complaint(text):
    return operational_helpers.is_operational_complaint(text)

def is_price_question(raw_text):
    return product_helpers.is_price_question(raw_text)


def clean_person_name(name):
    return profile_helpers.clean_person_name(name)

def extract_name_from_text(raw_text):
    return profile_helpers.extract_name_from_text(raw_text)

def is_name_question(raw_text):
    return profile_helpers.is_name_question(raw_text)

def is_identity_question(raw_text):
    return profile_helpers.is_identity_question(raw_text)

def is_identity_plus_consultation(raw_text):
    return profile_helpers.is_identity_plus_consultation(
        raw_text,
        is_consultation_request,
        has_male_health_signal,
        has_general_health_signal,
    )

def is_likely_name_answer(raw_text):
    return profile_helpers.is_likely_name_answer(raw_text)

def is_short_acknowledgement(raw_text):
    return conversation_helpers.is_short_acknowledgement(raw_text)

def is_test_probe(raw_text):
    return conversation_helpers.is_test_probe(raw_text)

def is_greeting_message(raw_text):
    return conversation_helpers.is_greeting_message(raw_text)

def is_followup_reaction(raw_text):
    return conversation_helpers.is_followup_reaction(raw_text)

def is_clear_closing(raw_text):
    return conversation_helpers.is_clear_closing(raw_text)

def decision_delay_objection_reply(raw_text):
    return conversation_helpers.decision_delay_objection_reply(raw_text)


def customer_objection_reply(raw_text, history=None, profile=None):
    return conversation_helpers.customer_objection_reply(raw_text, history, profile)


def is_conversation_wrap_up(raw_text, history=None, profile=None):
    return conversation_helpers.is_conversation_wrap_up(raw_text, history, profile, is_waiting_for_shipping_location)

def is_product_question(raw_text):
    return product_helpers.is_product_question(raw_text)

def is_testimonial_request(raw_text):
    return product_helpers.is_testimonial_request(raw_text)

def is_high_priority_product_request(raw_text):
    return product_helpers.is_high_priority_product_request(raw_text)

def is_product_packaging_question(raw_text):
    return product_helpers.is_product_packaging_question(raw_text)

def is_consumption_question(raw_text):
    return product_helpers.is_consumption_question(raw_text)

def is_dosage_question(raw_text):
    return product_helpers.is_dosage_question(raw_text)

def has_male_vitality_signal(raw_text):
    return consultation_replies.has_male_vitality_signal(raw_text, MALE_VITALITY_TERMS)

def has_male_vitality_goal(raw_text):
    return consultation_replies.has_male_vitality_goal(raw_text)

def is_broad_male_vitality_phrase(raw_text):
    return consultation_replies.is_broad_male_vitality_phrase(raw_text)

def has_general_stamina_signal(raw_text):
    return consultation_replies.has_general_stamina_signal(raw_text)

def is_solution_request(raw_text):
    return consultation_replies.is_solution_request(raw_text)

def is_short_product_request(raw_text):
    lower = compact_user_text(raw_text)
    return lower in {'info', 'info deh', 'info dong', 'info kak', 'produk', 'produk kak', 'info produk', 'tanya produk', 'jelasin', 'jelaskan'}

def is_short_purchase_request(raw_text):
    lower = compact_user_text(raw_text)
    lower = re.sub(r"\b(kak|kakak|min|admin|cs|ya|yah|dong|nih|sih)\b", " ", lower)
    lower = re.sub(r"\s+", " ", lower).strip()
    return lower in {
        "pesan", "pesen", "order", "beli",
        "mau pesan", "mau pesen", "mau order", "mau beli",
        "langsung beli", "langsung pesan", "langsung pesen", "langsung order",
        "lanjut pesan", "lanjut pesen", "lanjut order", "gas", "gas beli",
        "coba", "mau coba", "boleh coba"
    }


def detect_package_choice(raw_text):
    package, _ = order_helpers.detect_package_choice(raw_text)
    if not package:
        return None, None
    quantity = '2' if package == '2 box' else '1'
    _, price = _dashboard_package_item(quantity)
    return package, price


def is_payment_method_question(raw_text):
    return order_helpers.is_payment_method_question(raw_text)

def is_package_choice_request(raw_text):
    return order_helpers.is_package_choice_request(raw_text)

def is_package_recommendation_request(raw_text):
    return order_helpers.is_package_recommendation_request(raw_text)

def is_product_context_active(state, history=None, profile=None):
    profile = normalize_profile(profile)
    if state.get('active_flow') == 'product' or state.get('last_offer_type') == 'product_info':
        return True
    if profile.get('active_flow') == 'product' or profile.get('last_offer_type') == 'product_info':
        return True
    return last_assistant_has_product_context(history or [])

def is_product_positive_reaction(raw_text):
    lower = compact_user_text(raw_text)
    if lower in {
        'mantap', 'mantab', 'mantap ya', 'mantab ya', 'menarik', 'menarik ya',
        'bagus', 'bagus ya', 'oke', 'ok', 'sip', 'siap', 'boleh', 'lanjut',
        'wah bagus', 'keren', 'top', 'jos', 'joss', 'cocok', 'kayaknya cocok',
        'sepertinya cocok', 'boleh juga', 'oke juga', 'bagus juga'
    }:
        return True
    return bool(re.search(
        r'\b(mantap|mantab|menarik|bagus|keren|top|boleh\s+juga|oke\s+juga|cocok|wah)\b',
        lower,
        re.IGNORECASE
    ))

def is_short_contextual_reply(raw_text):
    lower = compact_user_text(raw_text)
    return lower in SHORT_CONFIRM_WORDS or lower in SHORT_REACTION_WORDS or is_short_acknowledgement(lower) or is_followup_reaction(lower)

def has_risk_factor_answer(profile):
    return consultation_helpers.has_risk_factor_answer(normalize_profile(profile))

def has_lifestyle_answer(profile):
    return consultation_helpers.has_lifestyle_answer(normalize_profile(profile))

def extract_duration_value(raw_text):
    return consultation_helpers.extract_duration_value(raw_text)

def extract_age_duration_slots(raw_text, profile=None):
    profile = normalize_profile(profile)
    return consultation_helpers.extract_age_duration_slots(raw_text, profile, extract_blood_pressure)

def is_negative_risk_answer(raw_text):
    return consultation_helpers.is_negative_risk_answer(raw_text)

def extract_risk_factor_slots(raw_text):
    return consultation_helpers.extract_risk_factor_slots(raw_text)

def extract_lifestyle_slots(raw_text):
    return consultation_helpers.extract_lifestyle_slots(raw_text)

def extract_state_slot_updates(raw_text, profile=None, history=None, intent='conversation'):
    profile = normalize_profile(profile)
    return consultation_helpers.extract_state_slot_updates(
        raw_text,
        profile,
        history,
        build_conversation_state_fn=build_conversation_state,
        extract_blood_pressure_fn=extract_blood_pressure,
    )

def extract_memory_updates(raw_text, intent):
    return memory_service.extract_memory_updates(raw_text, intent, memory_deps())

def clean_shipping_location_part(value):
    return shipping_service.clean_shipping_location_part(value)

def parse_shipping_location(raw_text):
    return shipping_service.parse_shipping_location(raw_text)

def is_waiting_for_shipping_location(profile, history=None):
    return shipping_service.is_waiting_for_shipping_location(
        profile,
        history,
        normalize_profile_fn=normalize_profile,
        last_assistant_message_fn=last_assistant_message,
    )

def is_awaiting_order_confirmation(profile):
    return order_form_service.is_awaiting_order_confirmation(normalize_profile(profile))

def is_missing_pending_order_payment(profile):
    return order_form_service.is_missing_pending_order_payment(normalize_profile(profile))

def is_sukumba_product(product):
    return catalog_service.is_sukumba_product(product)

def clean_panel_prompt(prompt):
    return reply_safety.clean_panel_prompt(prompt)

def open_question_reply():
    return "Boleh Kak, mau tanya soal apa dulu? Bisa tentang produk Sukumba, manfaat, aturan minum, harga, atau konsultasi keluhan."

def out_of_scope_reply():
    return (
        "Maaf Kak, saya fokus bantu info produk Sukumba, manfaat, aturan minum, harga, pemesanan, pengiriman, dan konsultasi keluhan terkait produk. "
        "Kalau Kakak mau, saya bisa bantu jelaskan manfaat atau promo Sukumba."
    )

def format_blood_pressure_reply(bp):
    return health_helpers.format_blood_pressure_reply(bp)

def general_health_reply(raw_text, profile=None, history=None):
    return health_helpers.general_health_reply(raw_text, profile, history)

def general_health_followup_reply(raw_text, profile=None, history=None):
    return health_helpers.general_health_followup_reply(raw_text, profile, history)

def operational_complaint_reply(text):
    return operational_helpers.operational_complaint_reply(text)

def operational_complaint_followup_reply(text, history=None, profile=None):
    return operational_helpers.operational_complaint_followup_reply(text, history, profile)


def profile_to_prompt(profile):
    return profile_helpers.profile_to_prompt(profile)

def active_consultation_context_prompt(raw_text='', profile=None, history=None):
    return consultation_helpers.active_consultation_context_prompt(raw_text, normalize_profile(profile), history)

def conversation_wrap_up_reply(raw_text, profile=None, history=None):
    return conversation_helpers.conversation_wrap_up_reply(raw_text, profile=profile, history=history)

def payment_method_reply(raw_text):
    payment_info = get_settings().get('payment_info') or order_helpers.PAYMENT_INFO_UNCONFIGURED
    return order_helpers.payment_method_reply(raw_text, payment_info=payment_info)

def package_recommendation_reply(raw_text, profile=None, history=None):
    return order_helpers.package_recommendation_reply(raw_text, profile, history)

def contextual_price_reply(raw_text, profile=None, history=None):
    reply = order_helpers.contextual_price_reply(raw_text, profile, history)
    return template_promo_sukumba() if reply else ''

def package_choice_reply(raw_text, default_payment=''):
    package, price = detect_package_choice(raw_text)
    if not package:
        return template_order_form("Siap Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi form berikut, termasuk pilihan paket 1 box atau 2 box di bagian keluhan/catatan.")

    lower = order_helpers.compact_text(raw_text)
    payment = (default_payment or '').lower()
    if re.search(r'\b(cod|bayar\s+di\s+tempat)\b', lower) or payment == 'cod':
        return (
            f"Siap Kak, {package} COD ya.\n\n"
            f"Untuk {package} harganya {price}. "
            "Total COD nanti dihitung setelah alamat lengkap karena ongkir menyesuaikan wilayah.\n\n"
            + order_helpers._natural_order_data_prompt("COD")
        )

    if re.search(r'\b(tf|transfer)\b', lower) or payment in {'tf', 'transfer'}:
        return (
            f"Siap Kak, {package} transfer ya.\n\n"
            f"Untuk {package} harganya {price}. "
            "Ongkir menyesuaikan alamat tujuan.\n\n"
            + order_helpers._natural_order_data_prompt("TRF")
        )

    return (
        f"Siap Kak, {package} Syifa catat. Untuk {package} harganya {price}.\n\n"
        + order_helpers._natural_order_data_prompt("")
    )

def triage_choice_reply():
    return "Boleh Kak. Mau info produk Sukumba atau konsultasi dulu?"

def product_reaction_reply():
    return (
        "Siap Kak. Kalau Kakak mau lanjut, Syifa bisa bantu pilihkan paket yang pas atau bantu pemesanannya ya."
    )

dynamic_templates = DynamicTemplateStore(
    CS_TEMPLATES_API,
    internal_api_key=INTERNAL_API_KEY,
    logger=logger,
)
template_service = TemplateService(dynamic_templates)


# ------------------------------------------------------------------
# 3B. TEMPLATE RESPON CS SYIFA - SUKUMBA (DYNAMIC & FALLBACK)
# ------------------------------------------------------------------
# Keep the legacy template_* names as direct callables while the rest of
# ai_service_v2.py is gradually moved into sukumba_core.
get_dynamic_template = template_service.dynamic
template_greeting_syifa = template_service.greeting_syifa
def template_promo_order_form(raw_text=""):
    intro = fallback_templates.promo_greeting_opening(raw_text)
    return template_service.order_form(intro=intro)
template_ask_complaint_general = template_service.ask_complaint_general
template_known_general_complaint = template_service.known_general_complaint
template_ask_complaint_male_vitality = template_service.ask_complaint_male_vitality
template_cara_konsumsi = template_service.cara_konsumsi
template_aturan_minum = template_service.aturan_minum
template_ask_ever_consumed = template_service.ask_ever_consumed
template_order_form = template_service.order_form
def template_transfer_info():
    payment_info = get_settings().get('payment_info') or order_helpers.PAYMENT_INFO_UNCONFIGURED
    return template_service.transfer_info(payment_info)
template_cod_1_box = template_service.cod_1_box
template_empathy_reply = template_service.empathy_reply
template_order_success = template_service.order_success
template_bpom_safe = template_service.bpom_safe
template_halal_info = template_service.halal_info
template_diabetes_warning = template_service.diabetes_warning
template_health_risk_warning = template_service.health_risk_warning
template_komposisi = template_service.komposisi
template_isi_box = template_service.isi_box
template_estimasi_pengiriman = template_service.estimasi_pengiriman
template_kurir_ongkir = template_service.kurir_ongkir
template_ongkir_info = template_service.ongkir_info
template_kurir_info = template_service.kurir_info
template_testimoni_offer = template_service.testimoni_offer

def faq_direct_reply(raw_text, knowledge_context=''):
    if not _faq_direct_query(raw_text):
        return ''
    source = str(knowledge_context or '')
    blocks = _faq_blocks_from_text(source)
    if not blocks:
        product_info = conversation_product_context(msg, history, profile)
        blocks = _faq_blocks_from_text(product_info)
    if not blocks:
        return ''
    ranked = sorted(
        ((_faq_score(raw_text, item['question'], item['answer']), item) for item in blocks),
        key=lambda row: row[0],
        reverse=True,
    )
    if not ranked or ranked[0][0] < 4:
        return ''
    answer = re.sub(r'\n{3,}', '\n\n', ranked[0][1]['answer']).strip()
    return answer


def cod_order_success_reply():
    return (
        'Terima kasih sudah order dan Pesanan langsung kami proses yaa..\n\n'
        '1. Harap lakukan pembayaran sebelum paket dibuka (Peraturan Ekspedisi).\n'
        '2. Video saat kakak buka paket untuk klaim garansi jika toko kami salah kirim produk (WAJIB ada video buka paket)\n'
        '3. Resi akan dikirim H+ 3 setelah melakukan pemesanan\n'
        '4. Orderan tidak bisa dibatalkan karena telah ada akad jual-beli\n'
        '5. Estimasi sampai 4-7 hari \n'
        '6. Resi akan dikirim oleh Cs Syifa\n'
        '7. Dapatkan HARGA LEBIH murah setelah kakak menerima paket pertama ini ya\n\n'
        'Tidak perlu khawatir dan takut belanja ditoko kami. Kami berjualan sudah dari tahun 2019. Dan Alhamdulillah selalu AMANAH 💕\n\n'
        'Terima kasih kakak..\n'
        'Sehat selalu dan semoga dilimpahkan rejekinyaa..'
    )

def order_total_after_confirmation_reply(profile):
    profile = normalize_profile(profile)
    location = {
        'district': profile.get('pending_order_district') or '',
        'city': profile.get('pending_order_city') or '',
        'province': profile.get('pending_order_province') or '',
    }
    payment = str(profile.get('pending_order_payment') or '').upper()
    product = str(profile.get('pending_order_product') or '')
    base_reply = (
        'Siap Kak, alamat dan data pesanan Kakak sudah dikonfirmasi ya. '
        'Data pesanan Kakak kami lanjutkan untuk diproses.'
    )
    is_cod_order = payment == 'COD'
    if not all(location.values()):
        if is_cod_order:
            return cod_order_success_reply(), {}
        return (
            base_reply
            + '\n\nUntuk total akhir, CS Syifa cekkan manual dulu karena kecamatan, kabupaten/kota, atau provinsinya belum lengkap.'
        ), {}

    raw_quote_text = f"{product} {payment}"
    quote, error = shipping_service.fetch_shipping_quote(location, raw_quote_text, shipping_config())
    if not quote:
        if is_cod_order:
            return cod_order_success_reply(), {}
        return (
            base_reply
            + '\n\nUntuk total akhir, CS Syifa cekkan manual dulu karena data ongkir wilayahnya belum terbaca otomatis.'
        ), {}

    warehouse = quote.get('warehouse') or {}
    shipping_label = quote.get('shipping_cost_label') or format_rupiah(quote.get('shipping_cost'))
    total_label = quote.get('total_label') or format_rupiah(quote.get('total'))
    payment_label = 'COD' if quote.get('payment_method') == 'cod' or payment == 'COD' else 'Transfer'
    if payment_label == 'COD':
        return cod_order_success_reply(), {
            'pending_order_total': total_label,
            'pending_order_shipping_cost': shipping_label,
            'pending_order_warehouse': warehouse.get('name') or '',
        }

    payment_info = get_settings().get('payment_info') or order_helpers.PAYMENT_INFO_UNCONFIGURED
    transfer_info = (
        '\n\nSilakan transfer ke rekening berikut ya Kak:\n'
        f'{payment_info}\n\n'
        'Kalau sudah transfer, boleh kirim bukti transaksinya di sini ya Kak.'
    ) if payment_label == 'Transfer' else ''
    reply = (
        f"Siap Kak, alamatnya sudah dikonfirmasi. Total {payment_label} untuk pesanan Kakak sekitar {total_label}.{transfer_info}\n\n"
        'Pesanan Kakak kami lanjutkan untuk diproses. Mohon ditunggu ya Kak.'
    )
    return reply, {
        'pending_order_total': total_label,
        'pending_order_shipping_cost': shipping_label,
        'pending_order_warehouse': warehouse.get('name') or '',
    }

def shipping_location_reply(raw_text, history=None, profile=None):
    return shipping_service.shipping_location_reply(
        raw_text,
        history=history,
        profile=profile,
        config=shipping_config(),
        normalize_profile_fn=normalize_profile,
        last_assistant_message_fn=last_assistant_message,
        is_product_packaging_question_fn=is_product_packaging_question,
    )

def order_form_received_reply(raw_text):
    return order_form_service.order_form_received_reply(raw_text, detect_package_choice)

def order_confirmation_prompt(raw_text):
    def groq_wrapper(messages, max_tokens=None):
        return call_groq(messages, get_settings(), max_tokens=max_tokens)
        
    def shipping_quote_wrapper(order):
        location = {
            'district': order.get('district') or '',
            'city': order.get('city') or '',
            'province': order.get('province') or '',
        }
        product = str(order.get('product') or '')
        payment = str(order.get('payment') or '')
        raw_quote_text = f"{product} {payment}"
        quote, _ = fetch_shipping_quote(location, raw_quote_text)
        return quote

    return order_form_service.order_confirmation_prompt(
        raw_text, 
        detect_package_choice, 
        call_llm_fn=groq_wrapper,
        shipping_quote_fn=shipping_quote_wrapper
    )

def order_form_update_prompt(raw_text, profile):
    def groq_wrapper(messages, max_tokens=None):
        return call_groq(messages, get_settings(), max_tokens=max_tokens)
        
    def shipping_quote_wrapper(order):
        location = {
            'district': order.get('district') or '',
            'city': order.get('city') or '',
            'province': order.get('province') or '',
        }
        product = str(order.get('product') or '')
        payment = str(order.get('payment') or '')
        raw_quote_text = f"{product} {payment}"
        quote, _ = fetch_shipping_quote(location, raw_quote_text)
        return quote

    return order_form_service.order_form_update_prompt(
        raw_text, 
        normalize_profile(profile), 
        detect_package_choice, 
        call_llm_fn=groq_wrapper,
        shipping_quote_fn=shipping_quote_wrapper
    )

def order_confirmation_answer(raw_text):
    return order_form_service.order_confirmation_answer(raw_text)

def order_payment_answer(raw_text):
    return order_form_service.order_payment_answer(raw_text)

def order_payment_required_reply():
    return order_form_service.order_payment_required_reply()

def order_payment_updated_reply(payment):
    return order_form_service.order_payment_updated_reply(payment)

def order_final_received_reply(profile):
    return order_form_service.order_final_received_reply(normalize_profile(profile))

def order_revision_request_reply():
    return order_form_service.order_revision_request_reply()


def order_cancelled_reply():
    return order_form_service.order_cancelled_reply()


def guard_reply(reply, intent='general'):
    return reply_safety.guard_reply(reply, intent, greeting_reply=template_greeting_syifa)



def avoid_unsupported_duration_reply(reply, raw_text, profile=None, history=None):
    if not reply:
        return reply
    raw_has_specific_pain = _pain_specific_signal_text(raw_text)
    raw_has_duration = _duration_signal_text(raw_text)
    raw_has_timing = _pain_timing_signal_text(raw_text)

    profile = normalize_profile(profile)
    same_consult_context = profile.get('active_flow') == 'consultation' and profile.get('pending_slot') in {'pain_detail', 'age_duration', 'digestive_detail', 'consultation_context'}
    starts_new_complaint = consultation_helpers.starts_new_complaint_without_duration(raw_text, profile)
    allow_duration = raw_has_duration or (
        not starts_new_complaint
        and (not raw_has_specific_pain or same_consult_context)
        and _has_duration_context(raw_text, profile, history)
    )
    cleaned = str(reply)
    changed = False

    if not allow_duration and re.search(r'\bsudah\s+(?:sekitar\s+)?\d{1,2}\s*(?:harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th)\b', cleaned, re.IGNORECASE):
        cleaned = re.sub(
            r'(?i),?\s*(?:dan\s+)?sudah\s+(?:sekitar\s+)?\d{1,2}\s*(?:harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th)\b',
            '',
            cleaned,
        )
        changed = True

    if raw_has_specific_pain and not raw_has_timing:
        timing_patterns = [
            r'(?i)\s*(?:dan\s+)?biasanya\s+terasa\s+saat\s+bangun\s+tidur\s*/\s*pagi\s+hari',
            r'(?i)\s*(?:dan\s+)?biasanya\s+terasa\s+pagi\s+hari',
            r'(?i)\s*(?:dan\s+)?biasanya\s+terasa\s+saat\s+bangun\s+tidur',
            r'(?i)\s*(?:dan\s+)?biasanya\s+terasa\s+setelah\s+aktivitas',
            r'(?i)\s*(?:dan\s+)?biasanya\s+terasa\s+sepanjang\s+hari',
        ]
        before = cleaned
        for pattern in timing_patterns:
            cleaned = re.sub(pattern, '', cleaned)
        changed = changed or cleaned != before

    if not changed:
        return reply

    cleaned = re.sub(r'\s+,', ',', cleaned)
    cleaned = re.sub(r',\s+dan\s+', ' dan ', cleaned)
    cleaned = re.sub(r'\s{2,}', ' ', cleaned).strip()
    cleaned = re.sub(r'\s+\.', '.', cleaned)
    needs_duration_question = raw_has_specific_pain or bool(
        consultation_helpers.consultation_complaint_family(raw_text)
    )
    if starts_new_complaint and needs_duration_question and not re.search(r'berapa\s+lama|sudah\s+berapa\s+lama', cleaned, re.IGNORECASE):
        cleaned = cleaned.rstrip() + "\n\nBoleh tahu keluhan ini sudah berapa lama, Kak?"
    return cleaned

def anti_repeat_question_reply(reply, raw_text, profile=None, history=None):
    qid = infer_question_id_from_reply(reply)
    lower_raw = compact_user_text(raw_text)
    lower_reply = str(reply or '').lower()
    if lower_raw in {'ya', 'iya', 'betul', 'benar', 'bener'} and 'salah satu tanda' in lower_reply:
        return reply
    if qid == 'none':
        return reply
    last_qid = _last_question_id_from_context(profile, history)
    if not last_qid or qid != last_qid:
        return reply
    if _answer_contains_slot(raw_text, qid):
        return reply

    if qid == 'ask_pain_detail':
        dynamic_reply = consultation_replies.pain_detail_followup_reply(raw_text, profile, history)
        if dynamic_reply and dynamic_reply.strip() != str(reply or '').strip():
            return dynamic_reply

    fallbacks = {
        'choose_product_or_consult': 'Siap Kak. Kakak bisa langsung tulis mau info produk, cek harga, order, atau konsultasi keluhan. Saya ikuti dari pesan Kakak.',
        'ask_complaint': 'Siap Kak, ceritakan keluhannya bebas saja ya. Satu kalimat juga boleh, nanti CS Syifa bantu arahkan dari situ.',
        'ask_age_duration': 'Boleh Kak, cukup balas usia dan sudah berapa lama keluhannya. Contoh: 40 tahun, sudah 2 bulan.',
        'ask_risk_factors': 'Siap Kak. Untuk keamanan, cukup jawab ada/tidak riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter.',
        'ask_lifestyle': 'Boleh Kak, cukup jawab singkat pola tidur, merokok atau tidak, dan akhir-akhir ini banyak stres atau tidak.',
        'ask_pain_detail': 'Siap Kak. Cukup jawab apakah ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk.',
        'ask_package_choice': 'Siap Kak. Kalau mau coba dulu bisa 1 box, kalau mau lebih hemat untuk rutin bisa 2 box promo. Kakak pilih yang mana?',
        'ask_order_form': 'Boleh Kak, data ordernya tidak harus sesuai format. Kirim saja nama, HP, alamat, paket, dan COD/Transfer; nanti CS Syifa bantu cek bagian yang kurang.',
        'ask_order_name': 'Boleh Kak, cukup kirim nama penerimanya saja dulu.',
        'ask_order_phone': 'Boleh Kak, cukup kirim nomor HP/WA aktifnya saja.',
        'ask_order_address': 'Boleh Kak, cukup kirim alamat lengkapnya: jalan/patokan, kelurahan, kecamatan, kab/kota, dan provinsi.',
        'ask_shipping_location': 'Boleh Kak, cukup kirim kecamatan, kabupaten/kota, dan provinsi tujuan untuk cek ongkir.',
    }
    return fallbacks.get(qid, reply)

def deterministic_safe_reply(raw_text, intent='conversation', profile=None, history=None):
    deps = SafeReplyDeps(
        deterministic_male_consult_reply=deterministic_male_consult_reply,
        deterministic_product_reply=deterministic_product_reply,
        deterministic_order_reply=deterministic_order_reply,
        is_test_probe=is_test_probe,
        is_short_acknowledgement=is_short_acknowledgement,
        is_followup_reaction=is_followup_reaction,
        extract_blood_pressure=extract_blood_pressure,
        format_blood_pressure_reply=format_blood_pressure_reply,
    )
    return deterministic_replies.deterministic_safe_reply(raw_text, intent, profile, history, deps)

def deterministic_order_reply(raw_text, profile=None, history=None):
    return deterministic_replies.deterministic_order_reply(
        raw_text,
        template_order_form,
        profile,
        history,
        order_interest_renderer=template_promo_order_form,
    )

def deterministic_product_reply(raw_text, profile=None, history=None):
    deps = ProductReplyDeps(
        is_product_packaging_question=is_product_packaging_question,
        is_dosage_question=is_dosage_question,
        is_consumption_question=is_consumption_question,
        template_estimasi_pengiriman=template_estimasi_pengiriman,
        template_isi_box=template_isi_box,
        template_aturan_minum=template_aturan_minum,
        template_cara_konsumsi=template_cara_konsumsi,
        template_promo_sukumba=template_promo_sukumba,
        template_kurir_ongkir=template_kurir_ongkir,
        template_ongkir_info=template_ongkir_info,
        template_kurir_info=template_kurir_info,
        template_halal_info=template_halal_info,
    )
    return deterministic_replies.deterministic_product_reply(raw_text, deps, profile, history)

def general_sukumba_consult_reply(current, need, raw_text=''):
    return consultation_replies.general_sukumba_consult_reply(current, need, raw_text)

def pain_detail_followup_reply(raw_text, profile=None, history=None):
    return consultation_replies.pain_detail_followup_reply(raw_text, profile, history)

def stamina_timing_followup_reply(raw_text, profile=None, history=None):
    return consultation_replies.stamina_timing_followup_reply(raw_text, profile, history)

def age_duration_followup_reply(raw_text, profile=None, history=None):
    return consultation_replies.age_duration_followup_reply(raw_text, profile, history)

def deterministic_male_consult_reply(raw_text, history=None, profile=None):
    return route_consultation_reply(
        raw_text,
        history,
        profile,
        consultation_flow_deps(),
    )

# ------------------------------------------------------------------
# 6. GROQ API CALL
# ------------------------------------------------------------------
def log_chat_reply(reply):
    logger.info(f"Reply: {log_preview(reply)}")


def log_preview(value, limit=80):
    text = str(value or '')[:limit]
    return text.encode('ascii', errors='backslashreplace').decode('ascii')



def _product_quantity_signal(product):
    features = product.get('features') if isinstance(product, dict) else []
    if isinstance(features, list):
        features = ' '.join(str(item) for item in features)
    text = ' '.join(str((product or {}).get(key, '')) for key in ('name', 'target', 'description'))
    text = f"{text} {features}".lower()
    if re.search(r'\b(2|dua)\s*(box|bok|paket)\b|\bpaket\s*(2|dua)\b', text):
        return '2'
    if re.search(r'\b(1|satu)\s*(box|bok|paket)\b|\bpaket\s*(1|satu)\b', text):
        return '1'
    return ''


def _format_rupiah_label(value):
    text = str(value or "").strip()
    if not text:
        return ""
    digits = re.sub(r"\D", "", text)
    if digits:
        return "Rp " + re.sub(r"\B(?=(\d{3})+(?!\d))", ".", digits)
    return re.sub(r"\brp\b", "Rp", text, flags=re.IGNORECASE)

def _dynamic_price_lines():
    headers = {'X-Internal-Key': INTERNAL_API_KEY} if INTERNAL_API_KEY else {}
    try:
        response = requests.get(PRODUCTS_API, timeout=5, headers=headers)
        response.raise_for_status()
        products = response.json()
        if not isinstance(products, list):
            products = []
        products = [p for p in products if isinstance(p, dict) and catalog_service.is_sukumba_product(p)]
        if products:
            products = sorted(products, key=lambda p: (_product_quantity_signal(p) or '9', str(p.get('name', '')).lower()))
            lines = ['Harga promo Sukumba:']
            for product in products:
                quantity = _product_quantity_signal(product)
                name = f'{quantity} box' if quantity else str(product.get('name') or 'Sukumba').strip()
                price = _format_rupiah_label(product.get('price'))
                if price:
                    lines.append(f'{name} {price}')
            if len(lines) > 1:
                return '\n'.join(lines)
    except Exception as exc:
        logger.warning(f"Cannot fetch dynamic dashboard prices: {exc}")
    return template_service.promo_sukumba()


def template_promo_sukumba():
    return _dynamic_price_lines()

# ------------------------------------------------------------------
# 3. SECURITY HELPERS
# ------------------------------------------------------------------
def sanitize_input(text):
    """
    Sanitasi input user sebelum dikirim ke LLM.
    - Escape HTML entities
    - Deteksi prompt injection patterns
    - Truncate jika terlalu panjang
    """
    return sanitize_customer_input(text, logger=logger)

def consultation_history_signal(history=None, profile=None):
    profile = normalize_profile(profile)
    profile_text = ' '.join(str(profile.get(key, '') or '') for key in [
        'active_flow', 'conversation_mode', 'active_stage', 'pending_slot', 'last_question_id',
        'consultation_topic', 'consultation_goal', 'complaint', 'complaint_detail', 'summary', 'duration'
    ])
    if CONSULTATION_CONTEXT_RE.search(profile_text):
        return True
    for h in (history or [])[-12:]:
        if not isinstance(h, dict):
            continue
        if h.get('role') in {'user', 'assistant'} and CONSULTATION_CONTEXT_RE.search(str(h.get('content', '') or '')):
            return True
    return False


def has_active_customer_context(history=None, profile=None):
    profile = normalize_profile(profile)
    context_values = [str(profile.get(key, "") or "").lower() for key in [
        "active_flow", "conversation_mode", "active_stage", "pending_slot",
        "last_question_id", "consultation_topic", "consultation_goal",
        "complaint", "complaint_detail", "summary", "order_readiness",
    ]]
    context_text = " ".join(context_values)
    if re.search(r"\b(consultation|product|order|payment|post_order|complaint|handoff|male|health|pain|stamina|awaiting_order_form|package_choice|pengiriman)\b", context_text):
        return True
    meaningful_history = [
        h for h in (history or [])[-8:]
        if isinstance(h, dict) and h.get("role") in {"user", "assistant"} and str(h.get("content", "") or "").strip()
    ]
    if len(meaningful_history) >= 2:
        return True
    return False


def local_intent_hint(msg):
    lower = html.unescape(str(msg or '')).lower().strip()
    if not lower:
        return None
    if is_open_question_request(lower):
        return 'conversation'
    if any(x in lower for x in ['batal', 'cancel', 'gak jadi', 'ga jadi', 'tidak jadi']):
        return 'cancel'
    if is_operational_complaint(lower):
        return 'complaint'
    if any(x in lower for x in ['admin', 'cs manusia', 'orangnya', 'customer service']):
        return 'escalation'
    if is_price_question(lower):
        return 'product_info'
    if is_product_question(lower):
        return 'product_info'
    if is_consultation_request(lower):
        return 'male_health'
    if has_male_health_signal(lower):
        return 'male_health'
    if any(x in lower for x in ['resi', 'tracking', 'status pesanan', 'pesanan saya']):
        return 'order_status'
    if has_pattern(lower, ORDER_PATTERNS):
        return 'order'
    if is_greeting_message(lower):
        return 'greeting'
    return None

def normalize_profile(profile):
    return profile_helpers.normalize_profile(profile)

def assistant_asked_name(history):
    return profile_helpers.assistant_asked_name(history, last_assistant_message)

def compact_user_text(raw_text):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    lower = re.sub(r'[.!?]+$', '', lower)
    lower = re.sub(r'\s+', ' ', lower)
    return lower

def _dashboard_package_item(quantity):
    wanted = str(quantity or '1')
    headers = {'X-Internal-Key': INTERNAL_API_KEY} if INTERNAL_API_KEY else {}
    try:
        response = requests.get(PRODUCTS_API, timeout=5, headers=headers)
        response.raise_for_status()
        products = response.json()
        if isinstance(products, list):
            products = [p for p in products if isinstance(p, dict) and catalog_service.is_sukumba_product(p)]
            for product in products:
                if _product_quantity_signal(product) == wanted and product.get('price'):
                    return f'SUKUMBA {wanted} box', _format_rupiah_label(product.get('price'))
            if wanted == '1' and len(products) == 1 and products[0].get('price'):
                return 'SUKUMBA 1 box', _format_rupiah_label(products[0].get('price'))
    except Exception as exc:
        logger.warning(f"Cannot fetch dashboard package price: {exc}")
    return f'SUKUMBA {wanted} box', 'Rp 159.000' if wanted == '2' else 'Rp 99.000'


def order_prefill_for_choice(raw_text, payment=''):
    package, price = detect_package_choice(raw_text)
    if not package:
        return {}
    quantity = '2' if package == '2 box' else '1'
    name, price = _dashboard_package_item(quantity)
    payment = (payment or '').upper()
    return {
        'product': f'{name} - {price}',
        'quantity': quantity,
        'payment': payment,
        'subtotal': price,
    }

def last_assistant_has_product_context(history):
    return product_helpers.assistant_text_has_product_context(last_assistant_message(history))

def build_conversation_state(profile, history=None):
    return state_helpers.build_conversation_state(
        profile,
        history,
        normalize_profile_fn=normalize_profile,
        last_assistant_message_fn=last_assistant_message,
    )

def syifa_template_router(raw_text, history=None, profile=None):
    """Router template cepat agar jawaban penting tetap konsisten seperti CS Syifa."""
    deps = SyifaRouterDeps(
        is_identity_question=is_identity_question,
        is_name_question=is_name_question,
        is_clear_closing=is_clear_closing,
        build_conversation_state=build_conversation_state,
        is_package_choice_request=is_package_choice_request,
        is_package_recommendation_request=is_package_recommendation_request,
        is_payment_method_question=is_payment_method_question,
        payment_method_reply=payment_method_reply,
        is_product_context_active=is_product_context_active,
        package_choice_reply=package_choice_reply,
        package_recommendation_reply=package_recommendation_reply,
        order_prefill_for_choice=order_prefill_for_choice,
        is_product_packaging_question=is_product_packaging_question,
        is_dosage_question=is_dosage_question,
        is_consumption_question=is_consumption_question,
        is_greeting_message=is_greeting_message,
        has_active_customer_context=has_active_customer_context,
        deterministic_order_reply=deterministic_order_reply,
        product_context_updates=product_context_updates,
        template_order_form=template_order_form,
        template_order_success=template_order_success,
        template_transfer_info=template_transfer_info,
        template_cod_1_box=template_cod_1_box,
        template_isi_box=template_isi_box,
        template_estimasi_pengiriman=template_estimasi_pengiriman,
        template_kurir_ongkir=template_kurir_ongkir,
        template_ongkir_info=template_ongkir_info,
        template_kurir_info=template_kurir_info,
        template_promo_sukumba=template_promo_sukumba,
        template_aturan_minum=template_aturan_minum,
        template_cara_konsumsi=template_cara_konsumsi,
        template_ask_ever_consumed=template_ask_ever_consumed,
        template_diabetes_warning=template_diabetes_warning,
        template_health_risk_warning=template_health_risk_warning,
        template_bpom_safe=template_bpom_safe,
        template_halal_info=template_halal_info,
        template_komposisi=template_komposisi,
        template_testimoni_offer=template_testimoni_offer,
        template_known_general_complaint=template_known_general_complaint,
        template_ask_complaint_male_vitality=template_ask_complaint_male_vitality,
        template_greeting_syifa=template_greeting_syifa,
    )
    return route_syifa_template(raw_text, history, profile, deps)

def state_engine_precheck(msg, history, cfg, profile=None, knowledge_context=''):
    if is_out_of_scope_question(msg):
        return None
    deps = StateRouterDeps(
        compact_user_text=compact_user_text,
        build_conversation_state=build_conversation_state,
        is_identity_question=is_identity_question,
        is_name_question=is_name_question,
        is_clear_closing=is_clear_closing,
        is_short_product_request=is_short_product_request,
        deterministic_product_reply=deterministic_product_reply,
        product_context_updates=product_context_updates,
        is_short_purchase_request=is_short_purchase_request,
        last_assistant_has_product_context=last_assistant_has_product_context,
        deterministic_order_reply=deterministic_order_reply,
        template_order_form=template_order_form,
        is_package_choice_request=is_package_choice_request,
        is_package_recommendation_request=is_package_recommendation_request,
        package_recommendation_reply=package_recommendation_reply,
        package_choice_reply=package_choice_reply,
        order_prefill_for_choice=order_prefill_for_choice,
        is_product_context_active=is_product_context_active,
        is_explicit_order_request=is_explicit_order_request,
        is_product_question=is_product_question,
        is_product_positive_reaction=is_product_positive_reaction,
        is_short_contextual_reply=is_short_contextual_reply,
        product_reaction_reply=product_reaction_reply,
        is_consultation_request=is_consultation_request,
        has_male_health_signal=has_male_health_signal,
        has_general_health_signal=has_general_health_signal,
        triage_choice_reply=triage_choice_reply,
        is_followup_reaction=is_followup_reaction,
    )
    return route_state_precheck(msg, history, cfg, profile, knowledge_context, deps)

def last_assistant_message(history):
    for h in reversed(history or []):
        if h.get('role') == 'assistant':
            return str(h.get('content') or '')
    return ''

def text_has_any_value(profile, keys):
    profile = normalize_profile(profile)
    return consultation_helpers.text_has_any_value(profile, keys)

def male_vitality_context(profile, history=None):
    profile = normalize_profile(profile)
    return consultation_helpers.male_vitality_context(profile, history, has_male_vitality_signal)

def consultation_topic_from_context(raw_text, profile=None, history=None):
    profile = normalize_profile(profile)
    return consultation_helpers.consultation_topic_from_context(
        raw_text,
        profile,
        history,
        has_male_vitality_signal_fn=has_male_vitality_signal,
        has_male_vitality_goal_fn=has_male_vitality_goal,
        has_general_stamina_signal_fn=has_general_stamina_signal,
        has_general_health_signal_fn=has_general_health_signal,
    )

def risk_factor_status(profile):
    profile = normalize_profile(profile)
    return consultation_helpers.risk_factor_status(profile)

def male_consult_next_step(profile):
    profile = normalize_profile(profile)
    return consultation_helpers.male_consult_next_step(profile)

def normalize_duration_unit(unit):
    return consultation_helpers.normalize_duration_unit(unit)

def recover_consultation_slots_from_history(history, profile=None):
    return consultation_helpers.recover_consultation_slots_from_history(
        history,
        normalize_profile(profile),
        infer_question_id_from_reply_fn=infer_question_id_from_reply,
        consultation_topic_from_context_fn=consultation_topic_from_context,
        has_male_health_signal_fn=has_male_health_signal,
        has_male_vitality_goal_fn=has_male_vitality_goal,
        extract_blood_pressure_fn=extract_blood_pressure,
    )

def merge_transient_profile(profile, raw_text, intent='male_health', history=None):
    return consultation_helpers.merge_transient_profile(
        normalize_profile(profile),
        raw_text,
        intent,
        history,
        extract_memory_updates_fn=extract_memory_updates,
        build_conversation_state_fn=build_conversation_state,
        infer_question_id_from_reply_fn=infer_question_id_from_reply,
        consultation_topic_from_context_fn=consultation_topic_from_context,
        has_male_health_signal_fn=has_male_health_signal,
        has_male_vitality_goal_fn=has_male_vitality_goal,
        extract_blood_pressure_fn=extract_blood_pressure,
    )

def enrich_consultation_state(profile, updates, raw_text, intent):
    deps = consultation_helpers.ConsultationStateDeps(
        is_consultation_request=is_consultation_request,
        has_male_health_signal=has_male_health_signal,
        has_general_health_signal=has_general_health_signal,
        is_consultation_context_continuation=is_consultation_context_continuation,
        consultation_topic_from_context=consultation_topic_from_context,
        has_male_vitality_goal=has_male_vitality_goal,
    )
    return consultation_helpers.enrich_consultation_state(
        normalize_profile(profile),
        updates,
        raw_text,
        intent,
        deps,
    )


def deterministic_intent(msg, history=None, profile=None):
    lower = html.unescape(str(msg or '')).lower().strip()
    history = history or []
    profile = normalize_profile(profile)

    if not lower:
        return 'general', 100
    if is_test_probe(lower):
        return 'conversation', 99
    if is_testimonial_request(lower):
        return 'product_info', 98
    if assistant_asked_name(history) and is_likely_name_answer(msg):
        return 'name_capture', 100
    if is_identity_question(lower):
        return 'identity', 100
    if is_name_question(lower):
        return 'memory_lookup', 100
    if is_open_question_request(lower):
        return 'conversation', 99
    if is_out_of_scope_question(lower):
        return 'out_of_scope', 99
    if any(x in lower for x in ['batal', 'cancel', 'gak jadi', 'ga jadi', 'tidak jadi']):
        return 'cancel', 96
    if is_operational_complaint(lower):
        return 'complaint', 97
    if any(x in lower for x in ['admin', 'cs manusia', 'orangnya', 'customer service']):
        return 'escalation', 94
    if re.search(r"(^|[^a-z0-9_])(nomor +resi|no[.]? *resi|resi|tracking|status +pesanan|pesanan +saya|order +saya|cek +pesanan)([^a-z0-9_]|$)", lower):
        return 'order_status', 94
    if is_product_info_acceptance(lower, history):
        return 'product_info', 92
    if is_explicit_order_request(lower) or is_offer_acceptance(lower, history):
        return 'order', 95
    if is_price_question(lower):
        return 'product_info', 95
    if is_product_question(lower):
        return 'product_info', 94
    if is_consultation_request(lower) or has_male_health_signal(lower) or has_general_health_signal(lower):
        return 'male_health', 96
    if consultation_replies.male_vitality_red_flag_labels(msg, profile) and has_male_health_consultation_context(history, profile):
        return 'male_health', 96
    if consultation_replies.male_vitality_detail_from_ambiguous_answer(msg, profile, history):
        return 'male_health', 94
    if consultation_history_signal(history, profile) and FOLLOWUP_DURATION_TIMING_RE.search(lower):
        return 'male_health', 94
    if has_male_health_consultation_context(history, profile) and (is_short_acknowledgement(lower) or is_followup_reaction(lower)):
        return 'conversation', 90
    if is_product_question(lower):
        return 'product_info', 90
    if is_clear_closing(lower):
        return 'closing', 92
    if is_greeting_message(lower):
        return 'greeting', 90
    if has_male_health_consultation_context(history, profile) and is_consultation_context_continuation(lower, profile, history):
        return 'male_health', 84
    if is_short_acknowledgement(lower) or is_followup_reaction(lower):
        return 'conversation', 88
    return 'conversation', 70

def should_write_summary(intent, profile_updates):
    if profile_updates:
        return True
    return intent in {'male_health', 'order', 'order_status', 'complaint', 'escalation'}

def infer_yes_no(lower, positive_terms):
    return memory_service.infer_yes_no(lower, positive_terms)

def get_memory_summary(profile):
    return memory_service.get_memory_summary(profile, normalize_profile)

def fallback_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent):
    return memory_service.fallback_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent)

def update_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent, agent, cfg):
    return memory_service.update_memory_summary(existing_summary, user_msg, assistant_reply, profile_updates, intent, agent, cfg)

def chat_response(result):
    """Serialize a transport-neutral ChatResult to the existing API contract."""
    if not isinstance(result, ChatResult):
        raise TypeError('chat_response expects ChatResult')
    meta = {
        'intent': result.intent,
        'agent': result.agent,
        'profile_updates': result.profile_updates,
        'needs_handoff': result.needs_handoff,
    }
    if result.summary is not None:
        meta['summary'] = result.summary
    meta.update(result.extra_meta)
    return jsonify({
        'choices': [{'message': {'role': 'assistant', 'content': result.reply}}],
        '_meta': meta,
    })

def require_internal_auth(f):
    """Require X-Internal-Key, with optional local-only bypass for development."""
    @wraps(f)
    def wrapper(*args, **kwargs):
        key = request.headers.get('X-Internal-Key', '')
        allow_ip_bypass = os.getenv('ALLOW_INTERNAL_AUTH_IP_BYPASS', '').lower() in {'1', 'true', 'yes'}
        trusted_dev_ip = request.remote_addr in {'127.0.0.1', '::1'}
        if INTERNAL_API_KEY and key == INTERNAL_API_KEY:
            return f(*args, **kwargs)
        if allow_ip_bypass and trusted_dev_ip:
            return f(*args, **kwargs)
        return jsonify({'error': 'Unauthorized'}), 401
    return wrapper

# ------------------------------------------------------------------
# 4. TELEGRAM NOTIFICATION
# ------------------------------------------------------------------
def get_product_info():
    return catalog_service.get_product_info(
        PRODUCTS_API,
        FAQS_API,
        internal_api_key=INTERNAL_API_KEY,
        logger=logger,
    )


def conversation_product_context(raw_text, history=None, profile=None):
    profile = profile if isinstance(profile, dict) else {}
    context_text = ' '.join([
        str(raw_text or ''),
        str(profile.get('active_flow') or ''),
        str(profile.get('summary') or ''),
        ' '.join(str(item.get('content') or '') for item in (history or [])[-4:] if isinstance(item, dict)),
    ]).lower()
    if re.search(r'\b(sukumba|produk|manfaat|khasiat|harga|promo|paket|komposisi|bpom|halal|aturan\s+minum|cara\s+(minum|konsumsi)|order|pesan|beli)\b', context_text):
        return get_product_info()[:1200]
    return (
        'Produk utama: Sukumba. Syifa adalah CS Sukumba. '
        'Jika customer belum jelas ingin apa, arahkan dengan satu pertanyaan: mau tanya info produk atau konsultasi keluhan dulu.'
    )


def _faq_direct_query(raw_text):
    lower = html.unescape(str(raw_text or '')).lower()
    return bool(re.search(
        r'\b(efek\s+samping(nya)?|aman|bpom|halal|komposisi|kandungan|aturan\s+minum|cara\s+(minum|konsumsi)|dosis|manfaat(nya)?|khasiat(nya)?|fungsi(nya)?|kegunaan(nya)?)\b',
        lower
    ))


def _faq_token(value):
    token = re.sub(r'[^a-z0-9]+', '', html.unescape(str(value or '')).lower())
    for suffix in ('nya', 'kah', 'lah'):
        if len(token) > len(suffix) + 3 and token.endswith(suffix):
            token = token[:-len(suffix)]
    return token


def _faq_tokens(value):
    return [_faq_token(part) for part in re.findall(r'[a-z0-9]+', html.unescape(str(value or '').lower())) if _faq_token(part)]


def _faq_blocks_from_text(source):
    blocks = []
    for match in re.finditer(r'-\s*Q:\s*(.*?)\n\s*A:\s*(.*?)(?=\n-\s*Q:|\Z)', str(source or ''), re.IGNORECASE | re.DOTALL):
        question = re.sub(r'\s+', ' ', match.group(1)).strip()
        answer = match.group(2).strip()
        if question and answer:
            blocks.append({'question': question, 'answer': answer})
    return blocks


def _faq_score(raw_text, question, answer):
    lower = html.unescape(str(raw_text or '')).lower()
    haystack = f"{question} {answer}".lower()
    raw_tokens = [token for token in _faq_tokens(raw_text) if len(token) > 2]
    question_tokens = set(_faq_tokens(question))
    answer_tokens = set(_faq_tokens(answer))
    score = 0
    for token in raw_tokens:
        if token in question_tokens:
            score += 4
        elif token in answer_tokens:
            score += 1
    phrase_pairs = [
        ('efek samping', 30),
        ('cara minum', 24),
        ('aturan minum', 24),
        ('cara konsumsi', 24),
        ('bpom', 20),
        ('halal', 20),
        ('komposisi', 20),
        ('kandungan', 20),
        ('manfaat', 20),
        ('khasiat', 20),
        ('aman', 12),
    ]
    for phrase, weight in phrase_pairs:
        if phrase in lower and phrase in haystack:
            score += weight
    if re.search(r'efek\s+samping', lower) and re.search(r'efek\s+samping', haystack):
        score += 40
    return score


def shipping_config():
    return {
        'internal_api_key': INTERNAL_API_KEY,
        'shipping_calculate_api': SHIPPING_CALCULATE_API,
        'default_shipping_courier': DEFAULT_SHIPPING_COURIER,
        'default_shipping_service': DEFAULT_SHIPPING_SERVICE,
        'default_shipping_weight': DEFAULT_SHIPPING_WEIGHT,
        'default_product_subtotal': DEFAULT_PRODUCT_SUBTOTAL,
    }

def format_rupiah(value):
    return shipping_service.format_rupiah(value)

def title_location(value):
    return shipping_service.title_location(value)

def shipping_subtotal_from_message(raw_text):
    return shipping_service.shipping_subtotal_from_message(raw_text, DEFAULT_PRODUCT_SUBTOTAL)

def shipping_range_from_cost(cost):
    return shipping_service.shipping_range_from_cost(cost)

def fetch_shipping_quote(location, raw_text=''):
    return shipping_service.fetch_shipping_quote(location, raw_text, shipping_config())

def looks_like_order_form(raw_text):
    return order_form_service.looks_like_order_form(raw_text)

def route_order_stage(context):
    return route_order_flow(
        OrderFlowContext(
            raw_content=context.raw_content,
            profile=context.profile,
            existing_summary=context.existing_summary,
            settings=context.settings,
        ),
        order_flow_deps(),
    )

def _last_question_id_from_context(profile=None, history=None):
    profile = profile if isinstance(profile, dict) else {}
    qid = profile.get('last_question_id') or ''
    if qid and qid != 'none':
        return qid
    last_ai = last_assistant_message(history or [])
    inferred = infer_question_id_from_reply(last_ai)
    return inferred if inferred != 'none' else ''


def _answer_contains_slot(raw_text, qid):
    lower = html.unescape(str(raw_text or '')).lower().strip()
    if not lower:
        return False
    if qid == 'ask_age_duration':
        number_pattern = r'\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas'
        has_age = bool(re.search(r'\b(?:usia|umur)?\s*\d{2}\s*(?:tahun|thn|th)?\b', lower))
        has_duration = bool(re.search(rf'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|\b(?:{number_pattern})\s*(?:hari|minggu|bulan|tahun|thn|th)\b', lower))
        has_vitality_detail = bool(re.search(
            r'\b(yang\s+pertama|pertama|nomor\s*1|no\s*1|yang\s+kedua|kedua|nomor\s*2|no\s*2|yang\s+ketiga|ketiga|yang\s+keempat|keempat|kerasnya|kurang\s+keras|ereksi|cepat|cepet|kurang\s+tahan|gairah|libido|stamina\s+hubungan|dua-duanya|dua\s+duanya|semuanya|semua)\b',
            lower,
        ))
        has_vitality_timing = bool(re.search(r'\b(pagi|bangun\s+tidur|malam|malem|setelah|sesudah|habis|abis|aktivitas|aktifitas|kerja|capek|lelah|stres|stress|begadang|kurang\s+tidur)\b', lower))
        return has_age or has_duration or has_vitality_detail or has_vitality_timing
    if qid == 'ask_complaint':
        return bool(re.search(r'\b(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|capek|lelah|stamina|ereksi|loyo|cepat\s+keluar|keluhan|pusing|mual|demam|meriang|batuk|pilek|flu|maag|magg|lambung|asam\s+lambung|perut|diare|mencret|sembelit|susah\s+bab|gatal|ruam|biduran|alergi|insomnia|susah\s+tidur|sendi|otot|lutut|kaki|betis|paha|pinggang|punggung|bahu|tangan|telapak|bagian)\b', lower))
    if qid == 'ask_risk_factors':
        return bool(re.search(r'\b(diabetes|gula|tensi|darah\s+tinggi|jantung|obat|tidak|tdk|gak|ga|nggak|ngga|normal|aman)\b', lower))
    if qid == 'ask_lifestyle':
        return bool(re.search(r'\b(tidur|begadang|rokok|merokok|stres|stress|jam|tidak|tdk|gak|ga|nggak|ngga)\b', lower))
    if qid == 'ask_pain_detail':
        return bool(re.search(r'\b\d{1,2}\s*(?:hari|minggu|bulan|tahun|thn|th)\b|\b(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|ketarik|tertarik|sendi|otot|bengkak|kesemutan|kebas|baal|menusuk|tajam|pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun|malam|malem|sore|menjelang\s+tidur|setelah|sesudah|habis|abis|aktivitas|aktifitas|jalan|berdiri|duduk|naik\s*turun|tangga|digerak(?:kan)?|bergerak|gerak|sepanjang\s+hari|seharian|terus|hilang\s+timbul|kadang|tidak|tdk|gak|ga|nggak|ngga|aman|normal|lutut|kaki|pinggang|punggung|betis|paha)\b', lower))
    if qid in {'ask_order_form', 'ask_order_name', 'ask_order_phone', 'ask_order_address'}:
        return bool(re.search(r'\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b|\b(jl|jln|jalan|rt|rw|kel|kec|kab|kota|prov|cod|tf|transfer|box)\b', lower))
    return False


def _duration_signal_text(text):
    number_pattern = r'\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\s+belas|tiga\s+belas|empat\s+belas|lima\s+belas'
    unit_pattern = r'harian|hari|mingguan|minggu|bulanan|bulan|tahunan|tahun|thn|th'
    return bool(re.search(rf'\b(?:sehari|seminggu|sepekan|sebulan|setahun)\b|\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih)\s+(?:sekitar\s+)?(?:{number_pattern})\s*(?:{unit_pattern})\b|\b(?:{number_pattern})\s*(?:{unit_pattern})\b', html.unescape(str(text or '')).lower()))

def _pain_specific_signal_text(text):
    lower = html.unescape(str(text or '')).lower()
    return bool(re.search(r'\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas)\b', lower))

def _pain_timing_signal_text(text):
    lower = html.unescape(str(text or '')).lower()
    return bool(re.search(r'\b(pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun|malam|malem|sore|menjelang\s+tidur|setelah|sesudah|habis|abis|aktivitas|aktifitas|jalan|berdiri|duduk|naik\s*turun|tangga|sepanjang\s+hari|seharian|terus(?:-|\s+)terusan)\b', lower))

def _has_duration_context(raw_text, profile=None, history=None):
    if _duration_signal_text(raw_text):
        return True
    profile = profile if isinstance(profile, dict) else {}
    for key in ('duration', 'complaint_duration', 'pain_duration', 'symptom_duration'):
        if _duration_signal_text(profile.get(key, '')):
            return True
    for item in reversed(history or []):
        if not isinstance(item, dict) or item.get('role') != 'user':
            continue
        if _duration_signal_text(item.get('content', '')):
            return True
        break
    return False

def consultation_need_context(raw_text, profile=None, history=None):
    return consultation_replies.consultation_need_context(raw_text, profile, history)

def memory_deps():
    return memory_service.MemoryDeps(
        extract_name_from_text=extract_name_from_text,
        has_male_health_signal=has_male_health_signal,
        has_general_health_signal=has_general_health_signal,
        is_consultation_request=is_consultation_request,
        has_male_vitality_goal=has_male_vitality_goal,
        extract_duration_value=extract_duration_value,
        detect_red_flags=detect_red_flags,
        has_pattern=has_pattern,
        order_patterns=ORDER_PATTERNS,
        normalize_profile=normalize_profile,
    )

def send_telegram(text):
    return notification_service.send_telegram(
        text,
        telegram_api=TELEGRAM_API,
        telegram_chat_id=TELEGRAM_CHAT_ID,
        telegram_bot_token=TELEGRAM_BOT_TOKEN,
        logger=logger,
    )

# ------------------------------------------------------------------
# 5. SETTINGS & PRODUCT INFO
# ------------------------------------------------------------------
def get_settings():
    return settings_service.get_settings(
        ADMIN_API,
        internal_api_key=INTERNAL_API_KEY,
        default_llm_api_url=DEFAULT_LLM_API_URL,
        default_llm_model=DEFAULT_LLM_MODEL,
        llm_api_key=LLM_API_KEY,
        logger=logger,
    )

def order_flow_deps():
    return OrderFlowDeps(
        is_package_choice_request=is_package_choice_request,
        looks_like_order_form=looks_like_order_form,
        package_choice_reply=package_choice_reply,
        order_prefill_for_choice=order_prefill_for_choice,
        is_awaiting_order_confirmation=is_awaiting_order_confirmation,
        is_missing_pending_order_payment=is_missing_pending_order_payment,
        order_payment_answer=order_payment_answer,
        order_payment_updated_reply=order_payment_updated_reply,
        order_confirmation_answer=order_confirmation_answer,
        order_payment_required_reply=order_payment_required_reply,
        order_total_after_confirmation_reply=order_total_after_confirmation_reply,
        order_cancelled_reply=order_cancelled_reply,
        order_revision_request_reply=order_revision_request_reply,
        order_confirmation_prompt=order_confirmation_prompt,
        order_form_update_prompt=order_form_update_prompt,
        is_payment_method_question=is_payment_method_question,
        payment_method_reply=payment_method_reply,
        update_memory_summary=update_memory_summary,
    )


def consultation_flow_deps():
    return ConsultationFlowDeps(
        is_open_question_request=is_open_question_request,
        open_question_reply=open_question_reply,
        merge_transient_profile=merge_transient_profile,
        consultation_topic_from_context=consultation_topic_from_context,
        build_conversation_state=build_conversation_state,
        extract_blood_pressure=extract_blood_pressure,
        format_blood_pressure_reply=format_blood_pressure_reply,
        general_health_followup_reply=general_health_followup_reply,
        is_short_contextual_reply=is_short_contextual_reply,
        is_consultation_request=is_consultation_request,
        has_male_health_signal=has_male_health_signal,
        has_general_health_signal=has_general_health_signal,
        general_health_reply=general_health_reply,
        male_vitality_context=male_vitality_context,
        has_risk_factor_answer=has_risk_factor_answer,
        has_lifestyle_answer=has_lifestyle_answer,
        is_short_acknowledgement=is_short_acknowledgement,
        has_male_health_consultation_context=has_male_health_consultation_context,
        male_consult_next_step=male_consult_next_step,
    )

LLM_PROVIDER_DEFAULTS = {
    'groq': {
        'api_url': 'https://api.groq.com/openai/v1/chat/completions',
        'model': 'llama-3.1-8b-instant',
    },
    'gemini': {
        'api_url': 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        'model': 'gemini-3.5-flash',
    },
    'openrouter': {
        'api_url': 'https://openrouter.ai/api/v1/chat/completions',
        'model': 'qwen/qwen3-32b:free',
    },
}


def call_llm(messages, cfg, max_tokens=None):
    llm_cfg = dict(cfg or {})
    provider = str(llm_cfg.get('llm_provider') or '').lower()
    defaults = LLM_PROVIDER_DEFAULTS.get(provider, {})
    if provider == 'groq':
        llm_cfg['llm_api_key'] = GROQ_API_KEY or llm_cfg.get('groq_api_key') or llm_cfg.get('llm_api_key')
    else:
        llm_cfg['llm_api_key'] = llm_cfg.get('llm_api_key') or llm_cfg.get('groq_api_key') or LLM_API_KEY
    llm_cfg['ai_model'] = llm_cfg.get('ai_model') or defaults.get('model') or DEFAULT_LLM_MODEL
    return call_chat_completion(
        messages,
        llm_cfg,
        defaults.get('api_url') or DEFAULT_LLM_API_URL,
        logger=logger,
        preview_fn=log_preview,
        max_tokens=max_tokens,
    )


def call_groq(messages, cfg, max_tokens=None):
    # Historical name kept so older tests/imports still patch the same hook.
    return call_llm(messages, cfg, max_tokens=max_tokens)

# ------------------------------------------------------------------
# 7. AGENT FUNCTIONS
# ------------------------------------------------------------------
def intent_agent(msg, history, cfg):
    return agent_service.intent_agent(msg, history, cfg, deterministic_intent)

def greeting_agent(msg, cfg, profile=None, history=None):
    return conversation_helpers.greeting_contextual_reply(msg, profile=profile, history=history, default_renderer=template_greeting_syifa)

def closing_agent(msg, cfg, profile=None, history=None):
    return conversation_helpers.closing_thank_you_reply(msg, profile=profile, history=history)

def cancel_agent(msg, cfg):
    return agent_service.cancel_agent(msg, cfg)

def male_health_agent_deps():
    return MaleHealthAgentDeps(
        normalize_profile=normalize_profile,
        deterministic_consult_reply=deterministic_male_consult_reply,
        extract_blood_pressure=extract_blood_pressure,
        deterministic_safe_reply=deterministic_safe_reply,
        is_consultation_request=is_consultation_request,
        has_male_health_signal=has_male_health_signal,
        has_consultation_context=has_male_health_consultation_context,
        is_short_acknowledgement=is_short_acknowledgement,
        get_product_info=get_product_info,
        profile_to_prompt=profile_to_prompt,
        active_context_prompt=active_consultation_context_prompt,
        detect_red_flags=detect_red_flags,
        call_llm=call_groq,
        tone_guide=CS_TONE_GUIDE,
        contextual_reply_guide=CONTEXTUAL_REPLY_GUIDE,
    )

def male_health_consultant_agent(msg, history, cfg, profile=None, knowledge_context=''):
    return male_health_reply(
        msg, history, cfg, profile, knowledge_context, male_health_agent_deps()
    )

def product_agent(msg, history, cfg):
    return agent_service.product_agent(
        msg,
        history,
        cfg,
        deterministic_product_reply_fn=deterministic_product_reply,
        get_product_info_fn=get_product_info,
        clean_panel_prompt_fn=clean_panel_prompt,
        call_llm_fn=call_groq,
        logger=logger,
        persona_contract=SUKUMBA_PERSONA_CONTRACT,
        contextual_reply_guide=CONTEXTUAL_REPLY_GUIDE,
    )

def order_agent(msg, history, cfg, profile=None):
    return agent_service.order_agent(
        msg, history, cfg, profile, deterministic_order_reply_fn=deterministic_order_reply
    )

def escalation_agent(msg, history, cfg):
    return agent_service.escalation_agent(
        msg,
        history,
        cfg,
        clean_panel_prompt_fn=clean_panel_prompt,
        call_llm_fn=call_groq,
        tone_guide=CS_TONE_GUIDE,
        contextual_reply_guide=CONTEXTUAL_REPLY_GUIDE,
    )

def conversation_agent(msg, history, cfg, profile=None, knowledge_context=''):
    lower_msg = html.unescape(str(msg or '')).lower().strip()
    if is_out_of_scope_question(msg):
        return out_of_scope_reply()
    if re.search(r'\b(mau|ingin|pengen|hendak)\s+(kasih|memberi|beri|ngasih|kirim)\s+(review|ulasan|testimoni|testimony)\b', lower_msg):
        return (
            "Boleh Kak, terima kasih banyak. Kakak bisa tuliskan review atau pengalaman setelah konsumsi Sukumba di sini ya. "
            "Nanti CS Syifa bantu teruskan ke tim."
        )

    profile_context = profile_to_prompt(profile)
    last_ai = last_assistant_message(history)
    product_info = conversation_product_context(msg, history, profile)
    existing_summary = profile.get('summary', '') if isinstance(profile, dict) else ''
    summary_note = f"\nRingkasan Percakapan Sebelumnya:\n{existing_summary}\n" if existing_summary else ""

    system = f"""{SUKUMBA_PERSONA_CONTRACT}
{CONTEXTUAL_REPLY_GUIDE}
Tugasmu menanggapi pesan lanjutan atau pesan ambigu dalam chat WhatsApp.

Aturan Penting (Strict):
- JANGAN SEMBARANG menjawab atau berhalusinasi. Pastikan jawaban sangat relevan dengan riwayat percakapan.
- Jika user menanyakan hal di luar topik kesehatan pria atau produk (contoh: politik, coding, candaan random, puisi), tolak dengan halus, beri tahu bahwa dirinya CS Kesehatan, lalu arahkan kembali ke produk.
- Jangan greeting ulang kecuali customer benar-benar baru mulai salam.
- Kalau customer bereaksi seperti "oiya?", "serius?", "masa sih?", tanggapi konteks jawaban CS sebelumnya.
- Kalau tidak jelas, tanya 1 pertanyaan ringan untuk mengarahkan: info produk atau konsultasi.
- Jangan pitching produk kalau customer belum bertanya produk atau belum konsultasi.
- Jangan menebak keluhan seperti stamina drop, ereksi, atau cepat keluar kalau customer belum menyebutnya.
- Jangan menyebut internal agent, routing, atau memory.

Data Produk & Harga Resmi:
{product_info}

Konteks customer:
{profile_context}
{summary_note}

Balasan CS sebelumnya:
{last_ai[:500]}

Konteks tambahan jika relevan:
{knowledge_context[:800]}"""
    messages = [{'role':'system','content':system}]
    for h in history[-8:]:
        if h.get('role') in ['user','assistant']:
            messages.append({'role':h['role'],'content':h['content']})
    messages.append({'role':'user','content':msg})
    try:
        reply = call_groq(messages, cfg, max_tokens=260)
        if reply_safety.looks_malformed_llm_reply(reply):
            logger.warning(f"Conversation Agent malformed LLM reply fallback: {log_preview(reply, 120)}")
            return deterministic_safe_reply(msg, 'conversation', profile, history)
        return reply
    except Exception as e:
        logger.warning(f"Conversation Agent deterministic fallback: {e}")
        return deterministic_safe_reply(msg, 'conversation', profile, history)

def orchestrator_deps():
    return OrchestratorDeps(
        is_open_question_request=is_open_question_request,
        open_question_reply=open_question_reply,
        is_operational_complaint=is_operational_complaint,
        operational_complaint_reply=operational_complaint_reply,
        syifa_template_router=syifa_template_router,
        faq_direct_reply=faq_direct_reply,
        state_engine_precheck=state_engine_precheck,
        deterministic_intent=deterministic_intent,
        is_test_probe=is_test_probe,
        deterministic_safe_reply=deterministic_safe_reply,
        is_short_acknowledgement=is_short_acknowledgement,
        is_followup_reaction=is_followup_reaction,
        has_consultation_context=has_male_health_consultation_context,
        is_explicit_order_request=is_explicit_order_request,
        is_offer_acceptance=is_offer_acceptance,
        clean_person_name=clean_person_name,
        normalize_profile=normalize_profile,
        greeting_agent=greeting_agent,
        closing_agent=closing_agent,
        cancel_agent=cancel_agent,
        male_health_agent=male_health_consultant_agent,
        order_agent=order_agent,
        escalation_agent=escalation_agent,
        product_agent=product_agent,
        last_assistant_message=last_assistant_message,
        conversation_agent=conversation_agent,
        logger=logger,
    )

def orchestrator(msg, history, cfg, profile=None, knowledge_context=''):
    return route_orchestrator(
        msg, history, cfg, profile, knowledge_context, orchestrator_deps()
    )

def chat_pipeline_deps():
    return ChatPipelineDeps(
        extract_memory_updates=extract_memory_updates,
        extract_state_slot_updates=extract_state_slot_updates,
        enrich_consultation_state=enrich_consultation_state,
        get_memory_summary=get_memory_summary,
        is_test_probe=is_test_probe,
        is_greeting_message=is_greeting_message,
        deterministic_safe_reply=deterministic_safe_reply,
        is_conversation_wrap_up=is_conversation_wrap_up,
        conversation_wrap_up_reply=conversation_wrap_up_reply,
        is_clear_closing=is_clear_closing,
        decision_delay_objection_reply=decision_delay_objection_reply,
        customer_objection_reply=customer_objection_reply,
        contextual_price_reply=contextual_price_reply,
        product_context_updates=product_context_updates,
        update_memory_summary=update_memory_summary,
        is_high_priority_product_request=is_high_priority_product_request,
        syifa_template_router=syifa_template_router,
        deterministic_product_reply=deterministic_product_reply,
        route_order=route_order_stage,
        operational_complaint_followup_reply=operational_complaint_followup_reply,
        shipping_location_reply=shipping_location_reply,
        is_identity_plus_consultation=is_identity_plus_consultation,
        should_write_summary=should_write_summary,
        is_identity_question=is_identity_question,
        is_name_question=is_name_question,
        state_updates_for_reply=state_updates_for_reply,
        orchestrator=orchestrator,
        guard_reply=guard_reply,
        avoid_unsupported_duration_reply=avoid_unsupported_duration_reply,
        anti_repeat_question_reply=anti_repeat_question_reply,
        log_reply=log_chat_reply,
    )


def service_route_deps():
    return ServiceRouteDeps(
        require_internal_auth=require_internal_auth,
        sanitize_input=sanitize_input,
        get_settings=get_settings,
        intent_agent=intent_agent,
        call_llm=call_groq,
        send_telegram=send_telegram,
        logger=logger,
        service_version=SERVICE_VERSION,
        active_file='ai_service_v2.py',
    )


def chat_route_deps():
    return ChatRouteDeps(
        require_internal_auth=require_internal_auth,
        sanitize_input=sanitize_input,
        normalize_profile=normalize_profile,
        get_settings=get_settings,
        pipeline_deps_factory=chat_pipeline_deps,
        chat_response=chat_response,
        deterministic_intent=deterministic_intent,
        deterministic_male_consult_reply=deterministic_male_consult_reply,
        deterministic_safe_reply=deterministic_safe_reply,
        log_preview=log_preview,
        logger=logger,
    )


def build_service_container():
    return ServiceContainer(
        chat_routes=chat_route_deps(),
        service_routes=service_route_deps(),
    )


def create_app(config_overrides=None, container=None):
    return create_application(
        container or build_service_container(),
        config_overrides=config_overrides,
    )

app = create_app()

