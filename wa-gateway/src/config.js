require('dotenv').config();
const crypto = require('crypto');
const axios = require('axios');

const PORT = process.env.WA_GATEWAY_PORT || 8001;
const ADMIN_URL = (process.env.ADMIN_URL || 'http://admin-panel-docker:9101').replace(/\/$/, '');
const AI_URL = (process.env.AI_URL || 'http://ai-service-docker:6001').replace(/\/$/, '');
const MAX_HISTORY = parseInt(process.env.MAX_HISTORY) || 12;
const ADMIN_WA = process.env.ADMIN_WA || '';
const EXPECTED_WA_NUMBER = process.env.EXPECTED_WA_NUMBER || '';
const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';
const PAYMENT_INFO_FALLBACK = process.env.PAYMENT_INFO_FALLBACK || '';
const INBOUND_BURST_DEBOUNCE_MS = parseInt(process.env.INBOUND_BURST_DEBOUNCE_MS || '0', 10);
const SEND_MESSAGE_TIMEOUT_MS = parseInt(process.env.SEND_MESSAGE_TIMEOUT_MS || '20000', 10);
const DEBOUNCE_IDLE_MIN_MS = parseInt(process.env.DEBOUNCE_IDLE_MIN_MS || '10000', 10);
const DEBOUNCE_IDLE_MAX_MS = parseInt(process.env.DEBOUNCE_IDLE_MAX_MS || '30000', 10);
const DEBOUNCE_TYPING_MIN_MS = parseInt(process.env.DEBOUNCE_TYPING_MIN_MS || '20000', 10);
const DEBOUNCE_TYPING_MAX_MS = parseInt(process.env.DEBOUNCE_TYPING_MAX_MS || '30000', 10);
const INITIAL_TYPING_MIN_MS = parseInt(process.env.INITIAL_TYPING_MIN_MS || process.env.DEBOUNCE_TYPING_MIN_MS || '20000', 10);
const INITIAL_TYPING_MAX_MS = parseInt(process.env.INITIAL_TYPING_MAX_MS || process.env.DEBOUNCE_TYPING_MAX_MS || '30000', 10);
const INTER_BUBBLE_GAP_MIN_MS = parseInt(process.env.INTER_BUBBLE_GAP_MIN_MS || '30000', 10);
const INTER_BUBBLE_GAP_MAX_MS = parseInt(process.env.INTER_BUBBLE_GAP_MAX_MS || '60000', 10);
const FOLLOWUP_TYPING_MIN_MS = parseInt(process.env.FOLLOWUP_TYPING_MIN_MS || '8000', 10);
const FOLLOWUP_TYPING_MAX_MS = parseInt(process.env.FOLLOWUP_TYPING_MAX_MS || '15000', 10);
const MEDIA_AFTER_TEXT_DELAY_MIN_MS = parseInt(process.env.MEDIA_AFTER_TEXT_DELAY_MIN_MS || '3000', 10);
const MEDIA_AFTER_TEXT_DELAY_MAX_MS = parseInt(process.env.MEDIA_AFTER_TEXT_DELAY_MAX_MS || '8000', 10);
const PAYMENT_PROOF_REPLY_DELAY_MIN_MS = parseInt(process.env.PAYMENT_PROOF_REPLY_DELAY_MIN_MS || '60000', 10);
const PAYMENT_PROOF_REPLY_DELAY_MAX_MS = parseInt(process.env.PAYMENT_PROOF_REPLY_DELAY_MAX_MS || '120000', 10);
const WA_CONNECT_WATCHDOG_MS = parseInt(process.env.WA_CONNECT_WATCHDOG_MS || '75000', 10);

function requireInternalAuth(req, res, next) {
  const key = req.get('X-Internal-Key') || '';
  const expected = INTERNAL_API_KEY || '';
  const keyBuffer = Buffer.from(key);
  const expectedBuffer = Buffer.from(expected);
  if (!expected || keyBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(keyBuffer, expectedBuffer)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  return next();
}

const axiosConfig = {
  timeout: 10000,
  headers: INTERNAL_API_KEY ? { 'X-Internal-Key': INTERNAL_API_KEY } : {}
};

let productPricingCache = { fetchedAt: 0, products: [] };

function productQuantitySignal(product) {
  const features = Array.isArray(product?.features) ? product.features.join(' ') : '';
  const text = `${product?.name || ''} ${product?.target || ''} ${product?.description || ''} ${features}`.toLowerCase();
  if (/\b(2|dua)\s*(box|bok|paket)\b|\bpaket\s*(2|dua)\b/.test(text)) return '2';
  if (/\b(1|satu)\s*(box|bok|paket)\b|\bpaket\s*(1|satu)\b/.test(text)) return '1';
  return '';
}

function formatDashboardPrice(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const digits = text.replace(/\D/g, '');
  if (digits) return `Rp ${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  const withoutRp = text.replace(/^rp[\s.]*/i, '').trim();
  if (/^rp[\s.]*/i.test(text) && withoutRp) return `Rp ${withoutRp}`;
  return text;
}

function fallbackPackagePrice(quantity) {
  return String(quantity || '') === '2' ? 'Rp 159.000' : 'Rp 99.000';
}

async function getDashboardProductsForPricing(logFn) {
  const now = Date.now();
  if (now - productPricingCache.fetchedAt < 30000 && productPricingCache.products.length) {
    return productPricingCache.products;
  }
  try {
    const res = await axios.get(`${ADMIN_URL}/api/public/products`, axiosConfig);
    const products = Array.isArray(res.data) ? res.data : [];
    productPricingCache = { fetchedAt: now, products };
    return products;
  } catch (e) {
      if(logFn) logFn('WARN', `Gagal ambil data produk: ${e.message}`);
      return [];
  }
}

async function getDashboardPackagePrice(quantity, logFn) {
  try {
    const products = await getDashboardProductsForPricing(logFn);
    const wanted = String(quantity || '1');
    const matched = products.find(p => productQuantitySignal(p) === wanted);
    if (matched?.price) return { name: matched.name || `SUKUMBA ${wanted} box`, price: formatDashboardPrice(matched.price) };
    if (products.length === 1 && wanted === '1' && products[0].price) {
      return { name: products[0].name || 'SUKUMBA 1 box', price: formatDashboardPrice(products[0].price) };
    }
  } catch (e) {
    if(logFn) logFn('WARN', `Gagal ambil harga produk dashboard: ${e.message}`);
  }
  return { name: `SUKUMBA ${String(quantity || '1')} box`, price: fallbackPackagePrice(quantity) };
}

async function dashboardPriceLines(logFn) {
  try {
    const products = await getDashboardProductsForPricing(logFn);
    if (products.length) {
      return 'Harga promo Sukumba:\n' + products.map(p => `${p.name}: ${formatDashboardPrice(p.price)}`).join('\n');
    }
  } catch (e) {
    if(logFn) logFn('WARN', `Gagal susun daftar harga dashboard: ${e.message}`);
  }
  return 'Harga promo Sukumba:\n1 box\n2 box';
}

async function fetchDynamicWaNumber(logFn) {
  try {
    const res = await axios.get(`${ADMIN_URL}/api/public/settings`, axiosConfig);
    if (res.data && res.data.wa_gateway_number) {
      return res.data.wa_gateway_number;
    }
  } catch (e) {
    if(logFn) logFn('WARN', `Gagal fetch wa_gateway_number dari admin: ${e.message}`);
  }
  return EXPECTED_WA_NUMBER;
}

async function fetchDynamicPaymentInfo(logFn) {
  try {
    const res = await axios.get(`${ADMIN_URL}/api/public/settings`, axiosConfig);
    if (res.data && res.data.payment_info) {
      return res.data.payment_info;
    }
  } catch (e) {
    if(logFn) logFn('WARN', `Gagal fetch payment_info dari admin: ${e.message}`);
  }
  return PAYMENT_INFO_FALLBACK;
}

module.exports = {
  PORT,
  ADMIN_URL,
  AI_URL,
  MAX_HISTORY,
  ADMIN_WA,
  PAYMENT_INFO_FALLBACK,
  EXPECTED_WA_NUMBER,
  INTERNAL_API_KEY,
  INBOUND_BURST_DEBOUNCE_MS,
  SEND_MESSAGE_TIMEOUT_MS,
  DEBOUNCE_IDLE_MIN_MS,
  DEBOUNCE_IDLE_MAX_MS,
  DEBOUNCE_TYPING_MIN_MS,
  DEBOUNCE_TYPING_MAX_MS,
  INITIAL_TYPING_MIN_MS,
  INITIAL_TYPING_MAX_MS,
  INTER_BUBBLE_GAP_MIN_MS,
  INTER_BUBBLE_GAP_MAX_MS,
  FOLLOWUP_TYPING_MIN_MS,
  FOLLOWUP_TYPING_MAX_MS,
  MEDIA_AFTER_TEXT_DELAY_MIN_MS,
  MEDIA_AFTER_TEXT_DELAY_MAX_MS,
  PAYMENT_PROOF_REPLY_DELAY_MIN_MS,
  PAYMENT_PROOF_REPLY_DELAY_MAX_MS,
  WA_CONNECT_WATCHDOG_MS,
  requireInternalAuth,
  axiosConfig,
  formatDashboardPrice,
  getDashboardPackagePrice,
  dashboardPriceLines,
  fetchDynamicWaNumber,
  fetchDynamicPaymentInfo
};
