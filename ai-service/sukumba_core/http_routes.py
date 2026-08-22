"""Flask Blueprint for non-chat AI service endpoints."""

import html
import json
import re
from dataclasses import dataclass
from typing import Any, Callable

from flask import Blueprint, jsonify, request


SINGLE_CLOSING_PROMPT = """Kamu adalah parser closingan WA untuk sistem e-commerce Indonesia.
Parse teks closingan dan return JSON object (bukan array).

Fields yang harus diextract:
- nama: nama penerima
- alamat: alamat lengkap (gabung jalan+RT+RW+desa+kecamatan+kab/kota+provinsi jadi 1 string)
- telepon: nomor HP format Indonesia sebagai STRING (mulai 0, contoh: "081234567890", BUKAN integer)
- kode_pos: kode pos jika ada, kosong jika tidak
- kelurahan: nama kelurahan/desa saja
- produk: nama produk
- qty: jumlah (angka saja, default "1")
- pembayaran: "COD" atau "TRF"
- total: total harga (angka saja tanpa Rp/titik/koma)
- courier: kurir jika disebutkan (kosong jika tidak)
- gudang: gudang/kota pengirim jika ada (kosong jika tidak)
- instruksi: instruksi pengiriman jika ada (kosong jika tidak)

Return HANYA JSON object, tidak ada teks lain."""


BULK_CLOSING_PROMPT = """Kamu parser closingan WA untuk e-commerce Indonesia.
Dari teks yang diberikan, identifikasi dan parse SEMUA closingan yang ada.
Satu closingan bisa multi-paragraf — jangan pecah berdasarkan baris kosong.
Kenali batas closingan dari pola konten (nama baru, nomor baru, dll).

Return JSON array. Setiap closingan = 1 object dengan fields:
- nama: nama penerima
- alamat: alamat lengkap (gabung jalan+RT+RW+desa+kecamatan+kab/kota+provinsi)
- telepon: nomor HP STRING format Indonesia (mulai 0)
- kode_pos: kode pos jika ada
- kelurahan: kelurahan/desa saja
- produk: nama produk
- qty: jumlah (angka, default "1")
- pembayaran: "COD" atau "TRF"
- total: total harga (angka saja, tanpa Rp/titik/koma)
- courier: kurir jika ada
- gudang: gudang/kota pengirim jika ada
- instruksi: instruksi pengiriman jika ada

Jika hanya 1 closingan, return array dengan 1 element.
Return HANYA JSON array, tidak ada teks lain."""


@dataclass(frozen=True)
class ServiceRouteDeps:
    require_internal_auth: Callable
    sanitize_input: Callable
    get_settings: Callable
    intent_agent: Callable
    call_llm: Callable
    send_telegram: Callable
    logger: Any
    service_version: str
    active_file: str = 'ai_service_v2.py'


def _normalize_phone(value):
    phone = str(value or '').replace('+62', '0').replace(' ', '').replace('-', '')
    if phone.startswith('62') and len(phone) > 10:
        phone = '0' + phone[2:]
    if phone and not phone.startswith('0'):
        phone = '0' + phone
    return phone


def normalize_closing(parsed):
    """Normalize one LLM closing payload to the legacy API shape."""

    parsed = parsed if isinstance(parsed, dict) else {}
    cod = str(parsed.get('pembayaran', '')).upper() == 'COD'
    total = str(parsed.get('total', '') or '')
    return {
        'nama': html.unescape(str(parsed.get('nama', ''))),
        'alamat': html.unescape(str(parsed.get('alamat', ''))),
        'telepon': _normalize_phone(parsed.get('telepon')),
        'kode_pos': str(parsed.get('kode_pos', '') or ''),
        'berat': '1',
        'harga_non_cod': '' if cod else total,
        'nilai_cod': total if cod else '',
        'produk': html.unescape(str(parsed.get('produk', ''))),
        'kelurahan': html.unescape(str(parsed.get('kelurahan', ''))),
        'qty': str(parsed.get('qty', '1') or '1'),
        'instruksi': html.unescape(str(parsed.get('instruksi', ''))),
        'courier': str(parsed.get('courier', '')),
        'gudang': str(parsed.get('gudang', '')),
    }


def _clean_llm_json(raw):
    return str(raw or '').strip().replace('```json', '').replace('```', '').strip()


def create_service_blueprint(deps):
    """Create routes with dependencies supplied by the application bootstrap."""

    if deps is None:
        raise ValueError('ServiceRouteDeps is required')

    bp = Blueprint('ai_service_routes', __name__)

    @bp.route('/detect-intent', methods=['POST'])
    @deps.require_internal_auth
    def detect_intent():
        try:
            data = request.get_json(silent=True) or {}
            msg = deps.sanitize_input(data.get('message', ''))
            history = data.get('history', [])
            result = deps.intent_agent(msg, history, deps.get_settings())
            deps.logger.info(f"detect-intent: {result}")
            return jsonify(result)
        except Exception:
            deps.logger.exception("detect-intent error")
            return jsonify({'intent': 'general', 'confidence': 0})

    @bp.route('/parse-closing', methods=['POST'])
    @deps.require_internal_auth
    def parse_closing():
        raw = ''
        try:
            data = request.get_json(silent=True) or {}
            raw_text = deps.sanitize_input(data.get('text', ''))
            if not raw_text or len(raw_text) < 5:
                return jsonify({'success': False, 'error': 'Teks terlalu pendek'}), 400

            cfg = deps.get_settings()
            if not cfg.get('llm_api_key'):
                return jsonify({'success': False, 'error': 'LLM API key tidak tersedia'}), 503

            raw = deps.call_llm(
                [
                    {'role': 'system', 'content': SINGLE_CLOSING_PROMPT},
                    {'role': 'user', 'content': raw_text},
                ],
                cfg,
                max_tokens=1200,
            )
            raw = _clean_llm_json(raw)
            json_start = raw.find('{')
            json_end = raw.rfind('}') + 1
            if json_start >= 0 and json_end > json_start:
                raw = raw[json_start:json_end]
            return jsonify({'success': True, 'data': normalize_closing(json.loads(raw))})
        except json.JSONDecodeError as exc:
            deps.logger.error(f"parse-closing JSON error: {exc} | Raw: {raw[:200]}")
            return jsonify({
                'success': False,
                'error': f'AI mengembalikan format yang tidak valid: {exc}',
            }), 500
        except Exception as exc:
            deps.logger.exception("parse-closing error")
            return jsonify({'success': False, 'error': str(exc)}), 500

    @bp.route('/notify-order', methods=['POST'])
    @deps.require_internal_auth
    def notify_order():
        try:
            data = request.get_json(silent=True) or {}
            message = (
                f"🛒 <b>ORDER BARU #{data.get('order_id', '-')}</b>\n\n"
                f"👤 Nama: {data.get('user_name', '-')}\n"
                f"📱 WA: {data.get('user_wa', '-')}\n"
                f"📞 HP: {data.get('phone', '-')}\n"
                f"📍 Alamat: {data.get('address', '-')}\n"
                f"📦 Produk: {data.get('product', '-')}\n"
                f"🔢 Jumlah: {data.get('quantity', '-')}\n"
                f"💰 Total: {data.get('total', '-')}\n"
                f"📝 Catatan: {data.get('notes', '-') or '-'}\n\n"
                "⏳ Menunggu approval untuk dikirim ke Mengantar."
            )
            deps.send_telegram(message)
            return jsonify({'success': True})
        except Exception as exc:
            deps.logger.exception("notify-order error")
            return jsonify({'success': False, 'error': str(exc)}), 500

    @bp.route('/parse-bulk', methods=['POST'])
    @deps.require_internal_auth
    def parse_bulk():
        try:
            data = request.get_json(silent=True) or {}
            raw_text = str(data.get('text', '') or '')
            if not raw_text or len(raw_text) < 5:
                return jsonify({'success': False, 'error': 'Teks kosong'}), 400

            cfg = deps.get_settings()
            if not cfg.get('llm_api_key'):
                return jsonify({'success': False, 'error': 'LLM API key tidak tersedia'}), 503

            raw = deps.call_llm(
                [
                    {'role': 'system', 'content': BULK_CLOSING_PROMPT},
                    {'role': 'user', 'content': raw_text[:4000]},
                ],
                cfg,
                max_tokens=3000,
            )
            raw = _clean_llm_json(raw)
            match = re.search(r'\[[\s\S]*\]', raw)
            if not match:
                return jsonify({'success': False, 'error': 'AI tidak return JSON valid'}), 500

            results = [normalize_closing(item) for item in json.loads(match.group())]
            return jsonify({'success': True, 'results': results, 'count': len(results)})
        except json.JSONDecodeError as exc:
            deps.logger.error(f"parse-bulk JSON error: {exc}")
            return jsonify({'success': False, 'error': f'Format tidak valid: {exc}'}), 500
        except Exception as exc:
            deps.logger.exception("parse-bulk error")
            return jsonify({'success': False, 'error': str(exc)}), 500

    @bp.route('/health', methods=['GET'])
    def health():
        cfg = deps.get_settings()
        return jsonify({
            'status': 'ok',
            'version': deps.service_version,
            'consultation_opening': deps.service_version,
            'llm_provider': cfg.get('llm_provider'),
            'llm_api_url': cfg.get('llm_api_url'),
            'ai_model': cfg.get('ai_model'),
            'active_file': deps.active_file,
        })

    return bp
