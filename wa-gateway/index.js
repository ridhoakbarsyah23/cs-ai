/**
 * Sukumba WA Gateway - Refactored
 * Fitur: Secure + Session Cleanup + Env Vars
 * 
 * Deploy:
 *   1. cp .env /home/tunet/wa-gateway/.env
 *   2. npm install dotenv axios
 *   3. node index.js
 */

require('dotenv').config();
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers, downloadContentFromMessage, downloadMediaMessage } = require('@whiskeysockets/baileys');
const pino = require('pino');
const mediaDownloadLogger = pino({ level: process.env.BAILEYS_LOG_LEVEL || 'error' });
const express = require('express');
const bodyParser = require('body-parser');
const qrcode = require('qrcode-terminal');
const axios = require('axios');
const crypto = require('crypto');

const app = express();
app.use(bodyParser.json());

// ------------------------------------------------------------------
// 0. ENVIRONMENT CONFIG
// ------------------------------------------------------------------
const PORT = process.env.WA_GATEWAY_PORT || 8001;
const ADMIN_URL = (process.env.ADMIN_URL || 'http://admin-panel-docker:9101').replace(/\/$/, '');
const AI_URL = (process.env.AI_URL || 'http://ai-service-docker:6001').replace(/\/$/, '');
const MAX_HISTORY = parseInt(process.env.MAX_HISTORY) || 12;
const ADMIN_WA = process.env.ADMIN_WA || '6285113622286';
const EXPECTED_WA_NUMBER = process.env.EXPECTED_WA_NUMBER || '';
const INTERNAL_API_KEY = process.env.INTERNAL_API_KEY || '';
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

// Axios defaults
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

function fallbackPackagePrice(quantity) {
  return String(quantity || '') === '2' ? 'Rp 159.000' : 'Rp 99.000';
}

async function getDashboardProductsForPricing() {
  const now = Date.now();
  if (now - productPricingCache.fetchedAt < 30000 && productPricingCache.products.length) {
    return productPricingCache.products;
  }
  const res = await axios.get(`${ADMIN_URL}/api/public/products`, axiosConfig);
  const products = Array.isArray(res.data) ? res.data : [];
  productPricingCache = { fetchedAt: now, products };
  return products;
}

async function getDashboardPackagePrice(quantity) {
  try {
    const products = await getDashboardProductsForPricing();
    const wanted = String(quantity || '1');
    const matched = products.find(p => productQuantitySignal(p) === wanted);
    if (matched?.price) return { name: matched.name || `SUKUMBA ${wanted} box`, price: matched.price };
    if (products.length === 1 && wanted === '1' && products[0].price) {
      return { name: products[0].name || 'SUKUMBA 1 box', price: products[0].price };
    }
  } catch (e) {
    log('WARN', `Gagal ambil harga produk dashboard: ${e.message}`);
  }
  return { name: `SUKUMBA ${String(quantity || '1')} box`, price: fallbackPackagePrice(quantity) };
}

async function dashboardPriceLines() {
  try {
    const products = await getDashboardProductsForPricing();
    if (products.length) {
      return 'Harga promo Sukumba:\n' + products.map(p => `${p.name}: ${p.price}`).join('\n');
    }
  } catch (e) {
    log('WARN', `Gagal susun daftar harga dashboard: ${e.message}`);
  }
  return 'Harga promo Sukumba:\n1 box\n2 box';
}

// ------------------------------------------------------------------
// 1. LOGGING
// ------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const LOG_FILE = path.join(__dirname, 'wa-gateway.log');

function log(level, message) {
  const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const line = `[${timestamp}] [${level}] ${message}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (e) { }
}

function summarizeBaileysError(err) {
  if (!err) return 'no_error_payload';
  const output = err.output || {};
  const payload = output.payload || {};
  const parts = [
    `name=${err.name || '-'}`,
    `message=${err.message || '-'}`,
    `statusCode=${output.statusCode || err.statusCode || '-'}`,
    `payloadStatus=${payload.statusCode || '-'}`,
    `payloadError=${payload.error || '-'}`,
    `payloadMessage=${payload.message || '-'}`
  ];
  if (err.data) {
    try { parts.push(`data=${JSON.stringify(err.data).substring(0, 300)}`); } catch (e) { }
  }
  if (err.stack) parts.push(`stack=${String(err.stack).split('\n')[0]}`);
  return parts.join(' | ');
}

function statusName(status) {
  const names = { 0: "ERROR", 1: "PENDING", 2: "SERVER_ACK", 3: "DELIVERY_ACK", 4: "READ", 5: "PLAYED" };
  return names[status] || String(status ?? "-");
}

function trackOutboundAck(messageId, jid, preview) {
  if (!messageId || messageId === "-") return;
  outboundAckState.set(messageId, { jid, preview, status: "sent_returned", createdAt: Date.now() });
  setTimeout(() => {
    const state = outboundAckState.get(messageId);
    if (state && state.status === "sent_returned") {
      log("WARN", `WA delivery NO_ACK id=${messageId} jid=${cleanNumber(jid)} preview=${preview}`);
    }
  }, parseInt(process.env.WA_ACK_TIMEOUT_MS || "12000", 10));
}


// ------------------------------------------------------------------
// 2. STATE
// ------------------------------------------------------------------
let sock, isReady = false, lastQR = null, waStatus = 'disconnected';
let waStatusDetail = '';
let waStatusUpdatedAt = new Date().toISOString();
let lastDisconnectCode = null;
let connectedUser = null;
let connectionGeneration = 0;
let reconnectTimer = null;
let reconnectBackoffAttempt = 0;
let readyTimer = null;
let connectWatchdogTimer = null;
let lastQRLogAt = 0;
const inboundBurstBuffers = new Map();
const pendingMessagesByChatId = new Map();
const debounceTimersByChatId = new Map();
const debounceResolversByChatId = new Map();
const debounceScheduleVersionsByChatId = new Map();
const chatRunVersions = new Map();
const processingLocksByChatId = new Map();
const activeDebounceRunsByJid = new Map();
const activeQuotedMessagesByJid = new Map();
const activeReplySequencesByChatId = new Map();
const sentReplyFingerprintsByChatId = new Map();
const recentReplyTextsByChatId = new Map();
const seenInboundMessageIds = new Map();
const sentMessageCache = new Map();
const outboundAckState = new Map();

const replyJidAlternates = new Map();
const lastInboundMessages = new Map();
const SESSION_FILE = process.env.ORDER_SESSION_FILE || '/app/data/order_sessions.json';
fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
let orderSessions = {};
try {
  if (fs.existsSync(SESSION_FILE)) {
    orderSessions = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) || {};
  }
} catch (error) {
  log('WARN', `Gagal membaca order session: ${error.message}`);
  orderSessions = {};
}
function persistOrderSessions() {
  try {
    const tempFile = `${SESSION_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(orderSessions, null, 2));
    fs.renameSync(tempFile, SESSION_FILE);
  } catch (error) {
    log('ERROR', `Gagal menyimpan order session: ${error.message}`);
  }
}
function removeOrderSession(key) {
  delete orderSessions[key];
  persistOrderSessions();
}
function setOrderSession(key, value) {
  orderSessions[key] = value;
  persistOrderSessions();
}
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 menit
const AUTH_DIR = path.join(__dirname, 'auth_info_baileys');

function setWAStatus(status, detail = '') {
  waStatus = status;
  waStatusDetail = detail;
  waStatusUpdatedAt = new Date().toISOString();
}


function clearConnectionTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (readyTimer) {
    clearTimeout(readyTimer);
    readyTimer = null;
  }
  if (connectWatchdogTimer) {
    clearTimeout(connectWatchdogTimer);
    connectWatchdogTimer = null;
  }
}

function armConnectionWatchdog(generation) {
  if (connectWatchdogTimer) clearTimeout(connectWatchdogTimer);
  connectWatchdogTimer = setTimeout(() => {
    connectWatchdogTimer = null;
    if (generation !== connectionGeneration) return;
    if (waStatus !== 'connecting' || lastQR || isReady) return;
    log('WARN', 'WA connect watchdog fired after ' + WA_CONNECT_WATCHDOG_MS + 'ms; restarting stuck socket');
    stopCurrentSocket();
    setWAStatus('disconnected', 'connect_watchdog_timeout');
    scheduleReconnect(1000);
  }, WA_CONNECT_WATCHDOG_MS);
}

function stopCurrentSocket() {
  const oldSock = sock;
  sock = null;
  isReady = false;
  connectedUser = null;
  if (!oldSock) return;
  try { oldSock.ev?.removeAllListeners?.('messages.upsert'); } catch (e) { }
  try { oldSock.ev?.removeAllListeners?.('connection.update'); } catch (e) { }
  try { oldSock.ev?.removeAllListeners?.('creds.update'); } catch (e) { }
  try { oldSock.ws?.close?.(); } catch (e) { }
  try { oldSock.end?.(); } catch (e) { }
}

function resetAuthDir() {
  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    for (const entry of fs.readdirSync(AUTH_DIR)) {
      fs.rmSync(path.join(AUTH_DIR, entry), { recursive: true, force: true });
    }
    log('INFO', 'WA auth dir cleared');
  } catch (e) {
    log('ERROR', `Failed to reset WA auth dir: ${e.message}`);
  }
}

function scheduleReconnect(delayMs = 5000) {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectToWhatsApp();
  }, delayMs);
}

function resetReconnectBackoff() {
  reconnectBackoffAttempt = 0;
}

function scheduleBackoffReconnect(reason) {
  const backoffSteps = String(process.env.WA_RECONNECT_BACKOFF_MS || '5000,15000,30000,60000,120000')
    .split(',')
    .map(value => parseInt(value.trim(), 10))
    .filter(value => Number.isFinite(value) && value > 0);
  const steps = backoffSteps.length ? backoffSteps : [5000, 15000, 30000, 60000, 120000];
  const index = Math.min(reconnectBackoffAttempt, steps.length - 1);
  const delayMs = steps[index];
  reconnectBackoffAttempt += 1;
  log('WARN', 'Connection closed (' + (reason || 'unknown') + '), reconnecting in ' + Math.round(delayMs / 1000) + 's... backoffAttempt=' + reconnectBackoffAttempt);
  scheduleReconnect(delayMs);
}

// ------------------------------------------------------------------
// 3. SESSION CLEANUP
// ------------------------------------------------------------------
function cleanupSessions() {
  const now = Date.now();
  let cleaned = 0;
  for (const [key, val] of Object.entries(orderSessions)) {
    if (now - (val.lastActivity || 0) > SESSION_TTL_MS) {
      removeOrderSession(key);
      cleaned++;
    }
  }
  if (cleaned > 0) log('INFO', `Cleaned ${cleaned} expired sessions`);
}

// Jalankan cleanup setiap 5 menit
setInterval(cleanupSessions, 5 * 60 * 1000);

// ------------------------------------------------------------------
// 4. HELPERS
// ------------------------------------------------------------------
function cleanNumber(jid) {
  return String(jid || '').replace('@s.whatsapp.net', '').replace('@lid', '');
}

function numberFromPhoneJid(jid) {
  const raw = String(jid || '');
  if (!raw.endsWith('@s.whatsapp.net')) return '';
  return normalizePhoneNumber(cleanNumber(raw));
}

function phoneJidFromNumber(phone) {
  const normalized = normalizePhoneNumber(phone);
  return normalized ? normalized + '@s.whatsapp.net' : '';
}

function resolveSenderNumber(msg) {
  const key = msg?.key || {};
  const candidates = [
    key.senderPn,
    key.participantPn,
    msg?.senderPn,
    msg?.participantPn,
    key.remoteJidAlt,
    key.participantAlt,
    msg?.remoteJidAlt,
    msg?.participantAlt,
    key.remoteJid,
    key.participant,
    msg?.participant
  ];
  for (const jid of candidates) {
    const phone = numberFromPhoneJid(jid);
    if (phone) return phone;
  }
  return cleanNumber(key.remoteJid || '');
}

function isLidJid(jid) {
  return String(jid || '').endsWith('@lid');
}

async function resolvePhoneForLid(sock, lidJid) {
  if (!sock || !isLidJid(lidJid)) return '';
  try {
    const pnJid = await sock.signalRepository?.lidMapping?.getPNForLID?.(lidJid);
    return numberFromPhoneJid(pnJid);
  } catch (e) {
    log('WARN', `Gagal map LID ${cleanNumber(lidJid)} ke nomor WA: ${e.message}`);
    return '';
  }
}

async function resolveMessageAddress(msg, sock) {
  const key = msg?.key || {};
  const phoneCandidates = [
    key.senderPn,
    key.participantPn,
    msg?.senderPn,
    msg?.participantPn,
    key.remoteJidAlt,
    key.participantAlt,
    msg?.remoteJidAlt,
    msg?.participantAlt,
    key.remoteJid,
    key.participant,
    msg?.participant
  ];

  const rawLid = [key.remoteJid, key.participant, msg?.participant].find(isLidJid) || '';

  for (const jid of phoneCandidates) {
    const phone = numberFromPhoneJid(jid);
    if (phone) {
      return {
        senderNumber: phone,
        replyJid: rawLid || phoneJidFromNumber(phone),
        alternateJids: [],
        source: rawLid ? 'lid_chat_primary_no_quote' : 'phone_jid'
      };
    }
  }

  const lidCandidates = [key.remoteJid, key.participant, msg?.participant].filter(isLidJid);
  for (const lidJid of lidCandidates) {
    const phone = await resolvePhoneForLid(sock, lidJid);
    if (phone) return { senderNumber: phone, replyJid: lidJid, alternateJids: [], source: 'lid_mapping_primary' };
  }

  const fallback = cleanNumber(key.remoteJid || '');
  return { senderNumber: fallback, replyJid: key.remoteJid || '', alternateJids: [], source: isLidJid(key.remoteJid) ? 'lid_unmapped' : 'fallback' };
}

function normalizePhoneNumber(text) {
  const digits = (text || '').replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  if (digits.startsWith('62')) return digits;
  return digits;
}

function connectedPhoneNumber(user) {
  const raw = String(user?.id || "").split(":")[0];
  return normalizePhoneNumber(raw);
}

function boundedRandomMs(minValue, maxValue, fallbackMin, fallbackMax) {
  const min = Number.isFinite(minValue) ? Math.max(0, minValue) : fallbackMin;
  const max = Number.isFinite(maxValue) ? Math.max(min, maxValue) : Math.max(min, fallbackMax);
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createCombinedTextFromBatch(batchMessages) {
  return (batchMessages || [])
    .slice()
    .sort((a, b) => (a.receivedAt || 0) - (b.receivedAt || 0))
    .map(item => String(item.text || '').trim())
    .filter(Boolean)
    .join('\n');
}

function isPromoGreetingText(text) {
  return /Kakak bisa otomatis mendapatkan PROMO kami|^Nama:\s*$|Alamat Jalan:|Pembayaran:\s*COD\/TRF|Cukup klik iklan 1 kali/i.test(String(text || ''));
}

function normalizedPromoGreetingReply(prefill = {}) {
  const paket = prefill.packageLabel || prefill.package || prefill.product || '';
  const payment = prefill.payment || '';
  return `Hallo Kak, salam kenal ini dengan CS Syifa.

Kakak bisa otomatis mendapatkan PROMO kami jika melengkapi data di bawah ini ya.

Nama:
Alamat Jalan:
Patokan:
RT:
RW:
Desa/Kelurahan:
Kecamatan:
Kab/Kota:
Provinsi:
Paket (1 box/2 box): ${paket}

No. Hp:
Pembayaran: ${payment || 'COD/TRF'}

Cukup klik iklan 1 kali saja ya Kak, agar tidak terjadi error/double data.

Kalau boleh tahu, keluhan Kakak apa ya?...`;
}

function orderDataForm(prefill = {}) {
  const paket = prefill.packageLabel || prefill.package || prefill.product || '';
  const payment = prefill.payment || '';
  return `Nama:
Alamat lengkap (jalan/no rumah/patokan):
RT/RW:
Desa/Kelurahan:
Kecamatan:
Kab/Kota:
Provinsi:
Paket (1 box/2 box): ${paket}
No. Hp:
Pembayaran: ${payment || 'COD/TRF'}
Keluhan/catatan:`;
}

async function orderHowToReply(prefill = {}) {
  const prices = await dashboardPriceLines();
  return `Bisa Kak, cara ordernya mudah ya.

${prices}

Langkahnya:
1. Pilih paket yang Kakak mau.
2. Kirim data penerima dan alamat lengkap.
3. Pilih pembayaran COD atau transfer.
4. Nanti CS Syifa bantu cek total, ongkir, dan proses pesanannya.

Boleh lengkapi data berikut ya Kak:

${orderDataForm(prefill)}`;
}

function isPriceSummaryText(text) {
  const value = String(text || '');
  return (
    /\b1\s*box\s+Rp\s*99[.]?000\b/i.test(value)
    && /\b2\s*box\s+Rp\s*159[.]?000\b/i.test(value)
  );
}

function isCompositionReplyText(text) {
  const value = String(text || '');
  return /Komposisi\s+Sukumba/i.test(value)
    && /1\.\s*Susu\s+Kuda\s+Sumbawa/i.test(value)
    && /7\.\s*Ekstrak\s+Kunyit/i.test(value);
}

function isDosageReplyText(text) {
  const value = String(text || "");
  return /(?:aturan\s+minum\s+SUKUMBA|Berikut\s+untuk\s+aturan\s+minum\s+SUKUMBA)/i.test(value)
    && /sendok\s+makan|sesudah\s+makan|jeda\s+1-2\s+jam/i.test(value);
}

function splitAiOutputIntoBubbles(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];

  // 1. Explicit Delimiter Check (highest priority for multi-topic answers)
  const delimiterParts = raw
    .split(/\n\s*\.\s*\n/g)
    .map(part => part.trim())
    .filter(Boolean)
    .filter(part => part !== '.');
  if (delimiterParts.length > 1) {
    if (delimiterParts.length <= 3) return delimiterParts;
    const head = delimiterParts.slice(0, 2);
    const rest = delimiterParts.slice(2).join(' ');
    return [...head, `${rest} Kalau Kakak mau, saya bisa lanjutkan detailnya setelah ini.`.trim()];
  }

  // 2. Return raw text as a single bubble to preserve formatting (newlines, lists, etc)
  return [raw];
}

function splitLongTextIntoBubbles(text, maxBubbles) {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  const bubbles = [];
  const avgWords = Math.ceil(words.length / maxBubbles);
  for (let i = 0; i < words.length && bubbles.length < maxBubbles; i += avgWords) {
    const chunk = words.slice(i, i + avgWords).join(' ').trim();
    if (chunk) bubbles.push(chunk);
  }
  return bubbles;
}

function textBubblesFromTemplate(text) {
  return splitAiOutputIntoBubbles(text);
}

function normalizedRecentReplyText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?\s]+$/g, '')
    .trim();
}

function isOrderCriticalReplyText(text) {
  const value = String(text || '');
  return /Data formnya sudah CS Syifa terima|KONFIRMASI PESANAN|Mohon dicek kembali|Boleh kirim bagian yang kurang|Boleh kirim bagian yang kurang saja|No\. Hp|Pembayaran COD\/TRF|Produk\/Paket|Alamat Jalan|Provinsi|Kab\/Kota|Kecamatan/i.test(value);
}

function wasRecentReplyTextSent(chatId, text) {
  if (!chatId) return false;
  const normalized = normalizedRecentReplyText(text);
  if (!normalized) return false;
  const now = Date.now();
  const recent = recentReplyTextsByChatId.get(chatId) || new Map();
  const cutoff = now - parseInt(process.env.RECENT_REPLY_DEDUP_MS || '1800000', 10);
  for (const [key, sentAt] of recent.entries()) {
    if (sentAt < cutoff) recent.delete(key);
  }
  recentReplyTextsByChatId.set(chatId, recent);
  return recent.has(normalized);
}

function markRecentReplyTextSent(chatId, text) {
  if (!chatId) return;
  const normalized = normalizedRecentReplyText(text);
  if (!normalized) return;
  const recent = recentReplyTextsByChatId.get(chatId) || new Map();
  recent.set(normalized, Date.now());
  while (recent.size > 30) {
    const oldestKey = recent.keys().next().value;
    if (!oldestKey) break;
    recent.delete(oldestKey);
  }
  recentReplyTextsByChatId.set(chatId, recent);
}

function startReplySequence(chatId, runId, scheduleVersion, source = 'ai') {
  const next = (activeReplySequencesByChatId.get(chatId)?.sequenceId || 0) + 1;
  const state = { sequenceId: next, runId, scheduleVersion, source, cancelled: false, firstSent: false };
  activeReplySequencesByChatId.set(chatId, state);
  return state;
}

function cancelPendingReplySequence(chatId, reason = 'cancelled') {
  const state = activeReplySequencesByChatId.get(chatId);
  if (!state) return;
  state.cancelled = true;
  state.cancelReason = reason;
  activeReplySequencesByChatId.set(chatId, state);
}

function isReplySequenceStillValid(chatId, sequence, allowAfterFirst = false) {
  const active = activeReplySequencesByChatId.get(chatId);
  if (!active || active.sequenceId !== sequence.sequenceId || active.cancelled) return false;
  if (!isDebounceRunCurrent(chatId, sequence.runId)) return false;
  if (!isDebounceScheduleCurrent(chatId, sequence.scheduleVersion)) {
    return allowAfterFirst && sequence.firstSent;
  }
  return true;
}

function ensureReplySequenceStillValid(chatId, sequence, allowAfterFirst = false) {
  if (!isReplySequenceStillValid(chatId, sequence, allowAfterFirst)) {
    throw debounceAbortError('STALE_DEBOUNCE_REPLY', 'Reply sequence is stale');
  }
}

function presenceTargetJids(from, senderNumber = '') {
  const targets = [from];
  const phoneJid = phoneJidFromNumber(senderNumber);
  if (phoneJid) targets.push(phoneJid);
  for (const altJid of replyJidAlternates.get(from) || []) targets.push(altJid);
  return [...new Set(targets.filter(Boolean))];
}

async function sendPresenceWithLog(sockRef, from, state, chatId, senderNumber = '') {
  if (process.env.WA_SEND_PRESENCE === '0') return;
  const targets = presenceTargetJids(from, senderNumber);
  let sent = 0;
  for (const target of targets) {
    try {
      await sockRef.sendPresenceUpdate(state, target);
      sent++;
    } catch (e) {
      log('WARN', `Gagal mengirim status ${state} untuk ${cleanNumber(target)} chat=${chatId}: ${e.message}`);
    }
  }
  if (sent > 0) log('INFO', 'WA presence ' + state + ' sent chat=' + chatId + ' targets=' + targets.map(cleanNumber).join(','));
}

async function waitReplySequenceMs(chatId, sequence, ms, allowAfterFirst = false) {
  const stepMs = 500;
  const endAt = Date.now() + Math.max(0, ms);
  while (Date.now() < endAt) {
    ensureReplySequenceStillValid(chatId, sequence, allowAfterFirst);
    await sleep(Math.min(stepMs, endAt - Date.now()));
  }
  ensureReplySequenceStillValid(chatId, sequence, allowAfterFirst);
}

async function waitDebouncedInitialTyping(sockRef, from, senderNumber, chatId, sequence) {
  ensureReplySequenceStillValid(chatId, sequence, false);
  if (process.env.WA_SEND_PRESENCE === '0') return;
  
  await sendPresenceWithLog(sockRef, from, 'available', chatId, senderNumber);
  log('INFO', `Debounce reply initial online ${senderNumber} selama 2000ms sequence=${sequence.sequenceId}`);
  await waitReplySequenceMs(chatId, sequence, 2000, false);
  
  ensureReplySequenceStillValid(chatId, sequence, false);
  const typingMs = boundedRandomMs(INITIAL_TYPING_MIN_MS, INITIAL_TYPING_MAX_MS, 20000, 30000);
  await sendPresenceWithLog(sockRef, from, 'composing', chatId, senderNumber);
  log('INFO', `Debounce reply initial typing ${senderNumber} selama ${typingMs}ms sequence=${sequence.sequenceId}`);
  await waitReplySequenceMs(chatId, sequence, typingMs, false);
}

async function sendDebouncedReplySequence(sockRef, from, senderNumber, bubbles, options = {}) {
  const chatId = options.chatId;
  const sequence = options.sequence;
  const mode = options.mode || 'ai';
  const allowTemplateAfterFirst = mode !== 'ai';
  const sendOptions = { ...(options.sendOptions || {}), skipDelay: true };
  const sent = [];
  const cleanBubbles = (bubbles || []).map(part => String(part || '').trim()).filter(Boolean).filter(part => part !== '.');

  for (let index = 0; index < cleanBubbles.length; index += 1) {
    const allowAfterFirst = allowTemplateAfterFirst && sequence.firstSent;
    ensureReplySequenceStillValid(chatId, sequence, allowAfterFirst);

    if (index === 0) {
      await waitDebouncedInitialTyping(sockRef, from, senderNumber, chatId, sequence);
    } else {
      const gapMs = boundedRandomMs(INTER_BUBBLE_GAP_MIN_MS, INTER_BUBBLE_GAP_MAX_MS, 30000, 60000);
      log('INFO', `Debounce reply gap ${senderNumber} selama ${gapMs}ms sequence=${sequence.sequenceId}`);
      await waitReplySequenceMs(chatId, sequence, gapMs, mode === 'ai' ? false : sequence.firstSent);
      ensureReplySequenceStillValid(chatId, sequence, allowTemplateAfterFirst && sequence.firstSent);
      const typingMs = boundedRandomMs(FOLLOWUP_TYPING_MIN_MS, FOLLOWUP_TYPING_MAX_MS, 8000, 15000);
      await sendPresenceWithLog(sockRef, from, 'composing', chatId, senderNumber);
      log('INFO', `Debounce reply follow-up typing ${senderNumber} selama ${typingMs}ms sequence=${sequence.sequenceId}`);
      await waitReplySequenceMs(chatId, sequence, typingMs, mode === 'ai' ? false : sequence.firstSent);
    }

    ensureReplySequenceStillValid(chatId, sequence, allowTemplateAfterFirst && sequence.firstSent);
    const bubbleSendOptions = {
      ...sendOptions,
      debounceGuard: options.debounceGuard,
      skipDelay: true
    };
    if (index > 0 && bubbleSendOptions.skipQuoted === undefined) bubbleSendOptions.skipQuoted = true;
    if (isPromoGreetingText(cleanBubbles[index])) {
      bubbleSendOptions.skipQuoted = true;
    }
    const duplicateRecent = !isOrderCriticalReplyText(cleanBubbles[index]) && wasRecentReplyTextSent(chatId, cleanBubbles[index]);
    if (duplicateRecent && index > 0) {
      log('WARN', `Debounce reply duplicate recent skipped ${senderNumber} sequence=${sequence.sequenceId}`);
      continue;
    }
    if (duplicateRecent) {
      log('INFO', `Debounce reply duplicate recent allowed for first bubble ${senderNumber} sequence=${sequence.sequenceId}`);
    }
    const result = await sendMessageWithDelay(sockRef, from, { text: cleanBubbles[index] }, bubbleSendOptions);
    markRecentReplyTextSent(chatId, cleanBubbles[index]);
    sequence.firstSent = true;
    activeReplySequencesByChatId.set(chatId, sequence);
    sent.push({ text: cleanBubbles[index], result });
    log('INFO', `Debounce reply bubble terkirim ${senderNumber} ${index + 1}/${cleanBubbles.length} sequence=${sequence.sequenceId}`);
  }

  await sendPresenceWithLog(sockRef, from, 'paused', chatId, senderNumber);
  return sent;
}

async function sendMediaAfterDebouncedText(sockRef, from, chatId, sequence, item) {
  ensureReplySequenceStillValid(chatId, sequence, true);
  const mediaDelayMs = boundedRandomMs(MEDIA_AFTER_TEXT_DELAY_MIN_MS, MEDIA_AFTER_TEXT_DELAY_MAX_MS, 3000, 8000);
  log('INFO', `Menunda media ${item.type}:${item.id} selama ${mediaDelayMs}ms sequence=${sequence.sequenceId}`);
  await waitReplySequenceMs(chatId, sequence, mediaDelayMs, true);
  ensureReplySequenceStillValid(chatId, sequence, true);
  await sendCatalogMedia(sockRef, from, item);
}

function debounceChatId(senderNumber, from) {
  return normalizePhoneNumber(senderNumber) || cleanNumber(from) || String(from || '');
}

function nextDebounceRunId(chatId) {
  const next = (chatRunVersions.get(chatId) || 0) + 1;
  chatRunVersions.set(chatId, next);
  return next;
}

function isDebounceRunCurrent(chatId, runId) {
  return chatRunVersions.get(chatId) === runId;
}

function nextDebounceScheduleVersion(chatId) {
  const next = (debounceScheduleVersionsByChatId.get(chatId) || 0) + 1;
  debounceScheduleVersionsByChatId.set(chatId, next);
  return next;
}

function isDebounceScheduleCurrent(chatId, scheduleVersion) {
  return debounceScheduleVersionsByChatId.get(chatId) === scheduleVersion;
}

function ensureDebounceScheduleCurrent(chatId, scheduleVersion) {
  if (!chatId || !scheduleVersion) return;
  if (!isDebounceScheduleCurrent(chatId, scheduleVersion)) {
    throw debounceAbortError('STALE_DEBOUNCE_REPLY', 'Debounce schedule is stale');
  }
}

function markInboundSeen(messageId, chatId) {
  if (!messageId) return false;
  const key = `${chatId || '-'}:${messageId}`;
  const now = Date.now();
  if (seenInboundMessageIds.has(key)) return false;
  seenInboundMessageIds.set(key, now);
  if (seenInboundMessageIds.size > 1000) {
    const cutoff = now - 60 * 60 * 1000;
    for (const [seenKey, seenAt] of seenInboundMessageIds.entries()) {
      if (seenAt < cutoff || seenInboundMessageIds.size > 1000) seenInboundMessageIds.delete(seenKey);
      if (seenInboundMessageIds.size <= 800) break;
    }
  }
  return true;
}

function debounceAbortError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function isDebounceAbortError(error) {
  return error && (error.code === 'STALE_DEBOUNCE_REPLY' || error.code === 'DUPLICATE_DEBOUNCE_REPLY');
}

function ensureDebounceRunCurrent(chatId, runId) {
  if (!chatId || !runId) return;
  if (!isDebounceRunCurrent(chatId, runId)) {
    throw debounceAbortError('STALE_DEBOUNCE_REPLY', 'Debounce run is stale');
  }
}

function normalizeReplyFingerprint(message) {
  return String(message?.text || message?.caption || '[media]').replace(/\s+/g, ' ').trim().toLowerCase();
}

function debounceReplyFingerprint(runId, messageId, message) {
  return `${runId}:${messageId || '-'}:${normalizeReplyFingerprint(message)}`;
}

function ensureDebounceReplyNotDuplicate(chatId, runId, messageId, message) {
  if (!chatId || !runId) return;
  const fingerprint = debounceReplyFingerprint(runId, messageId, message);
  const sent = sentReplyFingerprintsByChatId.get(chatId);
  if (sent && sent.has(fingerprint)) {
    throw debounceAbortError('DUPLICATE_DEBOUNCE_REPLY', 'Duplicate reply prevented');
  }
}

function markDebounceReplySent(chatId, runId, messageId, message) {
  if (!chatId || !runId) return;
  const fingerprint = debounceReplyFingerprint(runId, messageId, message);
  const sent = sentReplyFingerprintsByChatId.get(chatId) || new Set();
  sent.add(fingerprint);
  sentReplyFingerprintsByChatId.set(chatId, sent);
}

async function waitForChatProcessingSlot(chatId, runId) {
  while (processingLocksByChatId.has(chatId)) {
    ensureDebounceRunCurrent(chatId, runId);
    await sleep(500);
  }
}

function queueDebouncedInboundMessage(payload) {
  const { chatId, text, from, rawFrom, senderNumber, userName, msg, quotedText } = payload;
  const messageId = msg?.key?.id || crypto.randomUUID();
  if (!markInboundSeen(messageId, chatId)) {
    log('WARN', `Debounce chat ${senderNumber}: duplicate inbound skipped id=${messageId}`);
    return Promise.resolve(null);
  }

  const activeSequence = activeReplySequencesByChatId.get(chatId);
  if (activeSequence && (!activeSequence.firstSent || activeSequence.source === 'ai')) {
    cancelPendingReplySequence(chatId, 'new_customer_message');
    log('INFO', `Debounce chat ${senderNumber}: active reply sequence cancelled by new customer message`);
  }

  const existingTimer = debounceTimersByChatId.get(chatId);
  if (existingTimer) clearTimeout(existingTimer);
  const existingResolver = debounceResolversByChatId.get(chatId);
  if (existingResolver) existingResolver(null);

  const state = pendingMessagesByChatId.get(chatId) || { messages: [], context: {} };
  state.messages.push({
    id: messageId,
    text,
    receivedAt: Date.now(),
    from,
    rawFrom,
    senderNumber,
    userName,
    quotedText,
    msg
  });
  state.context = { from, rawFrom, senderNumber, userName };
  state.updatedAt = Date.now();
  pendingMessagesByChatId.set(chatId, state);

  const scheduleVersion = nextDebounceScheduleVersion(chatId);
  const idleMs = boundedRandomMs(DEBOUNCE_IDLE_MIN_MS, DEBOUNCE_IDLE_MAX_MS, 10000, 30000);
  log('INFO', `Debounce chat ${senderNumber}: queued bubble count=${state.messages.length} schedule=${scheduleVersion} idleMs=${idleMs}`);

  return new Promise(resolve => {
    debounceResolversByChatId.set(chatId, resolve);
    const timer = setTimeout(async () => {
      debounceTimersByChatId.delete(chatId);
      debounceResolversByChatId.delete(chatId);
      try {
        ensureDebounceScheduleCurrent(chatId, scheduleVersion);
        while (processingLocksByChatId.has(chatId)) {
          ensureDebounceScheduleCurrent(chatId, scheduleVersion);
          await sleep(500);
        }
        ensureDebounceScheduleCurrent(chatId, scheduleVersion);

        const latestState = pendingMessagesByChatId.get(chatId);
        const pending = latestState?.messages || [];
        if (!pending.length) {
          resolve(null);
          return;
        }

        const runId = nextDebounceRunId(chatId);
        processingLocksByChatId.set(chatId, runId);
        const batchMessages = pending.slice();
        const usedIds = batchMessages.map(item => item.id);
        latestState.messages = pending.filter(item => !usedIds.includes(item.id));
        if (latestState.messages.length) pendingMessagesByChatId.set(chatId, latestState);
        else pendingMessagesByChatId.delete(chatId);

        ensureDebounceRunCurrent(chatId, runId);

        log('INFO', `Debounce chat ${latestState.context.senderNumber}: processing ${batchMessages.length} bubble(s) as combined batch run=${runId}`);
        resolve({
          chatId,
          runId,
          scheduleVersion,
          usedIds,
          messages: batchMessages,
          from: latestState.context.from,
          rawFrom: latestState.context.rawFrom,
          senderNumber: latestState.context.senderNumber,
          userName: latestState.context.userName
        });
      } catch (error) {
        if (!isDebounceAbortError(error)) log('ERROR', `Debounce chat ${chatId} timer error: ${error.message}`);
        resolve(null);
      }
    }, idleMs);
    debounceTimersByChatId.set(chatId, timer);
  });
}

async function sendDebounceTyping(sockRef, from, chatId, runId) {
  const typingMs = boundedRandomMs(DEBOUNCE_TYPING_MIN_MS, DEBOUNCE_TYPING_MAX_MS, 20000, 30000);
  try {
    ensureDebounceRunCurrent(chatId, runId);
    await sockRef.sendPresenceUpdate('composing', from);
    log('INFO', `Debounce typing ${cleanNumber(from)} selama ${typingMs}ms run=${runId}`);
    await sleep(typingMs);
    ensureDebounceRunCurrent(chatId, runId);
    await sockRef.sendPresenceUpdate('paused', from);
  } catch (error) {
    if (isDebounceAbortError(error)) throw error;
    log('WARN', `Gagal mengirim debounce typing untuk ${from}: ${error.message}`);
  }
}

function finalizeDebouncedProcessing(batch, clearUsedMessages) {
  if (!batch) return;
  const { chatId, runId, usedIds, from, rawFrom } = batch;
  if (clearUsedMessages) {
    const state = pendingMessagesByChatId.get(chatId);
    if (state) {
      const used = new Set(usedIds || []);
      state.messages = (state.messages || []).filter(item => !used.has(item.id));
      if (state.messages.length) pendingMessagesByChatId.set(chatId, state);
      else pendingMessagesByChatId.delete(chatId);
    }
  }
  if (processingLocksByChatId.get(chatId) === runId) processingLocksByChatId.delete(chatId);
  const active = activeDebounceRunsByJid.get(from);
  if (active && active.chatId === chatId && active.runId === runId) activeDebounceRunsByJid.delete(from);
  const rawActive = activeDebounceRunsByJid.get(rawFrom);
  if (rawActive && rawActive.chatId === chatId && rawActive.runId === runId) activeDebounceRunsByJid.delete(rawFrom);
  const activeSequence = activeReplySequencesByChatId.get(chatId);
  if (activeSequence && activeSequence.runId === runId) activeReplySequencesByChatId.delete(chatId);
  activeQuotedMessagesByJid.delete(from);
  if (rawFrom && rawFrom !== from) activeQuotedMessagesByJid.delete(rawFrom);
}


function parseOrderIdentity(text) {
  const raw = (text || '').trim();

  const phone = normalizePhoneNumber(raw);
  let name = raw
    .replace(/\+?\d[\d\s().-]{8,}\d/g, '')
    .replace(/\b(nama|penerima|hp|wa|nomor|no)\b/gi, '')
    .replace(/[,:;-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/\b(saya|aku)\s+sendiri\b|\bsendiri\s*(aja)?\b/i.test(name)) name = '';
  if (!/^[a-zA-Z\s.'-]{2,40}$/.test(name)) name = '';
  if (/^(kak|saya|aku|nama|penerima)$/i.test(name)) name = '';
  return { name, phone };
}

function cleanDisplayName(name) {
  let cleaned = String(name || '')
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-zA-Z\s.'-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 40) return '';
  if (/^(kak|admin|customer|user|wa)$/i.test(cleaned)) return '';
  return cleaned.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function isAlreadyProvidedReply(text) {
  return /\b(udah|sudah|tadi|kan tadi|sudah juga|udah juga)\b/i.test(text || '');
}

function isClosingThanksReply(text) {
  const lower = String(text || '').toLowerCase().trim().replace(/[.!?]+$/g, '');
  return /\b(terima\s*kasih|makasih|thanks|thank\s*you|nuhun|suwun)\b/i.test(lower);
}

function isSelfRecipientReply(text) {
  return /\b(saya|aku)\s+sendiri\b|\bsendiri\s*(aja)?\b/i.test(text || '');
}

function parseQuantity(text) {
  const match = String(text || '').match(/\b(\d{1,3})\b/);
  if (!match) return 0;
  const qty = parseInt(match[1], 10);
  return qty >= 1 && qty <= 100 ? qty : 0;
}

function normalizeFormLabel(label) {
  return String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function cleanFlexibleOrderValue(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().replace(/^[:：\-\s]+|[,.\s]+$/g, '');
}

function titleCaseFlexibleOrder(value) {
  return cleanFlexibleOrderValue(value)
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function isFlexibleOrderNoiseLine(line) {
  return /^(terima\s+kasih|makasih|thanks|thank\s+you|siap|ok|oke|ya|iya)[.!\s]*$/i.test(cleanFlexibleOrderValue(line));
}

function inferIndonesianProvince(value) {
  const normalized = cleanFlexibleOrderValue(value).toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  const aliases = {
    'aceh': 'Aceh',
    'sumatera utara': 'Sumatera Utara',
    'sumut': 'Sumatera Utara',
    'sumatera barat': 'Sumatera Barat',
    'sumbar': 'Sumatera Barat',
    'riau': 'Riau',
    'kepulauan riau': 'Kepulauan Riau',
    'kepri': 'Kepulauan Riau',
    'jambi': 'Jambi',
    'bengkulu': 'Bengkulu',
    'sumatera selatan': 'Sumatera Selatan',
    'sumsel': 'Sumatera Selatan',
    'bangka belitung': 'Kepulauan Bangka Belitung',
    'lampung': 'Lampung',
    'banten': 'Banten',
    'dki jakarta': 'DKI Jakarta',
    'jakarta': 'DKI Jakarta',
    'jawa barat': 'Jawa Barat',
    'jabar': 'Jawa Barat',
    'jawa tengah': 'Jawa Tengah',
    'jateng': 'Jawa Tengah',
    'di yogyakarta': 'DI Yogyakarta',
    'yogyakarta': 'DI Yogyakarta',
    'jogja': 'DI Yogyakarta',
    'jawa timur': 'Jawa Timur',
    'jatim': 'Jawa Timur',
    'bali': 'Bali',
    'nusa tenggara barat': 'Nusa Tenggara Barat',
    'ntb': 'Nusa Tenggara Barat',
    'nusa tenggara timur': 'Nusa Tenggara Timur',
    'ntt': 'Nusa Tenggara Timur',
    'kalimantan barat': 'Kalimantan Barat',
    'kalbar': 'Kalimantan Barat',
    'kalimantan tengah': 'Kalimantan Tengah',
    'kalteng': 'Kalimantan Tengah',
    'kalimantan selatan': 'Kalimantan Selatan',
    'kalsel': 'Kalimantan Selatan',
    'kalimantan timur': 'Kalimantan Timur',
    'kaltim': 'Kalimantan Timur',
    'kalimantan utara': 'Kalimantan Utara',
    'kaltara': 'Kalimantan Utara',
    'sulawesi utara': 'Sulawesi Utara',
    'sulut': 'Sulawesi Utara',
    'gorontalo': 'Gorontalo',
    'sulawesi tengah': 'Sulawesi Tengah',
    'sulteng': 'Sulawesi Tengah',
    'sulawesi barat': 'Sulawesi Barat',
    'sulbar': 'Sulawesi Barat',
    'sulawesi selatan': 'Sulawesi Selatan',
    'sulsel': 'Sulawesi Selatan',
    'sulawesi tenggara': 'Sulawesi Tenggara',
    'sultra': 'Sulawesi Tenggara',
    'maluku': 'Maluku',
    'maluku utara': 'Maluku Utara',
    'papua': 'Papua',
    'papua barat': 'Papua Barat',
    'papua tengah': 'Papua Tengah',
    'papua pegunungan': 'Papua Pegunungan',
    'papua selatan': 'Papua Selatan',
    'papua barat daya': 'Papua Barat Daya',
  };
  return aliases[normalized] || '';
}

function extractFlexibleOrderLocation(text, fields) {
  const full = String(text || '').replace(/\r/g, ' ');
  const capture = pattern => {
    const match = full.match(pattern);
    return match && match[1] ? titleCaseFlexibleOrder(match[1]) : '';
  };
  const found = { ...fields };
  if (!found.village) found.village = capture(/\b(?:kel(?:urahan)?|desa)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?|order|cod|tf|trf|transfer)\b|[,;\n]|$)/i);
  if (!found.district) found.district = capture(/\b(?:kec(?:amatan)?)\.?\s+(.+?)(?=\s+\b(?:kel(?:urahan)?|desa|kab(?:upaten)?|kota|prov(?:insi)?|order|cod|tf|trf|transfer)\b|[,;\n]|$)/i);
  if (!found.city) found.city = capture(/\b(?:kab(?:upaten)?|kota)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kel(?:urahan)?|desa|prov(?:insi)?|order|cod|tf|trf|transfer)\b|[,;\n]|$)/i);
  if (!found.province) found.province = capture(/\b(?:prov(?:insi)?)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kel(?:urahan)?|desa|kab(?:upaten)?|kota|order|cod|tf|trf|transfer)\b|[,;\n]|$)/i);
  if (!found.province) {
    const tail = full.split(/[,;\n]/).map(part => part.trim()).filter(Boolean).pop() || '';
    found.province = inferIndonesianProvince(tail);
  }

  if (!found.city && found.district) {
    const parts = found.district.split(/\s+/).filter(Boolean);
    const tail = parts[parts.length - 1] || '';
    if (parts.length >= 2 && /^(timur|barat|utara|selatan|tengah)$/i.test(tail)) {
      found.city = parts.slice(0, -1).join(' ');
    }
  }
  return found;
}

function parseFlexibleOrderForm(text, seedFields = {}) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(line => line && !isFlexibleOrderNoiseLine(line));
  if (!lines.length) return null;

  const fields = extractFlexibleOrderLocation(raw, { ...seedFields });
  const phoneMatch = raw.match(/\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b/);
  if (!fields.phone && phoneMatch) fields.phone = phoneMatch[0];

  if (!fields.payment) {
    if (/\b(cod|bayar\s+di\s+tempat)\b/i.test(raw)) fields.payment = 'COD';
    else if (/\b(tf|trf|transfer)\b/i.test(raw)) fields.payment = 'TRF';
  }

  const packageMatch = raw.match(/\b(?:order|pesan|pesen|ambil|paket)?\s*(1|2|satu|dua)\s*(?:box|bok|paket)\b/i);
  if (packageMatch && !fields.package) fields.package = `${/^(2|dua)$/i.test(packageMatch[1]) ? '2' : '1'} box`;

  let nameLineIndex = -1;
  const addressLines = [];
  lines.forEach((line, index) => {
    const compact = cleanFlexibleOrderValue(line);
    const lower = compact.toLowerCase();
    if (!compact) return;
    if (/\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b/.test(compact)) return;
    if (/^(cod|tf|trf|transfer|bayar\s+di\s+tempat)$/i.test(compact)) return;
    if (/\b(order|pesan|pesen|ambil|paket)\b\s*(1|2|satu|dua)?\s*(box|bok|paket)?/i.test(compact) || /\b(1|2|satu|dua)\s*(box|bok|paket)\b/i.test(compact)) return;

    const likelyAddress = /\b(jl|jln|jalan|rt|rw|no\.?|nomor|gang|gg|blok|kel|kelurahan|desa|kec|kecamatan|kab|kabupaten|kota|prov|provinsi)\b/i.test(lower);
    const likelyName = /^[a-zA-ZÀ-ÿ\s.'-]{2,60}$/.test(compact) && compact.split(/\s+/).length <= 4 && !likelyAddress;
    if (!fields.name && nameLineIndex < 0 && likelyName && index <= 1) {
      fields.name = cleanDisplayName(compact) || compact;
      nameLineIndex = index;
      return;
    }
    addressLines.push(compact);
  });

  if (!fields.street && addressLines.length) {
    const addressHasDetail = addressLines.length >= 2 || addressLines.some(line => /\b(jl|jln|jalan|rt|rw|no\.?|nomor|gang|gg|blok|kel|kelurahan|desa|kec|kecamatan|kab|kabupaten|kota|prov|provinsi)\b/i.test(line));
    if (addressHasDetail) {
      fields.street = addressLines.join('\n');
    } else if (!fields.city) {
      fields.city = titleCaseFlexibleOrder(addressLines[0]);
    }
  }

  if (!fields.name && seedFields.name) fields.name = seedFields.name;
  fields.name = fields.name ? cleanDisplayName(fields.name) || fields.name : '';

  const hasIdentitySignal = Boolean(fields.name || fields.phone || seedFields.name || seedFields.phone);
  const hasAddressSignal = /\b(jl|jln|jalan|rt|rw|no\.?|nomor|gang|gg|blok|kel|kelurahan|desa|kec|kecamatan|kab|kabupaten|kota|prov|provinsi)\b/i.test(raw)
    || Boolean(fields.street || fields.district || fields.city || fields.province);
  const hasPaymentSignal = Boolean(fields.payment);
  const hasPackageSignal = Boolean(fields.package);
  const hasSeedIdentity = Boolean(seedFields.name || seedFields.phone);
  const hasSeedOrderSession = Boolean(Object.keys(seedFields || {}).length);
  const signalCount = [
    fields.name,
    fields.phone,
    fields.street || fields.district || fields.city || fields.province,
    fields.package,
    fields.payment,
  ].filter(Boolean).length;
  const looksLikeOnlyOrderIntent = hasPackageSignal && !hasIdentitySignal && !hasAddressSignal && !hasPaymentSignal && lines.length <= 2;
  if (looksLikeOnlyOrderIntent && !hasSeedOrderSession) return null;
  if (signalCount < 2) return null;
  if (!hasSeedOrderSession && !hasIdentitySignal && !hasAddressSignal && !hasPaymentSignal) return null;
  if (!hasSeedOrderSession && hasPackageSignal && !hasIdentitySignal && !hasAddressSignal && !hasPaymentSignal) return null;
  if (!hasPackageSignal && !hasPaymentSignal && !(fields.name && hasAddressSignal && (lines.length >= 2 || hasSeedIdentity))) return null;
  return fields;
}

function hasConsultationOnlySignal(text) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!lower) return false;
  const consultSignal = /\b(konsultasi|konsul|consult|consul|keluhan|sakit|pegal|linu|ngilu|nyeri|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|begah|perut\s+begah|mual|vitalitas|ereksi|loyo|cepat\s+keluar)\b/i.test(lower);
  if (!consultSignal) return false;
  const orderSignal = /\b(order|pesan|pesen|beli|ambil|checkout|co|paket|produk|box|bok|cod|tf|trf|transfer|pembayaran|alamat|jalan|jl|jln|rt|rw|kecamatan|kabupaten|kota|provinsi|no\.?\s*hp|nomor\s*hp)\b|\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b/i.test(lower);
  return !orderSignal;
}

function isDirectConsultationStartRequest(text) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return /^(?:(?:saya|aku)\s+)?(?:(?:mau|ingin|boleh)\s+)?(?:konsultasi|konsul|consult|consul)(?:\s+(?:kak|dulu|dong))?[.!?]*$/i.test(lower);
}

function directConsultationStartReply() {
  return 'Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? Nanti saya arahin dari kondisinya dulu.';
}

function generalQuestionStartReply() {
  return 'Boleh Kak, mau tanya soal apa dulu? Bisa tentang produk Sukumba, manfaat, aturan minum, harga, order, atau konsultasi keluhan.';
}

function isGreetingOnlyStart(text) {
  return false;
}

function hasProductInfoQuestionSignal(text) {
  return /\b(manfaat(nya)?|khasiat(nya)?|fungsi(nya)?|kegunaan(nya)?|buat\s+apa|komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari|halal|haram|mui|bpom|legal|izin|terdaftar|cara\s+(minum|konsumsi|pakai|seduh)|aturan\s+minum|dosis|harga|harganya|berapa\s+harg|promo|paket|diskon|testimoni|testimonial|review|ulasan|bukti|hasil|usia|umur|boleh\s+dikonsumsi|diperbolehkan)\b/i.test(String(text || ''));
}

function hasOrderDataSignal(text) {
  return /\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b|\b(order|pesan|pesen|beli|ambil|checkout|co)\b|\b(cod|tf|trf|transfer|pembayaran)\b|\b(alamat|jalan|jl|jln|rt|rw|kelurahan|desa|kecamatan|kabupaten|kota|provinsi|no\.?\s*hp|nomor\s*hp)\b/i.test(String(text || ''));
}

function isGeneralQuestionStart(text) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/g, '');
  if (!lower) return false;
  if (hasOrderDataSignal(lower) || hasProductInfoQuestionSignal(lower) || hasConsultationOnlySignal(lower)) return false;

  if (/\b(mau|boleh|izin|ijin|ingin|pengen)\s+(?:aku\s+|saya\s+)?(nanya|tanya|bertanya|tanyakan)\b/i.test(lower)) return true;
  if (/^(nanya|tanya|bertanya|tanyakan)\b/i.test(lower)) return true;

  return /^(?:(?:assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|pagi|siang|sore|malam|selamat\s+(?:pagi|siang|sore|malam)|semangat\s+pagi|permisi)\s*)?(?:kak|min|admin|cs|ya|yak)?\s*(?:mau|boleh|izin|ijin|ingin|pengen)?\s*(?:nanya(?:\s*nanya|-nanya|2|²)?|tanya(?:\s*tanya|-tanya|2|²)?|bertanya)(?:\s+(?:dulu|dong|kak|min|admin|cs|ya|yak|dlu|nih))*$/.test(lower)
    || /^(?:mau|boleh|izin|ijin|ingin|pengen)?\s*(?:nanya(?:\s*nanya|-nanya|2|²)?|tanya(?:\s*tanya|-tanya|2|²)?|bertanya)(?:\s+(?:dulu|dong|kak|min|admin|cs|ya|yak|dlu|nih))*$/.test(lower)
    || /^(?:ada\s+yang\s+)?(?:mau|boleh|izin|ijin|ingin|pengen)\s+(?:saya\s+|aku\s+)?(?:tanyakan|tanya(?:\s*tanya|-tanya|2|²)?|nanya(?:\s*nanya|-nanya|2|²)?)(?:\s+(?:dulu|dong|kak|min|admin|cs|ya|yak|dlu|nih))*$/.test(lower);
}

function isPackageOrderShortcut(text) {
  return false;
}

function shouldSkipOrderFormParsing(text, seedFields = {}) {
  if (isPackageOrderShortcut(text)) return true;
  if (isGeneralQuestionStart(text)) return true;
  const productInfoOnly = hasProductInfoQuestionSignal(text) && !hasOrderDataSignal(text);
  if (productInfoOnly) return true;
  if (!hasConsultationOnlySignal(text)) return false;
  const seed = seedFields && typeof seedFields === 'object' ? seedFields : {};
  const hasStrongSeedOrder = Boolean(seed.phone || seed.street || seed.district || seed.city || seed.province || seed.payment || seed.package);
  return !hasStrongSeedOrder;
}

function parseStructuredOrderForm(text, seedFields = {}) {
  return null; // Disabled in favor of AI-Service Groq LLM parsing
}


function buildOrderPrefill(session) {
  return (session && session.data && session.data.order_prefill) || {};
}

async function inferOrderPackage(fields, prefill) {
  const raw = `${prefill.product || ''} ${prefill.quantity || ''} ${fields.package || ''} ${fields.notes || ''}`.toLowerCase();
  const quantity = /\b(2|dua)\s*box\b|\bquantity.?2\b/.test(raw) || prefill.quantity === '2' ? '2' : '1';
  const item = await getDashboardPackagePrice(quantity);
  return { quantity, price: item.price, name: item.name };
}

async function buildOrderProductAndTotal(fields, prefill, pay) {
  const selected = await inferOrderPackage(fields, prefill);
  const product = prefill.product || `${selected.name || `SUKUMBA ${selected.quantity} box`} - ${selected.price}`;
  const total = prefill.total || '';
  return { product, quantity: selected.quantity, total };
}

async function orderSubtotalFromQuantity(quantity) {
  const item = await getDashboardPackagePrice(quantity);
  const digits = String(item.price || '').replace(/\D/g, '');
  return digits ? parseInt(digits, 10) : (String(quantity || '') === '2' ? 159000 : 99000);
}

async function calculateConfirmedOrderTotal(data) {
  const pay = paymentMode(data.payment || data.notes);
  const payload = {
    district: data.district || '',
    city: data.city || '',
    province: data.province || '',
    courier: 'JNE',
    service: 'REG',
    weight: 500,
    subtotal: await orderSubtotalFromQuantity(data.quantity),
    payment_method: pay === 'COD' ? 'cod' : 'transfer',
  };
  if (!payload.district || !payload.city || !payload.province) return null;
  const res = await axios.post(`${ADMIN_URL}/api/calculate-shipping`, payload, axiosConfig);
  return res.data || null;
}

function shippingCourierLabelFromData(data = {}) {
  const courier = String(data.shipping_courier || data.courier || 'JNE').trim().toUpperCase();
  const service = String(data.shipping_service || data.service || 'REG').trim().toUpperCase();
  return [courier, service].filter(Boolean).join(' ');
}

function applyShippingAuditToOrderData(data, quote) {
  if (!quote || !quote.success) return;
  const warehouse = quote.warehouse || {};
  const rate = quote.rate || {};
  data.shipping_courier = String(rate.courier || quote.courier || data.shipping_courier || data.courier || 'JNE').trim().toUpperCase();
  data.shipping_service = String(rate.service || quote.service || data.shipping_service || data.service || 'REG').trim().toUpperCase();
  data.shipping_expedition = shippingCourierLabelFromData(data);
  data.order_subtotal = quote.subtotal_label || '';
  data.shipping_base = quote.base_shipping_cost_label || '';
  data.shipping_markup = '';
  data.shipping_cost = quote.shipping_cost_label || '';
  data.cod_fee = quote.cod_fee_label || '';
  data.warehouse_name = warehouse.name || '';
  data.shipping_audit = {
    payment_method: quote.payment_method || '',
    free_shipping: !!quote.free_shipping,
    subtotal: quote.subtotal || 0,
    subtotal_label: quote.subtotal_label || '',
    base_shipping_cost: quote.base_shipping_cost || 0,
    base_shipping_cost_label: quote.base_shipping_cost_label || '',
    shipping_markup: 0,
    shipping_markup_label: '',
    shipping_cost: quote.shipping_cost || 0,
    shipping_cost_label: quote.shipping_cost_label || '',
    shipping_cost_before_discount: quote.shipping_cost_before_discount || 0,
    shipping_cost_before_discount_label: quote.shipping_cost_before_discount_label || '',
    cod_fee: quote.cod_fee || 0,
    cod_fee_label: quote.cod_fee_label || '',
    cod_fee_basis: quote.cod_fee_basis || 0,
    cod_fee_basis_label: quote.cod_fee_basis_label || '',
    total: quote.total || 0,
    total_label: quote.total_label || '',
    source: quote.source || '',
    courier: data.shipping_courier || '',
    service: data.shipping_service || '',
    expedition: data.shipping_expedition || '',
    warehouse,
  };
}

function normalizeAddressPart(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\b(kecamatan|kec|kabupaten|kab|kota|provinsi|prov|desa|kelurahan|kel)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function captureAddressPart(text, pattern) {
  const match = String(text || '').match(pattern);
  return match && match[1] ? titleCaseFlexibleOrder(match[1]) : '';
}

function normalizeStructuredOrderFields(fields = {}) {
  const normalized = { ...(fields || {}) };
  const streetText = String(normalized.street || '');
  const district = captureAddressPart(streetText, /\b(?:kec(?:amatan)?)\.?\s+(.+?)(?=\s+\b(?:kel(?:urahan)?|desa|kab(?:upaten)?|kota|prov(?:insi)?)\b|[,;\n]|$)/i);
  const city = captureAddressPart(streetText, /\b(?:kab(?:upaten)?|kota)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kel(?:urahan)?|desa|prov(?:insi)?)\b|[,;\n]|$)/i);
  const village = captureAddressPart(streetText, /\b(?:kel(?:urahan)?|desa)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?)\b|[,;\n]|$)/i);
  const province = captureAddressPart(streetText, /\b(?:prov(?:insi)?)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kel(?:urahan)?|desa|kab(?:upaten)?|kota)\b|[,;\n]|$)/i)
    || inferIndonesianProvince(streetText.split(/[,;\n]/).map(part => part.trim()).filter(Boolean).pop() || '');
  if (village) normalized.village = village;
  if (district) normalized.district = district;
  if (city) normalized.city = city;
  if (province) normalized.province = province;
  return normalized;
}

function cleanOrderStreetForAddress(fields = {}) {
  const rawStreet = String(fields.street || '').trim();
  if (!rawStreet) return '';
  const nameNorm = normalizeAddressPart(fields.name);
  const phoneNorm = normalizePhoneNumber(fields.phone || '');
  const knownValues = [fields.village, fields.district, fields.city, fields.province]
    .map(normalizeAddressPart)
    .filter(Boolean);
  const segments = rawStreet
    .split(/\r?\n|,\s*/)
    .map(part => part.trim())
    .filter(Boolean);
  const kept = [];
  for (const segment of segments) {
    const segmentNorm = normalizeAddressPart(segment);
    const segmentPhone = normalizePhoneNumber(segment);
    if (!segmentNorm) continue;
    if (nameNorm && segmentNorm === nameNorm) continue;
    if (phoneNorm && segmentPhone === phoneNorm) continue;
    if (/^(cod|tf|trf|transfer|bayar\s+di\s+tempat)$/i.test(segment)) continue;
    if (/\b(?:order|pesan|pesen|ambil|paket)\b\s*(?:1|2|satu|dua)?\s*(?:box|bok|paket)?/i.test(segment)) continue;
    if (/^\s*(?:kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?|desa|kel(?:urahan)?)\b/i.test(segment)) continue;
    if (knownValues.includes(segmentNorm)) continue;
    if (!kept.some(item => normalizeAddressPart(item) === segmentNorm)) kept.push(segment);
  }
  return kept.join('\n');
}

function compactRtRwPart(label, value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const numeric = raw.match(/\d+/);
  const clean = numeric ? String(parseInt(numeric[0], 10)) : raw.replace(/^0+/, '') || raw;
  return `${label}.${clean}`;
}

function buildOrderAddress(fields) {
  fields = normalizeStructuredOrderFields(fields || {});
  const parts = [];
  const cleanStreet = cleanOrderStreetForAddress(fields);
  if (cleanStreet) parts.push(cleanStreet);
  if (fields.landmark && fields.landmark !== '-') parts.push(`Patokan: ${fields.landmark}`);

  const rtRw = [compactRtRwPart('RT', fields.rt), compactRtRwPart('RW', fields.rw)].filter(Boolean).join('/');
  const areaHead = [rtRw, fields.village].filter(Boolean).join(' ');
  const areaTail = [fields.city, fields.province].filter(Boolean).join(', ');
  const areaLine = [areaHead, areaTail].filter(Boolean).join(areaHead && areaTail ? ', ' : '');
  if (areaLine) parts.push(areaLine);
  return parts.filter(Boolean).join('\n');
}

function displayOrderPayment(value) {
  const mode = paymentMode(value) || String(value || '').toUpperCase();
  if (mode === 'TRF') return 'Transfer Bank';
  if (mode === 'COD') return 'COD';
  return String(value || '-').trim() || '-';
}

function displayOrderMoney(value) {
  return String(value || '-').replace(/\bRp\s+/gi, 'Rp');
}

function cleanProductName(product) {
  return String(product || '-').replace(/\s*-\s*Rp\s*[\d.]+.*$/i, '').trim() || '-';
}

function formatCleanOrderConfirmation({ name, age, phone, address, product, quantity, price, payment, expedition, shippingCost, total, complaint }) {
  const ageText = age ? (/\btahun\b/i.test(String(age)) ? String(age).trim() : `${String(age).trim()} Tahun`) : '';
  const quantityText = quantity ? (/\bbox\b/i.test(String(quantity)) ? String(quantity).trim() : `${String(quantity).trim()} Box`) : '-';
  const identityLines = [
    `👤 **Nama** : ${name || '-'}`,
    ageText ? `🎂 **Usia** : ${ageText}` : '',
    `📱 **No. HP** : ${phone || '-'}`,
  ].filter(Boolean);
  const productLines = [
    `• ${cleanProductName(product)}`,
    `• Jumlah: ${quantityText}`,
    price ? `• Harga: ${displayOrderMoney(price)}` : '',
  ].filter(Boolean);
  const complaintBlock = complaint ? `\n🩺 **Keluhan**\n${complaint}\n` : '';
  const totalText = total ? displayOrderMoney(total) : 'Dihitung setelah alamat dikonfirmasi';
  const expeditionText = expedition || 'JNE REG';
  const shippingCostText = shippingCost ? displayOrderMoney(shippingCost) : 'Dihitung sesuai alamat tujuan';
  return `Terima kasih Kak, berikut kami rangkum data pesanan Kakak.\n\n━━━━━━━━━━━━━━━━━━\n📝 **KONFIRMASI PESANAN**\n━━━━━━━━━━━━━━━━━━\n\n${identityLines.join('\n')}\n\n📍 **Alamat**\n${address || '-'}\n\n📦 **Produk**\n${productLines.join('\n')}\n\n💳 **Pembayaran**\n${displayOrderPayment(payment)}\n\n🚚 **Ekspedisi**\n${expeditionText}\n\n📦 **Ongkir**\n${shippingCostText}\n\n💰 **Total**\n**${totalText}**\n${complaintBlock}\n━━━━━━━━━━━━━━━━━━\n\nMohon dicek kembali ya, Kak.\n\n✅ Jika sudah benar, balas **Konfirmasi** atau **Setuju** agar pesanan segera kami proses.\n\n✏️ Jika ada yang perlu diperbaiki, silakan kirim data yang benar.\n\n❌ Jika ingin membatalkan pesanan, balas **Batal**.`;
}

function mergeStructuredOrderFields(baseFields = {}, nextFields = {}) {
  const merged = { ...(baseFields || {}) };
  Object.entries(nextFields || {}).forEach(([key, value]) => {
    const cleanValue = typeof value === 'string' ? value.trim() : value;
    if (cleanValue !== undefined && cleanValue !== null && String(cleanValue).trim() !== '') merged[key] = cleanValue;
  });
  merged.name = merged.name ? cleanDisplayName(merged.name) || merged.name : '';
  return merged;
}

function structuredOrderPartialFields(from) {
  const session = orderSessions[from];
  if (session && session.step === 'form_partial' && session.data && session.data.fields) return session.data.fields;
  return {};
}

function missingStructuredOrderReply(missing) {
  return `Data formnya sudah CS Syifa terima, Kak. Tapi masih ada yang perlu dilengkapi: ${missing.join(', ')}.

Boleh kirim bagian yang kurang saja ya Kak?`;
}

function storeStructuredOrderPartial(from, fields, missing) {
  const previous = orderSessions[from] || {};
  setOrderSession(from, {
    step: 'form_partial',
    data: {
      ...(previous.data || {}),
      fields: mergeStructuredOrderFields(previous.data?.fields || {}, fields || {}),
      missing_fields: missing || [],
    },
    lastActivity: Date.now(),
    startedAt: previous.startedAt || Date.now(),
  });
}

function validateStructuredOrder(fields, prefill = {}) {
  const missing = [];
  const hasProduct = Boolean(fields.package || fields.product || prefill.product || prefill.quantity);
  if (!fields.name || fields.name.length < 2) missing.push('Nama');
  if (!normalizePhoneNumber(fields.phone || '')) missing.push('No. Hp');
  if (!fields.street || fields.street.length < 5) missing.push('Alamat Jalan');
  if (!fields.district) missing.push('Kecamatan');
  if (!fields.city) missing.push('Kab/Kota');
  if (!fields.province) missing.push('Provinsi');
  if (!paymentMode(fields.payment || prefill.payment)) missing.push('Pembayaran COD/TRF');
  if (!hasProduct) missing.push('Produk/Paket');
  return missing;
}

function paymentMode(value) {
  const lower = String(value || '').toLowerCase();
  if (/\b(cod|bayar ditempat|bayar di tempat)\b/i.test(lower)) return 'COD';
  if (/\b(tf|trf|transfer)\b/i.test(lower)) return 'TRF';
  return '';
}

const ORDER_REVISION_FIELD_LABELS = {
  user_name: 'Nama penerima',
  phone: 'HP',
  address: 'Alamat',
  product: 'Produk',
  quantity: 'Jumlah',
  payment_method: 'Pembayaran',
  notes: 'Catatan',
  total: 'Total'
};

function compactRevisionText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function normalizeRevisionCompare(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/rp\s*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function orderPaymentDisplay(value) {
  const mode = paymentMode(value) || String(value || '').toUpperCase();
  if (mode === 'TRF') return 'Transfer';
  if (mode === 'COD') return 'COD';
  if (String(value || '').toLowerCase() === 'transfer') return 'Transfer';
  if (String(value || '').toLowerCase() === 'cod') return 'COD';
  return value || '-';
}

function orderPaymentPatchValue(value) {
  const mode = paymentMode(value);
  if (mode === 'TRF') return 'transfer';
  if (mode === 'COD') return 'cod';
  return '';
}

function activeOrderPayment(order) {
  return orderPaymentDisplay(order.payment_method || order.payment || order.notes || '');
}

function isOrderRevisionRequest(text) {
  const lower = compactRevisionText(text).toLowerCase();
  if (!lower) return false;
  if (/\b(tidak\s+ada\s+revisi|ga\s+ada\s+revisi|gak\s+ada\s+revisi|nggak\s+ada\s+revisi|tidak\s+ada\s+yang\s+(di)?ubah|data(?:nya)?\s+(sudah\s+)?(benar|sesuai)|sudah\s+sesuai)\b/i.test(lower)) return true;
  return /\b(revisi|ubah|ganti|ralat|koreksi|salah|diganti|diubah|gantinya)\b/i.test(lower)
    && /\b(alamat|hp|nomor|no\.?\s*hp|wa|telepon|telp|nama|penerima|produk|box|paket|jumlah|qty|pembayaran|cod|transfer|tf|trf|catatan)\b/i.test(lower);
}

function isNoRevisionMessage(text) {
  const lower = compactRevisionText(text).toLowerCase().replace(/[.!?]+$/g, '');
  return /^(tidak\s+ada\s+revisi|ga\s+ada\s+revisi|gak\s+ada\s+revisi|nggak\s+ada\s+revisi|tidak\s+ada\s+yang\s+(di)?ubah|data(?:nya)?\s+(sudah\s+)?(benar|sesuai)|sudah\s+benar|sudah\s+sesuai)$/i.test(lower);
}

function isRevisionApproval(text) {
  const lower = compactRevisionText(text).toLowerCase().replace(/[.!?]+$/g, '');
  return /^(setuju\s+revisi|setuju|ya\s+setuju|iya\s+setuju|benar|bener|betul|lanjut|oke|ok|siap|aman|sesuai|sudah\s+sesuai)$/i.test(lower);
}

function isRevisionCancel(text) {
  const lower = compactRevisionText(text).toLowerCase().replace(/[.!?]+$/g, '');
  return /^(batal\s+revisi|batal|cancel|tidak|tdk|nggak|ngga|gak|ga|jangan)$/i.test(lower);
}

function cleanRevisionValue(value) {
  return compactRevisionText(value)
    .replace(/^(ke|jadi|menjadi|diganti\s+ke|ganti\s+ke|ubah\s+ke|:|-)+\s*/i, '')
    .replace(/["“”]+/g, '')
    .trim();
}

function stopAtOtherRevisionField(value, currentField) {
  let result = String(value || '').trim();
  const markers = [
    ['address', /\b(?:alamat|alamatnya|alamat\s+kirim)\b/i],
    ['phone', /\b(?:hp|no\.?\s*hp|nomor|wa|telepon|telp)\b/i],
    ['user_name', /\b(?:nama|penerima|atas\s+nama)\b/i],
    ['product', /\b(?:produk|paket|box|jumlah|qty)\b/i],
    ['payment_method', /\b(?:pembayaran|cod|transfer|tf|trf)\b/i],
    ['notes', /\b(?:catatan|note|pesan)\b/i],
  ];
  for (const [field, pattern] of markers) {
    if (field === currentField) continue;
    const match = result.search(pattern);
    if (match > 8) result = result.slice(0, match).trim();
  }
  return result.replace(/[,.\s]+$/g, '').trim();
}

function extractRevisionMatch(text, patterns, field) {
  for (const pattern of patterns) {
    const match = String(text || '').match(pattern);
    if (match && match[1]) {
      return stopAtOtherRevisionField(cleanRevisionValue(match[1]), field);
    }
  }
  return '';
}

async function inferProductRevision(text, order) {
  const lower = compactRevisionText(text).toLowerCase();
  const hasProductSignal = /\b(produk|paket|box|jumlah|qty|sukumba)\b/i.test(lower);
  if (!hasProductSignal) return {};
  let quantity = '';
  if (/\b(2|dua)\s*(box|bok|paket)?\b/i.test(lower)) quantity = '2';
  else if (/\b(1|satu)\s*(box|bok|paket)?\b/i.test(lower)) quantity = '1';
  else {
    const qty = parseQuantity(lower);
    if (qty) quantity = String(qty);
  }
  if (!quantity) return {};
  const payment = activeOrderPayment(order).toUpperCase().includes('COD') ? 'COD' : orderPaymentDisplay(order.payment_method || '');
  const item = await getDashboardPackagePrice(quantity);
  const total = order.total || item.price;
  return {
    quantity,
    product: `${item.name || `SUKUMBA ${quantity} box`} - ${item.price}`,
    total: payment ? total : (order.total || total)
  };
}

async function buildRevisionPatch(text, order) {
  const patch = {};
  const raw = compactRevisionText(text);
  const address = extractRevisionMatch(raw, [
    /(?:alamat(?:nya)?|alamat\s+kirim|pengiriman|kirim(?:nya)?)\s*(?:mau\s*)?(?:di)?(?:ganti|ubah|revisi|ralat)?\s*(?:ke|jadi|menjadi|:|-)\s+(.+)/i,
    /(?:ganti|ubah|revisi|ralat)\s+(?:alamat(?:nya)?|alamat\s+kirim)\s*(?:ke|jadi|menjadi|:|-)?\s+(.+)/i,
  ], 'address');
  if (address && address.length >= 8) patch.address = address;

  const phoneRaw = extractRevisionMatch(raw, [
    /(?:hp|no\.?\s*hp|nomor\s*hp|nomor|wa|telepon|telp)(?:nya)?\s*(?:mau\s*)?(?:di)?(?:ganti|ubah|revisi|ralat)?\s*(?:ke|jadi|menjadi|:|-)?\s*(\+?\d[\d\s().-]{8,}\d)/i,
    /(?:ganti|ubah|revisi|ralat)\s+(?:hp|no\.?\s*hp|nomor|wa|telepon|telp)(?:nya)?\s*(?:ke|jadi|menjadi|:|-)?\s*(\+?\d[\d\s().-]{8,}\d)/i,
  ], 'phone');
  const phone = normalizePhoneNumber(phoneRaw);
  if (phone) patch.phone = phone;

  const name = extractRevisionMatch(raw, [
    /(?:nama(?:nya)?|nama\s+penerima|penerima|atas\s+nama)\s*(?:mau\s*)?(?:di)?(?:ganti|ubah|revisi|ralat)?\s*(?:ke|jadi|menjadi|:|-)\s+([a-zA-Z\s.'-]{2,60})/i,
    /(?:ganti|ubah|revisi|ralat)\s+(?:nama(?:nya)?|nama\s+penerima|penerima)\s*(?:ke|jadi|menjadi|:|-)?\s+([a-zA-Z\s.'-]{2,60})/i,
  ], 'user_name');
  if (name && /^[a-zA-Z\s.'-]{2,60}$/.test(name)) patch.user_name = cleanDisplayName(name) || name;

  const payment = orderPaymentPatchValue(raw);
  if (/\b(pembayaran|cod|transfer|tf|trf)\b/i.test(raw) && payment) patch.payment_method = payment;

  const note = extractRevisionMatch(raw, [
    /(?:catatan|note|pesan)(?:nya)?\s*(?:mau\s*)?(?:di)?(?:ganti|ubah|revisi|ralat)?\s*(?:ke|jadi|menjadi|:|-)\s+(.+)/i,
  ], 'notes');
  if (note) patch.notes = note;

  Object.assign(patch, await inferProductRevision(raw, order));
  return patch;
}

function orderFieldDisplay(field, value) {
  if (field === 'payment_method') return orderPaymentDisplay(value);
  return value || '-';
}

function orderFieldOldValue(order, field) {
  if (field === 'payment_method') return order.payment_method || activeOrderPayment(order) || 'unknown';
  return order[field] || '';
}

function buildRevisionDiff(order, patch) {
  const changes = [];
  for (const [field, nextValue] of Object.entries(patch || {})) {
    const oldValue = orderFieldOldValue(order, field);
    if (normalizeRevisionCompare(oldValue) === normalizeRevisionCompare(nextValue)) continue;
    changes.push({
      field,
      label: ORDER_REVISION_FIELD_LABELS[field] || field,
      oldValue: orderFieldDisplay(field, oldValue),
      newValue: orderFieldDisplay(field, nextValue),
      patchValue: nextValue
    });
  }
  return changes;
}

function unchangedRevisionSummary(order, changedFields) {
  const changed = new Set(changedFields || []);
  const lines = [];
  if (!changed.has('product')) lines.push(`Produk: ${order.product || '-'}`);
  if (!changed.has('quantity') && order.quantity) lines.push(`Jumlah: ${order.quantity}`);
  if (!changed.has('payment_method')) lines.push(`Pembayaran: ${activeOrderPayment(order)}`);
  if (!changed.has('total')) lines.push(`Total: ${order.total || '-'}`);
  return lines;
}

function formatRevisionDraftReply(order, changes) {
  const changedFields = changes.map(item => item.field);
  const changeLines = changes.map(item => {
    if (changes.length === 1) {
      return `${item.label} sebelumnya: ${item.oldValue || '-'}\nMenjadi: ${item.newValue || '-'}`;
    }
    return `${item.label}:\nSebelumnya: ${item.oldValue || '-'}\nMenjadi: ${item.newValue || '-'}`;
  });
  const sameLines = unchangedRevisionSummary(order, changedFields);
  return [
    'Siap Kak, CS Syifa bantu cek revisinya ya.',
    '',
    'Yang berubah:',
    changeLines.join('\n\n'),
    '',
    sameLines.length ? 'Data lain masih sama:' : '',
    sameLines.join('\n'),
    '',
    'Kalau sudah benar, balas “setuju revisi” ya Kak.'
  ].filter((line, index, arr) => line || arr[index - 1]).join('\n').trim();
}

function formatNoRevisionReply(order) {
  return `Siap Kak, CS Syifa cek ya.\n\nSepertinya belum ada perubahan data pesanan dari pesan Kakak.\n\nData pesanan masih:\nNama: ${order.user_name || '-'}\nHP: ${order.phone || '-'}\nAlamat: ${order.address || '-'}\nProduk: ${order.product || '-'}\nPembayaran: ${activeOrderPayment(order)}\nTotal: ${order.total || '-'}\n\nKalau data ini sudah benar, balas “konfirmasi” ya Kak. Kalau ada yang mau direvisi, boleh tulis bagian yang ingin diganti.`;
}

function formatRevisionAppliedReply(order, changes) {
  const lines = changes.map(item => `${item.label}: ${item.newValue || '-'}`);
  return `Siap Kak, revisi data pesanan sudah CS Syifa catat ya.\n\nYang diperbarui:\n${lines.join('\n')}\n\nPesanan Kakak akan diproses dengan data terbaru. Mohon ditunggu ya Kak.`;
}

async function startOrderRevisionDraft(from, text, sock, senderNumber) {
  if (!isOrderRevisionRequest(text)) return false;
  try {
    const res = await axios.get(`${ADMIN_URL}/api/orders/revision-target/${senderNumber}`, axiosConfig);
    const order = res.data?.order;
    if (!order) return false;
    if (!order.revision_allowed) {
      await sendTextAndRemember(sock, from, senderNumber, order.revision_block_reason || 'Maaf Kak, pesanan ini perlu dicek admin dulu sebelum direvisi.');
      return true;
    }
    if (isNoRevisionMessage(text)) {
      await sendTextAndRemember(sock, from, senderNumber, formatNoRevisionReply(order));
      return true;
    }
    const patch = await buildRevisionPatch(text, order);
    const changes = buildRevisionDiff(order, patch);
    if (!changes.length) {
      await sendTextAndRemember(sock, from, senderNumber, formatNoRevisionReply(order));
      return true;
    }
    const cleanPatch = {};
    changes.forEach(item => { cleanPatch[item.field] = item.patchValue; });
    setOrderSession(from, {
      step: 'revision_confirm',
      data: {
        order_id: order.id,
        public_order_id: order.public_order_id || order.id,
        user_number: senderNumber,
        patch: cleanPatch,
        changes,
        original_message: text,
      },
      lastActivity: Date.now(),
      startedAt: Date.now(),
    });
    await sendTextAndRemember(sock, from, senderNumber, formatRevisionDraftReply(order, changes));
    return true;
  } catch (e) {
    if (e.response && e.response.status === 404) return false;
    log('WARN', `Gagal membuat draft revisi order untuk ${senderNumber}: ${e.message}`);
    await sendTextAndRemember(sock, from, senderNumber, 'Maaf Kak, CS Syifa belum berhasil cek data pesanan untuk revisi. Boleh coba ulang sebentar lagi ya.');
    return true;
  }
}

async function applyOrderRevisionDraft(from, session, sock, senderNumber) {
  const data = session.data || {};
  const res = await axios.post(`${ADMIN_URL}/api/orders/${data.order_id}/revision`, {
    user_number: senderNumber,
    patch: data.patch || {},
    message: data.original_message || ''
  }, axiosConfig);
  const order = res.data?.order || {};
  return formatRevisionAppliedReply(order, data.changes || []);
}

async function handleStructuredOrderForm(from, text, sock, senderNumber) {
  const previousFields = structuredOrderPartialFields(from);
  const parsedFields = parseStructuredOrderForm(text, previousFields);
  if (!parsedFields) return false;
  const fields = normalizeStructuredOrderFields(mergeStructuredOrderFields(previousFields, parsedFields));
  const prefill = buildOrderPrefill(orderSessions[from]);

  const missing = validateStructuredOrder(fields, prefill);
  if (missing.length) {
    storeStructuredOrderPartial(from, fields, missing);
    await sendTextAndRemember(
      sock,
      from,
      senderNumber,
      missingStructuredOrderReply(missing)
    );
    return true;
  }

  const pay = paymentMode(fields.payment || prefill.payment);
  if (!prefill.payment) prefill.payment = pay;
  const address = buildOrderAddress(fields);
  const phone = normalizePhoneNumber(fields.phone);
  const { product, quantity, total } = await buildOrderProductAndTotal(fields, prefill, pay);
  const notes = [
    `Pembayaran: ${pay}`,
    fields.age ? `Usia: ${fields.age}` : '',
    fields.complaint ? `Keluhan: ${fields.complaint}` : '',
  ].filter(Boolean).join('\n');
  const idempotencyKey = `form-${senderNumber}-${crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)}`;
  const orderData = {
    user_name: fields.name.trim(),
    phone,
    address,
    product,
    quantity,
    notes,
    total,
    payment: pay,
    shipping_courier: 'JNE',
    shipping_service: 'REG',
    shipping_expedition: 'JNE REG',
    district: fields.district || '',
    city: fields.city || '',
    province: fields.province || '',
    source: 'WhatsApp Form',
    idempotency_key: idempotencyKey,
  };
  try {
    const quote = await calculateConfirmedOrderTotal(orderData);
    if (quote && quote.success && quote.total_label) {
      orderData.total = quote.total_label;
      applyShippingAuditToOrderData(orderData, quote);
    }
  } catch (e) {
    log('WARN', `Gagal hitung total ringkasan order untuk ${senderNumber}: ${e.message}`);
  }

  setOrderSession(from, {
    step: 'confirm',
    data: orderData,
    lastActivity: Date.now(),
    startedAt: Date.now(),
  });

  await sendTextAndRemember(
    sock,
    from,
    senderNumber,
    formatCleanOrderConfirmation({
      name: fields.name.trim(),
      age: fields.age || '',
      phone,
      address,
      product,
      quantity,
      price: (await inferOrderPackage(fields, prefill)).price,
      payment: pay,
      expedition: orderData.shipping_expedition || shippingCourierLabelFromData(orderData),
      shippingCost: orderData.shipping_cost || '',
      total: orderData.total,
      complaint: fields.complaint || '',
    })
  );

  log('INFO', `Structured order form waiting confirmation for ${senderNumber}`);
  return true;
}

function isDirectCustomerJid(jid) {
  if (!jid || jid === 'status@broadcast') return false;
  if (jid.includes('@g.us') || jid.includes('@newsletter') || jid.includes('@broadcast')) return false;
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

async function notifAdminEskalasi(from, userName, userMessage) {
  try {
    if (!sock || !isReady) return;
    await sock.sendMessage(ADMIN_WA + '@s.whatsapp.net', {
      text: `ðŸš¨ *ESKALASI Closingin AI by MJO Labs*\n\nðŸ‘¤ Customer: ${userName}\nðŸ“± Nomor: ${cleanNumber(from)}\nðŸ’¬ Pesan: "${userMessage.substring(0, 200)}"\n\nâš ï¸ Customer membutuhkan bantuan CS manusia!`
    });
    log('INFO', `Eskalasi notif sent to admin for ${cleanNumber(from)}`);
  } catch (e) { log('ERROR', `Notif eskalasi gagal: ${e.message}`); }
}

async function getHistory(userNumber) {
  try {
    const res = await axios.get(`${ADMIN_URL}/api/conversation/history/${userNumber}?limit=${MAX_HISTORY}`, axiosConfig);
    return res.data;
  } catch (e) { return []; }
}

async function saveHistory(userNumber, role, content) {
  try {
    await axios.post(`${ADMIN_URL}/api/conversation/history`, {
      user_number: userNumber, role, content,
      timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19)
    }, axiosConfig);
  } catch (e) { }
}

function unwrapMessageContent(message) {
  let content = message || {};
  for (let i = 0; i < 4; i += 1) {
    if (content.ephemeralMessage?.message) content = content.ephemeralMessage.message;
    else if (content.viewOnceMessage?.message) content = content.viewOnceMessage.message;
    else if (content.viewOnceMessageV2?.message) content = content.viewOnceMessageV2.message;
    else if (content.documentWithCaptionMessage?.message) content = content.documentWithCaptionMessage.message;
    else break;
  }
  return content;
}

function textFromMessageContent(message) {
  const content = unwrapMessageContent(message || {});
  return String(
    content.conversation
    || content.extendedTextMessage?.text
    || content.imageMessage?.caption
    || content.videoMessage?.caption
    || content.documentMessage?.caption
    || content.documentMessage?.fileName
    || ''
  ).replace(/\s+/g, ' ').trim();
}

function quotedTextFromMessage(msg) {
  const content = unwrapMessageContent(msg?.message || {});
  const contextInfo = content.extendedTextMessage?.contextInfo
    || content.imageMessage?.contextInfo
    || content.videoMessage?.contextInfo
    || content.documentMessage?.contextInfo
    || {};
  const quoted = contextInfo.quotedMessage;
  if (!quoted) return '';
  return textFromMessageContent(quoted);
}

function incomingPaymentProofMedia(message) {
  const content = unwrapMessageContent(message);
  if (content.imageMessage) {
    let mimeType = content.imageMessage.mimetype || 'image/jpeg';
    if (mimeType.toLowerCase() === 'image/jpg') mimeType = 'image/jpeg';
    return { kind: 'image', message: content.imageMessage, mimeType, caption: content.imageMessage.caption || '' };
  }
  if (content.documentMessage) {
    let mimeType = content.documentMessage.mimetype || '';
    if (mimeType.toLowerCase() === 'image/jpg') mimeType = 'image/jpeg';
    if (/^image\/(jpeg|jpg|png|webp)$/i.test(mimeType) || /^application\/pdf$/i.test(mimeType)) {
      return { kind: 'document', message: content.documentMessage, mimeType, caption: content.documentMessage.caption || content.documentMessage.fileName || '' };
    }
  }
  return null;
}

function incomingStickerMessage(message) {
  const content = unwrapMessageContent(message);
  if (!content.stickerMessage) return null;
  return {
    kind: 'sticker',
    mimeType: content.stickerMessage.mimetype || 'image/webp',
    isAnimated: Boolean(content.stickerMessage.isAnimated),
  };
}

function hasCompletedPostOrderContext(history = [], profile = {}) {
  const profileContext = `${profile.active_flow || ''} ${profile.active_stage || ''} ${profile.pending_slot || ''} ${profile.last_question_id || ''} ${profile.summary || ''}`;
  if (/post_order|completed|paid|tervalidasi|validasi|sudah\s+bayar|pembayaran/i.test(profileContext) && !/awaiting|pending|menunggu|rejected|invalid|ditolak/i.test(profileContext)) return true;

  const recent = (history || []).slice(-12).map(item => String(item?.content || '')).join(' ').toLowerCase();
  return /pembayaran\s+kakak\s+sudah\s+tervalidasi|status\s+pembayaran:\s*(valid|paid|sudah\s+bayar)|pesanan\s+(berhasil|sudah\s+kami\s+proses|segera\s+kami\s+proses)|order\s+id|nomor\s+order/i.test(recent);
}

function stickerAutoReply(history = [], profile = {}) {
  if (hasCompletedPostOrderContext(history, profile)) {
    return 'Terima kasih Kak. Pesanannya sudah CS Syifa proses ya. Kalau nanti ada pertanyaan soal pengiriman atau produk, boleh langsung chat di sini.';
  }
  return 'Maaf Kak, sticker-nya belum bisa CS Syifa baca. Boleh tuliskan pesannya dengan kalimat ya Kak?';
}

function looksLikePaymentProofContext(caption, history = [], profile = {}) {
  const lowerCaption = String(caption || '').toLowerCase();
  if (/\b(bukti\s*(transfer|tf|pembayaran)|transfer|tf|trf|rekening|pembayaran|sudah\s*(tf|transfer|bayar))\b/i.test(lowerCaption)) return true;
  if (profile && /order|payment|pembayaran|post_order/i.test(`${profile.active_flow || ''} ${profile.active_stage || ''} ${profile.pending_slot || ''} ${profile.summary || ''}`)) return true;
  const recent = (history || []).slice(-10).map(item => String(item?.content || '')).join(' ').toLowerCase();
  return /bca a\.n\.|0463343991|bukti\s*transaksi|bukti\s*transfer|setelah transfer|rekening|pembayaran|order id|pesanan berhasil|sudah transfer|segera transfer/i.test(recent);
}

function summarizeMediaDownloadError(error) {
  const status = error?.status || error?.output?.statusCode || error?.cause?.status || '';
  const code = error?.code || error?.cause?.code || '';
  const message = error?.message || String(error || 'unknown error');
  return [message, status ? `status=${status}` : '', code ? `code=${code}` : ''].filter(Boolean).join(' ');
}

async function bufferFromStream(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function bufferFromBaileysMedia(mediaMessage, mediaType, fullMessage, sockRef) {
  try {
    const stream = await downloadContentFromMessage(mediaMessage, mediaType);
    return await bufferFromStream(stream);
  } catch (firstError) {
    log('WARN', `Download media langsung gagal, coba fallback Baileys: ${summarizeMediaDownloadError(firstError)}`);
    if (!fullMessage || !sockRef) throw firstError;
  }

  try {
    return await downloadMediaMessage(
      fullMessage,
      'buffer',
      {},
      { logger: sockRef.logger || mediaDownloadLogger, reuploadRequest: (message) => sockRef.updateMediaMessage(message) }
    );
  } catch (secondError) {
    log('WARN', `Fallback downloadMediaMessage gagal, coba reupload manual: ${summarizeMediaDownloadError(secondError)}`);
    if (!sockRef.updateMediaMessage) throw secondError;
  }

  const refreshedMessage = await sockRef.updateMediaMessage(fullMessage);
  return await downloadMediaMessage(
    refreshedMessage,
    'buffer',
    {},
    { logger: sockRef.logger || mediaDownloadLogger, reuploadRequest: (message) => sockRef.updateMediaMessage(message) }
  );
}

async function handleIncomingPaymentProofMedia({ sockRef, from, msg, senderNumber, media, history, profile }) {
  if (!looksLikePaymentProofContext(media.caption, history, profile)) return false;
  const mediaType = media.kind === 'document' ? 'document' : 'image';
  const buffer = await bufferFromBaileysMedia(media.message, mediaType, msg, sockRef);
  const res = await axios.post(`${ADMIN_URL}/api/payment-proofs`, {
    user_number: senderNumber,
    caption: media.caption || 'Bukti transfer via WhatsApp',
    mime_type: media.mimeType,
    media_base64: buffer.toString('base64')
  }, axiosConfig);
  const proofId = res.data?.proof_id;
  const orderId = res.data?.order_id;
  const reply = 'Baik Kak, bukti transfer sudah CS Syifa terima dan akan diproses';
  const replyDelayMs = boundedRandomMs(PAYMENT_PROOF_REPLY_DELAY_MIN_MS, PAYMENT_PROOF_REPLY_DELAY_MAX_MS, 60000, 120000);
  await saveHistory(senderNumber, 'user', `[bukti transfer] ${media.caption || media.mimeType}`);
  log('INFO', `Payment proof saved from WA user=${senderNumber} proof=${proofId || '-'} order=${orderId || '-'} reply_delay=${replyDelayMs}ms`);
  await sendPresenceWithLog(sockRef, from, 'composing', `payment-proof:${senderNumber}`, senderNumber);
  try {
    await sleep(replyDelayMs);
    await sendTextAndRemember(sockRef, from, senderNumber, reply, { quoted: quotedMessageForMessage(from, msg), skipDelay: true });
  } finally {
    await sendPresenceWithLog(sockRef, from, 'paused', `payment-proof:${senderNumber}`, senderNumber);
  }
  return true;
}

function quotedMessageForJid(from) {
  const quoted = lastInboundMessages.get(from);
  if (!quoted || !quoted.key) return null;
  if (quoted.key.remoteJid && quoted.key.remoteJid !== from) return null;
  return {
    ...quoted,
    key: {
      ...quoted.key,
      remoteJid: from
    }
  };
}

function quotedMessageForMessage(from, msg) {
  if (!msg || !msg.key) return null;
  return {
    ...msg,
    key: {
      ...msg.key,
      remoteJid: from
    }
  };
}

async function sendMessageWithDelay(sock, from, message, options = {}) {
  if (!sock) throw new Error('WA socket belum tersedia');

  const isCustomer = isDirectCustomerJid(from);
  if (isCustomer && options.quoted === undefined && options.skipQuoted !== true && process.env.WA_QUOTE_REPLIES !== '0') {
    const quoted = activeQuotedMessagesByJid.get(from) || quotedMessageForJid(from);
    if (quoted) options.quoted = quoted;
  }
  const adminJid = ADMIN_WA + '@s.whatsapp.net';
  const debounceGuard = options.debounceGuard || activeDebounceRunsByJid.get(from) || null;
  if (debounceGuard) {
    ensureDebounceRunCurrent(debounceGuard.chatId, debounceGuard.runId);
    ensureDebounceReplyNotDuplicate(debounceGuard.chatId, debounceGuard.runId, debounceGuard.messageId, message);
    delete options.debounceGuard;
  }

  if (isCustomer && from !== adminJid && !options.skipDelay && !debounceGuard) {
    try {
      await sock.sendPresenceUpdate('composing', from);
    } catch (e) {
      log('WARN', `Gagal mengirim status typing untuk ${from}: ${e.message}`);
    }

    const minDelay = parseInt(process.env.DELAY_MIN_MS ?? '0', 10);
    const maxDelay = parseInt(process.env.DELAY_MAX_MS ?? '0', 10);
    const safeMinDelay = Number.isFinite(minDelay) ? Math.max(0, minDelay) : 0;
    const safeMaxDelay = Number.isFinite(maxDelay) ? Math.max(safeMinDelay, maxDelay) : safeMinDelay;
    const delayMs = safeMaxDelay > 0
      ? Math.floor(Math.random() * (safeMaxDelay - safeMinDelay + 1)) + safeMinDelay
      : 0;

    if (delayMs > 0) {
      log('INFO', `Menunda balasan ke ${cleanNumber(from)} selama ${delayMs}ms dengan status mengetik...`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }

    try {
      await sock.sendPresenceUpdate('paused', from);
    } catch (e) { }
  }

  const preview = String(message?.text || message?.caption || '[media]').replace(/\s+/g, ' ').substring(0, 90);
  const sendTimeout = Number.isFinite(SEND_MESSAGE_TIMEOUT_MS) ? Math.max(5000, SEND_MESSAGE_TIMEOUT_MS) : 20000;
  log('INFO', `Kirim balasan ke ${cleanNumber(from)}: ${preview}`);

  if (process.env.WA_ASSERT_SESSIONS_ON_SEND === '1' && isDirectCustomerJid(from) && typeof sock.assertSessions === 'function') {
    try {
      await sock.assertSessions([from], true);
      log('INFO', `Session WA direfresh untuk ${cleanNumber(from)}`);
    } catch (e) {
      log('WARN', `Gagal refresh session WA ${cleanNumber(from)}: ${e.message}`);
    }
  }

  try {
    const result = await Promise.race([
      sock.sendMessage(from, message, options),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`sendMessage timeout ${sendTimeout}ms`)), sendTimeout))
    ]);
    const messageId = result && result.key ? result.key.id : '-';
    log('INFO', 'Send result key=' + JSON.stringify(result?.key || {}));
    trackOutboundAck(messageId, from, preview);
    const alternateTargets = (options.alternateJids || replyJidAlternates.get(from) || [])
      .filter(jid => jid && jid !== from);
    if (isCustomer && !options.skipAlternateSend && alternateTargets.length && message?.text) {
      for (const altJid of alternateTargets.slice(0, 2)) {
        const altOptions = { skipDelay: true, skipAlternateSend: true, skipQuoted: true };
        sock.sendMessage(altJid, message, altOptions)
          .then(altResult => {
            const altId = altResult && altResult.key ? altResult.key.id : '-';
            log('INFO', 'Alternate send terkirim ke ' + cleanNumber(altJid) + ' messageId=' + altId);
            trackOutboundAck(altId, altJid, preview);
          })
          .catch(e => {
            log('ERROR', 'Alternate send gagal ke ' + cleanNumber(altJid) + ': ' + summarizeBaileysError(e));
          });
      }
    }
    if (result?.key?.id && result?.message) {
      sentMessageCache.set(result.key.id, {
        jid: from,
        content: message,
        sendOptions: { ...options, skipDelay: true },
        message: result.message,
        alternateJids: options.alternateJids || replyJidAlternates.get(from) || [],
        retried: false,
        createdAt: Date.now()
      });
      if (sentMessageCache.size > 200) {
        const oldestKey = sentMessageCache.keys().next().value;
        if (oldestKey) sentMessageCache.delete(oldestKey);
      }
    }
    if (debounceGuard) markDebounceReplySent(debounceGuard.chatId, debounceGuard.runId, debounceGuard.messageId, message);
    log('INFO', `Balasan terkirim ke ${cleanNumber(from)} messageId=${messageId}`);
    return result;
  } catch (e) {
    if (options.quoted && !options._retriedWithoutQuote) {
      log('WARN', `Quoted reply gagal ke ${cleanNumber(from)}, retry kirim biasa: ${summarizeBaileysError(e)}`);
      const retryOptions = { ...options, skipQuoted: true, _retriedWithoutQuote: true };
      delete retryOptions.quoted;
      return sendMessageWithDelay(sock, from, message, retryOptions);
    }
    log('ERROR', `Gagal kirim balasan ke ${cleanNumber(from)}: ${summarizeBaileysError(e)}`);
    throw e;
  }
}

async function sendTextAndRemember(sock, from, senderNumber, text, options = {}) {
  await sendMessageWithDelay(sock, from, { text }, options);
  await saveHistory(senderNumber, 'assistant', text);
}

async function getProfile(userNumber) {
  try {
    const res = await axios.get(`${ADMIN_URL}/api/customer-profile/${userNumber}`, axiosConfig);
    const data = res.data || {};
    return { ...(data.profile || {}), summary: data.summary || '', updated_at: data.updated_at || '' };
  } catch (e) { return {}; }
}

function looksLikeIncomingOrderData(text, seedFields = {}) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (parseStructuredOrderForm(raw, seedFields)) return true;

  const hasAddressToken = /\b(alamat|jalan|jl|jln|gang|gg|komplek|perumahan|residence|rt|rw|kelurahan|kel|desa|kecamatan|kec|kabupaten|kab|kota|provinsi|dki\s+jakarta)\b/i.test(raw);
  const hasPackageToken = /\b(?:1|2|satu|dua)\s*(?:box|bok|paket|pcs|botol)\b/i.test(raw);
  const hasRecipientLikeName = /^[a-z][a-z\s'.-]{2,}\s+(?:jalan|jl|jln|gang|gg|komplek|perumahan|residence|rt|rw|kelurahan|kel|desa|kecamatan|kec|kabupaten|kab|kota)\b/i.test(raw);

  return hasOrderDataSignal(raw) && (hasAddressToken || hasPackageToken || hasRecipientLikeName);
}

function isOrderStatusQuestion(text, seedFields = {}) {
  if (looksLikeIncomingOrderData(text, seedFields)) return false;
  if (isShippingEstimateQuestion(text) || isShippingCourierQuestion(text) || isShippingCostQuestion(text)) return false;
  const lower = String(text || '').toLowerCase();
  const hasStatusIntent = /\b(?:nomor\s+resi|no\.?\s*resi|resi|tracking|lacak|paket\s+saya|pesanan\s+saya|order\s+saya|cek\s+pesanan|status\s+pesanan|sudah\s+pesan|udah\s+pesan)\b/i.test(lower);
  const asksSentStatus = /\b(?:sudah|udah|sdh|belum|blm)\s+(?:di)?kirim\b|\b(?:di)?kirim\s+(?:belum|blm|kapan|tanggal\s+berapa)\b/i.test(lower);
  const asksPackagePosition = /\b(?:paket|barang|pesanan|order|kiriman)\b.{0,50}\b(?:sampai\s+mana|posisi|dimana|di\s+mana|sudah\s+sampai|udah\s+sampai|belum\s+sampai)\b/i.test(lower);
  return hasStatusIntent || asksSentStatus || asksPackagePosition;
}

async function getOrderStatusReply(userNumber, text, seedFields = {}) {
  if (!isOrderStatusQuestion(text, seedFields)) return '';
  try {
    const res = await axios.get(`${ADMIN_URL}/api/order-status/${encodeURIComponent(userNumber)}?q=${encodeURIComponent(text || '')}`, axiosConfig);
    return (res.data && res.data.reply) || '';
  } catch (e) {
    if (e.response && e.response.data && e.response.data.reply) return e.response.data.reply;
    log('WARN', `Gagal lookup status order ${userNumber}: ${e.message}`);
    return 'Maaf Kak, status pesanan belum bisa CS Syifa cek sebentar ini. Boleh kirim nama penerima atau nomor ordernya?';
  }
}

async function saveProfile(userNumber, profileUpdates, summary) {
  const hasUpdates = profileUpdates && Object.keys(profileUpdates).length > 0;
  const hasSummary = typeof summary === 'string' && summary.trim().length > 0;
  if (!hasUpdates && !hasSummary) return;
  try {
    const payload = {};
    if (hasUpdates) payload.profile_updates = profileUpdates;
    if (hasSummary) payload.summary = summary;
    await axios.post(`${ADMIN_URL}/api/customer-profile/${userNumber}`, payload, axiosConfig);
  } catch (e) { }
}

async function getActiveHandoff(userNumber) {
  try {
    const res = await axios.get(`${ADMIN_URL}/api/ai-system/human-handoff/status/${userNumber}`, axiosConfig);
    return res.data && res.data.paused ? res.data.ticket || { status: 'in_progress' } : null;
  } catch (e) {
    log('WARN', `Gagal cek handoff ${userNumber}: ${e.message}`);
    return null;
  }
}

async function getAiSystemContext() {
  try {
    const res = await axios.get(`${ADMIN_URL}/api/ai-system/knowledge-context`, axiosConfig);
    return String((res.data && res.data.context) || '').trim();
  } catch (e) {
    log('WARN', `Gagal ambil Sistem AI context: ${e.message}`);
    return '';
  }
}

// ------------------------------------------------------------------
// 5. INTENT DETECTION
// ------------------------------------------------------------------
const ORDER_KEYWORDS = ['mau beli', 'mau pesan', 'mau pesen', 'mau order', 'ingin beli', 'ingin pesan', 'pengen beli', 'pengen pesan', 'saya beli', 'saya pesan', 'aku pesan', 'aku beli', 'ak mau', 'pesan sekarang', 'beli sekarang', 'order sekarang', 'pesan dong', 'beli dong', 'order dong', 'pesan deh', 'beli deh', 'mo beli', 'mo pesan', 'mo pesen', 'mo order', 'gas pesan', 'gas beli', 'tertarik beli', 'mau cobain', 'cara beli', 'cara pesan', 'cara pesen', 'cara order', 'cara pemesanan', 'langsung beli', 'langsung pesan', 'langsung pesen', 'langsung order', 'langsung checkout', 'langsung co'];
const ORDER_STATUS_KEYWORDS = ['nomor resi', 'resi', 'status pesanan', 'pesanan saya', 'order saya', 'cek pesanan', 'sudah pesan', 'udah pesan', 'tracking'];
const CANCEL_KEYWORDS = ['gak jadi', 'ga jadi', 'tidak jadi', 'batalkan', 'cancel'];
const MALE_HEALTH_KEYWORDS = ['burung', 'mr p', 'alat vital', 'ereksi', 'kurang keras', 'gak keras', 'ga keras', 'tidak keras', 'loyo', 'letoy', 'stamina pria', 'stamina ranjang', 'vitalitas', 'gairah', 'libido', 'cepat keluar', 'cepet keluar', 'ejakulasi', 'tahan lama', 'hubungan suami istri', 'hubungan intim', 'ranjang'];

function hasMaleHealthContext(text) {
  const lower = text.toLowerCase();
  return MALE_HEALTH_KEYWORDS.some(kw => lower.includes(kw));
}

function isExplicitOrderRequest(text) {
  const lower = String(text || "").toLowerCase().trim();
  if (!lower) return false;
  if (ORDER_STATUS_KEYWORDS.some(kw => lower.includes(kw))) return false;
  if (/\b(?:nomor\s+resi|no\.?\s*resi|resi|tracking|lacak|cek\s+(?:pesanan|order)|status\s+(?:pesanan|order)|paket\s+saya|pesanan\s+saya|order\s+saya|sudah\s+pesan|udah\s+pesan)\b/i.test(lower)) return false;

  return /\b(?:cara\s+(?:beli|pesan|pesen|order|pemesanan)|(?:beli|pesan|pesen|order|pemesanan)\s+(?:gimana|bagaimana|gmn|gmna|caranya))\b/i.test(lower)
    || /\b(?:mau|ingin|pengen|mo|langsung|lanjut|gas)\s+(?:beli|pesan|pesen|order|checkout|co)\b/i.test(lower)
    || /\b(?:pesan|pesen|order|beli|checkout|co)\s+(?:sekarang|dong|deh|kak|ya)\b/i.test(lower)
    || /\b(?:ambil|pesan|pesen|order|beli)\s*(?:paket\s*)?(?:1|2|satu|dua)\s*(?:box|bok|paket)\b/i.test(lower)
    || /\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\s*(?:cod|tf|trf|transfer|checkout|co|pesan|pesen|order|beli)?\b/i.test(lower);
}

function isShortProductRequest(text) {
  const lower = String(text || '').toLowerCase().trim().replace(/[.!?]+$/g, '');
  return ['info', 'info deh', 'info dong', 'info kak', 'produk', 'produk kak', 'info produk', 'tanya produk', 'jelasin', 'jelaskan'].includes(lower);
}

function isProductPackagingQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(isi|netto|berat|gram|gr|berapa\s+gram|sachet|bungkus|takaran)\b|\b(1|satu)\s*box\b.*\b(berapa|isi|gram|gr|netto|berat)\b/i.test(lower);
}

function isShippingEstimateQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  const hasShippingContext = /\b(kirim|pengiriman|sampai|paket|barang|pesanan|kurir|ekspedisi)\b/i.test(lower);
  const hasEstimatePhrase = /\b(estimasi\s+berapa\s+lama|estimasi\s+(sampai|pengiriman|pengantaran)|berapa\s+lama\s*(?:pengiriman|sampai|paket(?:nya)?\s+sampai|barang(?:nya)?\s+sampai)?|pengiriman\s+berapa\s+(?:lama|hari)|lama\s+pengiriman|sampai\s+berapa\s+hari|kapan.{0,30}sampai|sampainya\s+(?:kapan|berapa\s+lama))\b/i.test(lower);
  const asksSentStatus = /\b(?:sudah|udah|sdh|belum|blm)\s+(?:di)?kirim\b|\b(?:di)?kirim\s+(?:belum|blm)\b/i.test(lower);
  return hasEstimatePhrase && hasShippingContext && !asksSentStatus;
}


function isShippingCourierQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(kurir\s*(?:nya)?|ekspedisi\s*(?:nya)?|jasa\s+(kirim|pengiriman)|pengiriman\s+(apa|pakai\s+apa)|pakai\s+(kurir|ekspedisi)\s+apa|jne|jnt|j&t|sicepat|anteraja)\b/i.test(lower);
}

function localBenefitReply() {
  return 'SUKUMBA dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu.';
}

function localCompositionReply() {
  return 'Komposisi Sukumba ya Kak:\n1. Susu Kuda Sumbawa\n2. Krimer Nabati\n3. Padatan Susu\n4. Ekstrak Jahe\n5. Ekstrak Sereh\n6. Ekstrak Kayu Manis\n7. Ekstrak Kunyit';
}

function localHalalReply() {
  return 'InsyaAllah halal untuk dikonsumsi ya Kak. SUKUMBA dibuat dari bahan pangan/herbal dan produknya juga sudah terdaftar BPOM.';
}

function localBpomReply() {
  return 'SUKUMBA sudah terdaftar BPOM ya Kak, dengan BPOM RI MD 071182004300360.';
}

function isSideEffectQuestion(text) {
  return /\b(efek\s+samping(nya)?|ada\s+efek|bahaya|reaksi\s+(setelah|habis)\s+(minum|konsumsi)|alergi)\b/i.test(String(text || ''));
}
function localSideEffectReply() {
  return "Untuk produk kami aman dan sudah BPOM.\n\nSecara umum susu kuda aman dan jarang memicu alergi.\n\nNamun, karena kandungan gula alami/laktosa dan karbohidratnya yang cukup tinggi, penderita diabetes atau mereka yang sedang membatasi asupan kalori disarankan untuk mengatur porsinya.";
}
async function localPriceReply() {
  return dashboardPriceLines();
}


function isPackageRecommendationRequest(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(pilih(?:kan)?\s+(paket|produk)(?:nya)?|pilihan\s+paket|rekomendasi(?:nya)?(?:\s+(paket|produk))?|rekomendasikan(?:\s+(paket|produk)(?:nya)?)?|saran(?:nya)?(?:\s+(paket|produk))?|rekomendasinya|sarannya|bagusnya\s+(ambil|pilih)\s+(yang\s+)?mana|enaknya\s+(ambil|pilih)\s+(yang\s+)?mana|ambil\s+paket\s+(yang\s+)?mana|paket(?:nya)?\s+(yang\s+)?(pas|cocok|bagus|recommended|rekomendasi))\b/i.test(lower)
    || /\b(rekomendasi|rekomendasinya|saran|sarannya)\b.{0,30}\b(apa|gimana|bagaimana|dong|kak|ambil|pilih|pesan)?\b/i.test(lower);
}

function localPainAreaFromContext(context) {
  const lower = String(context || '').toLowerCase();
  const checks = [
    ['lutut', /\blutut\b|\bdengkul\b/i],
    ['pinggang', /\bpinggang\b|\bpinggul\b/i],
    ['punggung', /\bpunggung\b/i],
    ['betis', /\bbetis\b/i],
    ['telapak kaki', /\btelapak\s+kaki\b/i],
    ['kaki', /\bkaki\b|\bpaha\b/i],
    ['bahu/tangan', /\bbahu\b|\bpundak\b|\btangan\b/i],
    ['sendi', /\bsendi\b/i],
    ['otot', /\botot\b/i],
  ];
  for (const [label, pattern] of checks) {
    if (pattern.test(lower)) return label;
  }
  return '';
}

function localPainTimingHint(context) {
  const lower = String(context || '').toLowerCase();
  if (/\bnaik\s*turun\s*tangga|\btangga\b|\bditekuk\b|\bmenekuk\b|\bjongkok\b/i.test(lower)) return 'gerakan seperti naik-turun tangga/ditekuk';
  if (/\bduduk\s+lama|\bhabis\s+duduk|\bkelamaan\s+duduk/i.test(lower)) return 'duduk lama';
  if (/\bberdiri\s+lama|\bhabis\s+berdiri|\bjalan\s+jauh|\bhabis\s+jalan/i.test(lower)) return 'jalan atau berdiri lama';
  if (/\bangkat\s+berat|\bmembungkuk|\bbungkuk/i.test(lower)) return 'membungkuk atau angkat berat';
  if (/\bsetelah\s+(aktivitas|aktifitas|kerja)|\bhabis\s+(aktivitas|aktifitas|kerja)/i.test(lower)) return 'setelah aktivitas';
  if (/\bbangun\s+tidur|\bpagi\b/i.test(lower)) return 'pagi/bangun tidur';
  return '';
}

function localPainPackageRecommendation(context) {
  const area = localPainAreaFromContext(context);
  const timing = localPainTimingHint(context);
  const timingText = timing ? ` terutama saat ${timing}` : '';
  if (area === 'lutut') {
    return `Kalau fokusnya pegal/linu di lutut${timingText} dan tidak ada tanda berat, arahnya bisa mulai dari support pemulihan badan sambil aktivitas lutut jangan dipaksa dulu.\n\nUntuk awal saya sarankan 1 box dulu, Kak. Kalau lututnya sudah sering kambuh atau aktivitas harian banyak naik-turun tangga, 2 box promo lebih pas untuk pemakaian lanjutan. Sukumba diminum 2x sehari sesudah makan. Mau mulai 1 box dulu atau ambil 2 box promo?`;
  }
  if (area === 'pinggang' || area === 'punggung') {
    return `Kalau keluhannya di ${area}${timingText} dan tidak ada tanda berat, biasanya perlu dibantu dari istirahat cukup, kurangi posisi yang memicu, dan jangan angkat berat dulu.\n\nSaran saya mulai 1 box dulu untuk lihat respons badan. Kalau keluhannya sering muncul saat kerja/aktivitas atau sudah beberapa minggu, 2 box promo lebih hemat untuk pemakaian rutin. Mau mulai 1 box dulu atau 2 box promo?`;
  }
  if (['betis', 'kaki', 'telapak kaki'].includes(area)) {
    return `Kalau pegal/linunya lebih terasa di ${area}${timingText} dan tidak ada tanda berat, bisa dibantu dari istirahat cukup, jangan terlalu dipaksa berdiri/jalan jauh dulu, dan support stamina tubuh.\n\nUntuk mulai, 1 box dulu sudah cukup untuk coba rutin. Kalau aktivitas harian banyak jalan/berdiri atau keluhan sering kambuh, 2 box promo lebih hemat. Mau ambil 1 box dulu atau 2 box promo?`;
  }
  if (area === 'bahu/tangan') {
    return `Kalau keluhannya di bahu/tangan${timingText} dan tidak ada tanda berat, sementara hindari beban berlebih dan gerakan yang memicu dulu ya Kak.\n\nSukumba bisa dibantu sebagai support stamina dan badan terasa lebih enak saat aktivitas. Saya sarankan 1 box dulu; kalau keluhan sering berulang, 2 box promo lebih hemat untuk rutin. Mau mulai yang 1 box dulu?`;
  }
  if (area === 'sendi' || area === 'otot') {
    return `Kalau lebih terasa di ${area}${timingText} dan tidak ada tanda berat, arahnya bisa dibantu dari istirahat cukup, aktivitas jangan dipaksa, dan support pemulihan badan.\n\nUntuk awal saya sarankan 1 box dulu. Kalau keluhan sering kambuh atau sudah beberapa minggu, 2 box promo lebih pas untuk pemakaian lanjutan. Mau mulai 1 box atau 2 box promo?`;
  }
  return 'Kalau dari keluhan pegal/linu tadi dan tidak ada tanda berat, saya sarankan mulai dari 1 box dulu, Kak, untuk coba rutin sambil lihat respons badan. Kalau keluhannya sudah sering atau aktivitas harian berat, 2 box promo lebih hemat untuk pemakaian lanjutan. Mau mulai 1 box dulu atau ambil 2 box promo?';
}

function localPackageRecommendationReply(text, history = [], profile = {}) {
  const historyText = (history || []).slice(-10).map(item => String(item?.content || '')).join(' ');
  const profileText = [
    profile?.summary,
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
    profile?.duration,
    profile?.diabetes,
    profile?.hypertension,
    profile?.heart_issue,
    profile?.medication,
  ].filter(Boolean).join(' ');
  const context = `${text || ''} ${historyText} ${profileText}`.toLowerCase();
  const hasRisk = /\b(diabetes|gula\s+darah|tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|obat\s+dokter)\b/i.test(context)
    && !/\b(tidak|tdk|gak|ga|nggak|ngga|normal|aman)\b.{0,30}\b(diabetes|tensi|jantung|obat)\b/i.test(context);
  if (hasRisk) {
    return 'Kalau ada riwayat tensi, diabetes, jantung, atau obat rutin, saran saya mulai lebih hati-hati ya Kak. Untuk awal bisa ambil 1 box dulu sambil lihat kecocokan tubuh, dan kalau kondisi sedang tidak stabil lebih aman konsultasi tenaga medis dulu.';
  }
  if (/\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|begah|perut\s+begah|mual)\b/i.test(context)) {
    return 'Kalau konteksnya maag/asam lambung, Sukumba saya posisikan sebagai support stamina dan daya tahan tubuh ya Kak, bukan pengganti obat lambung. Untuk mulai coba, lebih aman 1 box dulu dan diminum 2x sehari sesudah makan. Tetap jaga makan teratur, kurangi kopi/pedas/asam dulu, dan kalau ada tanda berat sebaiknya periksa ke tenaga medis.';
  }
  if (/\b(vitalitas|ereksi|gairah|libido|loyo|letoy|cepat\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(context)) {
    const longNeed = /\b(\d{1,2}\s*(minggu|bulan|tahun|thn|th)|sudah\s+lama|rutin)\b/i.test(context);
    if (longNeed) return 'Kalau untuk program stamina/vitalitas yang sudah berjalan beberapa waktu, saya lebih rekomendasikan 2 box promo supaya pemakaian rutinnya lebih cukup. Kalau Kakak mau coba ringan dulu, 1 box juga bisa.';
    return 'Kalau untuk vitalitas/stamina dan baru mau mulai, bisa coba 1 box dulu. Kalau mau lebih hemat untuk rutin, 2 box promo lebih pas.';
  }
  if (/\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak)\b/i.test(context)) {
    return localPainPackageRecommendation(context);
  }
  if (/\b(capek|cape|lelah|lemes|kurang\s+tenaga|drop|stamina|pemulihan)\b/i.test(context)) {
    return 'Kalau arahnya untuk stamina/pemulihan rutin, 2 box promo lebih hemat. Kalau baru mau coba dulu, 1 box juga bisa. Mau saya bantu arahkan paketnya, Kak?';
  }
  return 'Bisa Kak. Untuk mulai coba, 1 box cocok untuk lihat kecocokan tubuh. Kalau mau lebih hemat untuk konsumsi rutin, 2 box promo lebih pas. Kakak lebih mau coba dulu atau langsung yang hemat?';
}

async function localContextualPriceReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase();
  if (!/\b(harga|harganya|berapa\s+harg|promo|paket|price|biaya)\b|\b(paket(?:nya)?\s*berapa|berapa\s+paket)\b/i.test(lower)) return '';
  const historyText = (history || []).slice(-8).map(item => String(item?.content || '')).join(' ');
  const profileText = [
    profile?.summary,
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
    profile?.duration,
    profile?.diabetes,
    profile?.hypertension,
    profile?.heart_issue,
    profile?.medication,
  ].filter(Boolean).join(' ');
  const context = `${lower} ${historyText} ${profileText}`.toLowerCase();
  const activeConsult = profile?.active_flow === 'consultation' || profile?.conversation_mode === 'consultation' || /\b(keluhan|konsultasi|maag|asam\s+lambung|gerd|lambung|ulu\s+hati|pegal|linu|nyeri|sendi|otot|capek|lelah|stamina|vitalitas|ereksi|loyo|cepat\s+keluar|diabetes|tensi|jantung)\b/i.test(context);
  if (!activeConsult) return '';

  const priceLines = await dashboardPriceLines();
  if (/\b(diabetes|gula\s+darah|tensi|hipertensi|darah\s+tinggi|jantung|obat\s+rutin|obat\s+dokter)\b/i.test(context)) {
    return `${priceLines}\n\nKarena tadi ada konteks riwayat tensi/diabetes/jantung atau obat rutin, saran saya mulai 1 box dulu sambil lihat kecocokan tubuh ya Kak. Kalau kondisi sedang tidak stabil, lebih aman konsultasi tenaga medis dulu. Ongkir menyesuaikan alamat tujuan.`;
  }
  if (/\b(vitalitas|male_vitality|ereksi|gairah|libido|loyo|letoy|cepat\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(context)) {
    const longNeed = /\b(\d{1,2}\s*(minggu|bulan|tahun|thn|th)|sudah\s+lama|rutin)\b/i.test(context);
    const rec = longNeed ? 'saya lebih rekomendasikan 2 box promo supaya pemakaian rutinnya lebih cukup' : 'bisa mulai 1 box; kalau mau lebih hemat untuk rutin, 2 box promo';
    return `${priceLines}\n\nKalau melihat konteks konsultasi vitalitas Kakak, ${rec}. Ongkir menyesuaikan alamat tujuan. Mau saya bantu arahkan 1 box dulu atau 2 box promo, Kak?`;
  }
  if (/\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak)\b/i.test(context)) {
    return `${priceLines}\n\nDari keluhan Kakak tadi, kalau masih ringan bisa mulai 1 box dulu. Kalau pegal/linunya sudah sering atau mau stok lebih hemat untuk rutin, 2 box promo lebih pas. Ongkir menyesuaikan alamat tujuan.`;
  }
  if (/\b(capek|cape|lelah|lemes|kurang\s+tenaga|drop|stamina|pemulihan)\b/i.test(context)) {
    return `${priceLines}\n\nKalau arahnya untuk stamina/pemulihan rutin, 2 box promo lebih hemat. Kalau baru mau coba dulu, 1 box juga bisa. Ongkir menyesuaikan alamat tujuan.`;
  }
  return '';
}



function localPainQualityFromText(text) {
  const lower = String(text || '').toLowerCase();
  const qualities = [];
  const add = value => { if (!qualities.includes(value)) qualities.push(value); };
  if (/\b(kesemutan|kesmutan|ksemutan|kebas|kbas|baal|ba\s*al|mati\s+rasa|tebal\s+rasa)\b/i.test(lower)) add('kesemutan/kebas');
  if (/\b(kram|keram|kejang|ketarik|tertarik|tarik)\b/i.test(lower)) add('kram/ketarik');
  if (/\b(kaku|kekakuan|tegang)\b/i.test(lower)) add('kaku');
  if (/\b(pegal|pegel|pagel|kemeng|capek\s+badan|badan\s+remuk|remuk|encok|linu)\b/i.test(lower)) add('pegal/linu');
  if (/\b(nyeri|sakit|ngilu|ngilu2|ngilu-ngilu|nyut|nyut2|nyut-nyutan|cekot|cekot2|cekot-cekot|cenut|cenut2|cenut-cenut)\b/i.test(lower)) add('nyeri/ngilu');
  return qualities[0] || '';
}

function localPainLocationsFromText(text) {
  const lower = String(text || '').toLowerCase();
  const patterns = [
    ['telapak kaki', /\b(telapak\s+kaki|tapak\s+kaki)\b/i],
    ['pinggang', /\b(pinggang|pingul|pinggul|pinggang\s+bawah)\b/i],
    ['punggung', /\b(punggung|pungung|punggung\s+bawah)\b/i],
    ['lutut', /\b(lutut|dengkul)\b/i],
    ['betis', /\bbetis\b/i],
    ['paha', /\bpaha\b/i],
    ['bahu', /\b(bahu|pundak)\b/i],
    ['leher', /\bleher\b/i],
    ['tangan', /\b(tangan|lengan|pergelangan\s+tangan)\b/i],
    ['sendi', /\b(sendi|persendian|ruas)\b/i],
    ['otot', /\botot\b/i],
    ['kaki', /\b(kaki|tumit|pergelangan\s+kaki)\b/i],
    ['badan', /\b(badan|tubuh|sekujur\s+badan)\b/i],
  ];
  const found = [];
  for (const [label, pattern] of patterns) {
    if (!pattern.test(lower)) continue;
    if (label === 'kaki' && found.includes('telapak kaki')) continue;
    if (label === 'badan' && found.length) continue;
    if (!found.includes(label)) found.push(label);
  }
  return found;
}

function localFormatList(items) {
  const clean = (items || []).filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  if (clean.length === 2) return `${clean[0]} dan ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')}, dan ${clean[clean.length - 1]}`;
}

function localPainDurationFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(baru\s+aja|barusan|tadi|hari\s+ini)\b/i.test(lower)) return 'hari ini';
  if (/\b(kemarin|dari\s+kemarin)\b/i.test(lower)) return '1 hari';
  if (/\b(seminggu|sepekan)\b/i.test(lower)) return '1 minggu';
  if (/\b(sebulan)\b/i.test(lower)) return '1 bulan';
  if (/\b(setahun)\b/i.test(lower)) return '1 tahun';
  if (/\b(udah|sudah|dari)\s+lama|lama\s+banget|menahun|sering\s+kambuh|sering\s+kum?at/i.test(lower)) return 'cukup lama';
  const match = lower.match(/\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\s+lebih|kira\s*kira|kurleb|hampir|\+\/-)?\s*(\d{1,2})\s*(hari|hr|harian|minggu|mgg|mingguan|bulan|bln|bulanan|tahun|thn|th)\b/i);
  if (!match) return '';
  const unitMap = { hr: 'hari', harian: 'hari', mgg: 'minggu', mingguan: 'minggu', bln: 'bulan', bulanan: 'bulan', th: 'tahun', thn: 'tahun' };
  const unit = unitMap[match[2].toLowerCase()] || match[2].toLowerCase();
  const value = parseInt(match[1], 10);
  if (unit === 'tahun' && value >= 18) return '';
  return `${value} ${unit}`;
}

function isConsultOnlyRequest(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!/\b(konsultasi|konsul|consult|consul)\b/i.test(lower)) return false;
  return !/\b(stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|pegal|pegel|pagel|linu|ngilu|remuk|nyeri|sakit|kaku|kemeng|encok|remuk|cekot|cenut|nyut|kram|keram|ketarik|sendi|otot|lutut|dengkul|pinggang|pinggul|punggung|bahu|pundak|leher|kaki|betis|paha|telapak|kesemutan|kesmutan|kebas|baal|burung|ereksi|loyo|vitalitas|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi)\b/i.test(lower);
}

function consultationResetProfileUpdates() {
  return {
    active_flow: 'consultation',
    active_stage: 'collect_complaint',
    conversation_mode: 'consultation',
    consultation_topic: '',
    topic: '',
    consultation_stage: 'collect_complaint',
    next_question: 'keluhan atau tujuan konsultasi',
    complaint: '',
    complaint_detail: '',
    duration: '',
    red_flags: '',
    last_question_id: 'ask_complaint',
    pending_slot: 'complaint',
    last_offer_type: 'none',
  };
}

function localPainTimingFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(duduk\s+lama|kelamaan\s+duduk|habis\s+duduk|kebanyakan\s+duduk)\b/i.test(lower)) return 'setelah duduk lama';
  if (/\b(berdiri\s+lama|kelamaan\s+berdiri|habis\s+berdiri|kebanyakan\s+berdiri)\b/i.test(lower)) return 'setelah berdiri lama';
  if (/\b(naik\s*turun\s*tangga|tangga)\b/i.test(lower)) return 'saat naik-turun tangga';
  if (/\b(ditekuk|tekuk|jongkok|sujud)\b/i.test(lower)) return 'saat ditekuk/jongkok';
  if (/\b(angkat\s+berat|angkat\s+barang|angkat2|angkat-angkat|membungkuk|bungkuk|nyangkul|gendong)\b/i.test(lower)) return 'setelah membungkuk atau angkat berat';
  if (/\b(di\s*gerak(?:kan)?|digerak(?:kan)?|bergerak|gerak|dipakai\s+gerak|buat\s+gerak)\b/i.test(lower)) return 'saat digerakkan';
  if (/\b(setelah|sesudah|habis|abis|sehabis|pasca)\s+(aktivitas|aktifitas|kerja|jalan|berdiri|banyak\s+gerak|olahraga)|\bhabis\s+banyak\s+(gerak|jalan|berdiri|kerja)\b|\bjalan\s+jauh\b/i.test(lower)) {
    if (/\b(kerja|bekerja|pekerjaan)\b/i.test(lower)) return 'setelah aktivitas kerja';
    if (/\bjalan\s+jauh|jalan\b/i.test(lower)) return 'setelah jalan jauh';
    return 'setelah banyak aktivitas';
  }
  if (/\b(pagi|bangun\s+tidur|baru\s+bangun|bangun2|bangun-bangun)\b/i.test(lower)) return 'saat bangun tidur/pagi hari';
  if (/\b(malam|malem|sore|menjelang\s+tidur)\b/i.test(lower)) return 'saat malam/menjelang tidur';
  if (/\b(sepanjang\s+hari|seharian|terus-terusan|terus\s+terusan|terus|tidak\s+hilang|gak\s+hilang|nggak\s+hilang|ga\s+ilang|gak\s+ilang|ngga\s+ilang)\b/i.test(lower)) return 'hampir sepanjang hari';
  if (/\b(hilang\s+timbul|kadang|kadang-kadang|kadang2|kambuh|kum?at|datang\s+pergi)\b/i.test(lower)) return 'hilang-timbul';
  return '';
}

function localPainContextFromHistory(history = [], profile = {}) {
  const recentUserText = (history || []).slice(-8).filter(item => item?.role === 'user').map(item => String(item?.content || '')).join(' ').toLowerCase();
  const recentAssistantText = (history || []).slice(-8).filter(item => item?.role === 'assistant').map(item => String(item?.content || '')).join(' ').toLowerCase();
  const recentText = `${recentUserText} ${recentAssistantText}`;
  const profileText = [profile?.summary, profile?.complaint, profile?.complaint_detail, profile?.consultation_topic, profile?.consultation_goal].filter(Boolean).join(' ').toLowerCase();
  const customerText = `${recentUserText} ${profileText}`;
  const painSignalContext = /\b(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kram|keram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas)\b|paling\s+terasa\s+di\s+bagian|bagian\s+mana.{0,80}(pegal|linu|nyeri|sakit|sendi|otot)|saat\s+keluhannya\s+muncul/i.test(`${recentText} ${profileText}`);
  return {
    text: customerText,
    active: painSignalContext,
    quality: localPainQualityFromText(customerText),
    locations: localPainLocationsFromText(customerText),
    duration: localPainDurationFromText(customerText),
    timing: localPainTimingFromText(customerText),
    askedRedFlags: /\b(bengkak|kemerahan|kesemutan|kebas|nyeri\s+tajam|mengganggu\s+jalan|mengganggu\s+duduk)\b/i.test(recentAssistantText),
  };
}

function localPainRedFlagState(text) {
  const lower = String(text || '').toLowerCase().trim();
  const neg = '(?:tidak|tdk|gak|ga|nggak|ngga|enggak|engga|nda|tak)';
  const genericNo = /^(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|nda ada|ngada|tidak|tdk|gak|ga|nggak|ngga|enggak|engga|nda|aman|normal)(\s+kak|\s+ya|\s+kok)?[.!?]*$/i.test(lower);
  const mildNo = /\b(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|nda ada|tidak|tdk|gak|ga|nggak|ngga|aman)\b.{0,30}\b(cuma|hanya|sekadar|sekedar)?\s*(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b/i.test(lower);
  const noSwelling = new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?bengkak\b|\bbengkak\s+${neg}\b`, 'i').test(lower);
  const noTingling = new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?(?:kesemutan|kesmutan|ksemutan|kebas|kbas|baal)\b`, 'i').test(lower);
  const noSharpPain = new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?(?:nyeri\s+tajam|sakit\s+tajam|menusuk|nyeri\s+berat|sakit\s+berat)\b`, 'i').test(lower);
  const noMobilityIssue = new RegExp(String.raw`\b${neg}\s+(?:sampai\s+)?(?:sulit|susah|terganggu|ganggu|mengganggu)\s+(?:jalan|berjalan|duduk|berdiri)\b|\b${neg}\s+(?:sampai\s+)?(?:tidak\s+bisa|nggak\s+bisa|gak\s+bisa)\s+(?:jalan|berjalan|duduk|berdiri)\b`, 'i').test(lower);
  const noSignals = genericNo || mildNo || noSwelling || noTingling || noSharpPain || noMobilityIssue;
  const signals = [];
  if (/\b(bengkak|membengkak|benjol|bengkaknya)\b/i.test(lower) && !noSwelling) signals.push('bengkak');
  if (/\b(kesemutan|kesmutan|ksemutan|kebas|kbas|baal|mati\s+rasa|tebal\s+rasa)\b/i.test(lower) && !noTingling) signals.push('kesemutan/kebas');
  if (/\b(nyeri\s+tajam|sakit\s+tajam|menusuk|nyeri\s+berat|sakit\s+berat|sakit\s+banget|sakitnya\s+parah|parah\s+banget)\b/i.test(lower) && !noSharpPain) signals.push('nyeri tajam');
  if (/\b(sulit|susah|tidak\s+bisa|gak\s+bisa|nggak\s+bisa)\s+(jalan|berjalan|duduk|berdiri)\b|\b(mengganggu|ganggu)\s+(jalan|berjalan|duduk|berdiri)\b/i.test(lower) && !noMobilityIssue) signals.push('mengganggu jalan/duduk');
  if (/\b(kemerahan|merah|panas)\b/i.test(lower) && !new RegExp(String.raw`\b${neg}\s+(?:ada\s+)?(?:kemerahan|merah|panas)\b`, 'i').test(lower)) signals.push('kemerahan/panas');
  return { noSignals, signals };
}

function localPainRecommendation(focus, timing, duration) {
  const focusText = focus ? ` di ${focus}` : '';
  const timingText = timing ? ` yang sering terasa ${timing}` : '';
  const durationText = duration ? ` dan sudah sekitar ${duration}` : '';
  return `Kalau tidak ada tanda berat, pegal/linu ringan sampai sedang${focusText}${timingText}${durationText} bisa dibantu dari istirahat cukup, jangan dipaksa aktivitas berat dulu, dan support pemulihan badan. Sukumba bisa dibantu sebagai support stamina, daya tahan tubuh, dan membantu badan terasa lebih enak saat aktivitas. Aturan minumnya 2x sehari sesudah makan.`;
}

function localNegativePainRecommendation(text, focus, timing, duration) {
  const lower = String(text || '').toLowerCase();
  const mildPhrase = /\b(cuma|hanya|sekadar|sekedar)\b.{0,40}\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b|\b(pegal|linu|ngilu|nyeri|sakit)\b.{0,30}\b(biasa|ringan|sedikit|dikit)\b/i.test(lower);
  const intro = mildPhrase
    ? 'Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk; keluhannya lebih ke pegal biasa ya. '
    : 'Baik Kak, berarti tidak ada bengkak, kesemutan/kebas, nyeri tajam, atau gangguan jalan/duduk ya. ';
  return intro + localPainRecommendation(focus, timing, duration);
}

function localPainConsultationReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  const context = localPainContextFromHistory(history, profile);
  const hasPainSignal = /\b(pegal|pegel|pagel|linu|ngilu|remuk|nyeri|sakit|kaku|kemeng|encok|remuk|cekot|cenut|nyut|kram|keram|ketarik|sendi|otot|lutut|dengkul|pinggang|pinggul|punggung|bahu|pundak|leher|kaki|betis|paha|telapak|kesemutan|kesmutan|kebas|baal)\b/i.test(lower);
  const hasConsultOnly = isConsultOnlyRequest(lower) && !localPainDurationFromText(lower) && !localPainTimingFromText(lower) && !localPainLocationsFromText(lower).length;
  if (hasConsultOnly) return '';
  const rawQuality = localPainQualityFromText(lower);
  const quality = rawQuality || context.quality || 'pegal/linu';
  const rawLocations = localPainLocationsFromText(lower);
  const locations = rawLocations.length ? rawLocations : context.locations;
  const locationText = localFormatList(locations.slice(0, 2));
  const rawDuration = localPainDurationFromText(lower);
  const profileDigestiveText = [profile?.complaint, profile?.complaint_detail, profile?.summary].filter(Boolean).join(' ').toLowerCase();
  const previousIsDigestive = /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati)\b/i.test(profileDigestiveText);
  const rawIsNewPainComplaint = hasPainSignal && /\b(pegal|pegel|pagel|linu|ngilu|nyeri|sakit|kaku|kemeng|encok|remuk|kram|keram|sendi|otot|badan|lutut|kaki|pinggang|punggung|bahu|betis|paha|telapak)\b/i.test(lower);
  const duration = rawDuration || (rawIsNewPainComplaint && previousIsDigestive ? '' : context.duration);
  const rawTiming = localPainTimingFromText(lower);
  const timing = rawTiming || (rawIsNewPainComplaint && previousIsDigestive ? '' : context.timing);
  const redFlags = localPainRedFlagState(lower);
  const hasPainContext = context.active || hasPainSignal;

  if (!hasPainContext && !hasPainSignal && !hasConsultOnly) return '';
  if (!hasPainSignal && !rawLocations.length && !rawDuration && !rawTiming && !redFlags.noSignals && !redFlags.signals.length && !hasConsultOnly) return '';

  if (context.askedRedFlags && redFlags.signals.length) {
    const symptoms = localFormatList(redFlags.signals);
    const focus = locationText || 'bagian yang terasa';
    if (redFlags.signals.includes('nyeri tajam') || redFlags.signals.includes('mengganggu jalan/duduk') || (redFlags.signals.includes('bengkak') && redFlags.signals.includes('kemerahan/panas'))) {
      return `Keluhannya di ${focus} disertai ${symptoms} ya Kak. Kalau sudah ada tanda seperti ini, lebih aman jangan dipaksa aktivitas berat dulu dan sebaiknya cek ke tenaga medis, terutama kalau nyerinya berat, kebas makin sering, atau sampai sulit jalan/duduk.`;
    }
    if (redFlags.signals.includes('kesemutan/kebas')) {
      return `Keluhannya di ${focus} disertai kesemutan/kebas ya Kak. Kesemutan perlu dipantau karena bisa terkait saraf atau aliran darah, jadi jangan dipijat terlalu keras dulu. Kesemutannya muncul terus-menerus atau hilang-timbul Kak?`;
    }
    return `Keluhannya di ${focus} disertai ${symptoms} ya Kak. Bengkaknya makin besar atau hanya ringan setelah aktivitas Kak?`;
  }

  if (context.askedRedFlags && redFlags.noSignals) {
    const focus = locationText || localFormatList(context.locations.slice(0, 2));
    return localNegativePainRecommendation(text, focus, timing, duration);
  }

  if (locationText && duration && timing) {
    return `Baik Kak, berarti ${quality} di ${locationText} sudah sekitar ${duration} dan biasanya terasa ${timing} ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?`;
  }

  if (locationText && duration) {
    const question = locations.length >= 2
      ? `Dari area ${locationText}, mana yang paling mengganggu dulu Kak? Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?`
      : `Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus Kak?`;
    return `Baik Kak, berarti ${quality} di ${locationText} sudah sekitar ${duration} ya. ${question}`;
  }

  if (locationText && timing && !duration) {
    return `Baik Kak, berarti ${quality} di ${locationText} biasanya terasa ${timing} ya. Keluhan ini sudah berapa lama Kak?`;
  }

  if (duration && timing && !locationText) {
    return `Baik Kak, keluhannya sudah sekitar ${duration} dan biasanya terasa ${timing} ya. Paling terasa di bagian mana Kak?`;
  }

  if (rawTiming && context.locations.length && context.duration) {
    const focus = localFormatList(context.locations.slice(0, 2));
    return `Baik Kak, berarti ${quality} di ${focus} sudah sekitar ${context.duration} dan sering terasa ${rawTiming} ya. Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?`;
  }

  if (rawTiming && !locationText && !duration) {
    return `Baik Kak, berarti keluhannya sering terasa ${rawTiming} ya. Paling terasa di bagian mana dan sudah berapa lama Kak?`;
  }

  if (locationText && !duration) {
    return `Baik Kak, saya pahami ${quality}nya terasa di ${locationText} ya. Keluhan ini sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus?`;
  }

  if (duration && !locationText) {
    return `Baik Kak, keluhannya sudah sekitar ${duration} ya. Paling terasa di bagian mana, misalnya kaki, pinggang, punggung, sendi, atau otot?`;
  }

  if (hasPainSignal || hasConsultOnly) {
    return `Baik Kak, untuk keluhan ${quality} saya bantu arahkan pelan-pelan ya. Paling terasa di bagian mana, sudah berapa lama, dan biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus sepanjang hari?`;
  }

  return '';
}

function localDigestiveRedFlagState(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  const terms = /(nyeri\s+dada\s+berat|dada\s+sakit\s+berat|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+hebat|muntah\s+terus)/i;
  const asked = profile?.pending_slot === 'digestive_detail'
    || profile?.last_question_id === 'ask_digestive_detail'
    || (history || []).slice(-4).some(item => item?.role === 'assistant' && /sesak|nyeri\s+dada|muntah\s+darah|bab\s+hitam|muntah\s+terus|nyeri\s+hebat/i.test(String(item.content || '')));
  const shortNo = /^(tidak ada|tdk ada|gak ada|ga ada|nggak ada|ngga ada|enggak ada|engga ada|tidak|tdk|gak|ga|nggak|ngga|aman|normal)(\s+(kak|ya|kok|min))?$/i.test(lower);
  const mild = /\b(cuma|hanya|sekadar|sekedar)?\s*(maag|perih|asam\s+naik|kembung|begah|perut\s+begah|mual|sendawa|mulut\s+pahit)\b.{0,40}\b(biasa|ringan|sedikit|dikit|aja|saja)\b|\b(cuma|hanya|sekadar|sekedar)\b.{0,40}\b(maag|perih|asam\s+naik|kembung|begah|perut\s+begah|mual|sendawa|mulut\s+pahit)\b/i.test(lower);
  if (asked && (shortNo || mild)) return 'negative';
  if (!terms.test(lower)) return '';
  if (/\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tanpa)\b.{0,90}(nyeri\s+dada\s+berat|dada\s+sakit\s+berat|sesak|muntah\s+darah|bab\s+hitam|nyeri\s+hebat|muntah\s+terus)/i.test(lower)) return 'negative';
  return 'positive';
}

function localDigestiveDetailLabel(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(perih|nyeri\s+ulu\s+hati|ulu\s+hati|dada\s+panas|panas\s+di\s+dada|heartburn)\b/i.test(lower)) return 'perih/nyeri ulu hati atau dada terasa panas';
  if (/\b(asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas)\b/i.test(lower)) return 'asam naik, sendawa, atau mulut pahit';
  if (/\b(kembung|begah|perut\s+begah)\b/i.test(lower)) return 'kembung/begah';
  if (/\b(mual|enek|eneg)\b/i.test(lower)) return 'mual/enek';
  if (/\bdi\s+(perut|lambung|ulu\s+hati)\b/i.test(lower)) {
    if (/\bdi\s+ulu\s+hati\b/i.test(lower)) return 'terasa di ulu hati';
    if (/\bdi\s+lambung\b/i.test(lower)) return 'terasa di lambung';
    return 'terasa di perut';
  }
  return '';
}

function localDigestiveTriggerLabel(text) {
  const lower = String(text || '').toLowerCase();
  if (/\btelat\s+makan|belum\s+makan\b/i.test(lower)) return 'telat makan';
  if (/\bkopi|teh|susu\b/i.test(lower)) return 'kopi/teh/susu';
  if (/\bpedas|makanan\s+asam|minuman\s+asam\b/i.test(lower)) return 'makanan pedas/asam';
  if (/\bstres|stress\b/i.test(lower)) return 'stres';
  if (/\blangsung\s+rebahan|rebahan\b/i.test(lower)) return 'langsung rebahan setelah makan';
  return '';
}

function localDigestiveRedFlagQuestion(duration = '', detail = '', trigger = '') {
  const durationText = duration ? ` sudah sekitar ${duration}` : '';
  const detailText = detail ? ` dengan keluhan ${detail}` : '';
  const triggerText = trigger ? ` yang sering kepicu ${trigger}` : '';
  return `Baik Kak, berarti maag/asam lambungnya${durationText}${detailText}${triggerText} ya. Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?`;
}


function localIndonesianNumberValue(value) {
  const raw = String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  const words = {
    satu: 1,
    se: 1,
    dua: 2,
    tiga: 3,
    empat: 4,
    lima: 5,
    enam: 6,
    tujuh: 7,
    delapan: 8,
    sembilan: 9,
    sepuluh: 10,
    sebelas: 11,
    'dua belas': 12,
    'tiga belas': 13,
    'empat belas': 14,
    'lima belas': 15,
  };
  return words[raw] || 0;
}

function localDurationValueFromText(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(sehari)\b/i.test(lower)) return '1 hari';
  if (/\b(seminggu|sepekan)\b/i.test(lower)) return '1 minggu';
  if (/\b(sebulan)\b/i.test(lower)) return '1 bulan';
  if (/\b(setahun)\b/i.test(lower)) return '1 tahun';
  const numberPattern = '\\d{1,2}|satu|se|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua\\s+belas|tiga\\s+belas|empat\\s+belas|lima\\s+belas';
  const matches = [...lower.matchAll(new RegExp(`\\b(?:sudah|udah|udh|selama|dari|sekitar|sktr|kurang\\s+lebih|kira\\s*kira|kurleb)?\\s*(${numberPattern})\\s*(hari|hr|harian|minggu|mgg|mingguan|bulan|bln|bulanan|tahun|thn|th)\\b`, 'gi'))];

  const unitMap = { hr: 'hari', harian: 'hari', mgg: 'minggu', mingguan: 'minggu', bln: 'bulan', bulanan: 'bulan', th: 'tahun', thn: 'tahun' };

  for (const match of matches) {
    const value = localIndonesianNumberValue(match[1]);
    if (!value || value < 1 || value > 60) continue;

    const unit = unitMap[String(match[2]).toLowerCase()] || String(match[2]).toLowerCase();
    if (unit === 'tahun' && value >= 18) continue;

    return `${value} ${unit}`;
  }
  return '';
}

function localDigestiveFollowupReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  const historyText = (history || []).slice(-8).map(item => String(item?.content || '')).join(' ').toLowerCase();
  const profileText = [profile?.complaint, profile?.complaint_detail, profile?.consultation_topic, profile?.duration, profile?.summary].filter(Boolean).join(' ').toLowerCase();
  const context = `${lower} ${historyText} ${profileText}`;
  const rawDigestiveSignal = /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b/i.test(lower);
  const vitalityContext = /\b(vitalitas|ereksi|ejakulasi|cepat\s+keluar|cepet\s+keluar|gairah|libido|stamina\s+(pria|hubungan|ranjang))\b/i.test(historyText)
    || profile?.consultation_topic === 'male_vitality'
    || /\bmale_vitality|vitalitas|ereksi|ejakulasi|gairah|libido|stamina\s+hubungan\b/i.test(String(profile?.consultation_goal || ''));
  const hasAgeAnswer = /\b(?:usia|umur)?\s*\d{2}\s*(?:tahun|thn|th)\b/i.test(lower);
  const hasDurationAnswer = Boolean(localDurationValueFromText(lower));
  if (!rawDigestiveSignal && vitalityContext && (hasAgeAnswer || hasDurationAnswer)) return '';
  const active = profile?.pending_slot === 'digestive_detail'
    || profile?.last_question_id === 'ask_digestive_detail'
    || /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b/i.test(context);
  if (!active) return '';
  const redFlag = localDigestiveRedFlagState(text, history, profile);
  if (redFlag === 'positive') return 'Kalau maag/asam lambung disertai nyeri dada berat, sesak, muntah darah, BAB hitam, muntah terus, atau nyeri hebat, lebih aman segera periksa ke tenaga medis ya Kak.';
  if (redFlag === 'negative') {
    const mild = /\b(cuma|hanya|sekadar|sekedar|biasa|ringan|sedikit|dikit)\b/i.test(lower);
    const intro = mild
      ? 'Baik Kak, berarti tidak ada tanda berat seperti sesak, muntah darah, BAB hitam, muntah terus, atau nyeri berat; keluhannya masih ringan/biasa ya. '
      : 'Baik Kak, berarti tidak ada tanda berat seperti sesak, muntah darah, BAB hitam, muntah terus, atau nyeri berat ya. ';
    return intro + 'Untuk maag/asam lambung, coba makan porsi kecil tapi lebih sering, hindari kopi/pedas/asam dulu, cukup minum, dan jangan rebahan 2-3 jam setelah makan. Kalau makin sering, makin nyeri, muntah terus, BAB hitam, atau berat badan turun, lebih aman cek ke tenaga medis ya Kak. Kalau Kakak mau, saya bisa bantu rekomendasikan Sukumba sebagai support stamina dan daya tahan tubuh.';
  }
  const explicitDuration = localDurationValueFromText(lower);
  const duration = explicitDuration || (rawDigestiveSignal ? '' : (profile?.duration || ''));
  const hasTriggerNow = /\b(telat\s+makan|belum\s+makan|kopi|teh|susu|pedas|makanan\s+asam|minuman\s+asam|stres|stress|langsung\s+rebahan|rebahan)\b/i.test(lower);
  const hasTriggerContext = /\b(telat\s+makan|belum\s+makan|kopi|teh|susu|pedas|makanan\s+asam|minuman\s+asam|stres|stress|langsung\s+rebahan|rebahan)\b/i.test(context);
  const detailNow = localDigestiveDetailLabel(text);
  const detailContext = localDigestiveDetailLabel(context);
  const triggerNow = localDigestiveTriggerLabel(text);
  const triggerContext = localDigestiveTriggerLabel(context);
  const detail = detailNow || detailContext;
  const trigger = triggerNow || triggerContext;

  if (detailNow) {
    if (!duration) return `Baik Kak, berarti maag/asam lambungnya dengan keluhan ${detailNow} ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau langsung rebahan setelah makan?`;
    if (!hasTriggerNow && !hasTriggerContext) return `Baik Kak, berarti maag/asam lambungnya dengan keluhan ${detailNow} sudah sekitar ${duration} ya. Biasanya paling sering kepicu apa Kak: telat makan, kopi/teh/susu, pedas/asam, stres, atau langsung rebahan setelah makan? Ada sesak, nyeri dada berat, muntah darah, BAB hitam, atau muntah terus tidak Kak?`;
    return localDigestiveRedFlagQuestion(duration, detailNow, trigger);
  }
  if (explicitDuration) {
    if (!detail) return `Baik Kak, maag/asam lambungnya sudah sekitar ${explicitDuration} ya. Yang paling terasa apa Kak: perih di ulu hati, asam naik/mulut pahit, kembung/begah, atau mual? Biasanya kambuh setelah telat makan, kopi, pedas/asam, stres, atau rebahan setelah makan?`;
    if (!hasTriggerNow && !hasTriggerContext) return `Baik Kak, maag/asam lambungnya sudah sekitar ${explicitDuration} dengan keluhan ${detail} ya. Biasanya paling sering kepicu apa Kak: telat makan, kopi/teh/susu, pedas/asam, stres, atau langsung rebahan setelah makan?`;
    return localDigestiveRedFlagQuestion(explicitDuration, detail, trigger);
  }
  if (hasTriggerNow) {
    if (!duration) return `Baik Kak, berarti maag/asam lambungnya sering kepicu ${triggerNow || 'pola makan/kopi/pedas/asam/stres'} ya. Keluhan ini sudah berapa lama? Yang paling terasa perih ulu hati, asam naik/mulut pahit, kembung/begah, atau mual?`;
    return localDigestiveRedFlagQuestion(duration, detail, triggerNow);
  }
  if (/^(ya|iya|betul|benar|bener|sering|kadang|kadang-kadang)(\s+kak)?$/i.test(lower) && hasTriggerContext) {
    return 'Baik Kak, kalau pemicunya memang sering dari pola makan/kopi/stres, coba makan lebih teratur dan hindari pemicu dulu ya. Ada tanda berat seperti sesak, nyeri dada berat, muntah darah, BAB hitam, muntah terus, atau nyeri hebat tidak Kak?';
  }
  return '';
}


function localAgeValueFromText(text) {
  const match = String(text || '').toLowerCase().match(/\b(?:usia|umur)?\s*(\d{2})\s*(?:tahun|thn|th)\b/i);
  if (!match) return '';
  const age = parseInt(match[1], 10);
  return age >= 18 && age <= 80 ? String(age) : '';
}

function localVitalityContextFromHistory(history = [], profile = {}) {
  const historyText = (history || []).slice(-10).map(item => String(item?.content || '')).join(' ').toLowerCase();
  const profileText = [profile?.summary, profile?.complaint, profile?.complaint_detail, profile?.consultation_topic, profile?.consultation_goal, profile?.pending_slot, profile?.last_question_id].filter(Boolean).join(' ').toLowerCase();
  return /\b(vitalitas|ereksi|ejakulasi|cepat\s+keluar|cepet\s+keluar|gairah|libido|stamina\s+(pria|hubungan|ranjang)|male_vitality)\b/i.test(`${historyText} ${profileText}`)
    || profile?.consultation_topic === 'male_vitality';
}

function localRecentVitalityAgeFromHistory(history = []) {
  const recentUsers = (history || [])
    .slice(-6)
    .filter(item => item?.role === 'user')
    .map(item => String(item?.content || ''))
    .reverse();
  for (const content of recentUsers) {
    const age = localAgeValueFromText(content);
    if (age) return age;
  }
  return '';
}

function localVitalityFollowupReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  if (isGreetingOnlyStart(lower) || isGeneralQuestionStart(lower)) return '';
  if (!localVitalityContextFromHistory(history, profile)) return '';
  if (/\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|pegal|pegel|linu|ngilu|nyeri|sakit|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|kesemutan|kebas)\b/i.test(lower)) return '';

  const ageNow = localAgeValueFromText(lower);
  const durationNow = localDurationValueFromText(lower);
  const recentAge = localRecentVitalityAgeFromHistory(history);
  const age = ageNow || recentAge || String(profile?.age || '').trim();
  const hasAgeNow = Boolean(ageNow);
  const hasDurationNow = Boolean(durationNow);
  const timingOnly = /\b(pagi|bangun\s+tidur|malam|malem|setelah|sesudah|habis|abis|aktivitas|aktifitas|kerja|capek|lelah|stres|stress|begadang|kurang\s+tidur)\b/i.test(lower);
  const vitalityDetail = /\b(ereksi|kurang\s+keras|gak\s+keras|ga\s+keras|tidak\s+keras|cepat\s+keluar|cepet\s+keluar|ejakulasi|gairah|libido|stamina\s+hubungan|vitalitas)\b/i.test(lower);

  if (hasAgeNow && hasDurationNow) {
    return `usia ${ageNow}, sudah ${durationNow} ya. Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter? Ini penting karena faktor medis dan obat tertentu bisa ikut memengaruhi vitalitas.`;
  }
  if (hasAgeNow && !hasDurationNow) {
    return `usia ${ageNow} tahun ya. Kondisi vitalitas menurun ini sudah berapa lama Kak?`;
  }
  if (hasDurationNow && age) {
    return `usia ${age}, sudah ${durationNow} ya. Biar arahnya aman, ada riwayat diabetes, tensi tinggi, jantung, atau obat rutin dari dokter? Ini penting karena faktor medis dan obat tertentu bisa ikut memengaruhi vitalitas.`;
  }
  if (hasDurationNow && !age) {
    return `vitalitas pria terasa menurun sudah sekitar ${durationNow} ya. Usia Kakak berapa?`;
  }
  if (timingOnly) {
    return 'Baik Kak, biasanya terasa di waktu itu ya. Untuk vitalitasnya, yang paling terasa lebih ke ereksi/kerasnya kurang maksimal, cepat keluar, gairah turun, atau stamina hubungan?';
  }
  if (vitalityDetail) {
    return 'Saya pahami Kak, vitalitas pria terasa kurang maksimal ya. Supaya arahnya lebih pas, usia Kakak berapa dan keluhan ini sudah berapa lama?';
  }
  return '';
}

function localConsultationReply(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return '';

  const historyText = (history || []).slice(-6).map(item => String(item?.content || '')).join(' ').toLowerCase();
  const profileText = [
    profile?.summary,
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
  ].filter(Boolean).join(' ').toLowerCase();
  const context = `${lower} ${historyText} ${profileText}`;
  const previousContext = `${historyText} ${profileText}`;
  const vitalityContext = localVitalityContextFromHistory(history, profile);
  const vitalityFollowup = localVitalityFollowupReply(text, history, profile);
  if (vitalityFollowup) return vitalityFollowup;
  const hasPain = /\b(pegal|pegel|pagel|linu|ngilu|remuk|nyeri|sakit|kaku|kemeng|encok|remuk|cekot|cenut|nyut|kram|keram|ketarik|sendi|otot|lutut|dengkul|pinggang|pinggul|punggung|bahu|pundak|leher|kaki|betis|paha|telapak|kesemutan|kesmutan|kebas|baal)\b/i.test(lower);
  const hasMaleVitality = /\b(burung|mr\s*p|alat\s+vital|ereksi|kurang\s+keras|gak\s+keras|ga\s+keras|tidak\s+keras|loyo|letoy|vitalitas|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(lower);
  const hasGeneralStamina = /\b(stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|badan\s+kurang\s+fit|tenaga\s+menurun)\b/i.test(lower) && !hasMaleVitality;
  const hasDigestive = /\b(maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|perut\s+begah|begah|kembung|mual|enek|eneg|asam\s+lambung\s+naik|asam\s+naik|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|heartburn)\b/i.test(lower);
  const rawDigestiveDuration = /\b(?:sudah|udah|udh|selama|sekitar|kurang\s+lebih|kira\s*kira|kurleb)?\s*\d{1,2}\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b/i.test(lower);
  const rawDigestiveTrigger = /\b(telat\s+makan|belum\s+makan|kopi|pedas|makanan\s+asam|minuman\s+asam|stres|stress|kembung|begah|perut\s+begah|mual|enek|eneg|perih|ulu\s+hati|sendawa|mulut\s+pahit|tenggorokan\s+panas|dada\s+panas|rebahan)\b/i.test(lower);
  if (hasDigestive && !rawDigestiveDuration && !rawDigestiveTrigger) {
    return 'Saya pahami Kak, keluhan maag/asam lambung ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?';
  }
  const digestiveFollowup = localDigestiveFollowupReply(text, history, profile);
  if (digestiveFollowup) return digestiveFollowup;
  if (hasDigestive) {
    return 'Saya pahami Kak, keluhan maag/asam lambung ya. Keluhan ini sudah berapa lama? Biasanya kambuh setelah telat makan, makanan pedas/asam, kopi, atau saat stres?';
  }
  const asksOnlyConsult = isConsultOnlyRequest(lower) && !hasPain && !hasGeneralStamina && !hasMaleVitality;
  if (asksOnlyConsult) {
    return 'Boleh banget Kak. Ceritain aja pelan-pelan, lagi ada keluhan apa atau mau dibantu soal apa? Nanti saya arahin dari kondisinya dulu.';
  }

  const hasConsultSignal = /\b(konsultasi|konsul|consult|consul|keluhan|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|maag|asam\s+lambung|gerd|lambung|ulu\s+hati|perut\s+kembung|begah|perut\s+begah|mual|pegal|pegel|pagel|linu|ngilu|remuk|nyeri|sakit|kemeng|encok|kaku|kram|keram|ketarik|cekot|cenut|nyut|sendi|otot|lutut|dengkul|pinggang|pinggul|punggung|bahu|pundak|leher|kaki|betis|paha|telapak|kesemutan|kesmutan|kebas|baal|burung|ereksi|loyo|vitalitas|cepat\s+keluar|ejakulasi)\b/i.test(context);
  if (!hasConsultSignal) return '';

  const painFlowReply = localPainConsultationReply(text, history, profile);
  if (painFlowReply) return painFlowReply;

  const durationText = localDurationValueFromText(lower);
  const contextPain = /\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas)\b/i.test(context);
  if (!hasPain && durationText && contextPain && !vitalityContext) {
    const locationMatches = context.match(/\b(telapak kaki|kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak|sendi|otot|leher|badan)\b/gi) || [];
    const uniqueLocations = [...new Set(locationMatches.map(item => item.toLowerCase()).filter(item => item !== 'badan'))].slice(0, 2);
    const locationText = uniqueLocations.length ? uniqueLocations.join(' dan ') : 'bagian yang terasa';
    const quality = /\bnyeri|sakit\b/i.test(context) ? 'nyeri' : (/\bkaku\b/i.test(context) ? 'kaku' : (/\bkram|keram\b/i.test(context) ? 'kram' : 'pegal/linu'));
    if (uniqueLocations.length >= 2) return `${quality} di ${locationText} sudah sekitar ${durationText} ya. Dari area ${locationText}, mana yang paling mengganggu dulu Kak?`;
    return `${quality} di ${locationText} sudah sekitar ${durationText} ya. Biasanya lebih terasa setelah aktivitas, saat bangun tidur, atau saat digerakkan Kak?`;
  }
  if (hasPain) {
    const previousPainContext = /\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak)\b/i.test(previousContext)
      || (profile && profile.active_flow === "consultation" && ["pain_detail", "age_duration", "consultation_context"].includes(profile.pending_slot));
    const tinglingSignal = /\b(kesemutan|kebas|baal|mati\s+rasa)\b/i.test(lower);
    const noTingling = /\b(tidak|tdk|gak|ga|nggak|ngga|enggak|tak)\s+(ada\s+)?(kesemutan|kebas|baal|mati\s+rasa)\b|\b(kesemutan|kebas|baal)\s+(tidak|tdk|gak|ga|nggak|ngga)\b/i.test(lower);
    if (tinglingSignal && previousPainContext) {
      if (noTingling) {
        return "Baik Kak, berarti tidak ada kesemutan/kebas ya. Ada bengkak, kemerahan, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?";
      }
      return "Baik Kak, ada kesemutan/kebas ya. Kesemutan perlu dipantau karena bisa terkait saraf atau aliran darah, jadi jangan dipijat terlalu keras dulu. Kesemutannya muncul terus-menerus atau hilang-timbul Kak?";
    }
    const hasDuration = /\b(baru|akhir[ -]?akhir|beberapa\s+hari|\d+\s*(hari|minggu|bulan|tahun|thn)|sudah\s+lama|lama|sering|tiap\s+hari|setiap\s+hari)\b/i.test(lower);
    const locationMatches = lower.match(/\b(kaki|lutut|betis|paha|pinggang|punggung|bahu|tangan|telapak kaki|telapak|sendi|otot|leher|badan)\b/gi) || [];
    const uniqueLocations = [...new Set(locationMatches.map(item => item.toLowerCase()))];
    const locationText = uniqueLocations.length ? uniqueLocations.slice(0, 2).join(' dan ') : '';
    const previousTinglingContext = /\b(kesemutan|kebas|baal|mati\s+rasa)\b/i.test(previousContext);
    const painLabel = (tinglingSignal || previousTinglingContext) ? 'kesemutan/kebas' : (/\bnyeri\b/i.test(lower) ? 'nyeri' : (/\bsakit\b/i.test(lower) ? 'sakit' : 'pegal/linu'));
    if (locationText && hasDuration) {
      const durationLabel = durationText || 'beberapa waktu';
      const followup = painLabel === 'kesemutan/kebas'
        ? 'Kesemutannya lebih sering muncul setelah aktivitas, saat duduk lama, atau hilang-timbul Kak?'
        : 'Biasanya muncul setelah aktivitas, saat istirahat, atau terasa terus Kak?';
      return `Baik Kak, berarti ${painLabel} di ${locationText} sudah sekitar ${durationLabel} ya. ${followup}`;
    }
    if (hasDuration && !locationText) {
      return `Baik Kak, saya pahami keluhan ${painLabel}nya sudah mulai terasa ya. Paling terasa di bagian mana, misalnya kaki, pinggang, punggung, atau sendi?`;
    }
    if (locationText && !hasDuration) {
      return `Baik Kak, saya pahami ${painLabel}nya terasa di ${locationText} ya. Keluhan ini sudah berapa lama, dan munculnya lebih sering setelah aktivitas, saat istirahat, atau terasa terus?`;
    }
    return `Baik Kak, untuk keluhan ${painLabel} saya bantu arahkan pelan-pelan ya. Paling terasa di bagian mana, dan sudah berapa lama?`;
  }

  if (hasMaleVitality) {
    return 'Saya pahami Kak, vitalitas pria terasa kurang maksimal ya. Supaya arahnya lebih pas, usia Kakak berapa dan keluhan ini sudah berapa lama?';
  }

  if (hasGeneralStamina) {
    const recentSignal = /\b(akhir[ -]?akhir|belakangan|baru\s+ini|beberapa\s+hari)\b/i.test(lower);
    const timing = /\b(pagi|bangun\s+tidur|setelah|sesudah|habis|abis|aktivitas|aktifitas|kerja|sepanjang\s+hari|seharian)\b/i.test(lower);
    const riskSignal = /\b(pusing\s+berat|mual|lemas\s+sekali|sesak|dada\s+sakit|tensi|diabetes|gula\s+darah|jantung|obat\s+rutin)\b/i.test(lower);
    if (riskSignal) {
      return 'Saya pahami Kak, stamina menurun dan ada keluhan penyerta ya. Kalau ada pusing berat, mual, sesak, nyeri dada, tensi/gula tidak stabil, lebih aman cek kondisi dulu ke tenaga medis. Untuk saya arahkan, keluhan stamina ini sudah berapa lama dan paling terasa kapan?';
    }
    if (timing) {
      return 'Baik Kak, saya pahami stamina Kakak sedang menurun. Biar saya arahkan lebih pas, keluhan ini sudah berapa lama dan ada keluhan lain seperti pusing berat, mual, atau lemas sekali tidak?';
    }
    if (recentSignal) {
      return 'Saya pahami Kak, akhir-akhir ini stamina Kakak menurun ya. Biar saya arahkan lebih pas, biasanya paling terasa kapan: setelah aktivitas, pagi hari, atau hampir sepanjang hari?';
    }
    return 'Saya pahami Kak, stamina sedang menurun ya. Biar saya arahkan lebih pas, keluhan ini sudah berapa lama dan paling terasa kapan: setelah aktivitas, pagi hari, atau hampir sepanjang hari?';
  }

  if (asksOnlyConsult) {
    return 'Boleh Kak, saya bantu konsultasi. Keluhan yang paling terasa apa ya: stamina mudah drop, pegal/linu, atau vitalitas pria?';
  }

  return '';
}

function localAgeEligibilityReply(text) {
  const lower = String(text || '').toLowerCase();
  const match = lower.match(/\b(?:umur|usia|anak(?:\s+saya)?)\s*(\d{1,2})\s*(?:tahun|thn|th)?\b|\b(\d{1,2})\s*(?:tahun|thn|th)\b/i);
  const age = match ? parseInt(match[1] || match[2], 10) : null;
  if (Number.isFinite(age) && age < 12) {
    return 'Untuk umur ' + age + ' tahun sebaiknya jangan dulu ya Kak, karena Sukumba dianjurkan mulai umur 12 tahun. Kalau untuk anak, lebih aman konsultasi dulu ke dokter atau tenaga kesehatan.';
  }
  if (Number.isFinite(age) && age >= 12) {
    return 'Boleh Kak, karena Sukumba bisa dikonsumsi mulai umur 12 tahun. Untuk usia ' + age + ' tahun, tetap diminum sesuai aturan dan sesudah makan ya.';
  }
  return 'Sukumba boleh dikonsumsi mulai umur 12 tahun ya Kak. Untuk usia di bawah 12 tahun, ibu hamil/menyusui, atau punya riwayat penyakit dan sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis.';
}

function isAgeEligibilityQuestion(text) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return false;
  const hasAgeWord = /\b(umur|usia|anak|remaja|dewasa|minimal\s+umur|batas\s+umur)\b/i.test(lower);
  const hasProductOrConsume = /\b(sukumba|minum|konsumsi|dikonsumsi|boleh\s+minum|boleh\s+konsumsi|diperbolehkan)\b/i.test(lower);
  const hasQuestionStyle = /[?]|\b(berapa|boleh|bisa|aman|diperbolehkan|minimal|mulai)\b/i.test(lower);
  return hasAgeWord && hasProductOrConsume && hasQuestionStyle;
}


function isHealthSafetyQuestion(text) {
  const lower = String(text || '').toLowerCase();
  if (!lower) return false;
  const hasProductContext = /\b(sukumba|produk|susu\s+kuda|minum|konsumsi|dikonsumsi|aman|boleh|efek\s+samping|bpom)\b/i.test(lower);
  const sensitiveTopic = /\b(hamil|mengandung|program\s+hamil|promil|menyusui|busui|diabetes|gula\s+darah|kencing\s+manis|jantung|tensi|hipertensi|darah\s+tinggi|ginjal|liver|hati|asam\s+lambung|maag\s+parah|gerd|alergi|obat\s+dokter|obat\s+rutin|minum\s+obat|efek\s+samping|bahaya|sembuh|menyembuhkan|pasti\s+sembuh|jamin\s+sembuh|sembuh\s+total)\b/i.test(lower);
  const questionOrClaim = /[?]|\b(aman|boleh|bisa|apakah|apa|gimana|bagaimana|efek|bahaya|sembuh|menyembuhkan)\b/i.test(lower);
  return sensitiveTopic && (hasProductContext || questionOrClaim);
}

function localHealthSafetyReply(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(pasti\s+sembuh|jamin\s+sembuh|sembuh\s+total|menyembuhkan|obat\s+(diabetes|jantung|tensi|hipertensi|ginjal|liver))\b/i.test(lower)) {
    return 'Sukumba bukan obat dan tidak boleh dijanjikan menyembuhkan penyakit ya Kak. Sukumba bisa diposisikan sebagai ikhtiar/support tubuh. Kalau ada penyakit medis seperti diabetes, jantung, tensi, ginjal/liver, atau sedang terapi dokter, lebih aman konsultasi dulu ke tenaga medis.';
  }
  if (/\b(hamil|mengandung|program\s+hamil|promil|menyusui|busui)\b/i.test(lower)) {
    return 'Untuk ibu hamil, program hamil, atau menyusui, sebaiknya konsultasi dulu ke dokter/bidan sebelum konsumsi Sukumba ya Kak, supaya disesuaikan dengan kondisi ibu dan bayi.';
  }
  if (/\b(jantung|tensi|hipertensi|darah\s+tinggi|ginjal|liver|hati|obat\s+dokter|obat\s+rutin|minum\s+obat)\b/i.test(lower)) {
    return 'Kalau Kakak punya riwayat jantung, tensi tinggi, ginjal/liver, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis ya Kak. Kalau tetap ingin konsumsi, jangan menggantikan obat dokter dan beri jeda 1-2 jam dari obat.';
  }
  if (/\b(diabetes|gula\s+darah|kencing\s+manis)\b/i.test(lower)) {
    return 'Untuk diabetes atau gula darah, sebaiknya lebih hati-hati ya Kak. Sukumba mengandung bahan susu dan ada kandungan alami, jadi porsinya perlu diperhatikan dan lebih aman konsultasi dulu ke dokter, terutama kalau gula darah sedang tidak stabil atau rutin minum obat.';
  }
  if (/\b(alergi|efek\s+samping|bahaya|reaksi)\b/i.test(lower)) {
    return 'Secara umum Sukumba sudah BPOM dan aman dikonsumsi sesuai aturan ya Kak. Tapi kalau Kakak punya alergi susu/bahan tertentu, riwayat penyakit, atau muncul reaksi yang tidak nyaman setelah konsumsi, sebaiknya hentikan dulu dan konsultasi ke tenaga medis.';
  }
  return 'Secara umum Sukumba aman dikonsumsi sesuai aturan dan sudah BPOM ya Kak. Untuk anak di bawah 12 tahun, ibu hamil/menyusui, riwayat penyakit serius, atau sedang minum obat dokter, lebih aman konsultasi dulu ke tenaga medis.';
}

function localDosageReply() {
  return 'Berikut untuk aturan minum SUKUMBA ya Kak.\n\nPemulihan: 2 x 2 sendok makan per hari, sesudah makan.\n\nPenjagaan: 1 x 2 sendok makan per hari.\n\nJika sedang minum obat dokter, beri jeda 1-2 jam ya Kak.';
}

function localConsumptionReply() {
  return "- Larutkan sekitar 2–3 sendok makan ke dalam 150–200 ml air hangat.\n- Aduk hingga rata.\n- Minum 1–2 kali sehari, pagi dan malam hari.\n- Hindari menggunakan air yang terlalu panas agar kandungan nutrisinya tetap terjaga.";
}

function isConsumptionQuestion(text) {
  return /\b(cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh)\b/i.test(String(text || ""));
}
function localCourierReply() {
  return 'Untuk pengiriman biasanya memakai JNE REG ya Kak.';
}

function localShippingEstimateReply() {
  return 'Estimasi pengiriman biasanya sekitar 4-7 hari kerja setelah paket diproses ya Kak. Kalau pesanan Kakak sudah punya resi dan ingin cek posisi paket, boleh kirim nomor order atau nomor resinya.';
}

function isShippingCostQuestion(text) {
  return /\b(cek\s+ongkir|ongkir\s*(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim)\b/i.test(String(text || '').toLowerCase());
}

function inferProvinceFromShippingText(text) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const checks = [
    [/\b(dki\s+jakarta|jakarta)\b/i, 'DKI Jakarta'],
    [/\b(jawa\s+tengah|jateng)\b/i, 'Jawa Tengah'],
    [/\b(jawa\s+barat|jabar)\b/i, 'Jawa Barat'],
    [/\b(jawa\s+timur|jatim)\b/i, 'Jawa Timur'],
    [/\b(di\s+yogyakarta|yogyakarta|jogja)\b/i, 'DI Yogyakarta'],
    [/\b(banten)\b/i, 'Banten'],
    [/\b(bali)\b/i, 'Bali'],
  ];
  for (const [pattern, province] of checks) {
    if (pattern.test(lower)) return province;
  }
  return inferIndonesianProvince(String(text || '').split(/[,;\n]/).map(part => part.trim()).filter(Boolean).pop() || '');
}

function parseShippingLocationForQuote(text) {
  let raw = String(text || '').trim();
  if (!isShippingCostQuestion(raw)) return null;
  raw = raw
    .replace(/\b(?:berapa\s+)?(?:cek\s+ongkir|ongkir(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim)(?:\s+berapa)?\b/ig, ' ')
    .replace(/\b(?:kalau|ke|tujuan|alamat|kirim\s+ke|berapa|nya)\b/ig, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return null;

  const explicit = extractFlexibleOrderLocation(raw, {});
  const province = explicit.province || inferProvinceFromShippingText(raw);
  let district = explicit.district || '';
  let city = explicit.city || '';

  if (!city) {
    const cityMatch = raw.match(/\b(?:kota\s+)?(jakarta\s+(?:timur|barat|utara|selatan|pusat))\b|\b(?:kab(?:upaten)?|kota)\s+([^,;]+?)(?=\s+\b(?:prov(?:insi)?|dki|jawa|banten|bali)\b|[,;]|$)/i);
    if (cityMatch) city = titleCaseFlexibleOrder(cityMatch[1] || cityMatch[2] || '');
  }

  let compact = raw;
  if (province) compact = compact.replace(new RegExp(province.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ');
  compact = compact.replace(/\b(dki\s+jakarta|jawa\s+tengah|jateng|jawa\s+barat|jabar|jawa\s+timur|jatim|di\s+yogyakarta|yogyakarta|jogja|banten|bali)\b/ig, ' ');
  if (city) compact = compact.replace(new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'ig'), ' ');
  compact = compact
    .replace(/\b(?:berapa\s+)?(?:cek\s+ongkir|ongkir(?:nya)?|ongkos\s+kirim|biaya\s+kirim|tarif\s+kirim)(?:\s+berapa)?\b/ig, ' ')
    .replace(/\b(?:kalau|ke|tujuan|alamat|kirim\s+ke|berapa|nya)\b/ig, ' ')
    .replace(/[,;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!city && compact) {
    const tokens = compact.split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      city = titleCaseFlexibleOrder(tokens[tokens.length - 1]);
      compact = tokens.slice(0, -1).join(' ').trim();
    }
  }

  if (!district && compact) district = titleCaseFlexibleOrder(compact);
  if (!district && explicit.village) district = explicit.village;

  if (!province || !city || !district) return null;
  return { district, city, province };
}

function localShippingCostReply(text = '') {
  if (parseShippingLocationForQuote(text)) return '';
  return 'Boleh Kak, saya bantu cek ongkirnya ya. Boleh kirim kecamatan, kabupaten/kota, dan provinsi tujuan dulu?';
}

function compactShippingDestination(location = {}) {
  const parts = [];
  for (const key of ['district', 'city', 'province']) {
    const value = String(location[key] || '')
      .replace(/[?!.]+$/g, '')
      .replace(/\b(?:berapa|ongkir(?:nya)?|nya)\b/ig, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (value && !parts.some(part => part.toLowerCase() === value.toLowerCase())) parts.push(value);
  }
  return parts.join(', ');
}

function shippingQuoteReplyText(location, quote) {
  const shippingCost = quote?.shipping_cost_label || formatRupiahLabel(quote?.shipping_cost || 0);
  const destination = compactShippingDestination(location);
  return `Ongkir ke ${destination} sekitar ${shippingCost} ya Kak. Total pastinya nanti dicek ulang setelah alamat lengkap dan paket final ya.`;
}

function formatRupiahLabel(value) {
  const amount = parseInt(value || 0, 10);
  if (!amount) return 'Dihitung sesuai alamat tujuan';
  return 'Rp' + amount.toLocaleString('id-ID');
}

async function localShippingQuoteReply(text) {
  return '';
  try {
    const quote = await calculateConfirmedOrderTotal({
      district: location.district,
      city: location.city,
      province: location.province,
      quantity: '1',
      payment: 'transfer',
    });
    if (quote && quote.success) return shippingQuoteReplyText(location, quote);
    return `Maaf Kak, ongkir ke ${[location.district, location.city, location.province].filter(Boolean).join(', ')} belum ketemu di sistem. Boleh cek lagi penulisan kecamatan/kota/provinsinya?`;
  } catch (e) {
    log('WARN', `Gagal hitung ongkir lokal: ${e.message}`);
    return 'Maaf Kak, cek ongkirnya belum berhasil sebentar ini. Boleh kirim ulang kecamatan, kab/kota, dan provinsi tujuan?';
  }
}

function extractOrderReference(text) {
  const raw = String(text || '').trim();
  const direct = raw.match(/#?\b(?:oid|order|ord)[-\s]*[a-z0-9-]{4,}\b/i);
  if (direct) return direct[0].trim();
  const compact = raw.match(/\b[A-Z]{2,}\d{4,}[A-Z0-9-]*\b/i);
  return compact ? compact[0].trim() : '';
}

function hasRecentComplaintContext(history = [], profile = {}) {
  if (profile && (profile.active_flow === 'complaint' || ['complaint_detail', 'complaint_evidence', 'complaint_order_ref'].includes(profile.pending_slot))) return true;
  const recent = (history || []).slice(-8).map(item => String(item && item.content || '')).join(' ');
  return /mohon maaf.+kendala|solusi klaim|foto produk|video unboxing|nomor order\/nama penerima|posisi paket|retur\/refund|teruskan ke admin/i.test(recent);
}

function localOperationalComplaintFollowupReply(text, history = [], profile = {}) {
  if (!hasRecentComplaintContext(history, profile)) return '';
  const lower = String(text || '').toLowerCase().trim();
  const orderRef = extractOrderReference(text);
  if (orderRef) {
    return "Terima kasih Kak, nomor ordernya sudah saya terima: " + orderRef + ". Untuk bantu cek kendalanya, boleh kirim foto produk/kemasan dan video unboxing kalau ada ya? CS Syifa teruskan ke admin supaya bisa dicek solusi klaimnya.";
  }
  if (/^(ok|oke|baik|siap|iya|ya|sip|noted|terima\s+kasih|makasih|thanks|thank\s+you)[.!\s]*$/i.test(lower)) {
    return "Siap Kak. Ditunggu foto produk/kemasan atau video unboxingnya ya supaya admin bisa cek kendalanya lebih lengkap.";
  }
  return '';
}

function isOperationalComplaint(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;

  const explicitComplaint = /\b(komplain|complain|kecewa|marah|tidak\s+puas|ga\s+puas|gak\s+puas|nggak\s+puas|buruk|parah|kapok|mengecewakan)\b/i.test(lower);
  const deliveryIssue = /\b(paket|barang|pesanan|order|kiriman)\b.{0,60}\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat|nyasar|hilang|tertahan)\b/i.test(lower)
    || /\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai)\b.{0,60}\b(paket|barang|pesanan|order|kiriman)\b/i.test(lower);
  const itemIssue = /\b(rusak|pecah|bocor|sobek|penyok|cacat|salah\s+kirim|barang\s+salah|kurang|tidak\s+lengkap|ga\s+lengkap|gak\s+lengkap|expired|kadaluarsa|kedaluwarsa)\b/i.test(lower)
    && /\b(paket|barang|produk|pesanan|order|sukumba|box|kemasan)\b/i.test(lower);
  const refundIssue = /\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b/i.test(lower);
  return explicitComplaint || deliveryIssue || itemIssue || refundIssue;
}

function localOperationalComplaintReply(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(rusak|pecah|bocor|sobek|penyok|cacat|salah\s+kirim|barang\s+salah|kurang|tidak\s+lengkap|ga\s+lengkap|gak\s+lengkap|expired|kadaluarsa|kedaluwarsa)\b/i.test(lower)) {
    return 'Mohon maaf ya Kak, CS Syifa bantu cek kendalanya. Boleh kirim nomor order/nama penerima, foto produk atau kemasan, dan video unboxing kalau ada? Saya teruskan ke admin agar bisa dicek untuk solusi klaimnya.';
  }
  if (/\b(belum\s+sampai|tidak\s+sampai|ga\s+sampai|gak\s+sampai|nggak\s+sampai|lama\s+banget|terlambat|telat|nyasar|hilang|tertahan|resi|tracking)\b/i.test(lower)) {
    return 'Mohon maaf ya Kak kalau pengirimannya belum nyaman. Boleh kirim nomor order/nama penerima dan nomor resi kalau sudah ada? CS Syifa teruskan ke admin untuk dicek posisi paketnya.';
  }
  if (/\b(refund|retur|return|uang\s+kembali|balikin\s+uang|ganti\s+barang|klaim|garansi)\b/i.test(lower)) {
    return 'Baik Kak, mohon maaf atas kendalanya. Untuk pengajuan retur/refund/klaim, boleh kirim nomor order, nama penerima, alasan kendala, dan foto atau video pendukungnya ya. CS Syifa teruskan ke admin untuk dicek sesuai prosedur.';
  }
  return 'Mohon maaf ya Kak atas kendalanya. Boleh ceritakan detail masalahnya dan kirim nomor order/nama penerima jika ada? CS Syifa teruskan ke admin supaya bisa dibantu cek dan follow up.';
}

function hasConsultationTopicSignal(text) {
  return /\b(konsultasi|konsul|consult|consul|keluhan|sakit|pegal|linu|ngilu|nyeri|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|burung|ereksi|loyo|vitalitas|cepat\s+keluar|ejakulasi)\b/i.test(String(text || ''));
}

function localConsultationTopicReply(text, history = [], profile = {}) {
  const reply = localConsultationReply(text, history, profile);
  if (!reply) return '';
  return reply
    .replace(/^Baik Kak,\s*/i, '')
    .replace(/^Siap Kak,\s*/i, '')
    .trim();
}

async function localMultiTopicReply(text, history = [], profile = {}, isInOrderFlow = false) {
  const lower = String(text || '').toLowerCase().trim();
  const topics = [];
  const add = (key, reply) => {
    const clean = String(reply || '').trim();
    if (clean && !topics.some(item => item.key === key)) topics.push({ key, reply: clean });
  };

  if (hasConsultationTopicSignal(lower)) add('consultation', localConsultationTopicReply(text, history, profile));
  if (isHealthSafetyQuestion(lower) && !isAgeEligibilityQuestion(lower) && !isSideEffectQuestion(lower)) add('health_safety', localHealthSafetyReply(text));
  if (isAgeEligibilityQuestion(lower)) add('age_eligibility', localAgeEligibilityReply(text));
  if (isSideEffectQuestion(lower)) add('side_effect', localSideEffectReply());
  if (/\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b/i.test(lower)) add('benefit', localBenefitReply());
  if (/\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b/i.test(lower)) add('composition', localCompositionReply());
  if (/\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b/i.test(lower)) add('halal', localHalalReply());
  if (/\b(bpom|legal|izin|terdaftar)\b/i.test(lower)) add('bpom', localBpomReply());
  if (/\b(harga|harganya|berapa\s+harg|promo|paket|diskon|price)\b/i.test(lower)) add('price', await localPriceReply());
  if (/\b(aturan\s+minum|dosis|sehari\s+berapa|berapa\s+kali\s+(minum|konsumsi))\b/i.test(lower)) add('dosage', localDosageReply());
  if (/\b(cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh)\b/i.test(lower)) add('consumption', localConsumptionReply());
  if (isShippingCostQuestion(lower)) add('shipping_cost', localShippingCostReply(lower));
  if (isShippingCourierQuestion(lower)) add('courier', localCourierReply());
  if (isShippingEstimateQuestion(lower)) add('shipping_estimate', localShippingEstimateReply());
  const paymentReply = localPaymentQuestionReply(lower, isInOrderFlow);
  if (paymentReply) add('payment', paymentReply);
  if (isTestimonialRequest(lower)) add('testimony', 'Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.');

  if (topics.length < 2) return '';
  const priority = { consultation: 0, health_safety: 1, age_eligibility: 2, side_effect: 3, benefit: 4, composition: 5, halal: 6, bpom: 7, dosage: 8, consumption: 9, price: 10, payment: 11, shipping_cost: 12, courier: 13, shipping_estimate: 14, testimony: 15 };
  return topics
    .sort((a, b) => (priority[a.key] ?? 99) - (priority[b.key] ?? 99))
    .map(item => item.reply)
    .join('\n.\n');
}

async function localMultiTopicReplyWithFaqs(text, history = [], profile = {}, faqs = []) {
  const lower = String(text || '').toLowerCase().trim();
  const topics = [];
  const media = [];
  const add = (key, reply, faq = null) => {
    const clean = String(reply || '').trim();
    if (!clean || topics.some(item => item.key === key)) return;
    topics.push({ key, reply: clean });
    if (faq && faq.image_url && !media.some(item => item.type === 'faq' && item.id === faq.id)) {
      media.push({ type: 'faq', id: faq.id, name: faq.question, url: faq.image_url, answer: faq.answer || '' });
    }
  };
  const faqReply = (query, fallback) => {
    const match = findBestFaqFirstMatch(query, faqs);
    return { reply: match ? formatFaqFirstReply(match) : fallback, faq: match || null };
  };
  const addFaqTopic = (key, query, fallback) => {
    const result = faqReply(query, fallback);
    add(key, result.reply, result.faq);
  };

  if (hasConsultationTopicSignal(lower)) add('consultation', localConsultationTopicReply(text, history, profile));
  if (isHealthSafetyQuestion(lower) && !isAgeEligibilityQuestion(lower) && !isSideEffectQuestion(lower)) add('health_safety', localHealthSafetyReply(text));
  if (isAgeEligibilityQuestion(lower)) add('age_eligibility', localAgeEligibilityReply(text));
  if (isSideEffectQuestion(lower)) add('side_effect', localSideEffectReply());
  if (/\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b/i.test(lower)) addFaqTopic('benefit', 'Apa manfaat Sukumba untuk kesehatan sendi manfaat khasiat', localBenefitReply());
  if (/\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b/i.test(lower)) addFaqTopic('composition', 'komposisinya apa aja komposisi kandungan bahan Sukumba', localCompositionReply());
  if (/\b(halal|haram|mui|sertifikat\s+halal|label\s+halal)\b/i.test(lower)) addFaqTopic('halal', 'halal sertifikat halal MUI Sukumba', localHalalReply());
  if (/\b(bpom|legal|izin|terdaftar)\b/i.test(lower)) addFaqTopic('bpom', 'BPOM legal izin terdaftar Sukumba', localBpomReply());
  if (/\b(harga|harganya|berapa\s+harg|promo|paket|diskon|price)\b/i.test(lower)) addFaqTopic('price', 'harga promo paket Sukumba', await localPriceReply());
  if (/\b(aturan\s+minum|dosis|sehari\s+berapa|berapa\s+kali\s+(minum|konsumsi))\b/i.test(lower)) addFaqTopic('dosage', 'Aturan Minum dosis konsumsi Sukumba', localDosageReply());
  if (/\b(cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh)\b/i.test(lower)) addFaqTopic('consumption', 'cara konsumsi cara minum seduh Sukumba', localConsumptionReply());
  if (isShippingCostQuestion(lower)) add('shipping_cost', localShippingCostReply(lower));
  if (isShippingCourierQuestion(lower)) add('courier', localCourierReply());
  if (isShippingEstimateQuestion(lower)) add('shipping_estimate', localShippingEstimateReply());
  if (isTestimonialRequest(lower)) add('testimony', 'Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.');

  if (topics.length < 2) return { reply: '', media: [] };
  const priority = { consultation: 0, health_safety: 1, age_eligibility: 2, side_effect: 3, benefit: 4, composition: 5, halal: 6, bpom: 7, dosage: 8, consumption: 9, price: 10, shipping_cost: 11, courier: 12, shipping_estimate: 13, testimony: 14 };
  const reply = topics
    .sort((a, b) => (priority[a.key] ?? 99) - (priority[b.key] ?? 99))
    .map(item => item.reply)
    .join('\n.\n');
  return { reply, media };
}

function isTestimonialRequest(text) {
  return /\b(testimoni|testimomi|testimonial|review|ulasan|bukti|hasil)\b/i.test(String(text || ""));
}

function isProductPhotoRequest(text) {
  const lower = String(text || "").toLowerCase();
  const mediaWords = "(?:foto|photo|gambar|pict|pic|katalog|lihat|liat|tampak|bentuk|kemasan(?:nya)?|packaging)";
  const productWords = "(?:produk(?:nya)?|sukumba|box(?:nya)?|kemasan(?:nya)?|barang(?:nya)?)";
  return new RegExp("\\b" + mediaWords + "\\b.{0,50}\\b" + productWords + "\\b", "i").test(lower)
    || new RegExp("\\b" + productWords + "\\b.{0,50}\\b" + mediaWords + "\\b", "i").test(lower);
}

function productPhotoReply(text, history = [], profile = {}) {
  const recent = (history || []).slice(-8).map(item => String(item.content || "")).join(" ").toLowerCase();
  const profileText = String(Object.values(profile || {}).join(" ")).toLowerCase();
  const context = recent + " " + profileText;
  if (/\b(order|pesan|pemesanan|awaiting_order_form|order_form)\b/i.test(context)) {
    return "Boleh Kak, ini foto produk Sukumba ya. Kalau cocok, Kakak bisa lanjut pilih 1 box atau 2 box.";
  }
  if (/\b(komplain|complaint|kendala|rusak|pecah|bocor|salah\s+kirim|klaim|retur|refund|bukti\s+kendala|video\s+unboxing)\b/i.test(context)) {
    return "Boleh Kak, ini foto produk Sukumba ya. Kalau yang Kakak maksud foto untuk kendala pesanan, boleh kirim foto paket/produknya juga ya.";
  }
  if (/\b(manfaat|khasiat|sendi|pegal|linu|nyeri)\b/i.test(context)) {
    return "Boleh Kak, ini foto produk Sukumba sekaligus ringkasan manfaatnya ya.";
  }
  return "Boleh Kak, ini foto produk Sukumba ya.";
}

async function selectProductPhotoMedia() {
  try {
    const [pRes, fRes] = await Promise.all([
      axios.get(ADMIN_URL + "/api/public/products", axiosConfig),
      axios.get(ADMIN_URL + "/api/public/faqs", axiosConfig)
    ]);
    const products = Array.isArray(pRes.data) ? pRes.data : [];
    const faqs = Array.isArray(fRes.data) ? fRes.data : [];
    const product = products.filter(isSukumbaProduct).find(item => item.image_url);
    if (product) return { type: "product", id: product.id, name: product.name, url: product.image_url };
    const faq = faqs.find(item => item.image_url && /\b(manfaat|sukumba|sendi|produk|kemasan)\b/i.test(String((item.question || "") + " " + (item.answer || "") + " " + (item.image_url || ""))));
    if (faq) return { type: "faq", id: faq.id, name: faq.question, url: faq.image_url, answer: faq.answer || "" };
  } catch (e) {
    log("WARN", "Gagal ambil media foto produk: " + e.message);
  }
  return null;
}

function productPackagingReply() {
  const gram = String(process.env.SUKUMBA_BOX_CONTENT_GRAM || '200').trim();
  if (gram) {
    const gramText = /\b(gr|gram)\b/i.test(gram) ? gram : `${gram} gram`;
    return `Isi 1 box SUKUMBA ${gramText}, Kak. Aturan minumnya 2 x 2 sendok makan per hari sesudah makan untuk pemulihan.`;
  }
  return 'Untuk isi/berat per box SUKUMBA, data gramnya belum tercantum di sistem saya, Kak. Supaya tidak salah info, saya cekkan dulu ke admin ya.';
}

function isVideoUrl(url) {
  return /\.(mp4|mov|webm)(\?.*)?$/i.test(String(url || ''));
}

function mediaUrl(url) {
  const raw = String(url || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${ADMIN_URL}${raw}`;
}

async function sendCatalogMedia(sock, from, item) {
  const url = mediaUrl(item.url);
  const caption = item.type === 'faq' ? undefined : (item.name || 'Testimoni SUKUMBA');
  if (isVideoUrl(item.url)) {
    await sendMessageWithDelay(sock, from, { video: { url }, caption });
  } else {
    await sendMessageWithDelay(sock, from, { image: { url }, caption });
  }
}

function isShortPurchaseRequest(text) {
  const lower = String(text || "").toLowerCase().trim().replace(/[.!?]+$/g, "");
  return ["beli", "pesan", "pesen", "order", "checkout", "co", "mau", "ambil"].includes(lower);
}

function isOrderStartTemplateRequest(text) {
  return isExplicitOrderRequest(text);
}

function lastAssistantHasProductContext(history = []) {
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  return !!(lastAI && /sukumba|susu\s+kuda|info\s+manfaat|cara\s+minum|vitalitas|stamina|produk/i.test(lastAI.content || ''));
}

function hasPostOrderContext(history = [], profile = {}) {
  if (profile && profile.active_flow === 'post_order') return true;
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  return !!(lastAI && /pesanan\s+berhasil\s+diterima|terima\s+kasih\s+telah\s+memesan|order\s+id\s*:\s*#?\d+/i.test(lastAI.content || ''));
}

function hasLocalTemplateSignal(text, history = [], profile = {}) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  if (hasPostOrderContext(history, profile) && /^(ok|oke|baik|siap|iya|ya|sip|noted)[.!?]*$/i.test(lower)) return true;
  if (localOperationalComplaintFollowupReply(lower, history, profile)) return true;
  if (isOperationalComplaint(lower)) return true;
  if (localPaymentQuestionReply(lower)) return true;
  if (isShortProductRequest(lower) || isProductPackagingQuestion(lower) || isShippingEstimateQuestion(lower) || isTestimonialRequest(lower)) return true;
  if (isShortPurchaseRequest(lower) && (lastAssistantHasProductContext(history) || (profile && profile.active_flow === 'product') || hasPostOrderContext(history, profile))) return true;
  if (/^(assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi)(\s+(kak|min|admin|cs))?[.!?]*$|^(p|min|kak|sis|gan)[.!?]*$/i.test(lower)) return true;
  if (/\b(nama\s+kamu\s+siapa|kamu\s+siapa|ini\s+siapa|dengan\s+siapa|admin\s+siapa|cs\s+siapa|bot\s+apa)\b/i.test(lower)) return true;
  if (/\b(jualan|produk|jual\s+apa|menjual|harga|harganya|khasiat|manfaat|kandungan|cara\s+minum|aturan\s+minum|dosis|promo|ongkir|cod|sukumba|info\s+produk|isi|netto|berat|gram|gr|sachet|bungkus|box|testimoni|testimonial|review|ulasan|bukti|hasil|pengiriman|kirim|sampai|estimasi)\b/i.test(lower)) return true;
  if (/\bcara\s+(beli|pesan|pesen|order|pemesanan)\b|\b(beli|pesan|pesen|order|pemesanan)\s+(gimana|bagaimana|gmn|gmna|caranya)\b/i.test(lower)) return true;
  if (/\b(konsultasi|konsul|consult|consul|keluhan|stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas|burung|ereksi|loyo|vitalitas|cepat keluar|ejakulasi)\b/i.test(lower)) return true;
  if (isExplicitOrderRequest(lower)) return true;
  return false;
}

async function localTemplateReply(text, history = [], profile = {}, isInOrderFlow = false) {
  return '';
}

function isOrderSessionSideQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return false;
  const asksProduct = /\b(manfaat(nya)?|khasiat(nya)?|fungsi(nya)?|kegunaan(nya)?|buat\s+apa|efek\s+samping|aman|bpom|legal|halal|komposisi|kandungan|bahan|cara\s+(minum|konsumsi|pakai|seduh)|aturan\s+minum|dosis|harga|harganya|promo|paket|testimoni|testimonial|review|ulasan|bukti|hasil)\b/i.test(lower);
  const asksShipping = isShippingCostQuestion(lower) || isShippingCourierQuestion(lower) || isShippingEstimateQuestion(lower);
  const asksPayment = Boolean(localPaymentQuestionReply(lower));
  const hasQuestionStyle = /[?]|\b(apa|apakah|berapa|gimana|bagaimana|boleh|bisa|aman|ada|pakai|pake|cek|tanya)\b/i.test(lower);
  const looksLikeFormData = /\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b|\b(jl|jln|jalan|rt|rw|kel|kelurahan|desa|kec|kecamatan|kab|kabupaten|kota|prov|provinsi)\b/i.test(lower);
  return !looksLikeFormData && hasQuestionStyle && (asksProduct || asksShipping || asksPayment);
}

function localOrderFormReply(intro = '', prefill = {}) {
  const form = normalizedPromoGreetingReply(prefill);
  return intro ? `${intro}\n\n${form}` : form;
}



async function localPackageOrderPrefill(text) {
  const lower = String(text || '').toLowerCase().trim();
  const hasPackage = /\b(1|satu|2|dua)\s*(box|bok|paket)?\b/i.test(lower);
  const hasPayment = /\b(cod|bayar\s+di\s+tempat|tf|trf|transfer)\b/i.test(lower);
  if (!hasPackage && !hasPayment) return {};

  const payment = /\b(cod|bayar\s+di\s+tempat)\b/i.test(lower) ? 'COD' : (/\b(tf|trf|transfer)\b/i.test(lower) ? 'TRF' : '');
  if (!hasPackage) return payment ? { payment } : {};

  const isTwoBox = /\b(2|dua)\s*(box|bok|paket)?\b/i.test(lower);
  const quantity = isTwoBox ? '2' : '1';
  const item = await getDashboardPackagePrice(quantity);
  const price = item.price;
  const productName = item.name || `SUKUMBA ${quantity} box`;
  const prefill = {
    quantity,
    product: `${productName} - ${price}`,
    package: `${quantity} box`,
    packageLabel: `${productName} - ${price}`,
    total: price,
    order_subtotal: price,
  };
  if (payment) prefill.payment = payment;
  return prefill;
}

function localPackageOrderReply(text) {
  return '';
}


function localTransferInfoReply() {
  return `Bisa transfer ke rekening berikut ya Kak:

BCA a.n. ARYANNA HASNA KHUMAIRA
0463343991

Kalau sudah transfer, boleh kirim bukti transaksinya di sini ya Kak.`;
}

function localTransferFollowupReply() {
  return 'Siap Kak, terima kasih. Setelah transfer, boleh kirim bukti transaksinya di sini ya. Nanti CS Syifa bantu teruskan untuk diproses.';
}

function localPaymentQuestionReply(text, isInOrderFlow = false) {
  const lower = String(text || '').toLowerCase().trim();
  const hasPayment = /\b(cod|bayar\s+di\s+tempat|tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening|pembayaran)\b/i.test(lower);
  const wantsCod = /\b(cod|bayar\s+di\s+tempat)\b/i.test(lower);
  const wantsTransfer = /\b(tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  const asksAccount = /[?]/.test(lower) || /\b(kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  const transferFollowup = wantsTransfer && /\b(baik|ok|oke|siap|iya|ya|segera|nanti|besok|saya|aku|akan|mau|habis\s+ini|setelah\s+ini|sudah|udah)\b/i.test(lower);
  const asksPayment = hasPayment && (asksAccount || /\b(bisa|ngga|nggak|ga|gak|boleh|ada|tersedia|pakai|pake|support|gimana|bagaimana|cek|tanya)\b/i.test(lower));
  if (transferFollowup && !asksAccount) return localTransferFollowupReply();
  if (!asksPayment) return '';

  const followUpCod = isInOrderFlow
    ? 'Silakan lanjut isi form ordernya ya Kak. Di bagian TF/COD tulis COD.'
    : 'Kalau Kakak mau order, boleh pilih paket 1 box atau 2 box dulu.';

  const followUpGeneral = isInOrderFlow
    ? 'Silakan lanjut lengkapi form ordernya ya Kak.'
    : 'Kalau Kakak mau order, CS Syifa bantu arahkan pilih paket dan cek totalnya.';

  if (wantsCod && wantsTransfer) {
    return 'Bisa Kak, pembayaran tersedia COD dan transfer. Untuk COD, totalnya nanti dihitung setelah alamat lengkap karena ongkir menyesuaikan wilayah.\n\n' + localTransferInfoReply();
  }
  if (wantsCod) {
    return `Bisa COD ya Kak. Total COD nanti dihitung setelah alamat lengkap karena ongkir menyesuaikan wilayah.\n\n${followUpCod}`;
  }
  if (wantsTransfer) {
    return localTransferInfoReply();
  }
  return `Bisa Kak, pembayaran tersedia COD dan transfer. ${followUpGeneral}`;
}

function promoGreetingOpening(text) {
  return 'Hallo Kak, salam kenal ini dengan CS Syifa.';
}


function localGreetingReply(text) {
  return normalizedPromoGreetingReply();
}

async function localSafeFallbackReply(text, history = [], profile = {}, isInOrderFlow = false) {
  const lower = String(text || '').toLowerCase().trim();
  if (isDirectConsultationStartRequest(lower)) {
    return directConsultationStartReply();
  }
  const complaintFollowupReply = localOperationalComplaintFollowupReply(text, history, profile);
  if (complaintFollowupReply) return complaintFollowupReply;
  if (hasPostOrderContext(history, profile) && /^(ok|oke|baik|siap|iya|ya|sip|noted)[.!?]*$/i.test(lower)) {
    return 'Baik Kak, terima kasih. CS Syifa teruskan pesanan Kakak ke tim kami ya.';
  }
  if (isOperationalComplaint(lower)) {
    return localOperationalComplaintReply(lower);
  }
  const multiTopicReply = await localMultiTopicReply(text, history, profile, isInOrderFlow);
  if (multiTopicReply) return multiTopicReply;
  if (isAgeEligibilityQuestion(lower)) {
    return localAgeEligibilityReply(text);
  }
  if (isHealthSafetyQuestion(lower) && !isSideEffectQuestion(lower)) {
    return localHealthSafetyReply(text);
  }
  const packageOrderReply = localPackageOrderReply(lower);
  if (packageOrderReply) return packageOrderReply;
  const paymentQuestionReply = localPaymentQuestionReply(lower, isInOrderFlow);
  if (paymentQuestionReply) return paymentQuestionReply;
  if (isPackageRecommendationRequest(lower)) {
    return localPackageRecommendationReply(text, history, profile);
  }
  const consultationReply = localConsultationReply(text, history, profile);
  if (consultationReply) return consultationReply;
  if (isShortProductRequest(lower)) {
    return 'Sukumba adalah susu kuda Sumbawa/herbal, Kak. Manfaatnya dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu. Diminum 2x sehari sesudah makan. Kakak mau info cara minum atau harga promonya?';
  }
  if (isProductPackagingQuestion(lower)) {
    return productPackagingReply();
  }
  if (isShippingEstimateQuestion(lower)) {
    return localShippingEstimateReply();
  }
  if (isTestimonialRequest(lower)) {
    return 'Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.';
  }
  if (isShortPurchaseRequest(lower) && (lastAssistantHasProductContext(history) || (profile && profile.active_flow === 'product') || hasPostOrderContext(history, profile))) {
    return localOrderFormReply();
  }
  if (isPackageRecommendationRequest(lower)) {
    return localPackageRecommendationReply(text, history, profile);
  }
  if (/^(assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|semangat\s+pagi)(\s+(kak|min|admin|cs))?[.!?]*$|^(p|min|kak|sis|gan)[.!?]*$/i.test(lower)) {
    return localGreetingReply(text);
  }
  if (/\b(nama\s+kamu\s+siapa|kamu\s+siapa|ini\s+siapa|dengan\s+siapa|admin\s+siapa|cs\s+siapa|bot\s+apa)\b/i.test(lower)) {
    if (/\b(konsultasi|konsul|consult|consul)\b/i.test(lower)) {
      return 'Saya CS Sukumba, Kak. Boleh, ceritain pelan-pelan dulu keluhan atau tujuan konsultasinya apa?';
    }
    return 'Saya CS Sukumba, Kak. Saya bantu info produk dan konsultasi seputar stamina/kesehatan pria dengan bahasa yang tetap nyaman.';
  }
  if (/\b(jualan|produk|jual\s+apa|menjual|harga|harganya|khasiat|manfaat|kandungan|cara\s+minum|aturan\s+minum|dosis|promo|ongkir|cod|sukumba|info\s+produk|isi|netto|berat|gram|gr|sachet|bungkus|box|testimoni|testimonial|review|ulasan|bukti|hasil|pengiriman|kirim|sampai|estimasi|kurir|ekspedisi)\b/i.test(lower)) {
    if (isShippingCostQuestion(lower)) {
      return localShippingCostReply(lower);
    }
    if (isShippingCourierQuestion(lower) && !isShippingEstimateQuestion(lower)) {
      return localCourierReply();
    }
    if (isShippingEstimateQuestion(lower)) {
      return localShippingEstimateReply();
    }
    if (/\b(harga|harganya|berapa\s+harg|promo|paket)\b/i.test(lower)) {
      if (/\b(1|satu)\s*(box|bok|paket)?\b/i.test(lower)) { const item = await getDashboardPackagePrice('1'); return `Harga ${item.name || '1 box SUKUMBA'} ${item.price} ya Kak. Kalau Kakak mau lebih hemat, boleh cek juga paket lain yang tersedia.`; }
      if (/\b(2|dua)\s*(box|bok|paket)?\b/i.test(lower)) { const item = await getDashboardPackagePrice('2'); return `Harga ${item.name || '2 box SUKUMBA'} ${item.price} ya Kak. Kalau mau, CS Syifa bisa bantu cek ongkir sesuai alamat Kakak.`; }
      return await localPriceReply();
    }
    if (isProductPackagingQuestion(lower)) {
      return productPackagingReply();
    }
    if (isShippingEstimateQuestion(lower)) {
      return localShippingEstimateReply();
    }
    if (isTestimonialRequest(lower)) {
      return 'Boleh Kak, saya kirimkan testimoni customer SUKUMBA ya.';
    }
    if (/\b(cara\s+minum|aturan\s+minum|dosis|minum|konsumsi)\b/i.test(lower)) {
      return 'Sukumba diminum 2x sehari sesudah makan, Kak. Bentuknya susu kuda Sumbawa/herbal, sebagai support stamina dan kondisi tubuh.';
    }
    if (isShippingCostQuestion(lower)) {
      return localShippingCostReply(lower);
    }
    if (/\b(harga|harganya|berapa\s+harg|promo|paket)\b/i.test(lower)) {
      return await localPriceReply();
    }
    return 'Sukumba adalah susu kuda Sumbawa/herbal, Kak. Manfaatnya dapat menjadi ikhtiar untuk membantu meredakan peradangan sendi, menguatkan tulang dan sendi, melenturkan otot dan sendi, membantu mengurangi rasa nyeri, serta meredakan pegal linu. Diminum 2x sehari sesudah makan. Kakak mau info cara minum atau harga promonya?';
  }
  if (/\bcara\s+(beli|pesan|pesen|order|pemesanan)\b|\b(beli|pesan|pesen|order|pemesanan)\s+(gimana|bagaimana|gmn|gmna|caranya)\b/i.test(lower)) {
    return await orderHowToReply();
  }
  if (/\b(konsultasi|konsul|consult|consul|keluhan|stamina|burung|ereksi|loyo|vitalitas|cepat keluar|ejakulasi)\b/i.test(lower)) {
    return localConsultationReply(text, history, profile) || 'Boleh Kak, saya bantu konsultasi. Keluhan yang paling terasa apa ya: stamina mudah drop, pegal/linu, atau vitalitas pria?';
  }
  if (isExplicitOrderRequest(lower)) {
    return await orderHowToReply();
  }
  return 'Maaf Kak, koneksi sistem sedang kurang stabil. Tapi saya tetap bantu: mau info produk Sukumba atau konsultasi dulu?';
}

function isOfferAcceptance(text, history) {
  const lower = text.toLowerCase().trim().replace(/[.!?]+$/g, '');
  const accepted = ['ok coba', 'oke coba', 'iya coba', 'ya coba', 'boleh coba', 'saya coba', 'coba kak', 'coba dulu', 'boleh', 'ok', 'oke', 'ya', 'iya'].includes(lower)
    || /\b(coba|boleh|ok|oke|iya|ya)\b.*\b(sukumba|produk|paket)\b/i.test(lower);
  if (!accepted) return false;
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  return !!(lastAI && /ingin mencoba|mau mencoba|coba sukumba|mencoba sukumba|mulai dari|paket|program|order|pesan|produk kami/i.test(lastAI.content || ''));
}

function hasMaleHealthConsultationContext(history, profile) {
  if (profile && profile.active_flow === 'consultation') return true;
  if (profile && profile.conversation_mode === 'consultation' && /^ask_(complaint|age_duration|risk_factors|lifestyle|bp)$/.test(profile.last_question_id || '')) return true;
  if (profile && (profile.complaint || profile.complaint_detail || profile.duration)) return true;
  if (profile && /vitalitas|ereksi|stamina pria|stamina hubungan|keluhan|diabetes|tensi|jantung|rokok|stres|konsultasi/i.test(profile.summary || '')) return true;
  return history.slice(-8).some(h =>
    h.role === 'assistant' &&
    /vitalitas|ereksi|stamina hubungan|keluhan|usia kak|diabetes|tensi|jantung|pola tidur|rokok|stres|konsultasi/i.test(h.content || '')
  );
}

function shouldStartOrderFlow(text, history, profile) {
  const lastAI = [...history].reverse().find(h => h.role === 'assistant');
  const aiAskedOrderData = lastAI && /nama lengkap|nama penerima|nomor hp|alamat lengkap|data order|data pesanan/i.test(lastAI.content || '');
  if (isOfferAcceptance(text, history)) return true;
  if (aiAskedOrderData && isExplicitOrderRequest(text)) return true;
  if (hasMaleHealthConsultationContext(history, profile)) return isExplicitOrderRequest(text);
  return isExplicitOrderRequest(text);
}

function detectByKeyword(text, history) {
  const lower = text.toLowerCase().trim();
  if (CANCEL_KEYWORDS.some(kw => lower.includes(kw))) return 'cancel';
  if (ORDER_STATUS_KEYWORDS.some(kw => lower.includes(kw))) return 'order_status';
  if (isExplicitOrderRequest(text)) return 'order';
  if (isOfferAcceptance(text, history)) return 'order';
  if (ORDER_KEYWORDS.some(kw => lower.includes(kw)) && !hasMaleHealthContext(lower)) return 'order';
  const shortAffirm = ['boleh', 'boleh deh', 'gas beli', 'gas pesen', 'gas order', 'yuk beli', 'yuk pesen', 'yuk order', 'mau beli', 'mau pesen', 'mau order', 'mo beli', 'mo pesen', 'mo order', 'pesen dong', 'beli dong', 'order dong', 'pesan dong', 'setuju beli', 'setuju pesan', 'deal beli', 'deal', 'lanjut pesan', 'lanjut order', 'iya beli', 'iya pesen', 'iya order', 'oke beli', 'oke pesen', 'oke order', 'ok beli', 'ok pesen', 'ok order'];
  const isAffirm = shortAffirm.some(kw => lower === kw || lower === kw + '!' || lower === kw + '.');
  if (isAffirm && history.length > 0) {
    const lastAI = [...history].reverse().find(h => h.role === 'assistant');
    if (lastAI && /mau pesan|mau beli|mau order|ketik.*pesan|ingin memesan|tertarik.*beli|pesan.*sekarang/i.test(lastAI.content)) return 'order';
  }
  return null;
}

async function detectByAI(text, history) {
  try {
    const res = await axios.post(`${AI_URL}/detect-intent`, { message: text, history }, { ...axiosConfig, timeout: 8000 });
    return res.data.intent || 'general';
  } catch (e) { return 'general'; }
}

async function detectIntent(text, history) {
  const kw = detectByKeyword(text, history);
  if (kw) { log('INFO', `Keyword intent: ${kw}`); return kw; }
  const ai = await detectByAI(text, history);
  log('INFO', `AI intent: ${ai}`);
  return ai;
}

async function markIncomingMessageRead(sockRef, msg, senderNumber) {
  if (!sockRef || !msg?.key) return false;
  try {
    await sockRef.readMessages([msg.key]);
    log('INFO', `WA read dulu sebelum analisis konteks ${senderNumber} messageId=${msg.key.id || '-'}`);
    return true;
  } catch (e) {
    log('WARN', `Gagal mark read sebelum analisis konteks ${senderNumber}: ${e.message}`);
    return false;
  }
}

function previewForContext(value, maxLength = 220) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function buildPreReplyContextAnalysis({ combinedText, batchMessages = [], dbHistory = [], profile = {}, hasOrderSession = false }) {
  const lower = String(combinedText || '').toLowerCase();
  const lastAssistant = [...(dbHistory || [])].reverse().find(item => item?.role === 'assistant')?.content || '';
  const likelyIntent = detectByKeyword(combinedText, dbHistory || []) || 'contextual';
  const signals = [];
  if (hasOrderSession) signals.push('order_session_active');
  if (isOperationalComplaint(combinedText) || hasRecentComplaintContext(dbHistory, profile)) signals.push('complaint_context');
  if (isShippingCostQuestion(combinedText) || isShippingEstimateQuestion(combinedText) || isShippingCourierQuestion(combinedText)) signals.push('shipping_context');
  if (isTestimonialRequest(combinedText)) signals.push('testimonial_request');
  if (isProductPackagingQuestion(combinedText) || isFaqFirstProductQuestion(combinedText) || isShortProductRequest(combinedText)) signals.push('product_question');
  if (hasMaleHealthContext(lower) || hasConsultationOnlySignal(lower) || profile?.active_flow === 'consultation' || profile?.conversation_mode === 'consultation') signals.push('consultation_context');
  if (shouldStartOrderFlow(combinedText, dbHistory || [], profile || {})) signals.push('order_ready_or_requested');
  try {
    if (parseStructuredOrderForm(combinedText)) signals.push('order_form_like_message');
  } catch (e) { }

  return {
    message_count: Array.isArray(batchMessages) ? batchMessages.length : 1,
    current_text_preview: previewForContext(combinedText, 300),
    history_count: Array.isArray(dbHistory) ? dbHistory.length : 0,
    last_assistant_preview: previewForContext(lastAssistant, 260),
    active_flow: profile?.active_flow || 'none',
    active_stage: profile?.active_stage || 'none',
    pending_slot: profile?.pending_slot || 'none',
    last_question_id: profile?.last_question_id || 'none',
    likely_intent: likelyIntent,
    signals: signals.length ? signals : ['general_context'],
  };
}

function formatPreReplyContextAnalysis(analysis) {
  if (!analysis) return '';
  const signals = (analysis.signals || []).join(', ');
  return [
    'ANALISIS KONTEKS SEBELUM MENJAWAB:',
    `- Jumlah pesan customer dalam batch: ${analysis.message_count}`,
    `- Pesan terbaru/gabungan: ${analysis.current_text_preview || '-'}`,
    `- Riwayat terbaca: ${analysis.history_count} pesan`,
    `- Balasan AI terakhir: ${analysis.last_assistant_preview || '-'}`,
    `- State customer: flow=${analysis.active_flow}, stage=${analysis.active_stage}, pending=${analysis.pending_slot}, last_question=${analysis.last_question_id}`,
    `- Dugaan konteks/intent: ${analysis.likely_intent}`,
    `- Sinyal terdeteksi: ${signals}`,
    'Instruksi: pahami analisis ini dulu sebelum menjawab. Jangan mengulang pertanyaan yang sudah dijawab customer, lanjutkan dari konteks terakhir, dan jawab sesuai kebutuhan pesan terbaru.'
  ].join('\n');
}

// ------------------------------------------------------------------
// 6. CLOSINGAN HANDLER
// ------------------------------------------------------------------
async function handleClosingan(from, text, senderNumber) {
  const cleanText = text.replace(/#closingan/gi, '').trim();
  if (!cleanText) {
    await sock.sendMessage(from, { text: 'âŒ Teks closingan kosong.' });
    return;
  }
  log('INFO', `Closingan dari ${senderNumber}`);

  try {
    const parseRes = await axios.post(`${AI_URL}/parse-closing`, { text: cleanText }, { ...axiosConfig, timeout: 15000 });
    if (!parseRes.data.success) throw new Error(parseRes.data.error);
    const d = parseRes.data.data;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    const saveRes = await axios.post(`${ADMIN_URL}/api/closings`, {
      timestamp: now, created_at: now,
      user_wa: senderNumber, raw_text: cleanText,
      ...d, status: 'draft', source: 'WA'
    }, axiosConfig);

    const closingId = saveRes.data.id;
    const val = d.nilai_cod ? `COD: Rp ${d.nilai_cod}` : `TRF: Rp ${d.harga_non_cod || '?'}`;

    await sock.sendMessage(from, {
      text: `âœ… *Closingan #${closingId} tersimpan!*\n\nðŸ‘¤ ${d.nama || '?'}\nðŸ“± ${d.telepon || '?'}\nðŸ“ ${(d.alamat || '?').substring(0, 50)}...\nðŸ“¦ ${d.produk || '?'} Ã— ${d.qty || 1}\nðŸ’° ${val}\n\n_Cek di Admin Panel â†’ tab Closings_`
    });
    log('INFO', `Closingan #${closingId} saved`);
  } catch (e) {
    log('ERROR', `Closingan error: ${e.message}`);
    await sock.sendMessage(from, { text: `âŒ Gagal parse closingan: ${e.message}` });
  }
}

// ------------------------------------------------------------------
// 7. ORDER FLOW
// ------------------------------------------------------------------
function isOrderFlowExitRequest(text) {
  const lower = String(text || '').toLowerCase().trim();
  const normalized = lower.replace(/[.!?]+$/g, '');
  if (['test', 'tes', 'testing', 'cek', 'cek ai', 'uji coba', 'stop', 'berhenti', 'selesai', 'akhiri', 'keluar', 'reset'].includes(normalized)) return true;
  return /\b(batal|cancel|batalkan|gak jadi|ga jadi|nggak jadi|tidak jadi|stop order|akhiri order|selesai order)\b/i.test(lower);
}


function isOrderPaymentQuestion(text) {
  const lower = String(text || '').toLowerCase().trim();
  return /\b(cod|bayar\s+di\s+tempat|tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening|pembayaran)\b/i.test(lower)
    && (/[?]/.test(lower) || /\b(bisa|boleh|minta|mintak|kirim|kirimkan|share|ada|tersedia|pakai|pake|support|gimana|bagaimana|kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|baik|ok|oke|siap|iya|ya|segera|nanti|besok|akan|sudah|udah)\b/i.test(lower));
}

function orderPaymentQuestionReply(text, session) {
  const lower = String(text || '').toLowerCase().trim();
  const wantsCod = /\b(cod|bayar\s+di\s+tempat)\b/i.test(lower);
  const wantsTransfer = /\b(tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  session.data = session.data || {};
  const prefill = session.data.order_prefill || {};
  if (wantsCod && !prefill.payment) prefill.payment = 'COD';
  if (wantsTransfer && !prefill.payment) prefill.payment = 'TRF';
  if (Object.keys(prefill).length) session.data.order_prefill = prefill;
  const asksAccount = /[?]/.test(lower) || /\b(kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  const transferFollowup = wantsTransfer && /\b(baik|ok|oke|siap|iya|ya|segera|nanti|besok|saya|aku|akan|mau|habis\s+ini|setelah\s+ini|sudah|udah)\b/i.test(lower);
  if (transferFollowup && !asksAccount) return localTransferFollowupReply();

  if (wantsCod && wantsTransfer) {
    return 'Bisa Kak, pembayaran tersedia COD dan transfer. Untuk COD, totalnya nanti dihitung setelah alamat lengkap karena ongkir menyesuaikan wilayah.\n\n' + localTransferInfoReply();
  }
  if (wantsCod) {
    return 'Bisa COD ya Kak. Total COD nanti dihitung setelah alamat lengkap karena ongkir menyesuaikan wilayah.\n\nSilakan lanjut isi form ordernya ya Kak. Di bagian TF/COD tulis COD.';
  }
  if (wantsTransfer) {
    return localTransferInfoReply();
  }
  return 'Bisa Kak, pembayaran tersedia COD dan transfer.\n\nSilakan lanjut isi form ordernya ya Kak. Di bagian TF/COD tinggal tulis pilihan Kakak.';
}

function isClearlyNotAddress(text) {
  const lower = String(text || '').toLowerCase().trim().replace(/[.!?]+$/g, '');
  if (!lower) return true;
  if (['test', 'tes', 'testing', 'cek', 'halo', 'hai', 'p', 'ok', 'oke', 'iya', 'ya'].includes(lower)) return true;
  return lower.length < 8 && !/\d/.test(lower);
}

async function handleOrderFlow(from, text, sock, senderNumber) {
  const session = orderSessions[from];
  if (!session) return;

  session.lastActivity = Date.now();
  persistOrderSessions();

  const step = session.step;
  let reply = '';

  if (step !== 'confirm' && isOrderFlowExitRequest(text)) {
    removeOrderSession(from);
    await sendMessageWithDelay(sock, from, { text: 'Baik Kak, sesi order CS Syifa hentikan dulu ya. Kalau mau lanjut lagi, tinggal ketik cara order atau mau order.' });
    return;
  }

  if (step !== 'confirm' && isClosingThanksReply(text)) {
    removeOrderSession(from);
    await sendMessageWithDelay(sock, from, { text: 'Sama-sama Kak. Kalau nanti mau lanjut order, tinggal kirim formnya yang lengkap atau ketik cara order ya.' });
    return;
  }

  if (step !== 'confirm' && step !== 'revision_confirm' && isOrderPaymentQuestion(text)) {
    reply = orderPaymentQuestionReply(text, session);
    session.lastActivity = Date.now();
    persistOrderSessions();
    await sendMessageWithDelay(sock, from, { text: reply });
    return;
  }

  if (step === 'form_partial') {
    // Disabled in favor of AI-Service parsing
    // Fall through to API processing
  }

  if (step === 'revision_confirm') {
    if (isRevisionApproval(text)) {
      try {
        reply = await applyOrderRevisionDraft(from, session, sock, senderNumber);
      } catch (e) {
        log('ERROR', `Gagal apply revisi order: ${e.message}`);
        reply = e.response?.data?.error || 'Maaf Kak, revisi belum berhasil CS Syifa simpan. Boleh coba ulang sebentar lagi ya.';
      }
      removeOrderSession(from);
    } else if (isRevisionCancel(text)) {
      removeOrderSession(from);
      reply = 'Baik Kak, revisinya CS Syifa batalkan dulu ya. Kalau ada bagian lain yang mau diganti, boleh kabari lagi.';
    } else {
      reply = 'Kalau revisinya sudah benar, balas *setuju revisi* ya Kak. Kalau tidak jadi, balas *batal revisi*.';
    }
    await sendTextAndRemember(sock, from, senderNumber, reply);
    return;
  }

  if (step === 'name' || step === 'phone') {
    const escapePattern = /tanya|belum|nanti|dulu|lihat|liat|cari|info|penasaran|mikir|pikir|liat-liat|kapan|berapa|apa|bagaimana|kenapa|dimana|siapa/i;
    if (text.includes('?') || escapePattern.test(text.toLowerCase())) {
      removeOrderSession(from);
      await sendMessageWithDelay(sock, from, { text: 'Oke Kak, CS Syifa bantu tanya-tanya dulu ya. Ada yang ingin ditanyakan?' });
      return;
    }
  }

  if (step === 'name') {
    const parsed = parseOrderIdentity(text);
    if (parsed.name) session.data.user_name = parsed.name;
    if (parsed.phone) session.data.phone = parsed.phone;
    if (!session.data.user_name && isSelfRecipientReply(text)) {
      const displayName = cleanDisplayName(session.data.display_name);
      if (displayName) session.data.user_name = displayName;
    }
    if (session.data.user_name && session.data.phone) {
      session.step = 'address';
      reply = 'Baik Kak, nama dan nomor HP sudah CS Syifa catat. Alamat pengiriman lengkapnya?';
    } else if (session.data.user_name) {
      session.step = 'phone';
      reply = `Terima kasih, ${session.data.user_name}. Nomor HP yang bisa CS Syifa hubungi?`;
    } else if (isAlreadyProvidedReply(text) && session.data.user_name) {
      session.step = 'phone';
      reply = 'Baik Kak. Nomor HP yang bisa CS Syifa hubungi?';
    } else {
      reply = 'Boleh tulis nama penerimanya dulu ya Kak?';
    }
  } else if (step === 'phone') {
    const phoneClean = normalizePhoneNumber(text);
    if (phoneClean) {
      session.data.phone = phoneClean;
      session.step = 'address';
      reply = 'Baik Kak, nomor HP sudah CS Syifa catat. Alamat pengiriman lengkapnya?';
    } else if (isAlreadyProvidedReply(text) && session.data.phone) {
      session.step = 'address';
      reply = 'Baik Kak. Alamat pengiriman lengkapnya?';
    } else {
      reply = 'Nomor HP-nya belum kebaca, Kak. Boleh kirim ulang angkanya?';
    }
  } else if (step === 'address') {
    if (isClearlyNotAddress(text)) {
      reply = 'Alamatnya belum kebaca, Kak. Boleh kirim alamat lengkapnya, atau ketik batal kalau mau hentikan order.';
    } else {
      session.data.address = text;
      session.step = 'product';
      try {
        const res = await axios.get(`${ADMIN_URL}/api/public/products`, axiosConfig);
        session.data.productList = res.data;
        let list = 'Baik Kak, pilih produk yang mau CS Syifa proses ya:\n';
        res.data.forEach((p, i) => { list += `${i + 1}. ${p.name} - ${p.price}\n`; });
        reply = list + '\nKetik angka atau nama produk:';
      } catch (e) {
        reply = 'Produk apa yang ingin CS Syifa proses, Kak?';
      }
    }
  } else if (step === 'product') {
    if (!session.data.productList) {
      try {
        const r = await axios.get(`${ADMIN_URL}/api/public/products`, axiosConfig);
        session.data.productList = r.data;
      } catch (e) { }
    }
    const qtyFromText = parseQuantity(text);
    if (qtyFromText && session.data.productList?.length === 1) {
      const p = session.data.productList[0];
      session.data.product = `${p.name} - ${p.price}`;
      session.data.quantity = qtyFromText.toString();
      session.step = 'notes';
      reply = `Baik Kak, ${qtyFromText} ${p.name} CS Syifa catat. Ada catatan tambahan? (ketik "tidak" jika tidak ada)`;
    } else {
      const num = parseInt(text);
      if (num && session.data.productList?.[num - 1]) {
        const p = session.data.productList[num - 1];
        session.data.product = `${p.name} - ${p.price}`;
        session.step = 'quantity';
        reply = 'Berapa jumlah yang ingin dipesan, Kak?';
      } else {
        const match = session.data.productList?.find(p => p.name.toLowerCase().includes(text.toLowerCase()) && text.length > 2);
        if (match) {
          session.data.product = `${match.name} - ${match.price}`;
          session.step = 'quantity';
          reply = 'Berapa jumlah yang ingin dipesan, Kak?';
        } else {
          let list = 'Produknya belum CS Syifa temukan, Kak.\n\nPilih produk berikut ya:\n';
          session.data.productList?.forEach((p, i) => { list += `${i + 1}. ${p.name} - ${p.price}\n`; });
          reply = list + '\nKetik angka atau nama produk:';
        }
      }
    }
  } else if (step === 'quantity') {
    const qty = parseQuantity(text);
    if (!qty || qty < 1 || qty > 100) {
      reply = 'Jumlahnya belum valid, Kak. Boleh kirim angka 1-100 ya.';
    } else {
      session.data.quantity = qty.toString();
      session.step = 'notes';
      reply = 'Baik Kak, ada catatan tambahan? (ketik "tidak" jika tidak ada)';
    }
  } else if (step === 'notes') {
    session.data.notes = text.toLowerCase() === 'tidak' ? '' : text;
    session.step = 'confirm';
    const d = session.data;
    let total = '-';
    try {
      const pm = d.product.match(/[\d.]+/g);
      if (pm) {
        const price = parseInt(pm[pm.length - 1].replace(/\./g, ''));
        total = `Rp ${(price * parseInt(d.quantity)).toLocaleString('id-ID')}`;
      }
    } catch (e) { }
    session.data.total = total;
    reply = `CS Syifa rangkum pesanannya ya Kak:\n\nNama: ${d.user_name}\nHP: ${d.phone}\nAlamat: ${d.address}\nProduk: ${d.product}\nJumlah: ${d.quantity}\nTotal: ${total}\nCatatan: ${d.notes || '-'}\n\nKetik *"konfirmasi"* kalau data sudah benar, atau *"batal"* kalau ingin dibatalkan.`;
  } else if (step === 'confirm') {
    const confirmWords = ['konfirmasi', 'konfrim', 'confirm', 'iya', 'ya', 'ok', 'oke', 'setuju', 'lanjut'];
    const cancelWords = ['batal', 'cancel', 'gak jadi', 'ga jadi'];
    if (confirmWords.some(w => text.toLowerCase().includes(w))) {
      try {
        const d = session.data;
        let quote = null;
        if (!d.total || d.total === '-') {
          try {
            quote = await calculateConfirmedOrderTotal(d);
            if (quote && quote.success && quote.total_label) {
              d.total = quote.total_label;
              applyShippingAuditToOrderData(d, quote);
            }
          } catch (e) {
            log('WARN', `Gagal hitung total order terkonfirmasi untuk ${senderNumber}: ${e.message}`);
          }
        } else {
          quote = { success: true, total_label: d.total };
        }
        const res = await axios.post(`${ADMIN_URL}/api/orders`, {
          timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
          user_number: cleanNumber(from),
          user_name: d.user_name,
          phone: d.phone,
          address: d.address,
          product: d.product,
          quantity: d.quantity || '-',
          notes: d.notes,
          total: d.total || '-',
          payment_method: paymentMode(d.payment || d.notes),
          order_subtotal: d.order_subtotal || '',
          shipping_base: d.shipping_base || '',
          shipping_markup: d.shipping_markup || '',
          shipping_cost: d.shipping_cost || '',
          cod_fee: d.cod_fee || '',
          warehouse_name: d.warehouse_name || '',
          shipping_audit: d.shipping_audit || {},
          source: d.source || 'WhatsApp',
          idempotency_key: d.idempotency_key || `${cleanNumber(from)}-${session.startedAt || session.lastActivity}`
        }, axiosConfig);
        const orderId = res.data.order_id;
        const paymentLabel = d.payment || ((String(d.notes || '').match(/Pembayaran:\s*([^\n]+)/i) || [])[1]) || '-';
        const displayPay = paymentMode(paymentLabel) === 'COD' ? 'COD' : 'Transfer';
        if (quote && quote.success && quote.total_label) {
          const transferInfo = displayPay === 'Transfer'
            ? `\n\nSilakan transfer ke rekening berikut ya Kak:\nBCA a.n. ARYANNA HASNA KHUMAIRA\n0463343991\n\nKalau sudah transfer, boleh kirim bukti transaksinya di sini ya Kak.`
            : '';
          reply = `Siap Kak, alamatnya sudah dikonfirmasi. Total ${displayPay} untuk pesanan Kakak sekitar ${quote.total_label}.${transferInfo}\n\nPesanan Kakak kami lanjutkan untuk diproses. Mohon ditunggu ya Kak.`;
        } else {
          reply = `Siap Kak, alamat dan data pesanan Kakak sudah dikonfirmasi ya. Pesanan Kakak kami lanjutkan untuk diproses.\n\nUntuk total akhir, CS Syifa cekkan manual dulu karena data ongkir wilayahnya belum terbaca otomatis.`;
        }
        try {
          await axios.post(`${AI_URL}/notify-order`, {
            order_id: orderId,
            user_name: d.user_name,
            phone: d.phone,
            address: d.address,
            product: d.product,
            quantity: d.quantity,
            total: d.total,
            notes: d.notes,
            user_wa: cleanNumber(from)
          }, axiosConfig);
        } catch (e) {
          log('WARN', `Order #${orderId} tersimpan, notifikasi gagal: ${e.message}`);
        }
        await saveHistory(senderNumber, 'system_note', `Order #${orderId}: ${d.product}`);
        try {
          await saveProfile(senderNumber, {
            active_flow: 'post_order',
            active_stage: 'completed',
            last_question_id: 'post_order_complete',
            pending_slot: 'none',
            last_offer_type: 'none',
            state_confidence: 'high',
            last_order_id: String(orderId)
          }, `Order #${orderId}: ${d.product}`);
        } catch (e) { }
        log('INFO', `Order #${orderId} confirmed`);
      } catch (e) {
        log('ERROR', `Order save error: ${e.message}`);
        reply = 'Maaf Kak, CS Syifa belum berhasil menyimpan pesanan. Boleh coba ulang sebentar lagi atau hubungi admin langsung.';
      }
      removeOrderSession(from);
    } else if (cancelWords.some(w => text.toLowerCase().includes(w))) {
      removeOrderSession(from);
      reply = 'Tidak apa-apa Kak, pesanan CS Syifa batalkan dulu ya. Ada yang mau ditanyakan lagi?';
    } else {
      reply = 'Ketik *"konfirmasi"* kalau data sudah benar, atau *"batal"* kalau ingin dibatalkan ya Kak.';
    }
  }

  await sendTextAndRemember(sock, from, senderNumber, reply);
}

// ------------------------------------------------------------------
// 8. CONTEXT MATCHING
// ------------------------------------------------------------------
function isSukumbaProduct(p) {
  const features = Array.isArray(p.features) ? p.features.join(' ') : '';
  const haystack = `${p.name || ''} ${p.price || ''} ${p.speed || ''} ${features} ${p.description || ''} ${p.target || ''}`.toLowerCase();
  if (/\b(mbps|wifi|fiber|internet|modem|instalasi|berlangganan|paket home)\b/i.test(haystack)) return false;
  return /\b(sukumba|susu|kuda|sumbawa|herbal|stamina|vitalitas)\b/i.test(haystack);
}

function normalizeContextWord(word) {
  return String(word || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(nya|kah|lah)$/i, '');
}


function isFaqFirstProductQuestion(text) {
  return false;
  const asksPackageInfo = /\b(paket(?:nya)?\s*(apa|berapa|mana|gimana|bagaimana)|paket\s+promo|paket\s+hemat|apa\s+saja\s+paket|daftar\s+paket)\b/i.test(lower);
  const asksPriceOrPromo = /\b(harga|harganya|berapa\s+harg|promo|diskon)\b/i.test(lower);
  if (isExplicitOrderRequest(lower) && !asksPriceOrPromo && !asksPackageInfo) return false;
  return /\b(manfaat(nya)?|khasiat(nya)?|kasiat(nya)?|fungsi(nya)?|kegunaan(nya)?|buat\s+apa|kesehatan\s+sendi|sendi|efek\s+samping(nya)?|ada\s+efek|bahaya|aman|bpom|legal|izin|terdaftar|halal|haram|mui|komposisi(nya)?|kandungan(nya)?|bahan(nya)?|cara\s+(minum|konsumsi|pakai|seduh)|penyajian|diseduh|aturan\s+minum|dosis|minum|konsumsi|hasil|perubahan|mulai\s+terasa|terasa|beda|membedakan|produk\s+lain|isi\s+bersih|isinya|isi|netto|berat|gram|usia|umur|boleh\s+dikonsumsi|diperbolehkan|harga|harganya|berapa\s+harg|promo|diskon)\b/i.test(lower) || asksPackageInfo;
}

function faqFirstPhraseGroups() {
  return [
    { terms: ['manfaat', 'khasiat', 'kasiat', 'fungsi', 'kegunaan', 'buat apa', 'kesehatan sendi', 'sendi'], weight: 28 },
    { terms: ['efek samping', 'ada efek', 'bahaya'], weight: 40 },
    { terms: ['aman', 'dikonsumsi', 'bpom', 'legal', 'izin', 'terdaftar'], weight: 28 },
    { terms: ['halal', 'mui', 'haram'], weight: 26 },
    { terms: ['komposisi', 'kandungan', 'bahan'], weight: 30 },
    { terms: ['cara minum', 'cara konsumsi', 'cara pakai', 'cara seduh', 'penyajian', 'diseduh'], weight: 32 },
    { terms: ['aturan minum', 'dosis'], weight: 32 },
    { terms: ['hasil', 'perubahan', 'mulai terasa', 'terasa'], weight: 32 },
    { terms: ['beda', 'membedakan', 'produk lain', 'beda dari yang lain'], weight: 32 },
    { terms: ['isi bersih', 'isinya', 'isi', 'netto', 'berat', 'gram'], weight: 32 },
    { terms: ['usia', 'umur', 'boleh dikonsumsi', 'diperbolehkan'], weight: 32 },
    { terms: ['harga', 'promo', 'paket', 'diskon'], weight: 24 },
  ];
}

function faqFirstScore(text, faq) {
  const lower = String(text || '').toLowerCase();
  const question = String(faq?.question || '').toLowerCase();
  const answer = String(faq?.answer || '').toLowerCase();
  const haystack = `${question} ${answer}`;
  const words = lower.split(/\s+/).map(normalizeContextWord).filter(w => w.length > 2);
  const questionWords = new Set(question.split(/\s+/).map(normalizeContextWord).filter(Boolean));
  const answerWords = new Set(answer.split(/\s+/).map(normalizeContextWord).filter(Boolean));
  let score = 0;

  words.forEach(word => {
    if (questionWords.has(word)) score += 4;
    else if (answerWords.has(word)) score += 1;
  });

  faqFirstPhraseGroups().forEach(group => {
    const asked = group.terms.some(term => lower.includes(term));
    const matched = group.terms.some(term => haystack.includes(term));
    if (asked && matched) score += group.weight;
  });

  if (/\bsukumba\b/i.test(lower) && /\bsukumba\b/i.test(haystack)) score += 4;
  return score;
}

function faqFirstTopicOverlap(text, faq) {
  const lower = String(text || '').toLowerCase();
  const haystack = `${String(faq?.question || '').toLowerCase()} ${String(faq?.answer || '').toLowerCase()}`;
  return faqFirstPhraseGroups().some(group => {
    const asked = group.terms.some(term => lower.includes(term));
    const matched = group.terms.some(term => haystack.includes(term));
    return asked && matched;
  });
}

function findBestFaqFirstMatch(text, faqs) {
  if (!isFaqFirstProductQuestion(text)) return null;
  const ranked = (faqs || [])
    .filter(faq => faq && faq.answer && faqFirstTopicOverlap(text, faq))
    .map(faq => ({ faq, score: faqFirstScore(text, faq) }))
    .sort((a, b) => b.score - a.score);
  if (!ranked.length || ranked[0].score < 8) return null;
  return ranked[0].faq;
}

function shouldPreferConsultationFollowup(text, history = [], profile = {}) {
  return false;
}

function isCompositionFaq(faq) {
  const text = `${String(faq?.question || '')} ${String(faq?.answer || '')}`.toLowerCase();
  return /\b(komposisi(nya)?|kandungan(nya)?|bahan(nya)?|terbuat\s+dari)\b/.test(text)
    || (/susu\s+kuda\s+sumbawa/.test(text) && /ekstrak\s+kunyit/.test(text));
}

function formatFaqFirstReply(faq) {
  if (isCompositionFaq(faq)) return localCompositionReply();
  return String(faq?.answer || '').replace(/\n{3,}/g, '\n\n').trim();
}

function findRelevantContext(text, products, faqs, testimonials) {
  const lowerText = text.toLowerCase();
  products = (products || []).filter(isSukumbaProduct);
  faqs = faqs || [];
  testimonials = testimonials || [];
  if (isTestimonialRequest(lowerText)) {
    return { products: [], faqs: [], testimonials: testimonials.slice(0, 12) };
  }
  const words = lowerText.split(/\s+/).map(normalizeContextWord).filter(w => w.length > 3);
  if (/jualan|produk|jual|ada apa|apa saja|katalog|daftar|menu|menjual/i.test(lowerText))
    return { products, faqs: faqs.slice(0, 3), testimonials: [] };

  let rp = products.map(p => ({ ...p, score: words.filter(w => `${p.name} ${p.speed || ''} ${p.price} ${(p.features || []).join(' ')}`.toLowerCase().includes(w)).length })).filter(p => p.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  let rf = faqs.map(f => ({ ...f, score: words.filter(w => `${f.question} ${f.answer}`.toLowerCase().includes(w)).length })).filter(f => f.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);

  if (!rp.length && !rf.length) return { products: [], faqs: [], testimonials: [] };
  return { products: rp, faqs: rf, testimonials: [] };
}



function historyWithoutCurrentBatch(history = [], batchMessages = []) {
  const remaining = Array.isArray(history) ? history.slice() : [];
  for (const bubble of (batchMessages || []).slice().reverse()) {
    const idx = remaining.map((item, index) => ({ item, index })).reverse().find(entry =>
      entry.item?.role === 'user' && String(entry.item?.content || '') === String(bubble.text || '')
    )?.index;
    if (idx !== undefined) remaining.splice(idx, 1);
  }
  return remaining;
}

function parseHistoryTimestampMs(value) {
  const raw = String(value || '').trim();
  if (!raw) return 0;
  const iso = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function latestHistoryTimestampMs(history = []) {
  let latest = 0;
  for (const item of history || []) {
    const ms = parseHistoryTimestampMs(item?.timestamp);
    if (ms > latest) latest = ms;
  }
  return latest;
}

function consultationTopicSignal(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas)\b/i.test(lower)) return 'pain';
  if (/\b(burung|mr\s*p|alat\s+vital|ereksi|kurang\s+keras|loyo|letoy|vitalitas|gairah|libido|cepat\s+keluar|cepet\s+keluar|ejakulasi|stamina\s+(pria|hubungan|ranjang))\b/i.test(lower)) return 'vitality';
  if (/\b(stamina|capek|cape|lelah|lemes|kurang\s+tenaga|mudah\s+drop|drop|badan\s+kurang\s+fit|tenaga\s+menurun)\b/i.test(lower)) return 'stamina';
  if (/\b(konsultasi|konsul|keluhan)\b/i.test(lower)) return 'consultation';
  return '';
}

function painLocationsFromText(text = '') {
  const lower = String(text || '').toLowerCase();
  const patterns = [
    ['telapak kaki', /\btelapak\s+kaki\b/i],
    ['lutut', /\blutut\b/i],
    ['betis', /\bbetis\b/i],
    ['paha', /\bpaha\b/i],
    ['pinggang', /\bpinggang\b/i],
    ['punggung', /\bpunggung\b/i],
    ['bahu', /\bbahu\b/i],
    ['tangan', /\btangan\b/i],
    ['leher', /\bleher\b/i],
    ['sendi', /\bsendi\b/i],
    ['otot', /\botot\b/i],
    ['telapak', /\btelapak\b/i],
    ['kaki', /\bkaki\b/i],
    ['badan', /\bbadan\b/i],
  ];
  const locations = [];
  for (const [label, pattern] of patterns) {
    if (!pattern.test(lower)) continue;
    if (label === 'telapak' && locations.includes('telapak kaki')) continue;
    if (label === 'kaki' && locations.includes('telapak kaki')) continue;
    if (label === 'badan' && locations.length) continue;
    locations.push(label);
  }
  return locations;
}

function painLocationSignalFromHistory(history = [], profile = {}) {
  const profileText = [
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
    profile?.summary,
  ].filter(Boolean).join(' ');
  const recentUserText = (history || [])
    .slice(-8)
    .filter(item => item?.role === 'user')
    .map(item => String(item?.content || ''))
    .join(' ');
  return painLocationsFromText(`${recentUserText} ${profileText}`);
}

function hasDifferentPainLocation(combinedText, previousHistory = [], profile = {}) {
  const currentLocations = painLocationsFromText(combinedText).filter(item => item !== 'badan');
  if (!currentLocations.length) return false;
  const previousLocations = painLocationSignalFromHistory(previousHistory, profile).filter(item => item !== 'badan');
  if (!previousLocations.length) return false;
  return currentLocations.some(location => !previousLocations.includes(location));
}

function isConsultationFollowupSignal(text) {
  const lower = String(text || '').toLowerCase();
  return /\b(sudah|udah|udh|selama|sekitar|kurang\s+lebih|kira\s*kira|kurleb)\s+(?:sekitar\s+|kurang\s+lebih\s+)?\d{1,2}\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b/i.test(lower)
    || /\b\d{1,2}\s*(hari|minggu|mingguan|bulan|bulanan|tahun|thn|th)\b/i.test(lower)
    || /\b(pagi|bangun\s+tidur|baru\s+bangun|setelah|sesudah|habis|abis|aktivitas|aktifitas|jalan|berdiri|duduk|sepanjang\s+hari|seharian|terus(?:-|\s+)terusan)\b/i.test(lower);
}

function historyTopicSignal(history = [], profile = {}) {
  const profileText = [
    profile?.complaint,
    profile?.complaint_detail,
    profile?.consultation_topic,
    profile?.consultation_goal,
    profile?.summary,
  ].filter(Boolean).join(' ');
  const recentUserText = (history || [])
    .slice(-8)
    .filter(item => item?.role === 'user')
    .map(item => String(item?.content || ''))
    .join(' ');
  return consultationTopicSignal(`${recentUserText} ${profileText}`);
}

function sanitizeVolatileProfile(profile = {}) {
  const source = profile && typeof profile === 'object' ? profile : {};
  const keepKeys = ['name', 'phone', 'display_name', 'user_name'];
  const cleaned = {};
  keepKeys.forEach(key => {
    if (source[key]) cleaned[key] = source[key];
  });
  return cleaned;
}

function isolateReplyContext({ combinedText, dbHistory, profile, batchMessages, quotedContextText = '' }) {
  const previousHistory = historyWithoutCurrentBatch(dbHistory, batchMessages);
  const currentTopic = consultationTopicSignal(combinedText);
  const previousTopic = historyTopicSignal(previousHistory, profile) || consultationTopicSignal(quotedContextText);
  const latestPreviousAt = latestHistoryTimestampMs(previousHistory);
  const ttlMs = parseInt(process.env.CONTEXT_SESSION_TTL_MS || '2700000', 10);
  const staleByTime = latestPreviousAt > 0 && Date.now() - latestPreviousAt > ttlMs;
  const noPreviousHistory = previousHistory.length === 0;
  const differentConsultTopic = Boolean(currentTopic && previousTopic && currentTopic !== previousTopic && currentTopic !== 'consultation');
  const differentPainLocation = Boolean(currentTopic === 'pain' && previousTopic === 'pain' && hasDifferentPainLocation(combinedText, previousHistory, profile));
  const followupKeepsConsultContext = Boolean(isConsultationFollowupSignal(combinedText) && previousTopic);
  const shouldIsolate = Boolean(
    (noPreviousHistory && !followupKeepsConsultContext)
    || (currentTopic && (staleByTime || differentConsultTopic || differentPainLocation))
  );

  if (!shouldIsolate) {
    return {
      history: dbHistory,
      previousHistory,
      profile,
      isolated: false,
      reason: '',
      currentTopic,
      previousTopic,
    };
  }

  return {
    history: [
      ...(quotedContextText ? [{ role: 'assistant', content: quotedContextText, timestamp: new Date(Date.now() - 1000).toISOString() }] : []),
      ...batchMessages.map(item => ({ role: 'user', content: item.text, timestamp: new Date(item.receivedAt || Date.now()).toISOString() }))
    ],
    previousHistory: [],
    profile: sanitizeVolatileProfile(profile),
    isolated: true,
    reason: noPreviousHistory ? 'new_number_or_no_previous_history' : (staleByTime ? 'stale_session' : (differentPainLocation ? 'different_pain_location' : 'different_consultation_topic')),
    currentTopic,
    previousTopic,
  };
}

function buildSequentialBatchContext(batchMessages, currentIndex) {
  if (!Array.isArray(batchMessages) || batchMessages.length <= 1) return '';
  const lines = batchMessages.map((item, index) => {
    const marker = index === currentIndex ? ' <= pesan yang sedang dijawab' : '';
    return `${index + 1}. ${String(item.text || '').replace(/\s+/g, ' ').slice(0, 500)}${marker}`;
  });
  return [
    'BATCH CHAT CUSTOMER SAAT INI:',
    ...lines,
    '',
    'Instruksi: pahami seluruh batch sebagai satu konteks percakapan dan hasilkan satu jawaban utama.'
  ].join('\n');
}

async function processDebouncedBatch({ debounceBatch }) {
  const batchMessages = (debounceBatch.messages || [])
    .slice()
    .sort((a, b) => (a.receivedAt || 0) - (b.receivedAt || 0));
  if (!batchMessages.length) return true;

  const firstBubble = batchMessages[0];
  const lastBubble = batchMessages[batchMessages.length - 1];
  const combinedText = createCombinedTextFromBatch(batchMessages);
  const quotedContextText = batchMessages.map(item => item.quotedText).filter(Boolean).slice(-1)[0] || '';
  let from = lastBubble.from || debounceBatch.from;
  const rawFrom = lastBubble.rawFrom || debounceBatch.rawFrom;
  let senderNumber = lastBubble.senderNumber || debounceBatch.senderNumber;
  let userName = lastBubble.userName || debounceBatch.userName;
  let dbHistory = [];
  let profile = {};
  const combinedMessageId = (debounceBatch.usedIds || batchMessages.map(item => item.id)).join(',');
  const guard = { chatId: debounceBatch.chatId, runId: debounceBatch.runId, messageId: combinedMessageId };
  const quoted = rawFrom && rawFrom !== from ? null : quotedMessageForMessage(from, lastBubble.msg || firstBubble.msg);

  activeDebounceRunsByJid.set(from, guard);
  if (rawFrom && rawFrom !== from) activeDebounceRunsByJid.set(rawFrom, guard);
  if (quoted) {
    activeQuotedMessagesByJid.set(from, quoted);
    if (rawFrom && rawFrom !== from) activeQuotedMessagesByJid.set(rawFrom, quoted);
  }

  try {
    ensureDebounceRunCurrent(debounceBatch.chatId, debounceBatch.runId);
    ensureDebounceScheduleCurrent(debounceBatch.chatId, debounceBatch.scheduleVersion);
    for (const bubble of batchMessages) {
      if (bubble.msg) {
        await markIncomingMessageRead(sock, bubble.msg, bubble.senderNumber || senderNumber);
      }
      await saveHistory(bubble.senderNumber || senderNumber, 'user', bubble.text);
    }

    const activeHandoff = await getActiveHandoff(senderNumber);
    if (activeHandoff) {
      log('INFO', `AI paused for ${senderNumber}; active handoff #${activeHandoff.id || '-'}`);
      return true;
    }

    dbHistory = await getHistory(senderNumber);
    profile = await getProfile(senderNumber);
    const isolatedReplyContext = isolateReplyContext({ combinedText, dbHistory, profile, batchMessages, quotedContextText });
    if (isolatedReplyContext.isolated) {
      log('INFO', `Context isolated for ${senderNumber}: reason=${isolatedReplyContext.reason} current=${isolatedReplyContext.currentTopic || '-'} previous=${isolatedReplyContext.previousTopic || '-'} oldHistory=${dbHistory.length}`);
      dbHistory = isolatedReplyContext.history;
      profile = isolatedReplyContext.profile;
      try {
        await axios.delete(`${ADMIN_URL}/api/conversation/history/${senderNumber}`, axiosConfig);
        for (const bubble of batchMessages) {
          await saveHistory(bubble.senderNumber || senderNumber, 'user', bubble.text);
        }
        await saveProfile(senderNumber, consultationResetProfileUpdates(), '');
      } catch (e) {
        log('ERROR', `Gagal reset context di DB: ${e.message}`);
      }
    }
    const preReplyContextAnalysis = buildPreReplyContextAnalysis({
      combinedText,
      batchMessages,
      dbHistory,
      profile,
      hasOrderSession: Boolean(orderSessions[from])
    });
    log('INFO', `Context analysis before reply ${senderNumber}: intent=${preReplyContextAnalysis.likely_intent} signals=${(preReplyContextAnalysis.signals || []).join(',')} history=${preReplyContextAnalysis.history_count}`);

    const directConsultationStart = isDirectConsultationStartRequest(combinedText);
    if (orderSessions[from] && (directConsultationStart || isGeneralQuestionStart(combinedText) || hasConsultationOnlySignal(combinedText) || (hasProductInfoQuestionSignal(combinedText) && !hasOrderDataSignal(combinedText)))) {
      const sessionStep = String(orderSessions[from]?.step || '');
      if (directConsultationStart || sessionStep === 'form_partial' || sessionStep === 'name' || sessionStep === 'phone' || sessionStep === 'address') {
        const reason = isGeneralQuestionStart(combinedText) ? 'general_question' : (hasProductInfoQuestionSignal(combinedText) && !hasOrderDataSignal(combinedText) ? 'product_info' : 'consultation');
        removeOrderSession(from);
        log('INFO', `Order session cleared for ${reason} context ${senderNumber}: ${sessionStep || '-'} -> ${reason}`);
      }
    }

    if (isGeneralQuestionStart(combinedText)) {
      const reply = generalQuestionStartReply();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, [reply], {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      log('INFO', `General question start reply used for ${senderNumber}`);
      return true;
    }

    const orderSeedFields = structuredOrderPartialFields(from);
    if (looksLikeIncomingOrderData(combinedText, orderSeedFields)) {
      log('INFO', `Order status lookup skipped for ${senderNumber}: incoming message looks like current order data`);
    }
    const orderStatusReply = await getOrderStatusReply(senderNumber, combinedText, orderSeedFields);
    if (orderStatusReply) {
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(orderStatusReply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', orderStatusReply);
      return true;
    }

    if (!directConsultationStart && isOrderStartTemplateRequest(combinedText)) {
      const prefill = await localPackageOrderPrefill(combinedText);
      removeOrderSession(from);
      const data = {};
      if (Object.keys(prefill).length) {
        data.order_prefill = prefill;
        data.product = prefill.product || '';
        data.quantity = prefill.quantity || '';
        data.payment = prefill.payment || '';
        data.total = prefill.total || '';
        data.order_subtotal = prefill.order_subtotal || prefill.total || '';
      }
      if (profile && profile.name) data.user_name = profile.name;
      setOrderSession(from, { step: data.user_name ? 'phone' : 'name', data, lastActivity: Date.now(), startedAt: Date.now() });
      const reply = Object.keys(prefill).length
        ? (localPackageOrderReply(combinedText) || localOrderFormReply('Baik Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi data berikut.', prefill))
        : await orderHowToReply();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard,
        sendOptions: { skipQuoted: true }
      });
      await saveHistory(senderNumber, 'assistant', reply);
      const orderProfileUpdates = {
        active_flow: 'order',
        active_stage: 'awaiting_order_form',
        last_question_id: 'ask_order_form',
        pending_slot: 'order_form',
        last_offer_type: 'order_form',
        order_readiness: 'mulai berminat order',
      };
      if (Object.keys(prefill).length) {
        Object.assign(orderProfileUpdates, {
          pending_order_product: prefill.product || '',
          pending_order_quantity: prefill.quantity || '',
          pending_order_payment: prefill.payment || '',
          pending_order_total: prefill.total || '',
        });
      }
      await saveProfile(senderNumber, orderProfileUpdates, '');
      log('INFO', `Order start template reply used for ${senderNumber}`);
      return true;
    }

    if (isPackageOrderShortcut(combinedText) && !orderSessions[from]) {
      const data = {};
      const prefill = await localPackageOrderPrefill(combinedText);
      if (Object.keys(prefill).length) {
        data.order_prefill = prefill;
        data.product = prefill.product;
        data.quantity = prefill.quantity;
        data.payment = prefill.payment || '';
        data.total = prefill.total || '';
        data.order_subtotal = prefill.order_subtotal || prefill.total || '';
      }
      if (profile && profile.name) data.user_name = profile.name;
      setOrderSession(from, { step: data.user_name ? 'phone' : 'name', data, lastActivity: Date.now(), startedAt: Date.now() });
      const reply = localPackageOrderReply(combinedText) || localOrderFormReply('Baik Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi data berikut.', prefill);
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      await saveProfile(senderNumber, {
        active_flow: 'order',
        active_stage: 'awaiting_order_form',
        last_question_id: 'ask_order_form',
        pending_slot: 'order_form',
        last_offer_type: 'order_form',
        pending_order_product: prefill.product || '',
        pending_order_quantity: prefill.quantity || '',
        pending_order_payment: prefill.payment || '',
        pending_order_total: prefill.total || '',
      }, '');
      log('INFO', `Package order shortcut started for ${senderNumber}`);
      return true;
    }

    try {
      if (!shouldSkipOrderFormParsing(combinedText, structuredOrderPartialFields(from)) && parseStructuredOrderForm(combinedText)) {
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await waitDebouncedInitialTyping(sock, from, senderNumber, debounceBatch.chatId, sequence);
        ensureReplySequenceStillValid(debounceBatch.chatId, sequence, false);
        const handled = await handleStructuredOrderForm(from, combinedText, sock, senderNumber);
        sequence.firstSent = handled;
        activeReplySequencesByChatId.set(debounceBatch.chatId, sequence);
        return handled;
      }
    } catch (e) {
      log('ERROR', `Structured order form error: ${e.message}`);
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate('Maaf Kak, data formnya belum berhasil CS Syifa simpan. Boleh cek lagi formatnya atau kirim ulang sebentar lagi ya.'), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', 'Maaf Kak, data formnya belum berhasil CS Syifa simpan. Boleh cek lagi formatnya atau kirim ulang sebentar lagi ya.');
      return true;
    }

    if (isProductPhotoRequest(combinedText)) {
      const reply = productPhotoReply(combinedText, dbHistory, profile);
      const mediaItem = await selectProductPhotoMedia();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, "template");
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: "template",
        debounceGuard: guard,
        sendOptions: { skipQuoted: true }
      });
      await saveHistory(senderNumber, "assistant", reply);
      if (mediaItem) {
        try {
          log("INFO", "Product photo local route media queued: " + mediaItem.type + ":" + mediaItem.id);
          await sendMediaAfterDebouncedText(sock, from, debounceBatch.chatId, sequence, mediaItem);
        } catch (e) {
          if (isDebounceAbortError(e)) throw e;
          log("ERROR", "Failed sending product photo local media " + mediaItem.type + ":" + mediaItem.id + ": " + e.message);
        }
      } else {
        log("WARN", "Product photo local route has no media available");
      }
      return true;
    }

    if (isSideEffectQuestion(combinedText)) {
      const reply = localSideEffectReply();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, [reply], {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      log('INFO', 'Side-effect FAQ reply used for ' + senderNumber);
      return true;
    }

    if (orderSessions[from] && isOrderSessionSideQuestion(combinedText)) {
      const reply = await localTemplateReply(combinedText, dbHistory, profile, true) || await localSafeFallbackReply(combinedText, dbHistory, profile, true);
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      log('INFO', `Order session side question answered for ${senderNumber}`);
      return true;
    }

    if (orderSessions[from]) {
      // Disabled local order flow handling in favor of AI
      removeOrderSession(from);
    }

    try {
      const intent = null; // v3: routing utama pindah ke /ai-chat supaya tidak double AI call.

      const hasProductContext = dbHistory.slice(-5).some(h =>
        h.role === 'assistant' &&
        /mau\s+(beli|pesan|order)|harganya|berapa\s+harga|caranya\s+(pesan|beli|order)|order\s+sekarang|pilih\s+produk|nomor\s+berapa/i.test(h.content)
      );
      const isShortConfirm = ['ya', 'iya', 'ok', 'oke'].includes(combinedText.toLowerCase().trim());
      const canStartOrder = shouldStartOrderFlow(combinedText, dbHistory, profile);

      const handledRevision = await startOrderRevisionDraft(from, combinedText, sock, senderNumber);
      if (handledRevision) return true;

      if (intent === 'order' && !canStartOrder) {
        log('INFO', 'Order intent held for consultation context');
      } else if (intent === 'order' && isShortConfirm && !hasProductContext) {
        log('INFO', 'Context check: shortConfirm=' + isShortConfirm + ', hasProductContext=' + hasProductContext + ', historyCount=' + dbHistory.length);
      } else if (intent === 'order') {
        const data = {};
        const prefill = await localPackageOrderPrefill(combinedText);
        if (Object.keys(prefill).length) data.order_prefill = prefill;
        setOrderSession(from, { step: 'name', data, lastActivity: Date.now(), startedAt: Date.now() });
        const reply = localPackageOrderReply(combinedText) || localOrderFormReply('Baik Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi data berikut.');
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(reply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', reply);
        return true;
      }

      if (isGreetingOnlyStart(combinedText)) {
        const reply = localGreetingReply(combinedText);
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(reply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', reply);
        await saveProfile(senderNumber, {
          active_flow: 'order',
          active_stage: 'awaiting_order_form',
          last_question_id: 'ask_order_form',
          pending_slot: 'order_form',
          last_offer_type: 'order_form',
          state_confidence: 'high'
        }, '');
        log('INFO', `Greeting-only reply used before consultation follow-up for ${senderNumber}`);
        return true;
      }

      const historyForLocalContext = quotedContextText
        ? [...(dbHistory || []), { role: 'assistant', content: quotedContextText, timestamp: new Date(Date.now() - 1000).toISOString() }]
        : dbHistory;
      const consultationFollowupReply = shouldPreferConsultationFollowup(combinedText, historyForLocalContext, profile)
        ? localConsultationReply(combinedText, historyForLocalContext, profile)
        : '';
      if (consultationFollowupReply) {
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequence(sock, from, senderNumber, [consultationFollowupReply], {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', consultationFollowupReply);
        log('INFO', `Consultation follow-up reply preferred over FAQ-first for ${senderNumber}`);
        return true;
      }

      let faqFirstMatch = null;
      let faqFirstFaqs = [];
      let faqMultiTopicReply = '';
      let faqMultiTopicMedia = [];
      const consultationSlotAnswer = (profile?.active_flow === 'consultation' || profile?.conversation_mode === 'consultation')
        && (/\b(?:usia|umur)?\s*\d{2}\s*(?:tahun|thn|th)\b/i.test(combinedText) || Boolean(localDurationValueFromText(combinedText)));
      if (!consultationSlotAnswer && (isFaqFirstProductQuestion(combinedText) || await localMultiTopicReply(combinedText, dbHistory, profile))) {
        try {
          const fRes = await axios.get(`${ADMIN_URL}/api/public/faqs`, axiosConfig);
          faqFirstFaqs = fRes.data || [];
          const faqMultiTopic = await localMultiTopicReplyWithFaqs(combinedText, dbHistory, profile, faqFirstFaqs);
          faqMultiTopicReply = faqMultiTopic.reply || '';
          faqMultiTopicMedia = faqMultiTopic.media || [];
          faqFirstMatch = findBestFaqFirstMatch(combinedText, faqFirstFaqs);
        } catch (e) {
          log('WARN', `Gagal cek FAQ prioritas untuk ${senderNumber}: ${e.message}`);
        }
      }
      if (faqMultiTopicReply) {
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequence(sock, from, senderNumber, [faqMultiTopicReply], {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', faqMultiTopicReply);
        if (isConsultOnlyRequest(combinedText)) {
          await saveProfile(senderNumber, consultationResetProfileUpdates(), '');
        }
        for (const item of faqMultiTopicMedia) {
          try {
            log('INFO', `Sending FAQ multi-topic media faq:${item.id} ${item.url}`);
            await sendMediaAfterDebouncedText(sock, from, debounceBatch.chatId, sequence, item);
          } catch (e) {
            if (isDebounceAbortError(e)) throw e;
            log('ERROR', `Failed sending FAQ multi-topic media faq:${item.id}: ${e.message}`);
          }
        }
        log('INFO', `FAQ multi-topic reply used for ${senderNumber}`);
        return true;
      }
      if (faqFirstMatch) {
        const reply = formatFaqFirstReply(faqFirstMatch);
        if (reply) {
          const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
          await sendDebouncedReplySequence(sock, from, senderNumber, [reply], {
            chatId: debounceBatch.chatId,
            sequence,
            mode: 'template',
            debounceGuard: guard
          });
          await saveHistory(senderNumber, 'assistant', reply);
          log('INFO', `FAQ-first reply used for ${senderNumber}: ${faqFirstMatch.id || faqFirstMatch.question || '-'}`);

          if (faqFirstMatch.image_url) {
            try {
              const mediaItem = { type: 'faq', id: faqFirstMatch.id, name: faqFirstMatch.question, url: faqFirstMatch.image_url };
              log('INFO', `Sending FAQ-first media faq:${mediaItem.id} ${mediaItem.url}`);
              await sendMediaAfterDebouncedText(sock, from, debounceBatch.chatId, sequence, mediaItem);
            } catch (e) {
              if (isDebounceAbortError(e)) throw e;
              log('ERROR', `Failed sending FAQ-first media faq:${faqFirstMatch.id}: ${e.message}`);
            }
          }

          return true;
        }
      }

      const shippingQuoteReply = await localShippingQuoteReply(combinedText);
      if (shippingQuoteReply) {
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(shippingQuoteReply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', shippingQuoteReply);
        return true;
      }

      const templateReply = await localTemplateReply(combinedText, dbHistory, profile);
      if (templateReply) {
        if (canStartOrder && !orderSessions[from]) {
          const data = {};
          const prefill = await localPackageOrderPrefill(combinedText);
          if (Object.keys(prefill).length) data.order_prefill = prefill;
          if (profile && profile.name) data.user_name = profile.name;
          setOrderSession(from, { step: data.user_name ? 'phone' : 'name', data, lastActivity: Date.now(), startedAt: Date.now() });
          log('INFO', `Order session started by local template for ${senderNumber}`);
        }
        const templateMedia = [];
        if (isTestimonialRequest(combinedText)) {
          try {
            const testimonialLimit = Math.max(1, Math.min(parseInt(process.env.TESTIMONIAL_MEDIA_LIMIT || '3', 10) || 3, 10));
            const tRes = await axios.get(`${ADMIN_URL}/api/public/testimonials`, axiosConfig);
            (tRes.data || [])
              .filter(t => t.media_url)
              .slice(0, testimonialLimit)
              .forEach(t => templateMedia.push({ type: 'testimonial', id: t.id, name: t.title, url: t.media_url, answer: t.caption || '' }));
            log('INFO', `Local testimonial template media queued: ${templateMedia.length}`);
          } catch (e) {
            log('WARN', `Gagal ambil media testimonial untuk template: ${e.message}`);
          }
        }
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(templateReply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', templateReply);
        if (isConsultOnlyRequest(combinedText)) {
          await saveProfile(senderNumber, consultationResetProfileUpdates(), '');
        }
        for (const item of templateMedia) {
          try {
            log('INFO', `Sending template media ${item.type}:${item.id} ${item.url}`);
            await sendMediaAfterDebouncedText(sock, from, debounceBatch.chatId, sequence, item);
          } catch (e) {
            if (isDebounceAbortError(e)) throw e;
            log('ERROR', `Failed sending template media ${item.type}:${item.id}: ${e.message}`);
          }
        }
        return true;
      }

      let companyInfo = { name: 'Sukumba', location: 'Sumbawa, NTB', hours: 'Senin-Sabtu 08:00-17:00' };
      let products = [], faqs = [], testimonials = [];
      try {
        const [sRes, pRes, fRes, tRes, aiSystemRes] = await Promise.all([
          axios.get(`${ADMIN_URL}/api/public/settings`, axiosConfig),
          axios.get(`${ADMIN_URL}/api/public/products`, axiosConfig),
          axios.get(`${ADMIN_URL}/api/public/faqs`, axiosConfig),
          axios.get(`${ADMIN_URL}/api/public/testimonials`, axiosConfig),
          getAiSystemContext()
        ]);
        const s = sRes.data;
        companyInfo = { name: s.company_name || 'Sukumba', location: s.company_location || 'Sumbawa, NTB', hours: s.company_hours || 'Senin-Sabtu 08:00-17:00' };
        products = pRes.data; faqs = fRes.data; testimonials = tRes.data;
        if (aiSystemRes) companyInfo.aiSystemContext = aiSystemRes;
      } catch (e) { }

      const { products: rp, faqs: rf, testimonials: rt } = findRelevantContext(combinedText, products, faqs, testimonials);

      let knowledgeContext = formatPreReplyContextAnalysis(preReplyContextAnalysis);
      if (knowledgeContext) knowledgeContext += '\n\n';
      if (batchMessages.length > 1) {
        knowledgeContext += 'BATCH CHAT CUSTOMER SAAT INI:\n';
        batchMessages.forEach((item, index) => {
          knowledgeContext += `${index + 1}. ${String(item.text || '').replace(/\s+/g, ' ').slice(0, 500)}\n`;
        });
        knowledgeContext += '\nInstruksi: pahami seluruh batch sebagai satu konteks percakapan dan jawab dengan satu jawaban utama. Jika perlu memecah bubble, gunakan delimiter titik di baris sendiri.\n\n';
      }
      if (rp.length) { knowledgeContext += 'PRODUK RELEVAN:\n'; rp.forEach(p => { knowledgeContext += `- [ID:${p.id}] ${p.name}: ${p.price}\n  Fitur: ${(p.features || []).join(', ')}\n`; }); }
      if (rf.length) { knowledgeContext += '\nFAQ RELEVAN:\n'; rf.forEach(f => { knowledgeContext += `- Q: ${f.question}\n  A: ${f.answer}\n`; }); }
      if (companyInfo.aiSystemContext) knowledgeContext += '\n\nSISTEM AI AKTIF:\n' + companyInfo.aiSystemContext + '\n';

      let orderContext = '';
      try {
        const oRes = await axios.get(`${ADMIN_URL}/api/orders`, axiosConfig);
        const userOrders = oRes.data.filter(o => o.user_number?.replace(/\D/g, '') === senderNumber.replace(/\D/g, ''));
        if (userOrders.length) {
          orderContext = '\nRIWAYAT PESANAN:\n';
          userOrders.slice(0, 3).forEach(o => { orderContext += `- Order #${o.id}: ${o.product}, Status:${o.status}\n`; });
        }
      } catch (e) { }

      const photoCatalog = [];
      rp.forEach(p => { if (p.image_url) photoCatalog.push({ type: 'product', id: p.id, name: p.name, url: p.image_url }); });
      rf.forEach(f => { if (f.image_url) photoCatalog.push({ type: 'faq', id: f.id, name: f.question, url: f.image_url, answer: f.answer || '' }); });
      rt.forEach(t => { if (t.media_url) photoCatalog.push({ type: 'testimonial', id: t.id, name: t.title, url: t.media_url, answer: t.caption || '' }); });
      if (isProductPhotoRequest(combinedText) && !photoCatalog.some(item => item.type === "product")) {
        const fallbackProductFaq = (faqs || []).find(f => f.image_url && /\b(manfaat|sukumba|sendi|produk|kemasan)\b/i.test(String((f.question || "") + " " + (f.answer || "") + " " + (f.image_url || ""))));
        if (fallbackProductFaq && !photoCatalog.some(item => item.type === "faq" && item.id === fallbackProductFaq.id)) {
          photoCatalog.push({ type: "faq", id: fallbackProductFaq.id, name: fallbackProductFaq.question, url: fallbackProductFaq.image_url, answer: fallbackProductFaq.answer || "" });
        }
      }

      const historyForAi = dbHistory.slice();
      if (quotedContextText && !historyForAi.some(item => item?.role === 'assistant' && String(item?.content || '') === quotedContextText)) {
        historyForAi.push({ role: 'assistant', content: quotedContextText, timestamp: new Date(Date.now() - 1000).toISOString() });
      }
      for (const bubble of batchMessages.slice().reverse()) {
        const idx = historyForAi.map((item, index) => ({ item, index })).reverse().find(entry =>
          entry.item?.role === 'user' && String(entry.item?.content || '') === String(bubble.text || '')
        )?.index;
        if (idx !== undefined) historyForAi.splice(idx, 1);
      }

      const response = await axios.post(`${AI_URL}/ai-chat`, {
        content: combinedText,
        history: historyForAi,
        profile,
        userNumber: senderNumber,
        knowledgeContext: knowledgeContext + orderContext,
        contextAnalysis: preReplyContextAnalysis,
        companyInfo,
        photoCatalog
      }, axiosConfig);

      let aiReply = response.data.choices[0].message.content;
      const aiMeta = response.data._meta || {};
      await saveProfile(senderNumber, aiMeta.profile_updates, aiMeta.summary);

      if (aiMeta.profile_updates && aiMeta.profile_updates.active_stage === 'completed' && aiMeta.profile_updates.pending_slot === 'none') {
        try {
          const fullProfile = { ...profile, ...aiMeta.profile_updates };
          const orderId = Date.now();
          const d = {
            user_name: fullProfile.pending_order_name || '-',
            phone: fullProfile.pending_order_phone || '-',
            address: fullProfile.pending_order_address || '-',
            product: fullProfile.pending_order_product || '-',
            quantity: fullProfile.pending_order_quantity || '-',
            payment: fullProfile.pending_order_payment || '-',
            total: fullProfile.pending_order_total || '-',
            notes: fullProfile.pending_order_complaint || '-'
          };
          
          await axios.post(`${ADMIN_URL}/api/orders`, {
            timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
            user_number: senderNumber,
            user_name: d.user_name,
            phone: d.phone,
            address: d.address,
            product: d.product,
            quantity: d.quantity,
            notes: d.notes,
            total: d.total,
            payment_method: paymentMode(d.payment),
            order_subtotal: '',
            shipping_base: '',
            shipping_markup: '',
            shipping_cost: '',
            cod_fee: '',
            warehouse_name: '',
            shipping_audit: fullProfile.shipping_audit || {},
            source: 'WhatsApp',
            idempotency_key: `${senderNumber}-${orderId}`
          }, axiosConfig);

          await saveHistory(senderNumber, 'system_note', `Order #${orderId}: ${d.product}`);
          log('INFO', `Order #${orderId} confirmed by AI and saved to admin panel`);
        } catch (e) {
          log('ERROR', `Failed to save order from AI response: ${e.message}`);
        }
      }

      if (aiMeta.needs_handoff || aiMeta.intent === 'escalation' || aiMeta.intent === 'complaint')
        await notifAdminEskalasi(from, userName, combinedText);

      aiReply = aiReply.replace(/diskon\s+\d+%/gi, '').replace(/promo\s+diskon[^.!?\n]*/gi, '').replace(/knowledge base/gi, '').replace(/klik FAQ/gi, 'tanyakan langsung').trim();

      const photoSignals = [];
      const photoRegex = /\[PHOTO:(product|faq|testimonial):(\d+)\]/gi;
      let match;
      while ((match = photoRegex.exec(aiReply)) !== null) photoSignals.push({ type: match[1], id: parseInt(match[2]) });
      aiReply = aiReply.replace(/\[PHOTO:(product|faq|testimonial):\d+\]/gi, '').trim();
      if (isTestimonialRequest(combinedText) && photoSignals.length === 0) {
        const testimonialLimit = Math.max(1, Math.min(parseInt(process.env.TESTIMONIAL_MEDIA_LIMIT || '3', 10) || 3, 10));
        photoCatalog
          .filter(item => item.type === 'testimonial')
          .slice(0, testimonialLimit)
          .forEach(item => photoSignals.push({ type: item.type, id: item.id }));
        log('INFO', `Testimonial request detected. Media queued: ${photoSignals.length}/${photoCatalog.length}`);
      }

      if (isProductPhotoRequest(combinedText) && photoSignals.length === 0) {
        const productPhoto = photoCatalog.find(item => item.type === "product")
          || photoCatalog.find(item => item.type === "faq" && /\b(manfaat|sukumba|sendi|produk)\b/i.test(String((item.name || "") + " " + (item.answer || "") + " " + (item.url || ""))));
        if (productPhoto) {
          photoSignals.push({ type: productPhoto.type, id: productPhoto.id });
          log("INFO", "Product photo request detected. Media queued: " + productPhoto.type + ":" + productPhoto.id);
        }
      }

      if (/\b(manfaat(nya)?|khasiat(nya)?|buat\s+apa|fungsi(nya)?|kegunaan(nya)?)\b/i.test(combinedText) && photoSignals.length === 0) {
        const manfaatFaq = photoCatalog.find(item => item.type === 'faq' && /\b(manfaat|kesehatan sendi|khasiat)\b/i.test(item.name));
        if (manfaatFaq) {
          photoSignals.push({ type: manfaatFaq.type, id: manfaatFaq.id });
          log('INFO', `Manfaat request detected. Media queued: ${manfaatFaq.id}`);
        }
      }

      ensureDebounceRunCurrent(debounceBatch.chatId, debounceBatch.runId);
      ensureDebounceScheduleCurrent(debounceBatch.chatId, debounceBatch.scheduleVersion);
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'ai');
      const aiBubbles = (aiMeta.agent === 'syifa_consumption_template' || isConsumptionQuestion(combinedText))
        ? [aiReply]
        : splitAiOutputIntoBubbles(aiReply);
      const sent = await sendDebouncedReplySequence(sock, from, senderNumber, aiBubbles, {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'ai',
        debounceGuard: guard
      });
      if (sent.length) await saveHistory(senderNumber, 'assistant', sent.map(item => item.text).join('\n.\n'));

      if (aiMeta.start_order) {
        const prefill = aiMeta.order_prefill || {};
        const data = {};
        if (Object.keys(prefill).length) data.order_prefill = prefill;
        if (userName && userName !== senderNumber) data.display_name = userName;
        if (prefill.phone) data.phone = normalizePhoneNumber(String(prefill.phone));
        const step = data.phone ? 'address' : 'name';
        setOrderSession(from, { step, data, lastActivity: Date.now(), startedAt: Date.now() });
        log('INFO', `Order session started by AI meta for ${senderNumber}`);
      }

      for (const signal of photoSignals) {
        const item = photoCatalog.find(p => p.type === signal.type && p.id === signal.id);
        if (item) {
          try {
            log('INFO', `Sending media ${item.type}:${item.id} ${item.url}`);
            await sendMediaAfterDebouncedText(sock, from, debounceBatch.chatId, sequence, item);
          } catch (e) {
            if (isDebounceAbortError(e)) throw e;
            log('ERROR', `Failed sending media ${item.type}:${item.id}: ${e.message}`);
          }
        }
      }

      try {
        await axios.post(`${ADMIN_URL}/api/log-conversation`, {
          timestamp: new Date().toISOString().replace('T', ' ').substring(0, 19),
          user_number: senderNumber,
          user_message: combinedText, ai_response: aiReply,
          kb_context: knowledgeContext.substring(0, 300)
        }, axiosConfig);
      } catch (e) { }

      return true;
    } catch (err) {
      if (isDebounceAbortError(err)) {
        log('INFO', `Debounce chat ${senderNumber}: stale reply aborted run=${debounceBatch.runId}`);
        return false;
      }
      log('ERROR', `Error processing message: ${err.message}`);
      const fallbackHistory = quotedContextText
        ? [...(dbHistory || []), { role: 'assistant', content: quotedContextText, timestamp: new Date(Date.now() - 1000).toISOString() }]
        : (dbHistory || []);
      const fallbackReply = await localSafeFallbackReply(combinedText, fallbackHistory, profile || {});
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequence(sock, from, senderNumber, textBubblesFromTemplate(fallbackReply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', fallbackReply);
      return true;
    }
  } finally {
    activeQuotedMessagesByJid.delete(from);
    if (rawFrom && rawFrom !== from) activeQuotedMessagesByJid.delete(rawFrom);
  }
}

// ------------------------------------------------------------------
// 9. WHATSAPP CONNECTION
// ------------------------------------------------------------------
async function connectToWhatsApp() {
  const generation = ++connectionGeneration;
  clearConnectionTimers();
  lastQR = null;
  isReady = false;
  setWAStatus('connecting', 'starting_socket');
  armConnectionWatchdog(generation);

  let currentSock;
  let saveCredsFn;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    saveCredsFn = saveCreds;
    const { version } = await fetchLatestBaileysVersion();
    currentSock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: process.env.BAILEYS_LOG_LEVEL || 'error' }),
      browser: Browsers.macOS('Desktop'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => true,
      defaultQueryTimeoutMs: 60000,
      qrTimeout: 120000,
      keepAliveIntervalMs: 30000,
      connectTimeoutMs: 60000
    });
    sock = currentSock;
  } catch (e) {
    log('ERROR', `Failed to start WA socket: ${e.message}`);
    setWAStatus('disconnected', `start_failed:${e.message}`);
    scheduleReconnect(5000);
    return;
  }

  currentSock.ev.on('creds.update', async (...args) => {
    if (generation !== connectionGeneration || sock !== currentSock) return;
    try {
      await saveCredsFn(...args);
    } catch (e) {
      log('ERROR', 'Gagal simpan WA creds: ' + e.message);
    }
  });

  currentSock.ev.on("messages.update", updates => {
    if (generation !== connectionGeneration || sock !== currentSock) return;
    for (const item of updates || []) {
      const id = item?.key?.id;
      if (!id || !outboundAckState.has(id)) continue;
      const status = item?.update?.status;
      const state = outboundAckState.get(id) || {};
      state.status = statusName(status);
      state.updatedAt = Date.now();
      outboundAckState.set(id, state);
      log("INFO", `WA ack messageId=${id} status=${state.status} jid=${cleanNumber(item?.key?.remoteJid || state.jid || "")}`);
    }
  });

  currentSock.ev.on("message-receipt.update", receipts => {
    if (generation !== connectionGeneration || sock !== currentSock) return;
    for (const item of receipts || []) {
      const id = item?.key?.id;
      if (!id || !outboundAckState.has(id)) continue;
      const state = outboundAckState.get(id) || {};
      state.status = item?.receipt?.readTimestamp ? "READ_RECEIPT" : "DELIVERY_RECEIPT";
      state.updatedAt = Date.now();
      outboundAckState.set(id, state);
      log("INFO", `WA receipt messageId=${id} status=${state.status} jid=${cleanNumber(item?.key?.remoteJid || state.jid || "")}`);
    }
  });

  currentSock.ev.on('call', async (calls) => {
    if (generation !== connectionGeneration || sock !== currentSock) return;
    for (const call of calls) {
      if (call.status === 'offer') {
        const callerId = call.from;
        log('INFO', `Menerima panggilan dari ${cleanNumber(callerId)}. Panggilan akan ditolak otomatis.`);
        try {
          if (currentSock.rejectCall) {
            await currentSock.rejectCall(call.id, callerId);
          }
          const replyText = 'Halo Kak! Mohon maaf sekali, saat ini Syifa hanya melayani via chat dan belum bisa menerima panggilan telepon atau *video call* 🙏🏻. Boleh langsung diketik saja ya Kak pesan atau pertanyaannya di sini, Syifa akan segera membalas dan membantu Kakak dengan senang hati! 😊✨';
          await sendMessageWithDelay(currentSock, callerId, { text: replyText });
        } catch (e) {
          log('WARN', `Gagal menangani panggilan dari ${cleanNumber(callerId)}: ${e.message}`);
        }
      }
    }
  });

  currentSock.ev.on('messages.upsert', async ({ messages }) => {
    if (generation !== connectionGeneration || sock !== currentSock) return;
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const rawFrom = msg.key.remoteJid;
    if (!isDirectCustomerJid(rawFrom)) {
      log('INFO', `Skip non-customer chat: ${rawFrom}`);
      return;
    }
    const address = await resolveMessageAddress(msg, currentSock);
    let from = address.replyJid || rawFrom;
    const alternateJids = (address.alternateJids || []).filter(Boolean);
    if (alternateJids.length) replyJidAlternates.set(from, alternateJids);
    if (from && rawFrom && from !== rawFrom) replyJidAlternates.set(rawFrom, [from]);
    if (rawFrom && rawFrom !== from) {
      lastInboundMessages.set(rawFrom, msg);
    } else {
      lastInboundMessages.set(from, msg);
    }
    let senderNumber = address.senderNumber || cleanNumber(rawFrom);
    let userName = msg.pushName || senderNumber;
    if (from !== rawFrom || address.source !== 'phone_jid') {
      log('INFO', `Alamat WA resolved source=${address.source} raw=${rawFrom} reply=${from} sender=${senderNumber}`);
    }
    const incomingMedia = incomingPaymentProofMedia(msg.message);
    const incomingSticker = incomingStickerMessage(msg.message);
    let text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || incomingMedia?.caption || '';
    const quotedText = quotedTextFromMessage(msg);
    if (quotedText) log('INFO', `Quoted context from ${senderNumber}: ${quotedText.substring(0, 120)}`);
    if (!text && !incomingMedia && !incomingSticker) return;

    // Only mark immediately as read for messages that bypass debounce
    if (incomingMedia || (incomingSticker && !text) || text.toLowerCase().includes('#closingan')) {
      await markIncomingMessageRead(currentSock, msg, senderNumber);
    }

    if (incomingMedia) {
      try {
        const historyForProof = await getHistory(senderNumber);
        const profileForProof = await getProfile(senderNumber);
        const handledProof = await handleIncomingPaymentProofMedia({
          sockRef: currentSock,
          from,
          msg,
          senderNumber,
          media: incomingMedia,
          history: historyForProof,
          profile: profileForProof
        });
        if (handledProof) return;
      } catch (e) {
        log('ERROR', `Gagal proses bukti transfer dari ${senderNumber}: ${e.message}`);
        await sendMessageWithDelay(currentSock, from, { text: 'Maaf Kak, bukti transfernya belum berhasil CS Syifa simpan. Boleh kirim ulang fotonya sebentar lagi ya.' }, { quoted: quotedMessageForMessage(from, msg) });
        return;
      }
    }

    if (incomingSticker && !text) {
      const historyForSticker = await getHistory(senderNumber);
      const profileForSticker = await getProfile(senderNumber);
      const reply = stickerAutoReply(historyForSticker, profileForSticker);
      await saveHistory(senderNumber, 'user', `[sticker] ${incomingSticker.mimeType}${incomingSticker.isAnimated ? ' animated' : ''}`);
      log('INFO', `Sticker dari ${senderNumber}: post_order=${hasCompletedPostOrderContext(historyForSticker, profileForSticker)}`);
      await sendTextAndRemember(currentSock, from, senderNumber, reply, { quoted: quotedMessageForMessage(from, msg) });
      return;
    }

    if (!text) return;
    log('INFO', `ðŸ“¨ Dari ${senderNumber}: ${text.substring(0, 80)}`);

    // CEK #closingan
    if (text.toLowerCase().includes('#closingan')) {
      await handleClosingan(from, text, senderNumber);
      return;
    }

    const chatId = debounceChatId(senderNumber, from);
    const debounceBatch = await queueDebouncedInboundMessage({ chatId, text, from, rawFrom, senderNumber, userName, quotedText, msg });
    if (!debounceBatch) return;

    let clearDebouncedMessages = false;
    try {
      ensureDebounceRunCurrent(debounceBatch.chatId, debounceBatch.runId);
      ensureDebounceScheduleCurrent(debounceBatch.chatId, debounceBatch.scheduleVersion);
      log('INFO', `Debounce chat ${debounceBatch.senderNumber}: reply combined batch count=${(debounceBatch.messages || []).length} run=${debounceBatch.runId}`);
      const ok = await processDebouncedBatch({ debounceBatch });
      if (!ok) return;
      clearDebouncedMessages = true;
    } finally {
      finalizeDebouncedProcessing(debounceBatch, clearDebouncedMessages);
    }
  });


  currentSock.ev.on('connection.update', (update) => {
    if (generation !== connectionGeneration || sock !== currentSock) {
      log('INFO', 'Ignoring stale WA connection event');
      return;
    }
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      lastQR = qr;
      isReady = false;
      setWAStatus('waiting_scan', 'qr_ready');
      const now = Date.now();
      if (now - lastQRLogAt > 30000) {
        lastQRLogAt = now;
        log('INFO', 'QR ready in admin panel');
      }
    }
    if (connection === 'open') {
      connectedUser = currentSock.user || null;
      const expectedNumber = normalizePhoneNumber(EXPECTED_WA_NUMBER);
      const actualNumber = connectedPhoneNumber(connectedUser);
      if (expectedNumber && actualNumber && actualNumber !== expectedNumber) {
        log("ERROR", `WA connected to wrong number ${actualNumber}; expected ${expectedNumber}. Resetting session for correct QR scan.`);
        isReady = false;
        setWAStatus("wrong_number", `connected:${actualNumber}:expected:${expectedNumber}`);
        try { currentSock.logout(); } catch (e) { log("WARN", `Logout wrong WA number failed: ${e.message}`); }
        resetAuthDir();
        scheduleReconnect(3000);
        return;
      }

      resetReconnectBackoff();
      log('INFO', `WhatsApp Connected as ${connectedUser?.id || '-'} ${connectedUser?.name || ''}`.trim());
      lastQR = null;
      setWAStatus('connected', 'socket_open_waiting_ready');
      if (readyTimer) clearTimeout(readyTimer);
      readyTimer = setTimeout(() => {
        if (generation !== connectionGeneration || sock !== currentSock) return;
        isReady = true;
        setWAStatus('connected', 'ready');
      }, 5000);
    }
    if (connection === 'close') {
      isReady = false;
      connectedUser = null;
      lastQR = null;
      if (readyTimer) {
        clearTimeout(readyTimer);
        readyTimer = null;
      }
      const reason = lastDisconnect?.error?.output?.statusCode;
      const errorDetail = summarizeBaileysError(lastDisconnect?.error);
      lastDisconnectCode = reason || null;
      setWAStatus('disconnected', `closed:${reason || 'unknown'}:${lastDisconnect?.error?.message || '-'}`);
      log('WARN', `Connection close detail: ${errorDetail}`);
      if (reason === DisconnectReason.loggedOut) {
        log('WARN', 'Connection logged out, resetting auth and waiting for QR');
        resetAuthDir();
        scheduleReconnect(3000);
      } else {
        scheduleBackoffReconnect(reason);
      }
    }
  });
}

// ------------------------------------------------------------------
// 10. HTTP ENDPOINTS
// ------------------------------------------------------------------
app.post('/send-message', async (req, res) => {
  const { to, message } = req.body || {};
  const cleanTo = String(to || '').trim();
  const cleanMessage = String(message || '').trim();
  if (!cleanTo || !cleanMessage) return res.status(400).json({ success: false, error: 'Nomor tujuan dan pesan wajib diisi' });
  if (!sock || !isReady) return res.status(503).json({ success: false, error: 'WA not ready' });
  try {
    const jid = cleanTo.includes('@') ? cleanTo : cleanTo + '@s.whatsapp.net';
    const result = await sendMessageWithDelay(sock, jid, { text: cleanMessage }, { skipDelay: true });
    res.json({ success: true, messageId: result && result.key ? result.key.id : null });
  } catch (e) {
    log('ERROR', `send-message failed: ${summarizeBaileysError(e)}`);
    res.status(500).json({ success: false, error: e.message || 'Gagal mengirim pesan WhatsApp' });
  }
});

app.get('/wa-status', (req, res) => res.json({
  status: waStatus,
  detail: waStatusDetail,
  updatedAt: waStatusUpdatedAt,
  isReady,
  hasQR: lastQR !== null,
  hasSocket: !!sock,
  reconnecting: !!reconnectTimer,
  lastDisconnectCode,
  connectedUser
}));

app.get('/wa-qr', (req, res) => {
  if (!lastQR) return res.json({ success: false });
  res.json({ success: true, qr: lastQR });
});

app.post('/wa-disconnect', async (req, res) => {
  try {
    connectionGeneration++;
    clearConnectionTimers();
    const oldSock = sock;
    stopCurrentSocket();
    lastQR = null;
    setWAStatus('disconnected', 'manual_disconnect');
    if (oldSock) {
      try { await oldSock.logout(); } catch (e) { }
    }
    res.json({ success: true, status: waStatus, detail: waStatusDetail });
  }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post('/wa-reconnect', async (req, res) => {
  try {
    connectionGeneration++;
    clearConnectionTimers();
    stopCurrentSocket();
    resetAuthDir();
    lastQR = null;
    isReady = false;
    lastDisconnectCode = null;
    setWAStatus('connecting', 'manual_reconnect_reset_auth');
    setTimeout(connectToWhatsApp, 800);
    res.json({ success: true, status: waStatus, detail: waStatusDetail });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post('/wa-reset-session', async (req, res) => {
  try {
    connectionGeneration++;
    clearConnectionTimers();
    stopCurrentSocket();
    resetAuthDir();
    lastQR = null;
    isReady = false;
    lastDisconnectCode = null;
    setWAStatus('connecting', 'manual_reset_session');
    setTimeout(connectToWhatsApp, 800);
    res.json({ success: true, status: waStatus, detail: waStatusDetail });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Health check
app.get('/health', (req, res) => res.json({
  status: 'ok',
  version: 'v2.6-save-creds-scope-fix',
  waStatus,
  waStatusDetail,
  isReady,
  hasQR: lastQR !== null,
  reconnecting: !!reconnectTimer,
  lastDisconnectCode,
  connectedUser
}));

// ------------------------------------------------------------------
// 11. START SERVER
// ------------------------------------------------------------------
app.listen(PORT, () => {
  log('INFO', `WA Gateway v2.6-save-creds-scope-fix on port ${PORT}`);
  connectToWhatsApp();
});
