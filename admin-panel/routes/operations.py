"""Operational routes for orders, customer memory, analytics, and chat logs."""

import base64
import csv
import io
import os
import requests
from datetime import datetime, timedelta, timezone
import json
import re
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import Blueprint, current_app, jsonify, request, send_file
from werkzeug.utils import secure_filename

from admin_core.auth import login_required, require_internal_auth
from admin_core.db import get_db
from admin_core.helpers import merge_profile, normalize_wa_number, wa_number_variants


operations_bp = Blueprint('operations', __name__)


def _log_event(event, **fields):
    payload = {'service': 'admin-panel', 'event': event, **fields}
    current_app.logger.info(json.dumps(payload, ensure_ascii=False, default=str))

PAYMENT_PROOF_MIME_EXT = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
}

ORDER_STATUSES = {'new', 'process', 'done', 'cancelled'}
PAYMENT_STATUSES = {'unpaid', 'waiting_verification', 'paid', 'rejected'}
PAYMENT_METHODS = {'cod', 'transfer', 'unknown'}
FULFILLMENT_STATUSES = {'pending', 'packed', 'shipped', 'delivered', 'cancelled', 'complaint'}

FULFILLMENT_LABELS = {
    'pending': 'menunggu diproses',
    'packed': 'sedang dikemas',
    'shipped': 'sudah dikirim',
    'delivered': 'sudah diterima',
    'cancelled': 'dibatalkan',
    'complaint': 'dalam penanganan komplain',
}

PAYMENT_LABELS = {
    'unpaid': 'belum terverifikasi',
    'waiting_verification': 'menunggu verifikasi',
    'paid': 'sudah terverifikasi',
    'rejected': 'bukti pembayaran perlu dikirim ulang',
}


def _product_code(data):
    explicit = re.sub(r'[^A-Za-z0-9]', '', str(data.get('product_code') or '')).upper()
    if explicit:
        return explicit[:6]

    product = str(data.get('product') or '').upper()
    if 'SUKUMBA' in product:
        return 'SB'

    words = re.findall(r'[A-Z0-9]+', product)
    if len(words) >= 2:
        return ''.join(word[0] for word in words[:2])[:6]
    if words:
        return words[0][:2]
    return 'XX'


def _next_public_order_id(cursor, order_dt, product_code):
    prefix = f"OID{order_dt.strftime('%y%m%d')}{product_code}"
    row = cursor.execute(
        '''SELECT MAX(CAST(SUBSTR(public_order_id, ?) AS INTEGER)) AS last_seq
           FROM orders
           WHERE public_order_id LIKE ?''',
        (len(prefix) + 1, f'{prefix}%'),
    ).fetchone()
    next_seq = int(row['last_seq'] or 0) + 1
    return f'{prefix}{next_seq:03d}'


def _order_datetime():
    tz_name = os.getenv('ORDER_ID_TIMEZONE') or os.getenv('TZ') or 'Asia/Jakarta'
    try:
        return datetime.now(ZoneInfo(tz_name))
    except ZoneInfoNotFoundError:
        return datetime.now(timezone(timedelta(hours=7)))


def _existing_order_datetime(row, fallback_dt):
    raw_timestamp = str(row['timestamp'] or '').strip() if 'timestamp' in row.keys() else ''
    if raw_timestamp:
        try:
            return datetime.fromisoformat(raw_timestamp[:19])
        except ValueError:
            pass
    return fallback_dt


def _ensure_public_order_id(cursor, row, fallback_dt):
    if row['public_order_id']:
        return row['public_order_id']
    product_code = row['product_code'] or _product_code({'product': row['product'] or ''})
    public_order_id = _next_public_order_id(
        cursor,
        _existing_order_datetime(row, fallback_dt),
        product_code,
    )
    cursor.execute(
        'UPDATE orders SET public_order_id=?, product_code=? WHERE id=?',
        (public_order_id, product_code, row['id']),
    )
    return public_order_id


def _wa_gateway_urls():
    primary = os.getenv('WA_GATEWAY_URL', 'http://127.0.0.1:8001').rstrip('/')
    urls = [primary]
    fallback = 'http://127.0.0.1:8001'
    if primary != fallback:
        urls.append(fallback)
    return urls


def _send_wa_message(user_number, message):
    headers = {}
    internal_key = os.getenv('INTERNAL_API_KEY', '').strip()
    if internal_key:
        headers['X-Internal-Key'] = internal_key
    raw_number = str(user_number or '').strip()
    normalized = normalize_wa_number(raw_number)
    recipient = normalized
    if raw_number and '@' in raw_number:
        recipient = raw_number
    elif normalized and not (normalized.startswith('62') or normalized.startswith('0') or normalized.startswith('8')):
        recipient = f'{normalized}@lid'
    last_error = None
    for base_url in _wa_gateway_urls():
        try:
            res = requests.post(
                f'{base_url}/send-message',
                json={'to': recipient, 'message': message},
                headers=headers,
                timeout=6,
            )
            if res.ok:
                return True, ''
            last_error = f'HTTP {res.status_code}: {res.text[:200]}'
        except Exception as exc:
            last_error = str(exc)
    return False, last_error or 'WA gateway tidak tersedia'


@operations_bp.route('/api/wa/send-message', methods=['POST'])
@login_required
def send_manual_wa_message():
    data = request.json or {}
    raw_number = str(data.get("to") or data.get("user_number") or "").strip()
    message = str(data.get("message") or "").strip()
    normalized = normalize_wa_number(raw_number)
    if not normalized and "@" not in raw_number:
        return jsonify({"success": False, "error": "Nomor tujuan tidak valid"}), 400
    if not message:
        return jsonify({"success": False, "error": "Pesan wajib diisi"}), 400

    sent, error = _send_wa_message(raw_number or normalized, message)
    if not sent:
        return jsonify({"success": False, "error": error}), 502

    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    history_number = normalized or raw_number
    with get_db() as conn:
        c = conn.cursor()
        c.execute(
            "INSERT INTO conversation_history (user_number, role, content, timestamp) VALUES (?, ?, ?, ?)",
            (history_number, "assistant", message, now),
        )
        _lead_upsert(c, history_number, ai_response=message, timestamp=now, source="WhatsApp", actor="CS")
    return jsonify({"success": True, "user_number": history_number})


def _payment_status_message(status):
    if status == 'valid':
        return (
            'Pembayaran Kakak sudah tervalidasi ya 🙏🏻\n\n'
            'Pesanan akan segera CS Syifa proses untuk pengiriman.\n'
            'Mohon pastikan nomor HP aktif. Resi akan CS Syifa infokan setelah paket diproses.'
        )
    if status == 'invalid':
        return (
            'Kak, bukti transfernya belum bisa kami validasi ya.\n\n'
            'Boleh kirim ulang bukti transfer yang lebih jelas, atau pastikan nominal dan rekening tujuannya sudah sesuai 🙏🏻'
        )
    return ''


def _clean_order_field(value, max_length=200):
    return str(value or '').strip()[:max_length]


def _clean_json_field(value, max_length=4000):
    if isinstance(value, (dict, list)):
        raw = json.dumps(value, ensure_ascii=False)
    else:
        raw = str(value or '').strip()
    return raw[:max_length]


def _valid_status(value, allowed, fallback):
    value = str(value or '').strip()
    return value if value in allowed else fallback


def _normalize_payment_method(value, fallback=''):
    lower = str(value or '').strip().lower()
    if lower in {'cod', 'cash_on_delivery'} or re.search(r'\b(cod|bayar\s+di\s+tempat|cash\s+on\s+delivery)\b', lower):
        return 'cod'
    if lower in {'tf', 'trf', 'transfer', 'bank_transfer'} or re.search(r'\b(tf|trf|transfer|bank|bca|bri|mandiri|bni)\b', lower):
        return 'transfer'
    if lower in PAYMENT_METHODS:
        return lower
    return fallback


def _infer_payment_method(data, fallback=''):
    direct = _normalize_payment_method(data.get('payment_method') or data.get('payment'), '')
    if direct:
        return direct
    joined = ' '.join(str(data.get(key) or '') for key in ('notes', 'source'))
    return _normalize_payment_method(joined, fallback)


def _order_payment_method(row):
    try:
        current = row['payment_method'] or ''
    except (KeyError, IndexError):
        current = ''
    if current:
        return _normalize_payment_method(current, current)
    try:
        data = {'notes': row['notes'] or '', 'source': row['source'] or ''}
    except (KeyError, IndexError):
        data = {}
    return _infer_payment_method(data, '')


def _payment_method_label(method):
    return {'cod': 'COD', 'transfer': 'Transfer', 'unknown': 'Belum jelas'}.get(method or '', 'Belum jelas')


def _payment_proof_filter_parts(status='', match_status='', q='', start_date='', end_date='', include_status=True):
    clauses = []
    params = []
    if start_date:
        clauses.append('DATE(pp.created_at) >= DATE(?)')
        params.append(start_date)
    if end_date:
        clauses.append('DATE(pp.created_at) <= DATE(?)')
        params.append(end_date)
    if match_status == 'matched':
        clauses.append('pp.order_id IS NOT NULL')
    elif match_status == 'unmatched':
        clauses.append('pp.order_id IS NULL')

    q = _clean_order_field(q, 80)
    if q.startswith('#'):
        q = q[1:].strip()
    if q:
        like = f'%{q}%'
        clauses.append('''(CAST(pp.id AS TEXT) LIKE ? OR pp.user_number LIKE ? OR pp.caption LIKE ? OR
                     pp.amount LIKE ? OR pp.status LIKE ? OR o.public_order_id LIKE ? OR
                     CAST(o.id AS TEXT) LIKE ? OR o.user_name LIKE ? OR o.phone LIKE ? OR
                     o.product LIKE ? OR o.total LIKE ? OR o.status LIKE ?)''')
        params.extend([like] * 12)

    if include_status and status:
        clauses.append('pp.status=?')
        params.append(status)
    return clauses, params


def _payment_proof_select_sql():
    return '''SELECT pp.*, o.public_order_id, o.user_name, o.phone, o.product, o.total,
                     o.status AS order_status, o.payment_method, o.payment_status,
                     o.fulfillment_status, o.courier, o.shipping_service, o.tracking_number
              FROM payment_proofs pp
              LEFT JOIN orders o ON o.id = pp.order_id'''


def _format_order_status_reply(order):
    display_id = order['public_order_id'] or order['id']
    name = (order['user_name'] or '').strip()
    name_part = f" atas nama {name}" if name else ''
    product = order['product'] or 'Sukumba'
    fulfillment = order['fulfillment_status'] or 'pending'
    payment = order['payment_status'] or 'unpaid'
    fulfillment_label = FULFILLMENT_LABELS.get(fulfillment, fulfillment)
    payment_label = PAYMENT_LABELS.get(payment, payment)

    lines = [
        f"Pesanan Kakak #{display_id}{name_part} untuk {product} statusnya {fulfillment_label}.",
        f"Status pembayaran: {payment_label}.",
    ]

    if fulfillment == 'shipped':
        courier = ' '.join([order['courier'] or '', order['shipping_service'] or '']).strip()
        tracking = order['tracking_number'] or ''
        if courier:
            lines.append(f"Kurir: {courier}.")
        if tracking:
            lines.append(f"Nomor resi: {tracking}.")
        else:
            lines.append('Nomor resinya belum tercatat di sistem, Kak. CS Syifa bantu cekkan ke admin ya.')
    elif fulfillment == 'packed':
        lines.append('Paket sedang disiapkan. Resi akan CS Syifa infokan setelah paket diserahkan ke kurir.')
    elif fulfillment == 'delivered':
        tracking = order['tracking_number'] or ''
        if tracking:
            lines.append(f"Nomor resi: {tracking}.")
        lines.append('Kalau ada kendala dengan paketnya, boleh langsung kabari CS Syifa ya.')
    elif fulfillment == 'cancelled':
        lines.append('Kalau Kakak merasa belum membatalkan pesanan ini, boleh kirim nama penerima atau nomor ordernya ya.')
    elif fulfillment == 'complaint':
        lines.append('Kendala pesanan Kakak sedang diteruskan ke admin untuk dicek.')
    else:
        lines.append('Pesanan sedang menunggu proses admin. Resi akan CS Syifa infokan setelah paket dikirim.')

    return '\n'.join(lines)


def _shipping_notification_message(order):
    display_id = order['public_order_id'] or order['id']
    name = (order['user_name'] or '').strip()
    greeting = f"Halo Kak {name}," if name else 'Halo Kak,'
    courier = ' '.join([order['courier'] or '', order['shipping_service'] or '']).strip() or '-'
    tracking = order['tracking_number'] or '-'
    return (
        f"{greeting} pesanan Sukumba Kakak sudah dikirim ya.\n\n"
        f"Order ID: #{display_id}\n"
        f"Kurir: {courier}\n"
        f"Resi: {tracking}\n\n"
        'Bisa dicek berkala lewat website/aplikasi kurir. Terima kasih Kak.'
    )


def _order_lookup_query(cursor, user_number, q=''):
    variants = wa_number_variants(user_number)
    q = _clean_order_field(q, 80)
    params = []
    clauses = []
    if variants:
        placeholders = ','.join(['?'] * len(variants))
        clauses.append(f"user_number IN ({placeholders})")
        params.extend(variants)
    if q:
        like = f"%{q}%"
        clauses.append('(public_order_id LIKE ? OR user_name LIKE ? OR phone LIKE ? OR tracking_number LIKE ?)')
        params.extend([like, like, like, like])
    if not clauses:
        clauses.append('1=0')
    sql = f"""
        SELECT * FROM orders
        WHERE ({' OR '.join(clauses)}) AND status != 'cancelled'
        ORDER BY
          CASE
            WHEN COALESCE(status, 'new') NOT IN ('done', 'cancelled')
             AND COALESCE(fulfillment_status, 'pending') NOT IN ('shipped', 'delivered', 'cancelled', 'complaint')
            THEN 0 ELSE 1
          END,
          id DESC
        LIMIT 1
    """
    return cursor.execute(sql, params).fetchone()


def _order_revision_allowed(order):
    status = order['status'] or 'new'
    fulfillment = order['fulfillment_status'] or 'pending'
    if status in {'done', 'cancelled'}:
        return False, 'Pesanan sudah selesai/dibatalkan, revisi perlu dicek admin.'
    if fulfillment in {'shipped', 'delivered', 'cancelled', 'complaint'}:
        return False, 'Pesanan sudah masuk tahap pengiriman/komplain, revisi perlu dicek admin.'
    return True, ''


@operations_bp.route('/api/orders/revision-target/<user_number>', methods=['GET'])
@require_internal_auth
def get_order_revision_target(user_number):
    with get_db() as conn:
        c = conn.cursor()
        order = _order_lookup_query(c, user_number, request.args.get('q', ''))
        if not order:
            return jsonify({'success': False, 'error': 'order aktif tidak ditemukan'}), 404
        allowed, reason = _order_revision_allowed(order)
        item = dict(order)
        item['revision_allowed'] = allowed
        item['revision_block_reason'] = reason
        item['payment_method'] = _order_payment_method(order) or item.get('payment_method') or 'unknown'
        return jsonify({'success': True, 'order': item})


@operations_bp.route('/api/orders/<int:order_id>/revision', methods=['POST'])
@require_internal_auth
def apply_order_revision(order_id):
    data = request.json or {}
    user_number = normalize_wa_number(data.get('user_number'))
    patch = data.get('patch') if isinstance(data.get('patch'), dict) else {}
    message = _clean_order_field(data.get('message'), 500)
    allowed_fields = {
        'user_name': 80,
        'phone': 40,
        'address': 500,
        'product': 180,
        'quantity': 20,
        'notes': 500,
        'total': 80,
    }
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')

    with get_db() as conn:
        c = conn.cursor()
        order = c.execute('SELECT * FROM orders WHERE id=? LIMIT 1', (order_id,)).fetchone()
        if not order:
            return jsonify({'success': False, 'error': 'order tidak ditemukan'}), 404
        if user_number:
            variants = wa_number_variants(user_number)
            if variants and (order['user_number'] or '') not in variants:
                return jsonify({'success': False, 'error': 'nomor customer tidak cocok dengan order'}), 403
        allowed, reason = _order_revision_allowed(order)
        if not allowed:
            return jsonify({'success': False, 'error': reason}), 409

        updates = {}
        for field, max_len in allowed_fields.items():
            if field in patch:
                updates[field] = _clean_order_field(patch.get(field), max_len)
        if 'payment_method' in patch:
            updates['payment_method'] = _normalize_payment_method(patch.get('payment_method'), _order_payment_method(order) or 'unknown')
        if not updates:
            return jsonify({'success': False, 'error': 'tidak ada field revisi valid'}), 400

        old_values = {field: order[field] if field in order.keys() else '' for field in updates.keys()}
        set_clause = ', '.join([f'{field}=?' for field in updates.keys()])
        params = list(updates.values())
        existing_note = order['admin_note'] or ''
        revision_note = f"[{now}] Revisi customer via WA"
        if message:
            revision_note += f": {message[:180]}"
        admin_note = (existing_note + ('\n' if existing_note else '') + revision_note).strip()[:500]
        c.execute(
            f'UPDATE orders SET {set_clause}, admin_note=?, updated_at=? WHERE id=?',
            (*params, admin_note, now, order_id)
        )
        c.execute('INSERT INTO conversation_history (user_number, role, content, timestamp) VALUES (?, ?, ?, ?)',
                  (order['user_number'], 'system_note', f'Revisi order #{order_id}: {json.dumps(updates, ensure_ascii=False)}', now))
        updated = c.execute('SELECT * FROM orders WHERE id=? LIMIT 1', (order_id,)).fetchone()
    return jsonify({'success': True, 'order': dict(updated), 'updated_fields': updates, 'old_values': old_values})


@operations_bp.route('/api/orders', methods=['POST'])
@require_internal_auth
def create_order():
    data = request.json or {}
    now_dt = _order_datetime()
    now = now_dt.strftime('%Y-%m-%d %H:%M:%S')
    user_number = normalize_wa_number(data.get('user_number'))
    idempotency_key = str(data.get('idempotency_key') or '').strip()
    source = str(data.get('source') or 'WhatsApp').strip()[:40]
    payment_method = _infer_payment_method(data, 'unknown')

    if not user_number:
        return jsonify({'success': False, 'error': 'user_number wajib diisi'}), 400

    with get_db() as conn:
        c = conn.cursor()
        c.execute('BEGIN IMMEDIATE')
        if idempotency_key:
            existing = c.execute(
                'SELECT id, timestamp, public_order_id, product_code, product FROM orders WHERE idempotency_key=?',
                (idempotency_key,)
            ).fetchone()
            if existing:
                public_order_id = _ensure_public_order_id(c, existing, now_dt)
                audit_values = {
                    'order_subtotal': _clean_order_field(data.get('order_subtotal'), 40),
                    'shipping_base': _clean_order_field(data.get('shipping_base'), 40),
                    'shipping_markup': _clean_order_field(data.get('shipping_markup'), 40),
                    'shipping_cost': _clean_order_field(data.get('shipping_cost'), 40),
                    'cod_fee': _clean_order_field(data.get('cod_fee'), 40),
                    'warehouse_name': _clean_order_field(data.get('warehouse_name'), 120),
                    'shipping_audit_json': _clean_json_field(data.get('shipping_audit')),
                }
                if any(audit_values.values()):
                    current_audit = c.execute(
                        'SELECT order_subtotal, shipping_base, shipping_markup, shipping_cost, cod_fee, warehouse_name, shipping_audit_json FROM orders WHERE id=?',
                        (existing['id'],)
                    ).fetchone()
                    if current_audit and not any(current_audit[key] for key in audit_values):
                        c.execute('''UPDATE orders SET order_subtotal=?, shipping_base=?, shipping_markup=?, shipping_cost=?,
                                     cod_fee=?, warehouse_name=?, shipping_audit_json=?, updated_at=? WHERE id=?''',
                                  (audit_values['order_subtotal'], audit_values['shipping_base'], audit_values['shipping_markup'],
                                   audit_values['shipping_cost'], audit_values['cod_fee'], audit_values['warehouse_name'],
                                   audit_values['shipping_audit_json'], now, existing['id']))
                _log_event(
                    'order_duplicate',
                    userNumber=user_number,
                    orderId=existing['id'],
                    publicOrderId=public_order_id,
                    paymentMethod=payment_method,
                    source=source,
                )
                return jsonify({
                    'success': True,
                    'id': existing['id'],
                    'order_id': public_order_id,
                    'public_order_id': public_order_id,
                    'duplicate': True,
                })

        product_code = _product_code(data)
        public_order_id = _next_public_order_id(c, now_dt, product_code)
        c.execute('''INSERT INTO orders
            (timestamp, public_order_id, product_code, user_number, user_name, phone, address, product, quantity,
             notes, status, total, idempotency_key, source, payment_method, order_subtotal, shipping_base,
             shipping_markup, shipping_cost, cod_fee, warehouse_name, shipping_audit_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
            (data.get('timestamp', now), public_order_id, product_code, user_number, data.get('user_name'),
             data.get('phone'), data.get('address'), data.get('product'),
             data.get('quantity'), data.get('notes'), data.get('total', '-'),
             idempotency_key, source, payment_method,
             _clean_order_field(data.get('order_subtotal'), 40),
             _clean_order_field(data.get('shipping_base'), 40),
             _clean_order_field(data.get('shipping_markup'), 40),
             _clean_order_field(data.get('shipping_cost'), 40),
             _clean_order_field(data.get('cod_fee'), 40),
             _clean_order_field(data.get('warehouse_name'), 120),
             _clean_json_field(data.get('shipping_audit')), now))
        db_order_id = c.lastrowid
    current_app.logger.info(f"Order created: #{public_order_id} (db #{db_order_id})")
    _log_event(
        'order_created',
        userNumber=user_number,
        orderId=db_order_id,
        publicOrderId=public_order_id,
        paymentMethod=payment_method,
        source=source,
    )
    return jsonify({
        'success': True,
        'id': db_order_id,
        'order_id': public_order_id,
        'public_order_id': public_order_id,
    })


def _orders_filter_query(status='', payment_status='', fulfillment_status='', payment_method='', q='', start_date='', end_date=''):
    clauses = []
    params = []

    if status:
        clauses.append('status=?')
        params.append(status)
    if payment_status:
        clauses.append('payment_status=?')
        params.append(payment_status)
    if fulfillment_status:
        clauses.append('fulfillment_status=?')
        params.append(fulfillment_status)
    if payment_method:
        clauses.append('payment_method=?')
        params.append(payment_method)
    if start_date:
        clauses.append('DATE(timestamp) >= DATE(?)')
        params.append(start_date)
    if end_date:
        clauses.append('DATE(timestamp) <= DATE(?)')
        params.append(end_date)

    q = _clean_order_field(q, 80)
    if q.startswith('#'):
        q = q[1:].strip()
    if q:
        like = f'%{q}%'
        clauses.append(
            '(public_order_id LIKE ? OR CAST(id AS TEXT) LIKE ? OR user_number LIKE ? OR '
            'user_name LIKE ? OR phone LIKE ? OR address LIKE ? OR product LIKE ? OR '
            'notes LIKE ? OR tracking_number LIKE ? OR source LIKE ? OR admin_note LIKE ?)'
        )
        params.extend([like] * 11)

    where = f" WHERE {' AND '.join(clauses)}" if clauses else ''
    return where, params


@operations_bp.route('/api/orders', methods=['GET'])
@login_required
def get_orders():
    status = request.args.get('status', '').strip()
    payment_status = request.args.get('payment_status', '').strip()
    fulfillment_status = request.args.get('fulfillment_status', '').strip()
    payment_method = request.args.get('payment_method', '').strip()
    q = request.args.get('q', '').strip()
    start_date = request.args.get('start_date', '').strip()
    end_date = request.args.get('end_date', '').strip()
    paginated = request.args.get('paginated') == '1'
    page = max(request.args.get('page', 1, type=int), 1)
    limit = request.args.get('limit', 10, type=int)
    limit = min(max(limit, 1), 50)
    offset = (page - 1) * limit

    if status and status not in ORDER_STATUSES:
        return jsonify({'success': False, 'error': 'Status order tidak valid'}), 400
    if payment_status and payment_status not in PAYMENT_STATUSES:
        return jsonify({'success': False, 'error': 'Status pembayaran tidak valid'}), 400
    if fulfillment_status and fulfillment_status not in FULFILLMENT_STATUSES:
        return jsonify({'success': False, 'error': 'Status pengiriman tidak valid'}), 400
    if payment_method and payment_method not in PAYMENT_METHODS:
        return jsonify({'success': False, 'error': 'Metode pembayaran tidak valid'}), 400
    date_pattern = re.compile(r'^\d{4}-\d{2}-\d{2}$')
    for label, value in [('Tanggal mulai', start_date), ('Tanggal akhir', end_date)]:
        if value and not date_pattern.match(value):
            return jsonify({'success': False, 'error': f'{label} harus format YYYY-MM-DD'}), 400
    if start_date and end_date and start_date > end_date:
        return jsonify({'success': False, 'error': 'Tanggal mulai tidak boleh lebih besar dari tanggal akhir'}), 400

    where, params = _orders_filter_query(status, payment_status, fulfillment_status, payment_method, q, start_date, end_date)

    with get_db() as conn:
        c = conn.cursor()
        if not paginated:
            c.execute(f'SELECT * FROM orders{where} ORDER BY id DESC', params)
            return jsonify(_attach_payment_proofs(c, c.fetchall()))

        total = c.execute(f'SELECT COUNT(*) FROM orders{where}', params).fetchone()[0]
        rows = c.execute(
            f'SELECT * FROM orders{where} ORDER BY id DESC LIMIT ? OFFSET ?',
            (*params, limit, offset)
        ).fetchall()
        total_pages = max((total + limit - 1) // limit, 1)
        return jsonify({
            'items': _attach_payment_proofs(c, rows),
            'total': total,
            'page': page,
            'limit': limit,
            'total_pages': total_pages,
            'has_prev': page > 1,
            'has_next': page < total_pages,
        })


def _attach_payment_proofs(cursor, orders):
    if not orders:
        return []
    items = [dict(row) for row in orders]
    ids = [item['id'] for item in items]
    placeholders = ','.join(['?'] * len(ids))
    proof_rows = cursor.execute(
        f'SELECT * FROM payment_proofs WHERE order_id IN ({placeholders}) ORDER BY id DESC',
        ids,
    ).fetchall()
    by_order = {order_id: [] for order_id in ids}
    for row in proof_rows:
        proof = dict(row)
        by_order.setdefault(proof['order_id'], []).append(proof)
    for item in items:
        proofs = by_order.get(item['id'], [])
        item['payment_proofs'] = proofs[:3]
        item['payment_proof_count'] = len(proofs)
        item['pending_payment_proof_count'] = sum(1 for proof in proofs if proof.get('status') == 'pending')
        item['latest_payment_proof'] = proofs[0] if proofs else None
    return items



def _export_orders_query(status, payment_status, fulfillment_status, payment_method, q, start_date, end_date):
    return _orders_filter_query(status, payment_status, fulfillment_status, payment_method, q, start_date, end_date)


TRACKING_IMPORT_ALIASES = {
    'order_id': {'order id', 'order_id', 'id order', 'no order', 'nomor order', 'public order id', 'invoice'},
    'tracking_number': {'resi', 'no resi', 'nomor resi', 'tracking', 'tracking number', 'awb', 'airwaybill'},
    'courier': {'kurir', 'courier', 'ekspedisi', 'expedition'},
    'shipping_service': {'layanan', 'service', 'paket', 'jenis layanan'},
    'user_name': {'nama', 'nama penerima', 'customer', 'penerima'},
    'phone': {'hp', 'telepon', 'phone', 'nomor hp', 'nomor wa', 'wa', 'whatsapp'},
    'product': {'produk', 'product'},
}


def _normalize_import_header(value):
    return ' '.join(str(value or '').strip().lower().replace('_', ' ').replace('-', ' ').split())


def _tracking_import_field(row, field):
    aliases = TRACKING_IMPORT_ALIASES[field]
    for key, value in row.items():
        if _normalize_import_header(key) in aliases:
            return str(value or '').strip()
    return ''


def _rows_from_tracking_csv(raw):
    text = ''
    for encoding in ('utf-8-sig', 'utf-8', 'latin-1'):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            pass
    if not text:
        raise ValueError('File CSV tidak bisa dibaca')
    sample = text[:2048]
    delimiter = ';' if sample.count(';') > sample.count(',') else ','
    return [dict(row) for row in csv.DictReader(io.StringIO(text), delimiter=delimiter)]


def _rows_from_tracking_xlsx(raw):
    try:
        from openpyxl import load_workbook
    except ImportError as exc:
        raise ValueError('Library openpyxl belum terinstall untuk membaca XLSX') from exc
    workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    sheet = workbook.active
    rows = list(sheet.iter_rows(values_only=True))
    if not rows:
        return []
    headers = [str(value or '').strip() for value in rows[0]]
    items = []
    for values in rows[1:]:
        if not any(value not in (None, '') for value in values):
            continue
        items.append({headers[index]: values[index] if index < len(values) else '' for index in range(len(headers))})
    return items


def _tracking_payload_from_row(row):
    return {
        'order_id': _tracking_import_field(row, 'order_id').lstrip('#').strip(),
        'tracking_number': _tracking_import_field(row, 'tracking_number'),
        'courier': _tracking_import_field(row, 'courier'),
        'shipping_service': _tracking_import_field(row, 'shipping_service'),
        'user_name': _tracking_import_field(row, 'user_name'),
        'phone': _tracking_import_field(row, 'phone'),
        'product': _tracking_import_field(row, 'product'),
    }


def _find_order_for_tracking(cursor, payload):
    order_ref = payload['order_id']
    if order_ref:
        row = cursor.execute(
            'SELECT * FROM orders WHERE UPPER(public_order_id)=UPPER(?) LIMIT 1',
            (order_ref,)
        ).fetchone()
        if row:
            return row, 'order_id'
        if order_ref.isdigit():
            row = cursor.execute('SELECT * FROM orders WHERE id=? LIMIT 1', (int(order_ref),)).fetchone()
            if row:
                return row, 'db_id'

    phone = normalize_wa_number(payload['phone'])
    if phone:
        variants = wa_number_variants(phone)
        placeholders = ','.join(['?'] * len(variants))
        row = cursor.execute(
            f"""SELECT * FROM orders
                WHERE status != 'cancelled'
                  AND (user_number IN ({placeholders}) OR phone IN ({placeholders}))
                ORDER BY id DESC LIMIT 1""",
            (*variants, *variants),
        ).fetchone()
        if row:
            return row, 'phone'

    name = payload['user_name'].strip()
    if name:
        rows = cursor.execute(
            """SELECT * FROM orders
               WHERE status != 'cancelled'
                 AND LOWER(TRIM(COALESCE(user_name, ''))) = LOWER(TRIM(?))
               ORDER BY id DESC LIMIT 2""",
            (name,),
        ).fetchall()
        if len(rows) == 1:
            return rows[0], 'name'
        if len(rows) > 1:
            return None, 'Nama cocok ke lebih dari satu pesanan'

    return None, 'Tidak ada pesanan yang cocok'


@operations_bp.route('/api/orders/import-tracking', methods=['POST'])
@login_required
def import_order_tracking():
    upload = request.files.get('file')
    notify_customer = str(request.form.get('notify_customer') or '').lower() in {'1', 'true', 'yes', 'on'}
    if not upload or not upload.filename:
        return jsonify({'success': False, 'error': 'File resi ekspedisi wajib dipilih'}), 400

    raw = upload.read()
    if not raw:
        return jsonify({'success': False, 'error': 'File kosong'}), 400
    filename = upload.filename.lower()
    try:
        if filename.endswith('.csv'):
            rows = _rows_from_tracking_csv(raw)
        elif filename.endswith(('.xlsx', '.xlsm')):
            rows = _rows_from_tracking_xlsx(raw)
        else:
            return jsonify({'success': False, 'error': 'Format file harus CSV atau XLSX'}), 400
    except ValueError as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    matched = []
    unmatched = []
    notified_count = 0
    notify_errors = []

    with get_db() as conn:
        c = conn.cursor()
        for index, raw_row in enumerate(rows, start=2):
            payload = _tracking_payload_from_row(raw_row)
            tracking = _clean_order_field(payload['tracking_number'], 80)
            if not tracking:
                unmatched.append({**payload, 'row': index, 'reason': 'Nomor resi kosong'})
                continue

            order, method_or_reason = _find_order_for_tracking(c, payload)
            if not order:
                unmatched.append({**payload, 'row': index, 'reason': method_or_reason})
                continue

            courier = _clean_order_field(payload['courier'], 40) or order['courier'] or ''
            service = _clean_order_field(payload['shipping_service'], 40) or order['shipping_service'] or ''
            shipped_at = order['shipped_at'] or now
            c.execute(
                """UPDATE orders
                   SET tracking_number=?, courier=?, shipping_service=?, fulfillment_status='shipped',
                       status=CASE WHEN status='new' THEN 'process' ELSE status END,
                       shipped_at=?, updated_at=?
                   WHERE id=?""",
                (tracking, courier, service, shipped_at, now, order['id']),
            )
            matched_item = {
                'row': index,
                'order_id': order['id'],
                'public_order_id': order['public_order_id'] or order['id'],
                'user_name': order['user_name'] or '',
                'phone': order['phone'] or order['user_number'] or '',
                'tracking_number': tracking,
                'courier': courier,
                'shipping_service': service,
                'match_method': method_or_reason,
            }
            matched.append(matched_item)

            if notify_customer and (order['user_number'] or '').strip():
                message = _shipping_notification_message({
                    **dict(order),
                    'tracking_number': tracking,
                    'courier': courier,
                    'shipping_service': service,
                    'fulfillment_status': 'shipped',
                })
                wa_sent, wa_error = _send_wa_message(order['user_number'], message)
                if wa_sent:
                    notified_count += 1
                    c.execute(
                        'INSERT INTO conversation_history (user_number, role, content, timestamp) VALUES (?, ?, ?, ?)',
                        (order['user_number'], 'assistant', message, now),
                    )
                    c.execute('UPDATE orders SET last_status_notified_at=? WHERE id=?', (now, order['id']))
                else:
                    notify_errors.append({'row': index, 'order_id': matched_item['public_order_id'], 'error': wa_error})

    return jsonify({
        'success': True,
        'total_rows': len(rows),
        'matched_count': len(matched),
        'unmatched_count': len(unmatched),
        'notified_count': notified_count,
        'matched': matched[:50],
        'unmatched': unmatched[:100],
        'notify_errors': notify_errors[:30],
    })


@operations_bp.route('/api/orders/export', methods=['GET'])
@login_required
def export_orders_xlsx():
    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    except ImportError:
        return jsonify({'success': False, 'error': 'Library openpyxl belum terinstall. Jalankan: pip install openpyxl'}), 500

    status = request.args.get('status', '').strip()
    payment_status = request.args.get('payment_status', '').strip()
    fulfillment_status = request.args.get('fulfillment_status', '').strip()
    q = request.args.get('q', '').strip()
    payment_method = request.args.get('payment_method', '').strip()
    start_date = request.args.get('start_date', '').strip()
    end_date = request.args.get('end_date', '').strip()
    export_format = request.args.get('format', 'xlsx').strip().lower()

    if status and status not in ORDER_STATUSES:
        return jsonify({'success': False, 'error': 'Status order tidak valid'}), 400
    if payment_status and payment_status not in PAYMENT_STATUSES:
        return jsonify({'success': False, 'error': 'Status pembayaran tidak valid'}), 400
    if fulfillment_status and fulfillment_status not in FULFILLMENT_STATUSES:
        return jsonify({'success': False, 'error': 'Status pengiriman tidak valid'}), 400
    if payment_method and payment_method not in PAYMENT_METHODS:
        return jsonify({'success': False, 'error': 'Metode pembayaran tidak valid'}), 400
    if export_format not in {'xlsx', 'csv'}:
        return jsonify({'success': False, 'error': 'Format export tidak valid'}), 400
    date_pattern = re.compile(r'^\d{4}-\d{2}-\d{2}$')
    for label, value in [('Tanggal mulai', start_date), ('Tanggal akhir', end_date)]:
        if value and not date_pattern.match(value):
            return jsonify({'success': False, 'error': f'{label} harus format YYYY-MM-DD'}), 400
    if start_date and end_date and start_date > end_date:
        return jsonify({'success': False, 'error': 'Tanggal mulai tidak boleh lebih besar dari tanggal akhir'}), 400

    where, params = _export_orders_query(status, payment_status, fulfillment_status, payment_method, q, start_date, end_date)
    with get_db() as conn:
        c = conn.cursor()
        rows = c.execute(f'SELECT * FROM orders{where} ORDER BY id DESC', params).fetchall()

    if not rows:
        return jsonify({'success': False, 'error': 'Tidak ada data pesanan untuk rentang tanggal ini'}), 404

    headers = [
        'ID', 'Order ID', 'Tanggal', 'Nama Customer', 'Nomor WA', 'HP', 'Alamat',
        'Produk', 'Qty', 'Total', 'Catatan Customer', 'Status Order', 'Metode Pembayaran',
        'Status Pembayaran', 'Status Pengiriman', 'Kurir', 'Layanan', 'Resi', 'Resi Terakhir Dikirim',
        'Catatan Admin', 'Source', 'Updated At'
    ]

    def order_export_row(row):
        return [
            row['id'], row['public_order_id'] or row['id'], row['timestamp'], row['user_name'],
            row['user_number'], row['phone'], row['address'], row['product'], row['quantity'],
            row['total'], row['notes'], row['status'], _payment_method_label(_order_payment_method(row)),
            row['payment_status'], row['fulfillment_status'], row['courier'], row['shipping_service'],
            row['tracking_number'], row['last_status_notified_at'],
            row['admin_note'], row['source'], row['updated_at']
        ]

    status_label = {
        'new': 'baru',
        'process': 'proses',
        'done': 'selesai',
        'cancelled': 'batal',
    }.get(status, '')
    date_label = ''
    if start_date and end_date:
        date_label = start_date if start_date == end_date else f'{start_date}_sd_{end_date}'
    elif start_date:
        date_label = f'mulai_{start_date}'
    elif end_date:
        date_label = f'sampai_{end_date}'
    else:
        date_label = datetime.now().strftime('%Y-%m-%d')

    filename_parts = ['pesanan']
    if status_label:
        filename_parts.append(status_label)
    filename_parts.append(date_label)

    if export_format == 'csv':
        text_output = io.StringIO()
        writer = csv.writer(text_output)
        writer.writerow(headers)
        for row in rows:
            writer.writerow(order_export_row(row))
        output = io.BytesIO(text_output.getvalue().encode('utf-8-sig'))
        output.seek(0)
        filename = '-'.join(filename_parts) + '.csv'
        current_app.logger.info(f"Export orders CSV: {len(rows)} rows exported")
        return send_file(
            output,
            mimetype='text/csv; charset=utf-8',
            as_attachment=True,
            download_name=filename
        )

    wb = Workbook()
    ws = wb.active
    ws.title = 'Pesanan'

    header_font = Font(bold=True, color='FFFFFF')
    header_fill = PatternFill(start_color='0F766E', end_color='0F766E', fill_type='solid')
    header_align = Alignment(horizontal='center', vertical='center', wrap_text=True)
    thin_border = Border(
        left=Side(style='thin'), right=Side(style='thin'),
        top=Side(style='thin'), bottom=Side(style='thin')
    )

    ws.append(headers)

    for col_num, header in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_num)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_align
        cell.border = thin_border

    for row in rows:
        ws.append(order_export_row(row))

    for col in ws.columns:
        max_length = 0
        column = col[0].column_letter
        for cell in col:
            cell.alignment = Alignment(vertical='top', wrap_text=True)
            cell.border = thin_border
            try:
                max_length = max(max_length, len(str(cell.value or '')))
            except Exception:
                pass
        ws.column_dimensions[column].width = min(max_length + 2, 48)

    ws.freeze_panes = 'A2'
    ws.auto_filter.ref = ws.dimensions

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    filename = '-'.join(filename_parts) + '.xlsx'

    current_app.logger.info(f"Export orders XLS: {len(rows)} rows exported")
    return send_file(
        output,
        mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        as_attachment=True,
        download_name=filename
    )


@operations_bp.route('/api/orders/<int:order_id>', methods=['PUT'])
@login_required
def update_order(order_id):
    data = request.json or {}
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        c = conn.cursor()
        current = c.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
        if not current:
            return jsonify({'success': False, 'error': 'order tidak ditemukan'}), 404
        status = _valid_status(data.get('status'), ORDER_STATUSES, current['status'] or 'new')
        payment_status = _valid_status(data.get('payment_status'), PAYMENT_STATUSES, current['payment_status'] or 'unpaid')
        payment_method = _infer_payment_method(data, _order_payment_method(current) or 'unknown')
        fulfillment_status = _valid_status(data.get('fulfillment_status'), FULFILLMENT_STATUSES, current['fulfillment_status'] or 'pending')
        shipped_at = _clean_order_field(data.get('shipped_at'), 40) or current['shipped_at'] or ''
        delivered_at = _clean_order_field(data.get('delivered_at'), 40) or current['delivered_at'] or ''
        courier = _clean_order_field(data.get('courier'), 40) if 'courier' in data else (current['courier'] or '')
        shipping_service = _clean_order_field(data.get('shipping_service'), 40) if 'shipping_service' in data else (current['shipping_service'] or '')
        tracking_number = _clean_order_field(data.get('tracking_number'), 80) if 'tracking_number' in data else (current['tracking_number'] or '')
        admin_note = _clean_order_field(data.get('admin_note'), 500) if 'admin_note' in data else (current['admin_note'] or '')
        if fulfillment_status == 'shipped' and not shipped_at:
            shipped_at = now
        if fulfillment_status == 'delivered' and not delivered_at:
            delivered_at = now
        c.execute("""UPDATE orders SET
                     status=?, payment_status=?, payment_method=?, fulfillment_status=?, courier=?, shipping_service=?, tracking_number=?,
                     shipped_at=?, delivered_at=?, admin_note=?, updated_at=?
                     WHERE id=?""",
                  (status, payment_status, payment_method, fulfillment_status,
                   courier, shipping_service, tracking_number, shipped_at, delivered_at,
                   admin_note, now, order_id))
    return jsonify({'success': True})


@operations_bp.route('/api/orders/<int:order_id>/notify-shipping', methods=['POST'])
@login_required
def notify_order_shipping(order_id):
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        c = conn.cursor()
        order = c.execute('SELECT * FROM orders WHERE id=?', (order_id,)).fetchone()
        if not order:
            return jsonify({'success': False, 'error': 'order tidak ditemukan'}), 404
        if not (order['user_number'] or '').strip():
            return jsonify({'success': False, 'error': 'nomor WA customer kosong'}), 400
        if not (order['tracking_number'] or '').strip():
            return jsonify({'success': False, 'error': 'nomor resi belum diisi'}), 400
        message = _shipping_notification_message(order)
        wa_sent, wa_error = _send_wa_message(order['user_number'], message)
        if wa_sent:
            c.execute('UPDATE orders SET last_status_notified_at=?, fulfillment_status=CASE WHEN fulfillment_status="pending" THEN "shipped" ELSE fulfillment_status END, updated_at=? WHERE id=?',
                      (now, now, order_id))
            c.execute('INSERT INTO conversation_history (user_number, role, content, timestamp) VALUES (?, ?, ?, ?)',
                      (order['user_number'], 'assistant', message, now))
        else:
            current_app.logger.warning(f"Order #{order_id} shipping WA notification failed: {wa_error}")
    return jsonify({'success': wa_sent, 'wa_sent': wa_sent, 'wa_error': wa_error})


@operations_bp.route('/api/order-status/<user_number>', methods=['GET'])
@require_internal_auth
def lookup_order_status(user_number):
    q = request.args.get('q', '')
    with get_db() as conn:
        c = conn.cursor()
        order = _order_lookup_query(c, user_number, q)
        if not order:
            return jsonify({
                'success': False,
                'found': False,
                'reply': 'Maaf Kak, CS Syifa belum menemukan pesanan dari nomor ini. Boleh kirim nama penerima atau nomor ordernya?'
            }), 404
        item = dict(order)
        return jsonify({
            'success': True,
            'found': True,
            'order': item,
            'reply': _format_order_status_reply(order),
        })


@operations_bp.route('/api/orders/<int:order_id>', methods=['DELETE'])
@login_required
def delete_order(order_id):
    with get_db() as conn:
        c = conn.cursor()
        c.execute('DELETE FROM orders WHERE id=?', (order_id,))
    return jsonify({'success': True})


def _payment_caption_order_ref(caption):
    text = str(caption or '').strip()
    match = re.search(r'\b(OID\d{6}[A-Z0-9]{2,6}\d{3,})\b', text, re.IGNORECASE)
    if match:
        return match.group(1).upper()
    match = re.search(r'(?i)\b(?:order|pesanan|invoice)\s*#?\s*([A-Z0-9-]{5,})\b', text)
    return match.group(1).upper().lstrip('#') if match else ''


def _payment_proof_matching_order_id(cursor, user_number, caption=''):
    order_ref = _payment_caption_order_ref(caption)
    if order_ref:
        row = cursor.execute(
            '''SELECT id FROM orders
               WHERE UPPER(public_order_id)=UPPER(?)
                 AND status IN ('new', 'process')
                 AND payment_status IN ('unpaid', 'waiting_verification', 'rejected')
               LIMIT 1''',
            (order_ref,),
        ).fetchone()
        if row:
            return row['id']

    variants = wa_number_variants(user_number)
    if not variants:
        return None
    placeholders = ','.join(['?'] * len(variants))
    rows = cursor.execute(
        f'''SELECT id, public_order_id, user_name FROM orders
            WHERE (user_number IN ({placeholders}) OR phone IN ({placeholders}))
              AND status IN ('new', 'process')
              AND payment_status IN ('unpaid', 'waiting_verification', 'rejected')
            ORDER BY id DESC
            LIMIT 2''',
        (*variants, *variants),
    ).fetchall()
    if len(rows) == 1:
        return rows[0]['id']
    if len(rows) > 1:
        current_app.logger.warning(
            f"Payment proof user={user_number} has multiple active unpaid order candidates; leaving proof unmatched"
        )
    return None


@operations_bp.route('/api/payment-proofs', methods=['POST'])
@require_internal_auth
def create_payment_proof():
    data = request.json or {}
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    user_number = normalize_wa_number(data.get('user_number'))
    caption = str(data.get('caption') or '').strip()[:500]
    mime_type = str(data.get('mime_type') or 'image/jpeg').split(';')[0].strip().lower()
    amount = str(data.get('amount') or '').strip()[:80]
    media_base64 = str(data.get('media_base64') or '').strip()
    order_id = data.get('order_id')

    if not user_number:
        return jsonify({'success': False, 'error': 'user_number wajib diisi'}), 400
    if mime_type not in PAYMENT_PROOF_MIME_EXT:
        return jsonify({'success': False, 'error': 'format bukti transfer tidak didukung'}), 400
    if not media_base64:
        return jsonify({'success': False, 'error': 'media_base64 wajib diisi'}), 400

    try:
        raw = base64.b64decode(media_base64, validate=True)
    except Exception:
        return jsonify({'success': False, 'error': 'media_base64 tidak valid'}), 400
    if len(raw) > 8 * 1024 * 1024:
        return jsonify({'success': False, 'error': 'ukuran bukti transfer terlalu besar'}), 400

    ext = PAYMENT_PROOF_MIME_EXT[mime_type]
    folder = os.path.join(current_app.config['UPLOAD_FOLDER'], 'payment_proofs')
    os.makedirs(folder, exist_ok=True)
    filename = secure_filename(f"{int(datetime.now().timestamp())}_{user_number}_{uuid4().hex[:10]}.{ext}")
    filepath = os.path.join(folder, filename)
    with open(filepath, 'wb') as f:
        f.write(raw)
    try:
        os.chmod(filepath, 0o644)
    except OSError:
        current_app.logger.debug("Could not chmod payment proof", exc_info=True)
    media_url = f'/static/uploads/payment_proofs/{filename}'

    with get_db() as conn:
        c = conn.cursor()
        if not order_id:
            order_id = _payment_proof_matching_order_id(c, user_number, caption)
        c.execute('''INSERT INTO payment_proofs
            (order_id, user_number, caption, media_url, mime_type, amount, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)''',
            (order_id, user_number, caption, media_url, mime_type, amount, now, now))
        proof_id = c.lastrowid

    current_app.logger.info(f"Payment proof created: #{proof_id} user={user_number} order={order_id or '-'}")
    return jsonify({'success': True, 'proof_id': proof_id, 'order_id': order_id, 'media_url': media_url})


@operations_bp.route('/api/payment-proofs', methods=['GET'])
@login_required
def get_payment_proofs():
    status = request.args.get('status', '').strip()
    match_status = request.args.get('match_status', '').strip()
    q = request.args.get('q', '').strip()
    start_date = request.args.get('start_date', '').strip()
    end_date = request.args.get('end_date', '').strip()
    paginated = request.args.get('paginated') == '1'
    page = max(request.args.get('page', 1, type=int), 1)
    limit = request.args.get('limit', 5, type=int)
    limit = min(max(limit, 1), 50)
    offset = (page - 1) * limit

    if status and status not in {'pending', 'valid', 'invalid'}:
        return jsonify({'success': False, 'error': 'Status pembayaran tidak valid'}), 400
    if match_status and match_status not in {'matched', 'unmatched'}:
        return jsonify({'success': False, 'error': 'Filter kecocokan order tidak valid'}), 400
    date_pattern = re.compile(r'^\d{4}-\d{2}-\d{2}$')
    for label, value in [('Tanggal mulai', start_date), ('Tanggal akhir', end_date)]:
        if value and not date_pattern.match(value):
            return jsonify({'success': False, 'error': f'{label} harus format YYYY-MM-DD'}), 400
    if start_date and end_date and start_date > end_date:
        return jsonify({'success': False, 'error': 'Tanggal mulai tidak boleh lebih besar dari tanggal akhir'}), 400

    base_clauses = []
    base_params = []
    if start_date:
        base_clauses.append('DATE(pp.created_at) >= DATE(?)')
        base_params.append(start_date)
    if end_date:
        base_clauses.append('DATE(pp.created_at) <= DATE(?)')
        base_params.append(end_date)
    if match_status == 'matched':
        base_clauses.append('pp.order_id IS NOT NULL')
    elif match_status == 'unmatched':
        base_clauses.append('pp.order_id IS NULL')

    q = _clean_order_field(q, 80)
    if q.startswith('#'):
        q = q[1:].strip()
    if q:
        like = f'%{q}%'
        base_clauses.append('''(CAST(pp.id AS TEXT) LIKE ? OR pp.user_number LIKE ? OR pp.caption LIKE ? OR
                         pp.amount LIKE ? OR pp.status LIKE ? OR o.public_order_id LIKE ? OR
                         CAST(o.id AS TEXT) LIKE ? OR o.user_name LIKE ? OR o.phone LIKE ? OR
                         o.product LIKE ? OR o.total LIKE ? OR o.status LIKE ?)''')
        base_params.extend([like] * 12)

    clauses = list(base_clauses)
    params = list(base_params)
    if status:
        clauses.append('pp.status=?')
        params.append(status)

    where = f" WHERE {' AND '.join(clauses)}" if clauses else ''
    summary_where = f" WHERE {' AND '.join(base_clauses)}" if base_clauses else ''

    with get_db() as conn:
        c = conn.cursor()
        base = '''SELECT pp.*, o.public_order_id, o.user_name, o.phone, o.product, o.total, o.status AS order_status
                  FROM payment_proofs pp
                  LEFT JOIN orders o ON o.id = pp.order_id'''
        count_base = '''SELECT COUNT(*)
                        FROM payment_proofs pp
                        LEFT JOIN orders o ON o.id = pp.order_id'''

        if not paginated:
            c.execute(base + where + ' ORDER BY pp.id DESC', params)
            return jsonify([dict(row) for row in c.fetchall()])

        total = c.execute(count_base + where, params).fetchone()[0]
        pending_count = c.execute("SELECT COUNT(*) FROM payment_proofs WHERE status='pending'").fetchone()[0]
        summary_rows = c.execute(
            '''SELECT pp.status, COUNT(*) AS total
               FROM payment_proofs pp
               LEFT JOIN orders o ON o.id = pp.order_id''' + summary_where + ' GROUP BY pp.status',
            base_params
        ).fetchall()
        status_counts = {'pending': 0, 'valid': 0, 'invalid': 0}
        for row in summary_rows:
            if row['status'] in status_counts:
                status_counts[row['status']] = row['total']
        summary_total = sum(status_counts.values())
        unmatched_count = c.execute(
            count_base + (summary_where + (' AND pp.order_id IS NULL' if summary_where else ' WHERE pp.order_id IS NULL')) ,
            base_params
        ).fetchone()[0]
        rows = c.execute(
            base + where + ' ORDER BY pp.id DESC LIMIT ? OFFSET ?',
            (*params, limit, offset)
        ).fetchall()
        total_pages = max((total + limit - 1) // limit, 1)
        return jsonify({
            'items': [dict(row) for row in rows],
            'total': total,
            'page': page,
            'limit': limit,
            'total_pages': total_pages,
            'has_prev': page > 1,
            'has_next': page < total_pages,
            'pending_count': pending_count,
            'summary': {
                'total': summary_total,
                'pending': status_counts['pending'],
                'valid': status_counts['valid'],
                'invalid': status_counts['invalid'],
                'unmatched': unmatched_count,
            },
        })


@operations_bp.route('/api/payment-proofs/export', methods=['GET'])
@login_required
def export_payment_proofs():
    status = request.args.get('status', '').strip()
    match_status = request.args.get('match_status', '').strip()
    q = request.args.get('q', '').strip()
    start_date = request.args.get('start_date', '').strip()
    end_date = request.args.get('end_date', '').strip()
    export_format = request.args.get('format', 'xlsx').strip().lower()

    if status and status not in {'pending', 'valid', 'invalid'}:
        return jsonify({'success': False, 'error': 'Status pembayaran tidak valid'}), 400
    if match_status and match_status not in {'matched', 'unmatched'}:
        return jsonify({'success': False, 'error': 'Filter kecocokan order tidak valid'}), 400
    if export_format not in {'xlsx', 'csv'}:
        return jsonify({'success': False, 'error': 'Format export tidak valid'}), 400
    date_pattern = re.compile(r'^\d{4}-\d{2}-\d{2}$')
    for label, value in [('Tanggal mulai', start_date), ('Tanggal akhir', end_date)]:
        if value and not date_pattern.match(value):
            return jsonify({'success': False, 'error': f'{label} harus format YYYY-MM-DD'}), 400
    if start_date and end_date and start_date > end_date:
        return jsonify({'success': False, 'error': 'Tanggal mulai tidak boleh lebih besar dari tanggal akhir'}), 400

    clauses, params = _payment_proof_filter_parts(status, match_status, q, start_date, end_date)
    where = f" WHERE {' AND '.join(clauses)}" if clauses else ''
    with get_db() as conn:
        rows = conn.cursor().execute(_payment_proof_select_sql() + where + ' ORDER BY pp.id DESC', params).fetchall()

    if not rows:
        return jsonify({'success': False, 'error': 'Tidak ada data bukti pembayaran untuk filter ini'}), 404

    headers = [
        'ID Bukti', 'Tanggal Upload', 'Tanggal Update', 'Status Bukti', 'Kecocokan Order',
        'Order ID', 'ID Order Internal', 'Nama Customer', 'Nomor WA Pengirim', 'HP Order',
        'Produk', 'Total Order', 'Metode Pembayaran Order', 'Status Pembayaran Order',
        'Status Order', 'Status Pengiriman', 'Amount Terdeteksi', 'Caption/Pesan',
        'Media URL', 'Tipe Media', 'Catatan Reviewer', 'Kurir', 'Layanan', 'Resi'
    ]
    status_labels = {'pending': 'Menunggu cek', 'valid': 'Valid', 'invalid': 'Tidak valid'}

    def media_url(row):
        value = row['media_url'] or ''
        if value.startswith('/'):
            return request.host_url.rstrip('/') + value
        return value

    def export_row(row):
        payment_method = _payment_method_label(row['payment_method'] or 'unknown')
        return [
            row['id'], row['created_at'], row['updated_at'], status_labels.get(row['status'], row['status'] or '-'),
            'Sudah cocok order' if row['order_id'] else 'Belum cocok order',
            row['public_order_id'] or row['order_id'] or '', row['order_id'] or '', row['user_name'] or '',
            row['user_number'], row['phone'] or '', row['product'] or '', row['total'] or '', payment_method,
            row['payment_status'] or '', row['order_status'] or '', row['fulfillment_status'] or '',
            row['amount'] or '', row['caption'] or '', media_url(row), row['mime_type'] or '',
            row['reviewer_note'] or '', row['courier'] or '', row['shipping_service'] or '', row['tracking_number'] or ''
        ]

    date_label = ''
    if start_date and end_date:
        date_label = start_date if start_date == end_date else f'{start_date}_sd_{end_date}'
    elif start_date:
        date_label = f'mulai_{start_date}'
    elif end_date:
        date_label = f'sampai_{end_date}'
    else:
        date_label = datetime.now().strftime('%Y-%m-%d')

    filename_parts = ['bukti-pembayaran']
    if status:
        filename_parts.append({'pending': 'menunggu', 'valid': 'valid', 'invalid': 'tidak-valid'}[status])
    if match_status:
        filename_parts.append({'matched': 'sudah-cocok', 'unmatched': 'belum-cocok'}[match_status])
    filename_parts.append(date_label)

    if export_format == 'csv':
        text_output = io.StringIO()
        writer = csv.writer(text_output)
        writer.writerow(headers)
        for row in rows:
            writer.writerow(export_row(row))
        output = io.BytesIO(text_output.getvalue().encode('utf-8-sig'))
        output.seek(0)
        filename = '-'.join(filename_parts) + '.csv'
        current_app.logger.info(f"Export payment proofs CSV: {len(rows)} rows exported")
        return send_file(output, mimetype='text/csv; charset=utf-8', as_attachment=True, download_name=filename)

    try:
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    except ImportError:
        return jsonify({'success': False, 'error': 'Library openpyxl belum terinstall. Jalankan: pip install openpyxl'}), 500

    wb = Workbook()
    ws = wb.active
    ws.title = 'Bukti Pembayaran'
    header_font = Font(bold=True, color='FFFFFF')
    header_fill = PatternFill(start_color='2563EB', end_color='2563EB', fill_type='solid')
    header_align = Alignment(horizontal='center', vertical='center', wrap_text=True)
    thin_border = Border(
        left=Side(style='thin'), right=Side(style='thin'),
        top=Side(style='thin'), bottom=Side(style='thin')
    )

    ws.append(headers)
    for col_num, header in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_num)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = header_align
        cell.border = thin_border

    for row in rows:
        ws.append(export_row(row))

    for col in ws.columns:
        max_length = 0
        column = col[0].column_letter
        for cell in col:
            cell.alignment = Alignment(vertical='top', wrap_text=True)
            cell.border = thin_border
            try:
                max_length = max(max_length, len(str(cell.value or '')))
            except Exception:
                pass
        ws.column_dimensions[column].width = min(max_length + 2, 52)

    ws.freeze_panes = 'A2'
    ws.auto_filter.ref = ws.dimensions
    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    filename = '-'.join(filename_parts) + '.xlsx'
    current_app.logger.info(f"Export payment proofs XLS: {len(rows)} rows exported")
    return send_file(
        output,
        mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        as_attachment=True,
        download_name=filename
    )


@operations_bp.route('/api/payment-proofs/<int:proof_id>/match-order', methods=['POST'])
@login_required
def match_payment_proof_order(proof_id):
    data = request.json or {}
    order_ref = str(data.get('order_ref') or data.get('order_id') or '').strip().lstrip('#')[:80]
    if not order_ref:
        return jsonify({'success': False, 'error': 'Nomor order wajib diisi'}), 400

    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        c = conn.cursor()
        proof = c.execute('SELECT id, status FROM payment_proofs WHERE id=?', (proof_id,)).fetchone()
        if not proof:
            return jsonify({'success': False, 'error': 'bukti transfer tidak ditemukan'}), 404

        order = c.execute('SELECT * FROM orders WHERE UPPER(public_order_id)=UPPER(?) LIMIT 1', (order_ref,)).fetchone()
        if not order and order_ref.isdigit():
            order = c.execute('SELECT * FROM orders WHERE id=? LIMIT 1', (int(order_ref),)).fetchone()
        if not order:
            like = f"%{order_ref}%"
            rows = c.execute(
                """SELECT * FROM orders
                   WHERE status IN ('new', 'process')
                     AND payment_status IN ('unpaid', 'waiting_verification', 'rejected')
                     AND (user_name LIKE ? OR phone LIKE ? OR user_number LIKE ?)
                   ORDER BY id DESC
                   LIMIT 2""",
                (like, like, like),
            ).fetchall()
            if len(rows) == 1:
                order = rows[0]
            elif len(rows) > 1:
                return jsonify({'success': False, 'error': 'ditemukan lebih dari satu order, pakai OID agar tepat'}), 409
        if not order:
            return jsonify({'success': False, 'error': 'order tidak ditemukan'}), 404
        order_status = (order['status'] or 'new').lower()
        payment_status = (order['payment_status'] or 'unpaid').lower()
        if order_status == 'cancelled':
            return jsonify({'success': False, 'error': 'order sudah dibatalkan'}), 409
        if order_status not in {'new', 'process'}:
            return jsonify({'success': False, 'error': 'order sudah selesai, tidak bisa dipakai untuk bukti baru'}), 409
        if payment_status == 'paid':
            return jsonify({'success': False, 'error': 'order sudah paid, tidak bisa dipakai untuk bukti baru'}), 409

        c.execute('UPDATE payment_proofs SET order_id=?, updated_at=? WHERE id=?', (order['id'], now, proof_id))
        if proof['status'] == 'pending' and (order['payment_status'] or 'unpaid') == 'unpaid':
            c.execute('UPDATE orders SET payment_status=?, updated_at=? WHERE id=?', ('waiting_verification', now, order['id']))
        matched = c.execute("""SELECT pp.*, o.public_order_id, o.user_name, o.phone, o.product, o.total, o.status AS order_status
               FROM payment_proofs pp
               LEFT JOIN orders o ON o.id = pp.order_id
               WHERE pp.id=? LIMIT 1""", (proof_id,)).fetchone()
    return jsonify({'success': True, 'proof': dict(matched), 'order_id': order['id'], 'public_order_id': order['public_order_id'] or order['id']})


@operations_bp.route('/api/payment-proofs/<int:proof_id>', methods=['PUT'])
@login_required
def update_payment_proof(proof_id):
    data = request.json or {}
    status = str(data.get('status') or '').strip()
    note = str(data.get('reviewer_note') or '').strip()[:500]
    if status not in {'pending', 'valid', 'invalid'}:
        return jsonify({'success': False, 'error': 'status tidak valid'}), 400
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    wa_sent = False
    wa_error = ''
    with get_db() as conn:
        c = conn.cursor()
        proof = c.execute('SELECT id, order_id, user_number, status FROM payment_proofs WHERE id=?', (proof_id,)).fetchone()
        if not proof:
            return jsonify({'success': False, 'error': 'bukti transfer tidak ditemukan'}), 404
        c.execute('UPDATE payment_proofs SET status=?, reviewer_note=?, updated_at=? WHERE id=?',
                  (status, note, now, proof_id))
        if proof['order_id']:
            next_payment = 'paid' if status == 'valid' else ('rejected' if status == 'invalid' else 'waiting_verification')
            c.execute('UPDATE orders SET payment_status=?, updated_at=? WHERE id=?',
                      (next_payment, now, proof['order_id']))
        should_notify = status in {'valid', 'invalid'} and proof['status'] != status
        message = _payment_status_message(status) if should_notify else ''
        if message:
            wa_sent, wa_error = _send_wa_message(proof['user_number'], message)
            if wa_sent:
                c.execute('INSERT INTO conversation_history (user_number, role, content, timestamp) VALUES (?, ?, ?, ?)',
                          (proof['user_number'], 'assistant', message, now))
            else:
                current_app.logger.warning(f"Payment proof #{proof_id} WA notification failed: {wa_error}")
    return jsonify({'success': True, 'wa_sent': wa_sent, 'wa_error': wa_error})


@operations_bp.route('/api/conversation/history/<user_number>', methods=['GET'])
@require_internal_auth
def get_conversation_history(user_number):
    limit = request.args.get('limit', 10, type=int)
    limit = min(max(limit, 1), 100)
    variants = wa_number_variants(user_number)
    placeholders = ','.join(['?'] * len(variants))
    with get_db() as conn:
        c = conn.cursor()
        c.execute(f'''SELECT role, content, timestamp FROM conversation_history
                     WHERE user_number IN ({placeholders}) ORDER BY id DESC LIMIT ?''', (*variants, limit))
        history = list(reversed([dict(row) for row in c.fetchall()]))
    return jsonify(history)


@operations_bp.route('/api/conversation/history', methods=['POST'])
@require_internal_auth
def save_conversation_history():
    data = request.json
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    user_number = normalize_wa_number(data.get('user_number'))
    with get_db() as conn:
        c = conn.cursor()
        role = data.get('role')
        content = data.get('content')
        timestamp = data.get('timestamp', now)
        c.execute('INSERT INTO conversation_history (user_number, role, content, timestamp) VALUES (?, ?, ?, ?)',
                  (user_number, role, content, timestamp))
        if role == 'user':
            _lead_upsert(c, user_number, user_message=content, timestamp=timestamp, source='WhatsApp', actor='System')
        elif role == 'assistant':
            _lead_upsert(c, user_number, ai_response=content, timestamp=timestamp, source='WhatsApp', actor='System')
    return jsonify({'success': True})


@operations_bp.route('/api/conversation/history/<user_number>', methods=['DELETE'])
@require_internal_auth
def clear_conversation_history(user_number):
    variants = wa_number_variants(user_number)
    placeholders = ','.join(['?'] * len(variants))
    with get_db() as conn:
        c = conn.cursor()
        c.execute(f'DELETE FROM conversation_history WHERE user_number IN ({placeholders})', variants)
    return jsonify({'success': True})


@operations_bp.route('/api/customer-profile/<user_number>', methods=['GET'])
@require_internal_auth
def get_customer_profile(user_number):
    normalized = normalize_wa_number(user_number)
    variants = wa_number_variants(user_number)
    placeholders = ','.join(['?'] * len(variants))
    with get_db() as conn:
        c = conn.cursor()
        c.execute(f'''SELECT user_number, profile_json, summary, updated_at
                      FROM customer_profiles
                      WHERE user_number IN ({placeholders})
                      ORDER BY CASE WHEN user_number=? THEN 0 ELSE 1 END
                      LIMIT 1''', (*variants, normalized))
        row = c.fetchone()

    if not row:
        return jsonify({'user_number': normalized, 'profile': {}, 'summary': '', 'updated_at': ''})

    try:
        profile = json.loads(row['profile_json'] or '{}')
    except Exception:
        profile = {}
    return jsonify({
        'user_number': normalized,
        'stored_user_number': row['user_number'],
        'profile': profile,
        'summary': row['summary'] or '',
        'updated_at': row['updated_at'] or '',
    })


@operations_bp.route('/api/customer-profile/<user_number>', methods=['POST'])
@require_internal_auth
def update_customer_profile(user_number):
    data = request.json or {}
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    normalized = normalize_wa_number(user_number)
    variants = wa_number_variants(user_number)
    placeholders = ','.join(['?'] * len(variants))
    updates = data.get('profile_updates') or data.get('profile') or {}
    summary = data.get('summary')

    with get_db() as conn:
        c = conn.cursor()
        c.execute(f'''SELECT user_number, profile_json, summary, created_at
                      FROM customer_profiles
                      WHERE user_number IN ({placeholders})
                      ORDER BY CASE WHEN user_number=? THEN 0 ELSE 1 END
                      LIMIT 1''', (*variants, normalized))
        row = c.fetchone()

        if row:
            try:
                current = json.loads(row['profile_json'] or '{}')
            except Exception:
                current = {}
            merged = merge_profile(current, updates)
            next_summary = summary if summary is not None else (row['summary'] or '')
            c.execute(f'''DELETE FROM customer_profiles
                          WHERE user_number IN ({placeholders}) AND user_number != ?''',
                      (*variants, normalized))
            c.execute('''INSERT OR REPLACE INTO customer_profiles
                         (user_number, profile_json, summary, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?)''',
                      (normalized, json.dumps(merged, ensure_ascii=False), next_summary, row['created_at'] or now, now))
        else:
            merged = merge_profile({}, updates)
            c.execute('''INSERT INTO customer_profiles
                         (user_number, profile_json, summary, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?)''',
                      (normalized, json.dumps(merged, ensure_ascii=False), summary or '', now, now))

    return jsonify({'success': True, 'profile': merged})


@operations_bp.route('/api/customer-memory/<user_number>', methods=['DELETE'])
@login_required
def reset_customer_memory(user_number):
    normalized = normalize_wa_number(user_number)
    if not normalized:
        return jsonify({'success': False, 'error': 'Nomor WA tidak valid'}), 400
    variants = wa_number_variants(user_number)
    placeholders = ','.join(['?'] * len(variants))

    with get_db() as conn:
        c = conn.cursor()
        c.execute(f'DELETE FROM conversation_history WHERE user_number IN ({placeholders})', variants)
        history_deleted = c.rowcount
        c.execute(f'DELETE FROM customer_profiles WHERE user_number IN ({placeholders})', variants)
        profile_deleted = c.rowcount

    current_app.logger.info(f"Customer memory reset: {normalized}")
    return jsonify({
        'success': True,
        'user_number': normalized,
        'history_deleted': history_deleted,
        'profile_deleted': profile_deleted,
    })


@operations_bp.route('/api/analytics', methods=['GET'])
@login_required
def get_analytics():
    allowed_days = {1, 7, 30, 90}
    days = request.args.get('days', 7, type=int)
    if days not in allowed_days:
        days = 7
    today = datetime.now().strftime('%Y-%m-%d')
    period_start = (datetime.now() - timedelta(days=days - 1)).strftime('%Y-%m-%d')
    with get_db() as conn:
        c = conn.cursor()
        c.execute("SELECT COUNT(*) FROM conversation_history WHERE role='user' AND DATE(timestamp) >= DATE(?)", (period_start,))
        total = c.fetchone()[0]
        c.execute("SELECT COUNT(*) FROM conversation_history WHERE role='user' AND timestamp LIKE ?", (today + '%',))
        today_count = c.fetchone()[0]
        c.execute("SELECT COUNT(DISTINCT user_number) FROM conversation_history WHERE role='user' AND DATE(timestamp) >= DATE(?)", (period_start,))
        unique_users = c.fetchone()[0]
        c.execute("""SELECT DATE(timestamp) as day, COUNT(*) as count FROM conversation_history
                     WHERE role='user' AND DATE(timestamp) >= DATE(?) GROUP BY day ORDER BY day""", (period_start,))
        daily = [{'day': r[0], 'count': r[1]} for r in c.fetchall()]
        c.execute("""SELECT user_number, COUNT(*) as count FROM conversation_history
                     WHERE role='user' AND DATE(timestamp) >= DATE(?) GROUP BY user_number ORDER BY count DESC LIMIT 5""", (period_start,))
        top_users = [{'number': r[0], 'count': r[1]} for r in c.fetchall()]

        # Tambahan metrik bisnis
        c.execute("SELECT COUNT(*) FROM leads WHERE DATE(COALESCE(NULLIF(first_seen_at, ''), created_at)) >= DATE(?)", (period_start,))
        total_leads = c.fetchone()[0]
        c.execute("SELECT COUNT(*) FROM closings WHERE DATE(COALESCE(NULLIF(timestamp, ''), created_at)) >= DATE(?)", (period_start,))
        total_closings = c.fetchone()[0]
        c.execute("SELECT COUNT(*) FROM human_handoffs WHERE DATE(COALESCE(NULLIF(created_at, ''), updated_at)) >= DATE(?)", (period_start,))
        total_handoffs = c.fetchone()[0]

    return jsonify({
        'total': total, 'today': today_count, 'unique_users': unique_users,
        'daily': daily, 'top_users': top_users,
        'total_leads': total_leads, 'total_closings': total_closings, 'total_handoffs': total_handoffs,
        'days': days, 'period_start': period_start, 'period_end': today,
        'funnel': [
            {'label': 'Chat', 'value': total},
            {'label': 'Lead', 'value': total_leads},
            {'label': 'Closing', 'value': total_closings},
        ]
    })


@operations_bp.route('/api/logs', methods=['GET'])
@login_required
def get_logs():
    page = request.args.get('page', 1, type=int)
    limit = 20
    offset = (page - 1) * limit
    with get_db() as conn:
        c = conn.cursor()
        c.execute("""
            SELECT
                user_msg.id,
                user_msg.timestamp,
                user_msg.user_number,
                user_msg.content AS user_message,
                COALESCE((
                    SELECT assistant_msg.content
                    FROM conversation_history assistant_msg
                    WHERE assistant_msg.user_number = user_msg.user_number
                      AND assistant_msg.role = 'assistant'
                      AND assistant_msg.id > user_msg.id
                      AND assistant_msg.id < COALESCE((
                          SELECT next_user.id
                          FROM conversation_history next_user
                          WHERE next_user.user_number = user_msg.user_number
                            AND next_user.role = 'user'
                            AND next_user.id > user_msg.id
                          ORDER BY next_user.id ASC
                          LIMIT 1
                      ), 9223372036854775807)
                    ORDER BY assistant_msg.id ASC
                    LIMIT 1
                ), '') AS ai_response,
                '' AS kb_context
            FROM conversation_history user_msg
            WHERE user_msg.role = 'user'
            ORDER BY user_msg.id DESC
            LIMIT ? OFFSET ?
        """, (limit, offset))
        logs = []
        for row in c.fetchall():
            item = dict(row)
            if not (item.get('ai_response') or '').strip():
                paired = c.execute("""
                    SELECT ai_response
                    FROM conversation_logs
                    WHERE user_number = ?
                      AND LOWER(TRIM(user_message)) = LOWER(TRIM(?))
                      AND IFNULL(TRIM(ai_response), '') != ''
                    ORDER BY ABS((julianday(timestamp) - julianday(?)) * 86400) ASC
                    LIMIT 1
                """, (item['user_number'], item['user_message'], item['timestamp'])).fetchone()
                if paired:
                    item['ai_response'] = paired['ai_response']
            logs.append(item)
        c.execute("SELECT COUNT(*) FROM conversation_history WHERE role='user'")
        total = c.fetchone()[0]
    return jsonify({'logs': logs, 'total': total, 'page': page})


@operations_bp.route('/api/log-conversation', methods=['POST'])
@require_internal_auth
def log_conversation():
    data = request.json
    with get_db() as conn:
        c = conn.cursor()
        c.execute('''INSERT INTO conversation_logs (timestamp, user_number, user_message, ai_response, kb_context) VALUES (?, ?, ?, ?, ?)''',
                  (data.get('timestamp'), data.get('user_number'),
                   data.get('user_message'), data.get('ai_response'), data.get('kb_context', '')))
        _lead_upsert(c, data.get('user_number'), user_message=data.get('user_message'),
                     ai_response=data.get('ai_response'), timestamp=data.get('timestamp'), source='WhatsApp', actor='System')
    _log_event(
        'conversation_logged',
        userNumber=data.get('user_number'),
        userMessageLength=len(str(data.get('user_message') or '')),
        aiResponseLength=len(str(data.get('ai_response') or '')),
    )
    return jsonify({'success': True})


LEAD_STATUSES = {'Leads', 'Repeat Order', 'Closing', 'Follow Up', 'Loss', 'Tidak Closing'}
LEAD_PRIORITIES = {'Segera Follow Up', 'Follow Up Normal', 'Pantau Dulu'}
LEAD_CUSTOMER_TYPES = {'new', 'ordered'}
LEAD_ACTIVITY_STATUSES = {'active', 'warm', 'loss'}
LEAD_ACTIVE_DAYS = 30
LEAD_LOSS_DAYS = 90
LEGACY_LEAD_STATUS_MAP = {
    'Baru': 'Leads',
    'Konsultasi': 'Follow Up',
    'Tanya Harga': 'Follow Up',
    'Cek Ongkir': 'Follow Up',
    'Minat Order': 'Closing',
    'Menunggu Data': 'Closing',
    'Jadi Order': 'Repeat Order',
    'Tidak Lanjut': 'Tidak Closing',
    'Tidak Closing': 'Tidak Closing',
}


def _lead_now():
    return datetime.now(timezone(timedelta(hours=7))).strftime('%Y-%m-%d %H:%M:%S')


def _clean_lead_text(value, limit=1200):
    text = re.sub(r'\s+', ' ', str(value or '').strip())
    return text[:limit]


def _lead_number(value):
    number = normalize_wa_number(value)
    return number or str(value or '').strip()


def _lead_normalize_status(value):
    text = _clean_lead_text(value, 40)
    if text in LEAD_STATUSES:
        return text
    return LEGACY_LEAD_STATUS_MAP.get(text, '')


def _lead_infer_status(text, has_completed_order=False):
    if has_completed_order:
        return 'Repeat Order'
    lower = str(text or '').lower()
    if re.search(r'\b(nanti\s+saya\s+isi|isi\s+data|data\s+dulu|format\s+order|mau\s+order|mau\s+beli|checkout|cod|transfer|ambil\s+\d|mau\s+\d|pesan\s+\d|konfirmasi)\b', lower):
        return 'Closing'
    if re.search(r'\b(ongkir|kecamatan|kabupaten|provinsi|kota|alamat\s+kirim|cek\s+ongkir|harga|harganya|berapa|promo|paket|diskon|price|konsultasi|keluhan|pegal|linu|nyeri|sendi|lutut|kaki|pinggang|kebas|kesemutan|asam\s+urat|rematik|stamina|manfaat|khasiat|cara\s+(minum|konsumsi))\b', lower):
        return 'Follow Up'
    return 'Leads'


def _lead_parse_date(value):
    text = str(value or '').strip()[:10]
    if not text:
        return None
    try:
        return datetime.strptime(text, '%Y-%m-%d').date()
    except ValueError:
        return None


def _lead_period_range(period, start_date='', end_date=''):
    today = datetime.now(timezone(timedelta(hours=7))).date()
    period = str(period or 'month').strip().lower()
    if period == 'day':
        start = end = today
    elif period == 'week':
        start = today - timedelta(days=today.weekday())
        end = start + timedelta(days=6)
    elif period == 'year':
        start = today.replace(month=1, day=1)
        end = today.replace(month=12, day=31)
    elif period == 'all':
        return '', ''
    elif period == 'custom':
        start = _lead_parse_date(start_date)
        end = _lead_parse_date(end_date)
        return (start.isoformat() if start else ''), (end.isoformat() if end else '')
    else:
        start = today.replace(day=1)
        if start.month == 12:
            end = start.replace(year=start.year + 1, month=1, day=1) - timedelta(days=1)
        else:
            end = start.replace(month=start.month + 1, day=1) - timedelta(days=1)
    return start.isoformat(), end.isoformat()


def _lead_date_in_range(value, start_date='', end_date=''):
    if not start_date and not end_date:
        return True
    date_value = _lead_parse_date(value)
    if not date_value:
        return False
    start = _lead_parse_date(start_date)
    end = _lead_parse_date(end_date)
    if start and date_value < start:
        return False
    if end and date_value > end:
        return False
    return True


def _lead_infer_priority(status, text):
    if status == 'Closing':
        return 'Segera Follow Up'
    if status in {'Follow Up', 'Repeat Order'}:
        return 'Follow Up Normal'
    if status in {'Loss', 'Tidak Closing'}:
        return 'Pantau Dulu'
    return 'Pantau Dulu'


def _lead_days_since(value):
    date_value = _lead_parse_date(value)
    if not date_value:
        return None
    today = datetime.now(timezone(timedelta(hours=7))).date()
    return max((today - date_value).days, 0)


def _lead_activity_status(days_since):
    if days_since is None:
        return 'loss'
    if days_since <= LEAD_ACTIVE_DAYS:
        return 'active'
    if days_since <= LEAD_LOSS_DAYS:
        return 'warm'
    return 'loss'


def _lead_order_metrics(cursor):
    rows = cursor.execute('''SELECT id, user_number, phone, status, fulfillment_status, payment_status, timestamp, updated_at
                             FROM orders
                             WHERE COALESCE(status, '') != 'cancelled' ''').fetchall()
    completed = {}
    active = {}
    for row in rows:
        order_at = row['timestamp'] or row['updated_at'] or ''
        is_completed = row['status'] == 'done' or row['fulfillment_status'] == 'delivered' or row['payment_status'] == 'paid'
        is_active = row['status'] == 'process'
        for key in ('user_number', 'phone'):
            for variant in wa_number_variants(row[key]):
                if is_completed:
                    current = completed.get(variant)
                    if not current or (order_at, row['id']) > (current.get('last_order_at') or '', current.get('last_order_id') or 0):
                        completed[variant] = {
                            'last_order_at': order_at,
                            'last_order_id': row['id'],
                        }
                if is_active:
                    active_metric = active.setdefault(variant, {'ids': set(), 'last_order_at': '', 'last_order_id': 0})
                    active_metric['ids'].add(row['id'])
                    if (order_at, row['id']) > (active_metric.get('last_order_at') or '', active_metric.get('last_order_id') or 0):
                        active_metric['last_order_at'] = order_at
                        active_metric['last_order_id'] = row['id']
    return completed, active


def _lead_completed_order_metrics(cursor):
    completed, _active = _lead_order_metrics(cursor)
    return completed


def _lead_completed_order_numbers(cursor):
    return set(_lead_completed_order_metrics(cursor).keys())


def _lead_active_order_total(cursor):
    row = cursor.execute("SELECT COUNT(*) AS count FROM orders WHERE status='process'").fetchone()
    return int(row['count'] if row else 0)


def _lead_attach_customer_metrics(cursor, items):
    completed_order_metrics, active_order_counts = _lead_order_metrics(cursor)
    now = _lead_now()
    for item in items:
        variants = wa_number_variants(item.get('user_number'))
        order_metric = next((completed_order_metrics[variant] for variant in variants if variant in completed_order_metrics), None)
        active_order_ids = set()
        latest_active_order_at = ''
        for variant in variants:
            active_metric = active_order_counts.get(variant) or {}
            active_order_ids.update(active_metric.get('ids') or set())
            latest_active_order_at = max(latest_active_order_at, active_metric.get('last_order_at') or '')
        active_order_count = len(active_order_ids)
        has_active_order = active_order_count > 0
        has_completed_order = bool(order_metric)
        days_since_activity = _lead_days_since(item.get('last_activity'))
        days_since_order = _lead_days_since(order_metric.get('last_order_at')) if order_metric else None
        is_loss = has_completed_order and days_since_order is not None and days_since_order >= LEAD_LOSS_DAYS
        previous_status = item.get('status') or 'Leads'
        if has_active_order:
            item['status'] = 'Closing'
            item['priority'] = _lead_infer_priority('Closing', '')
            if previous_status != 'Closing':
                cursor.execute('''UPDATE leads
                                  SET status='Closing', priority=?, last_stage_changed_at=?, updated_at=?
                                  WHERE user_number=? AND COALESCE(status, '') != 'Closing' ''',
                               (item['priority'], now, now, item['user_number']))
                if cursor.rowcount:
                    cursor.execute('''INSERT INTO lead_events (user_number, from_status, to_status, reason, actor, message, created_at)
                                      VALUES (?, ?, 'Closing', ?, 'System', ?, ?)''',
                                   (item['user_number'], previous_status, 'Ada pesanan aktif di menu Pesanan', 'Auto update Closing dari data pesanan', now))
        elif is_loss:
            item['status'] = 'Loss'
            item['priority'] = _lead_infer_priority('Loss', '')
            if previous_status != 'Loss':
                cursor.execute('''UPDATE leads
                                  SET status='Loss', priority=?, last_stage_changed_at=?, updated_at=?
                                  WHERE user_number=? AND COALESCE(status, '') != 'Loss' ''',
                               (item['priority'], now, now, item['user_number']))
                if cursor.rowcount:
                    cursor.execute('''INSERT INTO lead_events (user_number, from_status, to_status, reason, actor, message, created_at)
                                      VALUES (?, ?, 'Loss', ?, 'System', ?, ?)''',
                                   (item['user_number'], previous_status, 'Tidak ada pembelian ulang selama 3 bulan', 'Auto update Loss 90 hari tanpa repeat order', now))
        elif previous_status == 'Loss' and has_completed_order:
            item['status'] = 'Repeat Order'
            item['priority'] = _lead_infer_priority('Repeat Order', '')
            cursor.execute('''UPDATE leads
                              SET status='Repeat Order', priority=?, last_stage_changed_at=?, updated_at=?
                              WHERE user_number=? AND status='Loss' ''',
                           (item['priority'], now, now, item['user_number']))
            if cursor.rowcount:
                cursor.execute('''INSERT INTO lead_events (user_number, from_status, to_status, reason, actor, message, created_at)
                                  VALUES (?, 'Loss', 'Repeat Order', ?, 'System', ?, ?)''',
                               (item['user_number'], 'Customer sudah melakukan pembelian ulang', 'Auto update dari Loss ke Repeat Order', now))
        item['has_active_order'] = has_active_order
        item['active_order_count'] = active_order_count
        item['has_completed_order'] = has_completed_order
        item['customer_type'] = 'ordered' if has_completed_order else 'new'
        item['activity_status'] = 'loss' if is_loss else _lead_activity_status(days_since_activity)
        item['days_since_last_activity'] = days_since_activity
        item['days_since_last_order'] = days_since_order
        item['last_active_order_at'] = latest_active_order_at
        item['last_completed_order_at'] = order_metric.get('last_order_at') if order_metric else ''
        item['sort_at'] = _lead_sort_value(item)
    return items


def _lead_order_flags(cursor, user_number):
    variants = wa_number_variants(user_number)
    if not variants:
        return False, False
    placeholders = ','.join(['?'] * len(variants))
    row = cursor.execute(
        f'''SELECT
              SUM(CASE WHEN COALESCE(status, '') != 'cancelled' THEN 1 ELSE 0 END) AS any_order,
              SUM(CASE WHEN status='done' OR fulfillment_status='delivered' OR payment_status='paid' THEN 1 ELSE 0 END) AS completed_order
            FROM orders
            WHERE user_number IN ({placeholders}) OR phone IN ({placeholders})''',
        (*variants, *variants),
    ).fetchone()
    return bool(row and row['any_order']), bool(row and row['completed_order'])


def _lead_upsert(cursor, user_number, user_message='', ai_response='', timestamp='', source='WhatsApp', actor='System'):
    normalized = _lead_number(user_number)
    if not normalized:
        return None
    now = timestamp or _lead_now()
    user_message = _lead_short(user_message, 500)
    ai_response = _lead_short(ai_response, 500)
    any_order, completed_order = _lead_order_flags(cursor, normalized)
    context = ' '.join([user_message, ai_response])
    inferred_status = _lead_infer_status(context, completed_order)
    inferred_priority = _lead_infer_priority(inferred_status, context)
    existing = cursor.execute('SELECT * FROM leads WHERE user_number=? LIMIT 1', (normalized,)).fetchone()

    if existing:
        previous_status = _lead_normalize_status(existing['status']) or 'Leads'
        manual_note = existing['cs_note'] or ''
        archived = int(existing['archived'] or 0)
        current_message_count = int(existing['message_count'] or 0)
        status = previous_status
        if actor != 'CS' and (not manual_note or inferred_status in {'Closing', 'Repeat Order'} or previous_status == 'Leads'):
            status = inferred_status
        priority = _lead_infer_priority(status, context)
        summary = existing['summary'] or ''
        if user_message:
            summary = _lead_short(user_message, 260)
        cursor.execute('''UPDATE leads SET
                         status=?, priority=?, source=?, last_activity=?,
                         last_user_message=COALESCE(NULLIF(?, ''), last_user_message),
                         last_ai_response=COALESCE(NULLIF(?, ''), last_ai_response),
                         summary=COALESCE(NULLIF(?, ''), summary),
                         message_count=?,
                         last_stage_changed_at=CASE WHEN status != ? THEN ? ELSE last_stage_changed_at END,
                         updated_at=?
                         WHERE user_number=?''',
                      (status, priority, source, now, user_message, ai_response, summary,
                       current_message_count + (1 if user_message else 0), status, now, now, normalized))
        if status != previous_status:
            cursor.execute('''INSERT INTO lead_events (user_number, from_status, to_status, reason, actor, message, created_at)
                              VALUES (?, ?, ?, ?, ?, ?, ?)''',
                           (normalized, previous_status, status, 'Auto update dari chat masuk', actor, user_message, now))
    else:
        summary = _lead_short(user_message or ai_response or 'Lead baru dari WhatsApp.', 260)
        cursor.execute('''INSERT INTO leads
                         (user_number, status, priority, cs_note, archived, source, first_seen_at, last_activity,
                          last_user_message, last_ai_response, summary, message_count, last_stage_changed_at, created_at, updated_at)
                         VALUES (?, ?, ?, '', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                      (normalized, inferred_status, inferred_priority, source, now, now,
                       user_message, ai_response, summary, 1 if user_message else 0, now, now, now))
        cursor.execute('''INSERT INTO lead_events (user_number, from_status, to_status, reason, actor, message, created_at)
                          VALUES (?, '', ?, ?, ?, ?, ?)''',
                       (normalized, inferred_status, 'Lead baru dari chat masuk', actor, user_message, now))
    return normalized


def _lead_backfill_from_history(cursor):
    items = _lead_build_items(cursor)
    for item in items:
        existing = cursor.execute('SELECT user_number FROM leads WHERE user_number=? LIMIT 1', (item['user_number'],)).fetchone()
        if existing:
            continue
        now = item.get('last_activity') or _lead_now()
        status = _lead_normalize_status(item.get('status')) or 'Leads'
        priority = item.get('priority') or _lead_infer_priority(status, '')
        cursor.execute('''INSERT INTO leads
                         (user_number, status, priority, cs_note, archived, source, first_seen_at, last_activity,
                          last_user_message, last_ai_response, summary, message_count, last_stage_changed_at, created_at, updated_at)
                         VALUES (?, ?, ?, ?, ?, 'WhatsApp', ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
                      (item['user_number'], status, priority, item.get('cs_note') or '', int(item.get('archived') or 0),
                       now, now, item.get('last_user_message') or '', item.get('last_ai_response') or '',
                       item.get('summary') or '', int(item.get('message_count') or 0), now, now, now))



def _lead_sort_value(item):
    return max(
        str(item.get(key) or '')
        for key in ('last_activity', 'last_active_order_at', 'last_completed_order_at', 'updated_at', 'created_at')
    )


def _lead_table_items(cursor):
    rows = cursor.execute('SELECT * FROM leads ORDER BY COALESCE(NULLIF(last_activity, ""), updated_at, created_at) DESC').fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item['status'] = _lead_normalize_status(item.get('status')) or 'Leads'
        item['priority'] = item.get('priority') or _lead_infer_priority(item['status'], '')
        item['last_activity'] = item.get('last_activity') or item.get('updated_at') or item.get('created_at') or ''
        item['message_count'] = int(item.get('message_count') or 0)
        item['sort_at'] = _lead_sort_value(item)
        items.append(item)
    return items


def _lead_short(value, limit=180):
    text = _clean_lead_text(value, limit + 40)
    return text[:limit].rstrip() + ('...' if len(text) > limit else '')


def _lead_public_text(value, limit=160):
    text = re.sub(r'Update terakhir \([^)]*\):.*', ' ', str(value or ''), flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r'\b(customer_context|active_flow|active_stage|last_question_id|pending_slot|last_offer_type|state_confidence|conversation_mode)\s*:[^;\n]*;?', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    return text[:limit]


def _lead_profile_summary(row):
    try:
        profile = json.loads(row['profile_json'] or '{}')
    except Exception:
        profile = {}
    parts = []
    complaint = _lead_public_text(profile.get('complaint_detail') or profile.get('complaint'), 130)
    duration = _lead_public_text(profile.get('duration'), 60)
    product = _lead_public_text(profile.get('pending_order_product'), 90)
    payment = _lead_public_text(profile.get('pending_order_payment'), 40)
    total = _lead_public_text(profile.get('pending_order_total'), 40)
    if complaint:
        parts.append('Keluhan: ' + complaint)
    if duration:
        parts.append('Durasi: ' + duration)
    if product:
        parts.append('Minat: ' + product)
    if payment:
        parts.append('Pembayaran: ' + payment)
    if total:
        parts.append('Total: ' + total)
    if parts:
        return _lead_short(' | '.join(parts), 260)

    raw_summary = re.sub(r'Update terakhir \([^)]*\):[^\n]*(\n|$)', ' ', row['summary'] or '')
    raw_summary = re.sub(r'\b(active_flow|active_stage|last_question_id|pending_slot|last_offer_type|state_confidence|conversation_mode)\s*:[^;\n]*;?', ' ', raw_summary)
    return _lead_short(raw_summary, 260)


def _lead_build_items(cursor):
    active_order_numbers = set()
    completed_order_numbers = set()
    order_rows = cursor.execute('''SELECT user_number, phone, status, fulfillment_status, payment_status FROM orders
                                  WHERE COALESCE(status, '') != 'cancelled' ''').fetchall()
    for row in order_rows:
        is_completed = row['status'] == 'done' or row['fulfillment_status'] in {'delivered'} or row['payment_status'] == 'paid'
        is_active = row['status'] == 'process'
        for key in ('user_number', 'phone'):
            number = _lead_number(row[key])
            if not number:
                continue
            if is_completed:
                completed_order_numbers.add(number)
            if is_active:
                active_order_numbers.add(number)

    manual_rows = cursor.execute('SELECT * FROM leads').fetchall()
    manual = {_lead_number(row['user_number']): dict(row) for row in manual_rows if _lead_number(row['user_number'])}

    items = {}

    def ensure(number):
        number = _lead_number(number)
        if not number:
            return None
        if number not in items:
            row = manual.get(number, {})
            manual_status = _lead_normalize_status(row.get('status'))
            items[number] = {
                'user_number': number,
                'status': manual_status,
                'priority': row.get('priority') or '',
                'cs_note': row.get('cs_note') or '',
                'archived': int(row.get('archived') or 0),
                'summary': '',
                'last_user_message': '',
                'last_ai_response': '',
                'last_activity': '',
                'message_count': 0,
                'has_completed_order': number in completed_order_numbers,
            }
        return items[number]

    for number in completed_order_numbers | active_order_numbers:
        ensure(number)

    profile_rows = cursor.execute('''SELECT user_number, profile_json, summary, updated_at FROM customer_profiles
                                     WHERE COALESCE(user_number, '') != ''
                                     ORDER BY updated_at DESC LIMIT 700''').fetchall()
    for row in profile_rows:
        item = ensure(row['user_number'])
        if item:
            item['summary'] = _lead_profile_summary(row) or _lead_short(row['summary'] or '', 260)
            item['last_activity'] = row['updated_at'] or item['last_activity']

    history_rows = cursor.execute('''SELECT user_number, role, content, timestamp FROM conversation_history
                                     WHERE COALESCE(user_number, '') != ''
                                     ORDER BY id DESC LIMIT 3000''').fetchall()
    for row in history_rows:
        item = ensure(row['user_number'])
        if not item:
            continue
        item['message_count'] += 1
        if not item['last_activity']:
            item['last_activity'] = row['timestamp'] or ''
        if row['role'] == 'user' and not item['last_user_message']:
            item['last_user_message'] = _lead_short(row['content'], 220)
        if row['role'] == 'assistant' and not item['last_ai_response']:
            item['last_ai_response'] = _lead_short(row['content'], 220)

    log_rows = cursor.execute('''SELECT user_number, user_message, ai_response, timestamp FROM conversation_logs
                                 WHERE COALESCE(user_number, '') != ''
                                 ORDER BY id DESC LIMIT 1000''').fetchall()
    for row in log_rows:
        item = ensure(row['user_number'])
        if not item:
            continue
        if not item['last_activity']:
            item['last_activity'] = row['timestamp'] or ''
        if not item['last_user_message']:
            item['last_user_message'] = _lead_short(row['user_message'], 220)
        if not item['last_ai_response']:
            item['last_ai_response'] = _lead_short(row['ai_response'], 220)

    for item in items.values():
        context = ' '.join([item.get('summary') or '', item.get('last_user_message') or '', item.get('last_ai_response') or ''])
        item['status'] = item['status'] or _lead_infer_status(context, item.get('has_completed_order'))
        item['priority'] = item['priority'] or _lead_infer_priority(item['status'], context)
        if not item['summary']:
            item['summary'] = item['last_user_message'] or ('Pernah order sebelumnya.' if item.get('has_completed_order') else 'Belum ada ringkasan konteks.')

    for item in items.values():
        item['sort_at'] = _lead_sort_value(item)
    return sorted(items.values(), key=lambda item: item.get('sort_at') or '', reverse=True)


@operations_bp.route('/api/leads', methods=['GET'])
@login_required
def get_leads():
    status = _lead_normalize_status(request.args.get('status'))
    priority = _clean_lead_text(request.args.get('priority'), 40)
    q = _clean_lead_text(request.args.get('q'), 120).lower()
    customer_type = _clean_lead_text(request.args.get('customer_type'), 20).lower()
    activity_status = _clean_lead_text(request.args.get('activity_status'), 20).lower()
    period = _clean_lead_text(request.args.get('period') or 'month', 20).lower()
    start_date, end_date = _lead_period_range(period, request.args.get('start_date'), request.args.get('end_date'))
    page = min(max(request.args.get('page', 1, type=int), 1), 10000)
    limit = min(max(request.args.get('limit', 10, type=int), 1), 50)
    include_archived = request.args.get('archived', '') in {'1', 'true', 'yes'}

    if request.args.get('status') and not status:
        return jsonify({'success': False, 'error': 'Tahap customer tidak valid'}), 400
    if priority and priority not in LEAD_PRIORITIES:
        return jsonify({'success': False, 'error': 'Prioritas lead tidak valid'}), 400
    if customer_type and customer_type not in LEAD_CUSTOMER_TYPES:
        return jsonify({'success': False, 'error': 'Tipe customer tidak valid'}), 400
    if activity_status and activity_status not in LEAD_ACTIVITY_STATUSES:
        return jsonify({'success': False, 'error': 'Status aktivitas customer tidak valid'}), 400

    with get_db() as conn:
        c = conn.cursor()
        _lead_backfill_from_history(c)
        items = _lead_table_items(c)
        _lead_attach_customer_metrics(c, items)
        active_order_total = _lead_active_order_total(c)

    filtered = []
    for item in items:
        if not include_archived and item.get('archived'):
            continue
        if status and item.get('status') != status:
            continue
        if priority and item.get('priority') != priority:
            continue
        if customer_type and item.get('customer_type') != customer_type:
            continue
        if activity_status and item.get('activity_status') != activity_status:
            continue
        if not _lead_date_in_range(item.get('sort_at') or item.get('last_activity'), start_date, end_date):
            continue
        haystack = ' '.join(str(item.get(key) or '') for key in ('user_number', 'summary', 'last_user_message', 'last_ai_response', 'cs_note')).lower()
        if q and q not in haystack:
            continue
        filtered.append(item)

    summary = {key: 0 for key in LEAD_STATUSES}
    priority_summary = {key: 0 for key in LEAD_PRIORITIES}
    customer_summary = {
        'new': 0,
        'ordered': 0,
        'active': 0,
        'warm': 0,
        'loss': 0,
    }
    order_summary = {
        'active_orders': active_order_total,
        'active_order_customers': 0,
    }
    for item in filtered:
        summary[item['status']] = summary.get(item['status'], 0) + 1
        priority_summary[item['priority']] = priority_summary.get(item['priority'], 0) + 1
        customer_summary[item['customer_type']] = customer_summary.get(item['customer_type'], 0) + 1
        customer_summary[item['activity_status']] = customer_summary.get(item['activity_status'], 0) + 1
        active_order_count = int(item.get('active_order_count') or 0)
        if active_order_count:
            order_summary['active_order_customers'] += 1
    if not status and not customer_type and not activity_status and not q:
        summary['Closing'] = order_summary['active_orders']

    filtered.sort(key=lambda item: item.get('sort_at') or _lead_sort_value(item), reverse=True)

    total = len(filtered)
    total_pages = max((total + limit - 1) // limit, 1)
    if page > total_pages:
        page = total_pages
    offset = (page - 1) * limit

    return jsonify({
        'items': filtered[offset:offset + limit],
        'summary': summary,
        'priority_summary': priority_summary,
        'customer_summary': customer_summary,
        'order_summary': order_summary,
        'total': total,
        'page': page,
        'limit': limit,
        'total_pages': total_pages,
        'period': period,
        'start_date': start_date,
        'end_date': end_date,
        'active_days': LEAD_ACTIVE_DAYS,
        'loss_days': LEAD_LOSS_DAYS,
    })


@operations_bp.route('/api/leads/<user_number>', methods=['PUT'])
@login_required
def update_lead(user_number):
    data = request.get_json(silent=True) or {}
    normalized = _lead_number(user_number)
    if not normalized:
        return jsonify({'success': False, 'error': 'Nomor WA tidak valid'}), 400

    status = _lead_normalize_status(data.get('status'))
    priority = _clean_lead_text(data.get('priority'), 40)
    cs_note = str(data.get('cs_note') or '').strip()[:2000]
    archived = 1 if data.get('archived') in {1, '1', True, 'true'} else 0
    if data.get('status') and not status:
        return jsonify({'success': False, 'error': 'Tahap customer tidak valid'}), 400
    if priority and priority not in LEAD_PRIORITIES:
        priority = ''

    now = _lead_now()
    with get_db() as conn:
        c = conn.cursor()
        row = c.execute('SELECT user_number, created_at FROM leads WHERE user_number=? LIMIT 1', (normalized,)).fetchone()
        created_at = row['created_at'] if row and row['created_at'] else now
        previous = c.execute('SELECT status FROM leads WHERE user_number=? LIMIT 1', (normalized,)).fetchone()
        previous_status = _lead_normalize_status(previous['status']) if previous else ''
        c.execute('''INSERT OR REPLACE INTO leads
                     (user_number, status, priority, cs_note, archived, source, first_seen_at, last_activity,
                      last_user_message, last_ai_response, summary, message_count, last_stage_changed_at, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?,
                             COALESCE((SELECT source FROM leads WHERE user_number=?), 'WhatsApp'),
                             COALESCE((SELECT first_seen_at FROM leads WHERE user_number=?), ?),
                             COALESCE((SELECT last_activity FROM leads WHERE user_number=?), ?),
                             COALESCE((SELECT last_user_message FROM leads WHERE user_number=?), ''),
                             COALESCE((SELECT last_ai_response FROM leads WHERE user_number=?), ''),
                             COALESCE((SELECT summary FROM leads WHERE user_number=?), ''),
                             COALESCE((SELECT message_count FROM leads WHERE user_number=?), 0),
                             CASE WHEN ? != ? THEN ? ELSE COALESCE((SELECT last_stage_changed_at FROM leads WHERE user_number=?), ?) END,
                             ?, ?)''',
                  (normalized, status, priority, cs_note, archived,
                   normalized, normalized, created_at, normalized, now, normalized, normalized, normalized, normalized,
                   previous_status, status, now, normalized, now, created_at, now))
        if previous_status != status:
            c.execute('''INSERT INTO lead_events (user_number, from_status, to_status, reason, actor, message, created_at)
                         VALUES (?, ?, ?, ?, 'CS', ?, ?)''',
                      (normalized, previous_status, status, 'Tahap diubah manual oleh CS', cs_note, now))
    return jsonify({'success': True})


DEVELOPER_TICKET_CATEGORIES = {'Bug', 'AI Response', 'Order', 'Payment', 'Shipping', 'UI', 'Feature Request', 'Other'}
DEVELOPER_TICKET_TYPES = {'feature_request', 'developer_report'}
DEVELOPER_TICKET_PRIORITIES = {'Low', 'Normal', 'High', 'Urgent'}
DEVELOPER_REPORT_SEVERITIES = {'Low', 'Medium', 'High', 'Critical'}
DEVELOPER_TICKET_STATUSES = {'Open', 'In Progress', 'Need Info', 'Resolved', 'Closed', 'Submitted', 'Under Review', 'Roadmap', 'Planned', 'Building', 'Rejected'}
DEVELOPER_FEATURE_STATUSES = {'Submitted', 'Under Review', 'Roadmap', 'Planned', 'Building', 'Need Info', 'Resolved', 'Rejected'}
DEVELOPER_COMMUNITY_LINK_KEY = 'developer_community_links'
DEVELOPER_COMMUNITY_LINK_FIELDS = {'group', 'guide', 'developer'}


def _clean_ticket_text(value, limit=2000):
    text = re.sub(r'\s+', ' ', str(value or '').strip())
    return text[:limit]


def _developer_ticket_now():
    return datetime.now(timezone(timedelta(hours=7))).strftime('%Y-%m-%d %H:%M:%S')


def _developer_ticket_type_from_category(category):
    return 'feature_request' if category == 'Feature Request' else 'developer_report'


def _developer_ticket_type_expression(alias=''):
    prefix = f'{alias}.' if alias else ''
    return f"COALESCE(NULLIF({prefix}ticket_type, ''), CASE WHEN {prefix}category = 'Feature Request' THEN 'feature_request' ELSE 'developer_report' END)"


def _clean_ticket_attachment_url(value):
    url = str(value or '').strip()[:500]
    if not url:
        return ''
    if not url.startswith('/static/uploads/'):
        return ''
    return url


def _clean_developer_community_url(value):
    url = str(value or '').strip()[:500]
    if not url:
        return ''
    if not re.match(r'^https?://', url, re.I):
        url = 'https://' + url
    if not re.match(r'^https?://[^\s]+$', url, re.I):
        return ''
    return url


def _get_developer_community_links(cursor):
    row = cursor.execute('SELECT value FROM settings WHERE key=?', (DEVELOPER_COMMUNITY_LINK_KEY,)).fetchone()
    if not row or not row['value']:
        return {key: '' for key in DEVELOPER_COMMUNITY_LINK_FIELDS}
    try:
        data = json.loads(row['value'])
    except (TypeError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    return {key: _clean_developer_community_url(data.get(key)) for key in DEVELOPER_COMMUNITY_LINK_FIELDS}


@operations_bp.route('/api/developer-community-links', methods=['GET'])
@login_required
def get_developer_community_links():
    with get_db() as conn:
        links = _get_developer_community_links(conn.cursor())
    return jsonify({'success': True, 'links': links})


@operations_bp.route('/api/developer-community-links', methods=['POST'])
@login_required
def update_developer_community_links():
    data = request.get_json(silent=True) or {}
    links = {key: _clean_developer_community_url(data.get(key)) for key in DEVELOPER_COMMUNITY_LINK_FIELDS}
    raw = json.dumps(links, ensure_ascii=False)
    with get_db() as conn:
        conn.execute('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', (DEVELOPER_COMMUNITY_LINK_KEY, raw))
    return jsonify({'success': True, 'links': links})


@operations_bp.route('/api/developer-tickets', methods=['GET'])
@login_required
def get_developer_tickets():
    status = request.args.get('status', '').strip()
    ticket_type = request.args.get('ticket_type', '').strip()
    category = request.args.get('category', '').strip()
    exclude_category = request.args.get('exclude_category', '').strip()
    priority = request.args.get('priority', '').strip()
    q = request.args.get('q', '').strip()

    clauses = []
    params = []
    if status:
        if status not in DEVELOPER_TICKET_STATUSES:
            return jsonify({'success': False, 'error': 'Status laporan tidak valid'}), 400
        clauses.append('dt.status=?')
        params.append(status)
    if ticket_type:
        if ticket_type not in DEVELOPER_TICKET_TYPES:
            return jsonify({'success': False, 'error': 'Tipe ticket tidak valid'}), 400
        clauses.append(_developer_ticket_type_expression('dt') + '=?')
        params.append(ticket_type)
    if category:
        if category not in DEVELOPER_TICKET_CATEGORIES:
            return jsonify({'success': False, 'error': 'Kategori laporan tidak valid'}), 400
        clauses.append('dt.category=?')
        params.append(category)
    if exclude_category:
        if exclude_category not in DEVELOPER_TICKET_CATEGORIES:
            return jsonify({'success': False, 'error': 'Kategori exclude tidak valid'}), 400
        clauses.append('dt.category!=?')
        params.append(exclude_category)
    if priority:
        if priority not in DEVELOPER_TICKET_PRIORITIES:
            return jsonify({'success': False, 'error': 'Prioritas laporan tidak valid'}), 400
        clauses.append('dt.priority=?')
        params.append(priority)
    if q:
        like = f'%{q}%'
        clauses.append('(dt.title LIKE ? OR dt.description LIKE ? OR dt.reporter LIKE ? OR dt.page_context LIKE ?)')
        params.extend([like, like, like, like])

    where = (' WHERE ' + ' AND '.join(clauses)) if clauses else ''
    with get_db() as conn:
        c = conn.cursor()
        rows = c.execute(f'''
            SELECT dt.*, (
                SELECT COUNT(*) FROM developer_ticket_threads dtt WHERE dtt.ticket_id = dt.id
            ) AS thread_count
            FROM developer_tickets dt
            {where}
            ORDER BY dt.id DESC
            LIMIT 100
        ''', params).fetchall()
        summary_rows = c.execute(
            f'SELECT dt.status, COUNT(*) AS total FROM developer_tickets dt{where} GROUP BY dt.status',
            params,
        ).fetchall()
    return jsonify({
        'items': [dict(row) for row in rows],
        'summary': {row['status']: row['total'] for row in summary_rows},
    })


@operations_bp.route('/api/developer-tickets', methods=['POST'])
@login_required
def create_developer_ticket():
    data = request.get_json(silent=True) or {}
    title = _clean_ticket_text(data.get('title'), 160)
    description = str(data.get('description') or '').strip()[:4000]
    category = _clean_ticket_text(data.get('category'), 40) or 'Bug'
    ticket_type = _clean_ticket_text(data.get('ticket_type'), 40) or _developer_ticket_type_from_category(category)
    priority = _clean_ticket_text(data.get('priority'), 20) or 'Normal'
    severity = _clean_ticket_text(data.get('severity'), 20)
    reporter = _clean_ticket_text(data.get('reporter'), 120)
    page_context = _clean_ticket_text(data.get('page_context'), 500)
    attachment_url = _clean_ticket_attachment_url(data.get('attachment_url'))
    impact = str(data.get('impact') or '').strip()[:2000]
    expected_flow = str(data.get('expected_flow') or '').strip()[:2000]
    steps_to_reproduce = str(data.get('steps_to_reproduce') or '').strip()[:2000]
    actual_result = str(data.get('actual_result') or '').strip()[:1000]
    expected_result = str(data.get('expected_result') or '').strip()[:1000]
    if ticket_type == 'feature_request':
        category = 'Feature Request'
        severity = ''
    initial_status = 'Submitted' if ticket_type == 'feature_request' else 'Open'

    if not title:
        return jsonify({'success': False, 'error': 'Judul laporan wajib diisi'}), 400
    if not description:
        return jsonify({'success': False, 'error': 'Deskripsi laporan wajib diisi'}), 400
    if ticket_type not in DEVELOPER_TICKET_TYPES:
        return jsonify({'success': False, 'error': 'Tipe ticket tidak valid'}), 400
    if category not in DEVELOPER_TICKET_CATEGORIES:
        return jsonify({'success': False, 'error': 'Kategori laporan tidak valid'}), 400
    if priority not in DEVELOPER_TICKET_PRIORITIES:
        return jsonify({'success': False, 'error': 'Prioritas laporan tidak valid'}), 400
    if ticket_type == 'developer_report' and severity and severity not in DEVELOPER_REPORT_SEVERITIES:
        return jsonify({'success': False, 'error': 'Severity laporan tidak valid'}), 400

    now = _developer_ticket_now()
    with get_db() as conn:
        c = conn.cursor()
        c.execute('''INSERT INTO developer_tickets
            (ticket_type, title, category, priority, severity, description, impact, expected_flow,
             steps_to_reproduce, actual_result, expected_result, status, reporter, page_context,
             attachment_url, developer_note, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)''',
            (ticket_type, title, category, priority, severity, description, impact, expected_flow,
             steps_to_reproduce, actual_result, expected_result, initial_status, reporter,
             page_context, attachment_url, now, now))
        ticket_id = c.lastrowid
        row = c.execute('SELECT * FROM developer_tickets WHERE id=?', (ticket_id,)).fetchone()
        
        dev_links = _get_developer_community_links(c)
        dev_wa_number = dev_links.get('developer', '')
        if not dev_wa_number:
            c.execute("SELECT value FROM settings WHERE key='company_contact'")
            contact_row = c.fetchone()
            dev_wa_number = contact_row['value'] if contact_row else ''
        
    dev_wa_number = re.sub(r'\D', '', dev_wa_number)
    dev_wa_number = re.sub(r'\D', '', dev_wa_number)
    wa_url = os.getenv('WA_GATEWAY_URL', 'http://127.0.0.1:8001').rstrip('/')
    internal_key = os.getenv('INTERNAL_API_KEY', '').strip()
    
    if dev_wa_number:
        try:
            import requests
            text = f"🚨 *Tiket Baru #{ticket_id}*\n*Judul:* {title}\n*Pelapor:* {reporter}\n*Prioritas:* {priority}\n\n*Deskripsi:*\n_{description}_\n\n🔗 _Buka Dashboard untuk melihat detail_"
            res = requests.post(
                f'{wa_url}/send-message',
                json={'to': dev_wa_number, 'message': text},
                headers={'X-Internal-Key': internal_key},
                timeout=5
            )
            if not res.ok:
                current_app.logger.warning(f"WA Gateway returned {res.status_code}: {res.text}")
        except Exception as e:
            current_app.logger.error(f"Failed to send WA message: {e}")

    current_app.logger.info(f'Developer ticket created #{ticket_id}: {title}')
    return jsonify({'success': True, 'ticket': dict(row)})


@operations_bp.route('/api/developer-tickets/<int:ticket_id>', methods=['PUT'])
@login_required
def update_developer_ticket(ticket_id):
    data = request.get_json(silent=True) or {}
    allowed = []
    params = []
    log_entries = []

    if 'status' in data:
        status = _clean_ticket_text(data.get('status'), 30)
        if status not in DEVELOPER_TICKET_STATUSES:
            return jsonify({'success': False, 'error': 'Status laporan tidak valid'}), 400
        with get_db() as conn:
            existing_ticket = conn.execute('SELECT title, category, ticket_type, status FROM developer_tickets WHERE id=?', (ticket_id,)).fetchone()
        if not existing_ticket:
            return jsonify({'success': False, 'error': 'Laporan tidak ditemukan'}), 404
        
        old_status = existing_ticket['status']
        if status != old_status:
            allowed.append('status=?')
            params.append(status)
            log_entries.append(('Status Update', f'Status diubah dari "{old_status}" menjadi "{status}"'))
            
        existing_type = existing_ticket['ticket_type'] or _developer_ticket_type_from_category(existing_ticket['category'])
        if existing_type == 'feature_request' and status not in DEVELOPER_FEATURE_STATUSES:
            return jsonify({'success': False, 'error': 'Status request fitur tidak valid'}), 400
        if existing_type != 'feature_request' and status in (DEVELOPER_FEATURE_STATUSES - {'Resolved'}):
            return jsonify({'success': False, 'error': 'Status ini hanya untuk request fitur'}), 400
            
    if 'priority' in data:
        priority = _clean_ticket_text(data.get('priority'), 20)
        if priority not in DEVELOPER_TICKET_PRIORITIES:
            return jsonify({'success': False, 'error': 'Prioritas laporan tidak valid'}), 400
            
        if 'existing_ticket' not in locals() or not existing_ticket:
            with get_db() as conn:
                existing_ticket = conn.execute('SELECT title, priority FROM developer_tickets WHERE id=?', (ticket_id,)).fetchone()
                
        old_priority = existing_ticket['priority'] if existing_ticket else ''
        if priority != old_priority:
            allowed.append('priority=?')
            params.append(priority)
            log_entries.append(('Priority Update', f'Prioritas diubah dari "{old_priority}" menjadi "{priority}"'))
    if 'developer_note' in data:
        allowed.append('developer_note=?')
        params.append(str(data.get('developer_note') or '').strip()[:4000])

    if not allowed:
        return jsonify({'success': False, 'error': 'Tidak ada perubahan'}), 400

    now = _developer_ticket_now()
    allowed.append('updated_at=?')
    params.append(now)
    params.append(ticket_id)

    with get_db() as conn:
        c = conn.cursor()
        existing = c.execute('SELECT id FROM developer_tickets WHERE id=?', (ticket_id,)).fetchone()
        if not existing:
            return jsonify({'success': False, 'error': 'Laporan tidak ditemukan'}), 404
        c.execute(f'UPDATE developer_tickets SET {", ".join(allowed)} WHERE id=?', params)
        
        for action, details in log_entries:
            c.execute('INSERT INTO developer_ticket_logs (ticket_id, action, details) VALUES (?, ?, ?)', (ticket_id, action, details))
            
        row = c.execute('SELECT * FROM developer_tickets WHERE id=?', (ticket_id,)).fetchone()
        
        # WhatsApp Notification for specific updates
        if log_entries:
            dev_links = _get_developer_community_links(c)
            dev_wa_number = dev_links.get('developer', '')
            if not dev_wa_number:
                c.execute("SELECT value FROM settings WHERE key='company_contact'")
                contact_row = c.fetchone()
                dev_wa_number = contact_row['value'] if contact_row else ''
            
            dev_wa_number = re.sub(r'\D', '', dev_wa_number)
            dev_wa_number = re.sub(r'\D', '', dev_wa_number)
            
            wa_url = os.getenv('WA_GATEWAY_URL', 'http://127.0.0.1:8001').rstrip('/')
            internal_key = os.getenv('INTERNAL_API_KEY', '').strip()
            
            if dev_wa_number:
                updates_text = "\\n".join([f"- {detail}" for _, detail in log_entries])
                # Only notify if there's a status change or it was set to Urgent
                should_notify = any(act == 'Status Update' for act, _ in log_entries) or ('priority' in data and data.get('priority') == 'Urgent')
                
                if should_notify:
                    title = existing_ticket['title'] if 'existing_ticket' in locals() and existing_ticket else f'Tiket #{ticket_id}'
                    try:
                        import requests
                        text = f"🔄 *Update Tiket #{ticket_id}*\n*Judul:* {title}\n\n*Perubahan:*\n{updates_text}\n\n🔗 _Buka Dashboard untuk melihat detail_"
                        res = requests.post(
                            f'{wa_url}/send-message',
                            json={'to': dev_wa_number, 'message': text},
                            headers={'X-Internal-Key': internal_key},
                            timeout=5
                        )
                        if not res.ok:
                            current_app.logger.warning(f"WA Gateway returned {res.status_code}: {res.text}")
                    except Exception as e:
                        current_app.logger.error(f"Failed to send WA message on update: {e}")

    return jsonify({'success': True, 'ticket': dict(row)})
@operations_bp.route('/api/developer-tickets/<int:ticket_id>/thread', methods=['GET'])
@login_required
def get_developer_ticket_thread(ticket_id):
    with get_db() as conn:
        c = conn.cursor()
        c.execute('SELECT * FROM developer_ticket_threads WHERE ticket_id=? ORDER BY id ASC', (ticket_id,))
        threads = [dict(row) for row in c.fetchall()]
        
        try:
            c.execute('SELECT * FROM developer_ticket_logs WHERE ticket_id=? ORDER BY id ASC', (ticket_id,))
            logs = [dict(row) for row in c.fetchall()]
        except Exception:
            logs = []
            
    # Combine and sort both threads and logs
    combined = []
    for t in threads:
        t['type'] = 'message'
        combined.append(t)
    for l in logs:
        l['type'] = 'log'
        combined.append(l)
        
    combined.sort(key=lambda x: x.get('created_at', ''))
            
    return jsonify({'success': True, 'threads': combined})

@operations_bp.route('/api/developer-tickets/<int:ticket_id>/thread', methods=['POST'])
@login_required
def post_developer_ticket_thread(ticket_id):
    data = request.get_json(silent=True) or {}
    message = str(data.get('message', '')).strip()
    if not message:
        return jsonify({'success': False, 'error': 'Pesan kosong'}), 400
        
    sender = str(data.get('sender', 'admin')).strip().lower()
    sender = 'developer' if sender == 'developer' else 'admin'
    sender_name = _clean_ticket_text(data.get('sender_name'), 80) or ('Developer' if sender == 'developer' else 'CS / Admin')
    now = _developer_ticket_now()
    
    with get_db() as conn:
        c = conn.cursor()
        ticket = c.execute('SELECT id FROM developer_tickets WHERE id=?', (ticket_id,)).fetchone()
        if not ticket:
            return jsonify({'success': False, 'error': 'Tiket tidak ditemukan'}), 404
        c.execute('INSERT INTO developer_ticket_threads (ticket_id, sender, sender_name, message) VALUES (?, ?, ?, ?)',
                  (ticket_id, sender, sender_name, message))
        c.execute('UPDATE developer_tickets SET updated_at=? WHERE id=?', (now, ticket_id))
        
        dev_links = _get_developer_community_links(c)
        dev_wa_number = dev_links.get('developer', '')
        if not dev_wa_number:
            c.execute("SELECT value FROM settings WHERE key='company_contact'")
            contact_row = c.fetchone()
            dev_wa_number = contact_row['value'] if contact_row else ''
        
    dev_wa_number = re.sub(r'\D', '', dev_wa_number)
    dev_wa_number = re.sub(r'\D', '', dev_wa_number)
    wa_url = os.getenv('WA_GATEWAY_URL', 'http://127.0.0.1:8001').rstrip('/')
    internal_key = os.getenv('INTERNAL_API_KEY', '').strip()
    
    if dev_wa_number and sender == 'admin':
        try:
            import requests
            text = f"💬 *Tiket #{ticket_id}*\nPesan baru dari {sender_name}:\n_{message}_\n\n🔗 _Buka Dashboard untuk membalas_"
            res = requests.post(
                f'{wa_url}/send-message',
                json={'to': dev_wa_number, 'message': text},
                headers={'X-Internal-Key': internal_key},
                timeout=5
            )
            if not res.ok:
                current_app.logger.warning(f"WA Gateway returned {res.status_code}: {res.text}")
        except Exception as e:
            current_app.logger.error(f"Failed to send WA message: {e}")

    return jsonify({'success': True})
