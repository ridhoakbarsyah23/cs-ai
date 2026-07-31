"""Shipping rate management and total calculation routes."""

import csv
import io
import math
import os
from datetime import datetime

from flask import Blueprint, current_app, jsonify, request

from admin_core.auth import login_required, require_internal_auth
from admin_core.db import get_db
from admin_core.helpers import format_rupiah, normalize_location, parse_money
from admin_core.rajaongkir import RajaOngkirClient, RajaOngkirError


shipping_bp = Blueprint('shipping', __name__)
_rajaongkir = None

SHIPPING_MARKUP = int(os.getenv('SHIPPING_MARKUP', '2000') or 2000)
COD_FEE_RATE = float(os.getenv('COD_FEE_RATE', '0.03') or 0.03)
COD_FEE_ROUNDING = int(os.getenv('COD_FEE_ROUNDING', '100') or 100)

WAREHOUSES = [
    {
        'id': 'bogor-tamansari',
        'name': 'Bogor - Tamansari',
        'address': 'BOGOR, JAWA BARAT, BOGOR, TAMANSARI, TAMANSARI',
        'province': 'Jawa Barat',
        'city': 'Bogor',
        'origin_id': os.getenv('RAJAONGKIR_ORIGIN_ID_BOGOR', '').strip(),
        'regions': {'dki jakarta', 'jawa barat', 'banten', 'jawa tengah', 'di yogyakarta'},
    },
    {
        'id': 'medan-sei-agul',
        'name': 'Medan - Sei Agul',
        'address': 'MEDAN, SUMATERA UTARA, MEDAN, MEDAN BARAT, SEI AGUL',
        'province': 'Sumatera Utara',
        'city': 'Medan',
        'origin_id': os.getenv('RAJAONGKIR_ORIGIN_ID_MEDAN', '').strip(),
        'regions': {'aceh', 'sumatera utara', 'sumatera barat', 'riau', 'kepulauan riau', 'jambi', 'sumatera selatan', 'bangka belitung', 'bengkulu', 'lampung'},
    },
    {
        'id': 'makassar-maccini-gusung',
        'name': 'Makassar - Maccini Gusung',
        'address': 'MAKASSAR, SULAWESI SELATAN, MAKASSAR, MAKASSAR, MACCINI GUSUNG',
        'province': 'Sulawesi Selatan',
        'city': 'Makassar',
        'origin_id': os.getenv('RAJAONGKIR_ORIGIN_ID_MAKASSAR', '').strip(),
        'regions': {'sulawesi utara', 'gorontalo', 'sulawesi tengah', 'sulawesi barat', 'sulawesi selatan', 'sulawesi tenggara', 'maluku', 'maluku utara', 'papua', 'papua barat', 'papua tengah', 'papua pegunungan', 'papua selatan', 'papua barat daya'},
    },
    {
        'id': 'surabaya-rungkut-menanggal',
        'name': 'Surabaya - Rungkut Menanggal',
        'address': 'SURABAYA, JAWA TIMUR, SURABAYA, GUNUNGANYAR, RUNGKUT MENANGGAL',
        'province': 'Jawa Timur',
        'city': 'Surabaya',
        'origin_id': os.getenv('RAJAONGKIR_ORIGIN_ID_SURABAYA', '').strip(),
        'regions': {'jawa timur', 'bali', 'nusa tenggara barat', 'ntb', 'nusa tenggara timur', 'ntt', 'kalimantan barat', 'kalimantan tengah', 'kalimantan selatan', 'kalimantan timur', 'kalimantan utara'},
    },
]


def configure_rajaongkir(config, logger=None):
    global _rajaongkir
    _rajaongkir = RajaOngkirClient(config, logger)


def row_to_shipping_rate(row):
    data = dict(row)
    data['shipping_cost_label'] = format_rupiah(data.get('shipping_cost'))
    return data


def _json_payload():
    return request.get_json(silent=True) or {}


def _clean_text(value, max_length=500):
    return str(value or '').strip()[:max_length]


def _warehouse_public(warehouse):
    if not warehouse:
        return None
    return {
        'id': warehouse.get('id', ''),
        'name': warehouse.get('name', ''),
        'address': warehouse.get('address', ''),
        'province': warehouse.get('province', ''),
        'city': warehouse.get('city', ''),
        'origin_configured': bool(warehouse.get('origin_id')),
    }


def _warehouse_by_id(warehouse_id):
    key = str(warehouse_id or '').strip().lower()
    return next((item for item in WAREHOUSES if item['id'] == key), None)


def _select_warehouse(payload):
    explicit = _warehouse_by_id(payload.get('warehouse_id') or payload.get('origin_warehouse_id'))
    if explicit:
        return explicit
    province = normalize_location(payload.get('province'))
    city = normalize_location(payload.get('city'))
    district = normalize_location(payload.get('district'))
    for warehouse in WAREHOUSES:
        if province and province in warehouse.get('regions', set()):
            return warehouse
    for warehouse in WAREHOUSES:
        if city and city == normalize_location(warehouse.get('city')):
            return warehouse
        if district and district == normalize_location(warehouse.get('city')):
            return warehouse
    return WAREHOUSES[0]


def _round_up(value, step=100):
    try:
        amount = float(value or 0)
        step = int(step or 100)
    except (TypeError, ValueError):
        return 0
    if amount <= 0 or step <= 0:
        return 0
    return int(math.ceil(amount / step) * step)


def _is_cod(payload):
    method = str(payload.get('payment_method') or payload.get('payment') or '').strip().lower()
    return method in {'cod', 'cash_on_delivery'} or 'cod' in method or 'bayar di tempat' in method


def _is_free_shipping(payload):
    raw = str(payload.get('free_shipping') or payload.get('gratis_ongkir') or payload.get('promo_free_shipping') or '').strip().lower()
    return raw in {'1', 'true', 'yes', 'ya', 'gratis', 'free'}


def _shipping_payment_summary(subtotal, base_shipping_cost, payload, apply_markup=True):
    base_shipping_cost = int(base_shipping_cost or 0)
    applied_markup = 0
    marked_shipping_cost = base_shipping_cost
    free_shipping = _is_free_shipping(payload)
    payment_method = 'cod' if _is_cod(payload) else 'transfer'
    payable_shipping_cost = 0 if free_shipping else marked_shipping_cost
    cod_fee_basis_shipping = marked_shipping_cost if free_shipping else payable_shipping_cost
    cod_fee = _round_up((subtotal + cod_fee_basis_shipping) * COD_FEE_RATE, COD_FEE_ROUNDING) if payment_method == 'cod' else 0
    total = subtotal + payable_shipping_cost + cod_fee
    return {
        'payment_method': payment_method,
        'free_shipping': free_shipping,
        'base_shipping_cost': base_shipping_cost,
        'base_shipping_cost_label': format_rupiah(base_shipping_cost),
        'shipping_markup': applied_markup,
        'shipping_markup_label': '',
        'shipping_cost': payable_shipping_cost,
        'shipping_cost_label': format_rupiah(payable_shipping_cost),
        'shipping_cost_before_discount': marked_shipping_cost,
        'shipping_cost_before_discount_label': format_rupiah(marked_shipping_cost),
        'cod_fee_rate': COD_FEE_RATE,
        'cod_fee_rounding': COD_FEE_ROUNDING,
        'cod_fee': cod_fee,
        'cod_fee_label': format_rupiah(cod_fee),
        'cod_fee_basis': subtotal + cod_fee_basis_shipping,
        'cod_fee_basis_label': format_rupiah(subtotal + cod_fee_basis_shipping),
        'total': total,
        'total_label': format_rupiah(total),
    }


def _find_rajaongkir_destination(payload):
    destination_id = _clean_text(
        payload.get('rajaongkir_destination_id')
        or payload.get('destination_id')
        or payload.get('destination')
    )
    destination = None
    if destination_id:
        return destination_id, destination
    if not _rajaongkir or not _rajaongkir.api_key:
        return '', None

    query = _clean_text(
        payload.get('rajaongkir_query')
        or ', '.join([part for part in [
            payload.get('district'),
            payload.get('city'),
            payload.get('province'),
        ] if part])
    )
    if not query:
        return '', None

    destinations = _rajaongkir.search_destinations(query, limit=5)
    destination = destinations[0] if destinations else None
    return (destination or {}).get('id', ''), destination


def _rajaongkir_rate_payload(option, payload, destination=None):
    courier = option.get('courier') or _clean_text(payload.get('courier')) or 'JNE'
    service = option.get('service') or _clean_text(payload.get('service')) or 'REG'
    estimated_days = option.get('etd') or ''
    return {
        'province': _clean_text(payload.get('province') or (destination or {}).get('province')),
        'city': _clean_text(payload.get('city') or (destination or {}).get('city')),
        'district': _clean_text(payload.get('district') or (destination or {}).get('district')),
        'courier': courier.upper(),
        'service': service.upper(),
        'shipping_cost': int(option.get('cost') or 0),
        'estimated_days': estimated_days,
        'notes': 'RajaOngkir',
        'source': 'rajaongkir',
    }


def _upsert_shipping_rate(rate_payload, overwrite=False):
    province = rate_payload['province']
    city = rate_payload['city']
    district = rate_payload['district']
    courier = rate_payload['courier']
    service = rate_payload['service']
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        existing = _find_existing_rate(conn, province, city, district, courier, service)
        if existing and not overwrite:
            return existing['id'], False
        if existing:
            conn.execute("""
                UPDATE shipping_rates
                SET shipping_cost = ?, estimated_days = ?, notes = ?, updated_at = ?
                WHERE id = ?
            """, (
                rate_payload['shipping_cost'],
                rate_payload['estimated_days'],
                rate_payload['notes'],
                now,
                existing['id'],
            ))
            return existing['id'], True
        cursor = conn.execute("""
            INSERT INTO shipping_rates
                (province, city, district, courier, service, shipping_cost,
                 estimated_days, notes, active, created_at, updated_at)
            VALUES
                (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        """, (
            province,
            city,
            district,
            courier,
            service,
            rate_payload['shipping_cost'],
            rate_payload['estimated_days'],
            rate_payload['notes'],
            now,
            now,
        ))
        return cursor.lastrowid, True


def _calculate_rajaongkir(payload):
    warehouse = _select_warehouse(payload)
    origin_id = warehouse.get('origin_id') or (_rajaongkir.origin_id if _rajaongkir else '')
    if not _rajaongkir or not _rajaongkir.api_key or not origin_id:
        return None
    destination_id, destination = _find_rajaongkir_destination(payload)
    if not destination_id:
        return None
    option = _rajaongkir.calculate(
        destination_id=destination_id,
        weight=payload.get('weight') or payload.get('weight_grams'),
        courier=payload.get('courier'),
        service=payload.get('service'),
        origin_id=origin_id,
    )
    rate_payload = _rajaongkir_rate_payload(option, payload, destination)
    rate_payload['warehouse'] = _warehouse_public(warehouse)
    rate_payload['warehouse_id'] = warehouse.get('id', '')
    rate_payload['warehouse_name'] = warehouse.get('name', '')
    return rate_payload


def find_shipping_rate(province='', city='', district='', courier='', service=''):
    province_key = normalize_location(province)
    city_key = normalize_location(city)
    district_key = normalize_location(district)
    courier_key = normalize_location(courier)
    service_key = normalize_location(service)

    with get_db() as conn:
        rows = conn.execute("""
            SELECT *
            FROM shipping_rates
            WHERE active = 1
            ORDER BY
                CASE WHEN COALESCE(district, '') != '' THEN 0 ELSE 1 END,
                CASE WHEN COALESCE(province, '') != '' THEN 0 ELSE 1 END,
                id DESC
        """).fetchall()

    candidates = []
    for row in rows:
        row_province = normalize_location(row['province'])
        row_city = normalize_location(row['city'])
        row_district = normalize_location(row['district'])
        row_courier = normalize_location(row['courier'])
        row_service = normalize_location(row['service'])

        if row_city and city_key and row_city != city_key:
            continue
        if row_province and province_key and row_province != province_key:
            continue
        if row_district and district_key and row_district != district_key:
            continue
        if row_district and not district_key:
            continue
        if courier_key and row_courier and row_courier != courier_key:
            continue
        if service_key and row_service and row_service != service_key:
            continue
        candidates.append(row)

    if not candidates:
        return None
    return candidates[0]


@shipping_bp.route('/api/shipping-rates', methods=['GET'])
@login_required
def get_shipping_rates():
    with get_db() as conn:
        rows = conn.execute("""
            SELECT *
            FROM shipping_rates
            WHERE active = 1
            ORDER BY province ASC, city ASC, district ASC, courier ASC, service ASC, id DESC
        """).fetchall()
    return jsonify([row_to_shipping_rate(row) for row in rows])


@shipping_bp.route('/api/shipping-rates', methods=['POST'])
@login_required
def create_shipping_rate():
    payload = _json_payload()
    city = (payload.get('city') or '').strip()
    shipping_cost = parse_money(payload.get('shipping_cost'))
    if not city:
        return jsonify({'success': False, 'error': 'Kab/Kota wajib diisi'}), 400
    if shipping_cost <= 0:
        return jsonify({'success': False, 'error': 'Ongkir wajib lebih dari 0'}), 400

    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO shipping_rates
                (province, city, district, courier, service, shipping_cost,
                 estimated_days, notes, active, created_at, updated_at)
            VALUES
                (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        """, (
            (payload.get('province') or '').strip(),
            city,
            (payload.get('district') or '').strip(),
            (payload.get('courier') or 'JNE').strip(),
            (payload.get('service') or 'REG').strip(),
            shipping_cost,
            (payload.get('estimated_days') or '').strip(),
            (payload.get('notes') or '').strip(),
            now,
            now,
        ))
        rate_id = cur.lastrowid
    return jsonify({'success': True, 'id': rate_id})


def _split_districts(raw_value):
    items = []
    for part in str(raw_value or '').replace(';', '\n').replace(',', '\n').splitlines():
        district = part.strip()
        if district and district.lower() not in {item.lower() for item in items}:
            items.append(district)
    return items


EXPEDITION_IMPORT_ALIASES = {
    'province': {'province', 'provinsi', 'propinsi'},
    'city': {'city', 'kota', 'kabupaten', 'kab/kota', 'kab kota', 'kabupaten/kota', 'tujuan', 'destination'},
    'district': {'district', 'kecamatan', 'kec', 'kelurahan'},
    'courier': {'courier', 'kurir', 'ekspedisi', 'expedition'},
    'service': {'service', 'layanan', 'paket', 'jenis layanan'},
    'shipping_cost': {'shipping_cost', 'ongkir', 'tarif', 'harga', 'biaya', 'cost', 'biaya kirim'},
    'estimated_days': {'estimated_days', 'estimasi', 'etd', 'durasi'},
    'notes': {'notes', 'catatan', 'keterangan'},
}


def _normalize_import_header(value):
    return ' '.join(str(value or '').strip().lower().replace('_', ' ').replace('-', ' ').split())


def _import_field(row, field):
    aliases = EXPEDITION_IMPORT_ALIASES[field]
    for key, value in row.items():
        if _normalize_import_header(key) in aliases:
            return str(value or '').strip()
    return ''


def _rows_from_csv(raw):
    for encoding in ('utf-8-sig', 'utf-8', 'latin-1'):
        try:
            text = raw.decode(encoding)
            break
        except UnicodeDecodeError:
            text = ''
    if not text:
        raise ValueError('File CSV tidak bisa dibaca')
    sample = text[:2048]
    delimiter = ';' if sample.count(';') > sample.count(',') else ','
    reader = csv.DictReader(io.StringIO(text), delimiter=delimiter)
    return [dict(row) for row in reader]


def _rows_from_xlsx(raw):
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


def _shipping_rate_from_import_row(row):
    return {
        'province': _import_field(row, 'province'),
        'city': _import_field(row, 'city'),
        'district': _import_field(row, 'district'),
        'courier': (_import_field(row, 'courier') or 'JNE').upper(),
        'service': (_import_field(row, 'service') or 'REG').upper(),
        'shipping_cost': parse_money(_import_field(row, 'shipping_cost')),
        'estimated_days': _import_field(row, 'estimated_days'),
        'notes': _import_field(row, 'notes'),
    }


@shipping_bp.route('/api/shipping-rates/import', methods=['POST'])
@login_required
def import_shipping_rates():
    upload = request.files.get('file')
    overwrite = str(request.form.get('overwrite') or '').lower() in {'1', 'true', 'yes', 'on'}
    if not upload or not upload.filename:
        return jsonify({'success': False, 'error': 'File ekspedisi wajib dipilih'}), 400

    filename = upload.filename.lower()
    raw = upload.read()
    if not raw:
        return jsonify({'success': False, 'error': 'File kosong'}), 400

    try:
        if filename.endswith('.csv'):
            rows = _rows_from_csv(raw)
        elif filename.endswith(('.xlsx', '.xlsm')):
            rows = _rows_from_xlsx(raw)
        else:
            return jsonify({'success': False, 'error': 'Format file harus CSV atau XLSX'}), 400
    except ValueError as exc:
        return jsonify({'success': False, 'error': str(exc)}), 400

    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    created_count = 0
    updated_count = 0
    skipped_count = 0
    errors = []

    with get_db() as conn:
        for index, row in enumerate(rows, start=2):
            rate = _shipping_rate_from_import_row(row)
            if not rate['city']:
                errors.append({'row': index, 'error': 'Kab/Kota wajib diisi'})
                continue
            if rate['shipping_cost'] <= 0:
                errors.append({'row': index, 'error': 'Ongkir wajib lebih dari 0'})
                continue

            existing = _find_existing_rate(
                conn,
                rate['province'], rate['city'], rate['district'], rate['courier'], rate['service']
            )
            if existing and not overwrite:
                skipped_count += 1
                continue
            if existing:
                conn.execute("""
                    UPDATE shipping_rates
                    SET shipping_cost = ?, estimated_days = ?, notes = ?, updated_at = ?
                    WHERE id = ?
                """, (rate['shipping_cost'], rate['estimated_days'], rate['notes'], now, existing['id']))
                updated_count += 1
                continue

            conn.execute("""
                INSERT INTO shipping_rates
                    (province, city, district, courier, service, shipping_cost,
                     estimated_days, notes, active, created_at, updated_at)
                VALUES
                    (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """, (
                rate['province'], rate['city'], rate['district'], rate['courier'], rate['service'],
                rate['shipping_cost'], rate['estimated_days'], rate['notes'], now, now,
            ))
            created_count += 1

    return jsonify({
        'success': True,
        'total_rows': len(rows),
        'created_count': created_count,
        'updated_count': updated_count,
        'skipped_count': skipped_count,
        'error_count': len(errors),
        'errors': errors[:30],
    })


def _find_existing_rate(conn, province, city, district, courier, service):
    return conn.execute("""
        SELECT id
        FROM shipping_rates
        WHERE active = 1
          AND LOWER(TRIM(COALESCE(province, ''))) = LOWER(TRIM(?))
          AND LOWER(TRIM(city)) = LOWER(TRIM(?))
          AND LOWER(TRIM(COALESCE(district, ''))) = LOWER(TRIM(?))
          AND LOWER(TRIM(COALESCE(courier, ''))) = LOWER(TRIM(?))
          AND LOWER(TRIM(COALESCE(service, ''))) = LOWER(TRIM(?))
        LIMIT 1
    """, (province, city, district, courier, service)).fetchone()


@shipping_bp.route('/api/shipping-rates/bulk-generate', methods=['POST'])
@login_required
def bulk_generate_shipping_rates():
    payload = _json_payload()
    province = (payload.get('province') or '').strip()
    city = (payload.get('city') or '').strip()
    districts = _split_districts(payload.get('districts'))
    courier = (payload.get('courier') or 'JNE').strip()
    service = (payload.get('service') or 'REG').strip()
    estimated_days = (payload.get('estimated_days') or '').strip()
    notes = (payload.get('notes') or '').strip()
    overwrite = bool(payload.get('overwrite'))
    shipping_cost = parse_money(payload.get('shipping_cost'))

    if not city:
        return jsonify({'success': False, 'error': 'Kab/Kota wajib diisi'}), 400
    if not districts:
        return jsonify({'success': False, 'error': 'Daftar kecamatan wajib diisi'}), 400
    if shipping_cost <= 0:
        return jsonify({'success': False, 'error': 'Ongkir wajib lebih dari 0'}), 400

    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    created = []
    updated = []
    skipped = []
    with get_db() as conn:
        for district in districts:
            existing = _find_existing_rate(conn, province, city, district, courier, service)
            if existing and not overwrite:
                skipped.append(district)
                continue
            if existing:
                conn.execute("""
                    UPDATE shipping_rates
                    SET shipping_cost = ?, estimated_days = ?, notes = ?, updated_at = ?
                    WHERE id = ?
                """, (shipping_cost, estimated_days, notes, now, existing['id']))
                updated.append(district)
                continue

            conn.execute("""
                INSERT INTO shipping_rates
                    (province, city, district, courier, service, shipping_cost,
                     estimated_days, notes, active, created_at, updated_at)
                VALUES
                    (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """, (
                province,
                city,
                district,
                courier,
                service,
                shipping_cost,
                estimated_days,
                notes,
                now,
                now,
            ))
            created.append(district)

    return jsonify({
        'success': True,
        'created': created,
        'updated': updated,
        'skipped': skipped,
        'created_count': len(created),
        'updated_count': len(updated),
        'skipped_count': len(skipped),
    })


@shipping_bp.route('/api/shipping-rates/<int:rate_id>', methods=['PUT'])
@login_required
def update_shipping_rate(rate_id):
    payload = _json_payload()
    city = (payload.get('city') or '').strip()
    shipping_cost = parse_money(payload.get('shipping_cost'))
    if not city:
        return jsonify({'success': False, 'error': 'Kab/Kota wajib diisi'}), 400
    if shipping_cost <= 0:
        return jsonify({'success': False, 'error': 'Ongkir wajib lebih dari 0'}), 400

    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        conn.execute("""
            UPDATE shipping_rates
            SET province = ?, city = ?, district = ?, courier = ?, service = ?,
                shipping_cost = ?, estimated_days = ?, notes = ?, updated_at = ?
            WHERE id = ?
        """, (
            (payload.get('province') or '').strip(),
            city,
            (payload.get('district') or '').strip(),
            (payload.get('courier') or 'JNE').strip(),
            (payload.get('service') or 'REG').strip(),
            shipping_cost,
            (payload.get('estimated_days') or '').strip(),
            (payload.get('notes') or '').strip(),
            now,
            rate_id,
        ))
    return jsonify({'success': True})


@shipping_bp.route('/api/shipping-rates/<int:rate_id>', methods=['DELETE'])
@login_required
def delete_shipping_rate(rate_id):
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    with get_db() as conn:
        conn.execute('UPDATE shipping_rates SET active = 0, updated_at = ? WHERE id = ?', (now, rate_id))
    return jsonify({'success': True})


@shipping_bp.route('/api/rajaongkir/status', methods=['GET'])
@login_required
def rajaongkir_status():
    missing = []
    api_ready = bool(_rajaongkir and _rajaongkir.api_key)
    warehouse_origin_ready = any(item.get('origin_id') for item in WAREHOUSES)
    default_origin_ready = bool(_rajaongkir and _rajaongkir.origin_id)
    if not api_ready:
        missing.append('RAJAONGKIR_API_KEY')
    if not (default_origin_ready or warehouse_origin_ready):
        missing.append('RAJAONGKIR_ORIGIN_ID atau origin ID per gudang')
    return jsonify({
        'enabled': bool(api_ready and (default_origin_ready or warehouse_origin_ready)),
        'api_key_configured': api_ready,
        'origin_configured': default_origin_ready,
        'warehouse_origin_configured': warehouse_origin_ready,
        'warehouses': [_warehouse_public(item) for item in WAREHOUSES],
        'missing': missing,
        'mode': _rajaongkir.mode if _rajaongkir else '',
        'base_url': _rajaongkir.base_url if _rajaongkir else '',
        'default_courier': (_rajaongkir.default_courier if _rajaongkir else 'jne').upper(),
        'default_weight': _rajaongkir.default_weight if _rajaongkir else 0,
    })


@shipping_bp.route('/api/rajaongkir/destinations', methods=['GET'])
@login_required
def rajaongkir_destinations():
    if not _rajaongkir or not _rajaongkir.api_key:
        return jsonify({'success': False, 'error': 'RAJAONGKIR_API_KEY belum diisi'}), 400
    query = _clean_text(request.args.get('q'))
    if not query:
        return jsonify({'success': False, 'error': 'Query tujuan wajib diisi'}), 400
    try:
        return jsonify({'success': True, 'destinations': _rajaongkir.search_destinations(query)})
    except RajaOngkirError as exc:
        return jsonify({'success': False, 'error': str(exc)}), 502


@shipping_bp.route('/api/rajaongkir/test', methods=['GET'])
@login_required
def rajaongkir_test():
    query = _clean_text(request.args.get('q') or 'Baturraden Banyumas')
    subtotal = parse_money(request.args.get('subtotal') or '99000')
    status = rajaongkir_status().get_json()
    result = {
        'success': False,
        'status': status,
        'query': query,
        'destinations': [],
        'calculation': None,
    }
    if not _rajaongkir or not _rajaongkir.api_key:
        result['error'] = 'RAJAONGKIR_API_KEY belum diisi nilai asli'
        return jsonify(result), 400

    try:
        destinations = _rajaongkir.search_destinations(query, limit=5)
        result['destinations'] = destinations
        if not destinations:
            result['error'] = 'Destination tidak ditemukan dari query test'
            return jsonify(result), 404

        result['success'] = True
        destination = destinations[0]
        warehouse = _select_warehouse({
            'province': destination.get('province'),
            'city': destination.get('city'),
            'district': destination.get('district'),
            'warehouse_id': request.args.get('warehouse_id'),
        })
        origin_id = warehouse.get('origin_id') or _rajaongkir.origin_id
        result['warehouse'] = _warehouse_public(warehouse)
        if not origin_id:
            result['next_step'] = 'Isi RAJAONGKIR_ORIGIN_ID default atau origin ID per gudang, lalu restart admin-panel.'
            return jsonify(result)

        option = _rajaongkir.calculate(
            destination_id=destination['id'],
            weight=request.args.get('weight') or _rajaongkir.default_weight,
            courier=request.args.get('courier') or _rajaongkir.default_courier,
            service=request.args.get('service') or 'REG',
            origin_id=origin_id,
        )
        rate_payload = _rajaongkir_rate_payload(
            option,
            {
                'province': destination.get('province'),
                'city': destination.get('city'),
                'district': destination.get('district'),
                'courier': request.args.get('courier') or _rajaongkir.default_courier,
                'service': request.args.get('service') or 'REG',
            },
            destination,
        )
        shipping_cost = rate_payload['shipping_cost']
        result['calculation'] = {
            'source': 'rajaongkir',
            'warehouse': _warehouse_public(warehouse),
            'rate': {
                **rate_payload,
                'warehouse': _warehouse_public(warehouse),
                'shipping_cost_label': format_rupiah(shipping_cost),
            },
            'subtotal': subtotal,
            'subtotal_label': format_rupiah(subtotal),
            'total': subtotal + shipping_cost,
            'total_label': format_rupiah(subtotal + shipping_cost),
        }
        return jsonify(result)
    except RajaOngkirError as exc:
        result['error'] = str(exc)
        current_app.logger.warning(f'RajaOngkir test failed: {exc}')
        return jsonify(result), 502


@shipping_bp.route('/api/shipping-rates/rajaongkir-sync', methods=['POST'])
@login_required
def sync_shipping_rate_from_rajaongkir():
    payload = _json_payload()
    warehouse = _select_warehouse(payload)
    if not _rajaongkir or not _rajaongkir.api_key or not (warehouse.get('origin_id') or _rajaongkir.origin_id):
        return jsonify({'success': False, 'error': 'Konfigurasi RajaOngkir belum lengkap'}), 400
    try:
        rate_payload = _calculate_rajaongkir(payload)
        if not rate_payload or rate_payload['shipping_cost'] <= 0:
            return jsonify({'success': False, 'error': 'Tarif RajaOngkir tidak ditemukan'}), 404
        if not rate_payload['city']:
            rate_payload['city'] = _clean_text(payload.get('city'))
        if not rate_payload['city']:
            return jsonify({'success': False, 'error': 'Kab/Kota wajib diisi'}), 400
        rate_id, changed = _upsert_shipping_rate(rate_payload, overwrite=bool(payload.get('overwrite', True)))
        rate_payload['shipping_cost_label'] = format_rupiah(rate_payload['shipping_cost'])
        return jsonify({
            'success': True,
            'id': rate_id,
            'changed': changed,
            'rate': rate_payload,
        })
    except RajaOngkirError as exc:
        current_app.logger.warning(f'RajaOngkir sync failed: {exc}')
        return jsonify({'success': False, 'error': str(exc)}), 502


@shipping_bp.route('/api/calculate-shipping', methods=['POST'])
@require_internal_auth
def calculate_shipping():
    payload = _json_payload()
    subtotal = parse_money(payload.get('subtotal') or payload.get('product_total') or payload.get('price'))
    try:
        rajaongkir_rate = _calculate_rajaongkir(payload)
        if rajaongkir_rate and rajaongkir_rate['shipping_cost'] > 0:
            base_shipping_cost = rajaongkir_rate['shipping_cost']
            payment = _shipping_payment_summary(subtotal, base_shipping_cost, payload, apply_markup=False)
            return jsonify({
                'success': True,
                'source': 'rajaongkir',
                'rate': {
                    **rajaongkir_rate,
                    'base_shipping_cost': base_shipping_cost,
                    'base_shipping_cost_label': format_rupiah(base_shipping_cost),
                    'shipping_cost': payment['shipping_cost'],
                    'shipping_cost_label': payment['shipping_cost_label'],
                },
                'warehouse': rajaongkir_rate.get('warehouse'),
                'subtotal': subtotal,
                'subtotal_label': format_rupiah(subtotal),
                **payment,
            })
    except RajaOngkirError as exc:
        current_app.logger.warning(f'RajaOngkir calculate fallback: {exc}')

    rate = find_shipping_rate(
        province=payload.get('province'),
        city=payload.get('city'),
        district=payload.get('district'),
        courier=payload.get('courier'),
        service=payload.get('service'),
    )
    if not rate:
        return jsonify({
            'success': False,
            'error': 'Ongkir untuk wilayah ini belum tersedia',
            'subtotal': subtotal,
            'subtotal_label': format_rupiah(subtotal),
        }), 404

    base_shipping_cost = int(rate['shipping_cost'])
    payment = _shipping_payment_summary(subtotal, base_shipping_cost, payload, apply_markup=False)
    warehouse = _select_warehouse(payload)
    return jsonify({
        'success': True,
        'source': 'manual',
        'rate': {
            **row_to_shipping_rate(rate),
            'base_shipping_cost': base_shipping_cost,
            'base_shipping_cost_label': format_rupiah(base_shipping_cost),
            'shipping_cost': payment['shipping_cost'],
            'shipping_cost_label': payment['shipping_cost_label'],
        },
        'warehouse': _warehouse_public(warehouse),
        'subtotal': subtotal,
        'subtotal_label': format_rupiah(subtotal),
        **payment,
    })
