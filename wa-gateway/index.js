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
const fs = require('fs');
const path = require('path');
const dns = require('dns');

try {
  dns.setDefaultResultOrder('ipv4first');
} catch (e) {
  // Older Node builds may not expose setDefaultResultOrder.
}

const app = express();
app.use(bodyParser.json());

const config = require('./src/config');
const { PORT, ADMIN_URL, AI_URL, MAX_HISTORY, ADMIN_WA, EXPECTED_WA_NUMBER, INTERNAL_API_KEY, INBOUND_BURST_DEBOUNCE_MS, SEND_MESSAGE_TIMEOUT_MS, DEBOUNCE_IDLE_MIN_MS, DEBOUNCE_IDLE_MAX_MS, DEBOUNCE_TYPING_MIN_MS, DEBOUNCE_TYPING_MAX_MS, INITIAL_TYPING_MIN_MS, INITIAL_TYPING_MAX_MS, INTER_BUBBLE_GAP_MIN_MS, INTER_BUBBLE_GAP_MAX_MS, FOLLOWUP_TYPING_MIN_MS, FOLLOWUP_TYPING_MAX_MS, MEDIA_AFTER_TEXT_DELAY_MIN_MS, MEDIA_AFTER_TEXT_DELAY_MAX_MS, PAYMENT_PROOF_REPLY_DELAY_MIN_MS, PAYMENT_PROOF_REPLY_DELAY_MAX_MS, WA_CONNECT_WATCHDOG_MS, requireInternalAuth, axiosConfig, getDashboardPackagePrice, dashboardPriceLines, fetchDynamicWaNumber, fetchDynamicPaymentInfo } = config;
const { aiQueue } = require('./src/queue');
const { splitAiReplyForWhatsApp } = require('./src/replyBubbles');

// ------------------------------------------------------------------
// 1. LOGGING (Moved to src/logger.js)
const { log, logEvent, summarizeBaileysError, statusName } = require('./src/logger');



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
let reconnectDueAt = null;
let reconnectBackoffAttempt = 0;
let manualQrFastRetryUntil = 0;
let readyTimer = null;
let connectWatchdogTimer = null;
let lastQRLogAt = 0;
let connectStartedAt = null;
let lastDisconnectDetail = '';
let lastReconnectReason = '';
let lastReconnectDelayMs = 0;
let lastStaleConnectionEventLogAt = 0;
const reconnectEvents = [];
const {
  inboundBurstBuffers,
  pendingMessagesByChatId,
  debounceTimersByChatId,
  debounceResolversByChatId,
  debounceScheduleVersionsByChatId,
  chatRunVersions,
  processingLocksByChatId,
  activeDebounceRunsByJid,
  activeQuotedMessagesByJid,
  activeReplySequencesByChatId,
  sentReplyFingerprintsByChatId,
  recentReplyTextsByChatId,
  seenInboundMessageIds,
  sentMessageCache,
  outboundAckState,
  replyJidAlternates,
  lastInboundMessages,
  orderSessions,
  persistOrderSessions,
  removeOrderSession,
  setOrderSession
} = require('./src/state');

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 menit
const AUTH_DIR = path.join(__dirname, 'auth_info_baileys');
const RETRYABLE_SEND_ERROR_PATTERN = /\b(Connection Closed|sendMessage timeout|Timed Out|ETIMEDOUT|ECONNRESET|WebSocket Error|Precondition Required)\b/i;
const PENDING_REPLY_MAX_ATTEMPTS = Math.max(1, parseInt(process.env.WA_PENDING_REPLY_MAX_ATTEMPTS || '3', 10) || 3);
const PENDING_REPLY_RETRY_DELAYS_MS = String(process.env.WA_PENDING_REPLY_RETRY_DELAYS_MS || '5000,15000,45000')
  .split(',')
  .map(value => parseInt(value.trim(), 10))
  .filter(value => Number.isFinite(value) && value > 0);
const WA_RECONNECT_JITTER_MS = Math.max(0, parseInt(process.env.WA_RECONNECT_JITTER_MS || '3000', 10) || 0);
const WA_DEFAULT_QUERY_TIMEOUT_MS = Math.max(10000, parseInt(process.env.WA_DEFAULT_QUERY_TIMEOUT_MS || '90000', 10) || 90000);
const WA_QR_TIMEOUT_MS = Math.max(30000, parseInt(process.env.WA_QR_TIMEOUT_MS || '120000', 10) || 120000);
const WA_KEEPALIVE_INTERVAL_MS = Math.max(10000, parseInt(process.env.WA_KEEPALIVE_INTERVAL_MS || '25000', 10) || 25000);
const WA_SOCKET_CONNECT_TIMEOUT_MS = Math.max(10000, parseInt(process.env.WA_SOCKET_CONNECT_TIMEOUT_MS || '90000', 10) || 90000);
const PENDING_INBOUND_FILE = process.env.WA_PENDING_INBOUND_FILE || path.join(__dirname, 'data', 'pending_inbound_replies.json');
const PENDING_INBOUND_TTL_MS = Math.max(60000, parseInt(process.env.WA_PENDING_INBOUND_TTL_MS || '3600000', 10) || 3600000);
const PENDING_INBOUND_MAX_ATTEMPTS = Math.max(1, parseInt(process.env.WA_PENDING_INBOUND_MAX_ATTEMPTS || '3', 10) || 3);
const PENDING_INBOUND_RECOVERY_DELAY_MS = Math.max(1000, parseInt(process.env.WA_PENDING_INBOUND_RECOVERY_DELAY_MS || '5000', 10) || 5000);
const WA_DOWN_ALERT_AFTER_MS = Math.max(30000, parseInt(process.env.WA_DOWN_ALERT_AFTER_MS || '120000', 10) || 120000);
const WA_DOWN_ALERT_COOLDOWN_MS = Math.max(60000, parseInt(process.env.WA_DOWN_ALERT_COOLDOWN_MS || '900000', 10) || 900000);
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const pendingReplyQueue = [];
let pendingReplyDrainTimer = null;
let pendingReplyDrainRunning = false;
let pendingInboundRecoveryTimer = null;
let pendingInboundRecoveryRunning = false;
let lastInboundRecoveryAt = '';
let lastInboundRecoveryError = '';
let lastReadyState = false;
let waDownSince = 0;
let lastDownAlertAt = 0;
let pendingInboundRecords = loadPendingInboundRecords();


function setWAStatus(status, detail = '') {
  waStatus = status;
  waStatusDetail = detail;
  waStatusUpdatedAt = new Date().toISOString();
}


async function sendGatewayAlert(text) {
  const message = String(text || '').trim();
  if (!message) return false;
  try {
    const res = await axios.post(
      `${ADMIN_URL}/api/internal/telegram-alert`,
      { text: message.slice(0, 4096) },
      { ...axiosConfig, timeout: 10000 }
    );
    if (res.data?.success) return true;
    log('WARN', `Gateway alert via admin skipped: ${res.data?.error || 'unknown'}`);
  } catch (e) {
    log('WARN', `Gateway alert via admin failed: ${e.message}`);
  }

  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    log('WARN', `Gateway alert skipped; Telegram env not configured: ${message}`);
    return false;
  }
  try {
    await axios.post(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      { chat_id: TELEGRAM_CHAT_ID, text: message.slice(0, 4096), parse_mode: 'HTML' },
      { timeout: 10000 }
    );
    return true;
  } catch (e) {
    log('ERROR', `Gateway alert Telegram failed: ${e.message}`);
    return false;
  }
}

function startWAHealthMonitor() {
  setInterval(() => {
    const ready = Boolean(sock && isReady && waStatus === 'connected');
    const now = Date.now();
    if (ready) {
      if (waDownSince && !lastReadyState) {
        log('INFO', `WA recovered after ${Math.round((now - waDownSince) / 1000)}s`);
      }
      waDownSince = 0;
      lastReadyState = true;
      return;
    }
    if (!waDownSince) waDownSince = now;
    lastReadyState = false;
    const downForMs = now - waDownSince;
    if (downForMs < WA_DOWN_ALERT_AFTER_MS) return;
    if (now - lastDownAlertAt < WA_DOWN_ALERT_COOLDOWN_MS) return;
    lastDownAlertAt = now;
    const retryText = reconnectDueAt ? ` Retry in ${Math.max(0, Math.round((reconnectDueAt - now) / 1000))}s.` : '';
    const message = [
      '<b>WA Gateway belum ready</b>',
      `Status: ${waStatus}`,
      `Detail: ${waStatusDetail || '-'}`,
      `Down: ${Math.round(downForMs / 1000)}s`,
      `Last disconnect: ${lastDisconnectCode || '-'} ${lastDisconnectDetail || ''}`.trim(),
      `Pending inbound: ${pendingInboundRecords.length}`,
      retryText.trim()
    ].filter(Boolean).join('\n');
    log('WARN', `WA down alert: status=${waStatus} detail=${waStatusDetail || '-'} downForMs=${downForMs}`);
    sendGatewayAlert(message).catch(() => {});
  }, 30000).unref?.();
}

function loadPendingInboundRecords() {
  try {
    if (!fs.existsSync(PENDING_INBOUND_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(PENDING_INBOUND_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - PENDING_INBOUND_TTL_MS;
    return parsed.filter(item => item && item.status === 'pending' && Number(item.receivedAt || 0) >= cutoff);
  } catch (e) {
    log('WARN', `Failed to load pending inbound recovery file: ${e.message}`);
    return [];
  }
}

function persistPendingInboundRecords() {
  try {
    fs.mkdirSync(path.dirname(PENDING_INBOUND_FILE), { recursive: true });
    const cutoff = Date.now() - PENDING_INBOUND_TTL_MS;
    pendingInboundRecords = pendingInboundRecords.filter(item => item && item.status === 'pending' && Number(item.receivedAt || 0) >= cutoff);
    fs.writeFileSync(PENDING_INBOUND_FILE, JSON.stringify(pendingInboundRecords, null, 2));
  } catch (e) {
    lastInboundRecoveryError = e.message;
    log('WARN', `Failed to persist pending inbound recovery file: ${e.message}`);
  }
}

function pendingInboundKey(chatId, messageId) {
  return `${String(chatId || '').trim()}::${String(messageId || '').trim()}`;
}

function upsertPendingInboundBatch({ debounceBatch, from, rawFrom, senderNumber, userName, text, messageId, batchMessages }) {
  const cleanText = String(text || '').trim();
  if (!cleanText || !senderNumber || !messageId) return '';
  const chatId = debounceBatch?.chatId || debounceChatId(senderNumber, from);
  const key = pendingInboundKey(chatId, messageId);
  const now = Date.now();
  const existing = pendingInboundRecords.find(item => item.key === key);
  const record = {
    key,
    status: 'pending',
    chatId,
    runId: debounceBatch?.runId || 0,
    scheduleVersion: debounceBatch?.scheduleVersion || 0,
    from,
    rawFrom,
    senderNumber,
    userName,
    text: cleanText,
    messageId,
    batchCount: Array.isArray(batchMessages) ? batchMessages.length : 1,
    receivedAt: Math.min(...(batchMessages || []).map(item => Number(item.receivedAt || now)).filter(Number.isFinite), now),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    attempts: existing?.attempts || 0,
    lastError: existing?.lastError || ''
  };
  if (existing) Object.assign(existing, record);
  else pendingInboundRecords.push(record);
  persistPendingInboundRecords();
  return key;
}

function markPendingInboundDone(key, status = 'replied', detail = '') {
  if (!key) return;
  const before = pendingInboundRecords.length;
  pendingInboundRecords = pendingInboundRecords.filter(item => item.key !== key);
  if (pendingInboundRecords.length !== before) {
    persistPendingInboundRecords();
    logEvent('pending_inbound_done', { key, status, detail });
  }
}

function pendingInboundSummary() {
  return {
    count: pendingInboundRecords.length,
    recovering: pendingInboundRecoveryRunning,
    lastRecoveryAt: lastInboundRecoveryAt,
    lastRecoveryError: lastInboundRecoveryError,
    oldestAgeMs: pendingInboundRecords.length ? Math.max(0, Date.now() - Math.min(...pendingInboundRecords.map(item => Number(item.receivedAt || Date.now())))) : 0
  };
}

function schedulePendingInboundRecovery(delayMs = PENDING_INBOUND_RECOVERY_DELAY_MS) {
  if (pendingInboundRecoveryTimer) clearTimeout(pendingInboundRecoveryTimer);
  pendingInboundRecoveryTimer = setTimeout(() => {
    pendingInboundRecoveryTimer = null;
    recoverPendingInboundReplies().catch(error => {
      lastInboundRecoveryError = error.message;
      log('ERROR', `Pending inbound recovery error: ${error.message}`);
    });
  }, Math.max(0, delayMs));
}

function historyHasAssistantAfterPending(history, record) {
  const receivedAt = Number(record.receivedAt || 0);
  let sawUser = false;
  for (const item of history || []) {
    const role = item?.role;
    const content = String(item?.content || '');
    const timestamp = Date.parse(String(item?.timestamp || '').replace(' ', 'T')) || 0;
    if (role === 'user' && content.trim() === String(record.text || '').trim() && (!receivedAt || timestamp >= receivedAt - 1000)) sawUser = true;
    if (role === 'assistant' && ((receivedAt && timestamp >= receivedAt - 1000) || (!receivedAt && sawUser))) return true;
  }
  return false;
}

async function recoverPendingInboundReplies() {
  if (pendingInboundRecoveryRunning) return;
  if (!pendingInboundRecords.length) return;
  if (!sock || !isReady) {
    schedulePendingInboundRecovery(5000);
    return;
  }
  pendingInboundRecoveryRunning = true;
  lastInboundRecoveryAt = new Date().toISOString();
  lastInboundRecoveryError = '';
  try {
    const cutoff = Date.now() - PENDING_INBOUND_TTL_MS;
    pendingInboundRecords = pendingInboundRecords.filter(item => item && item.status === 'pending' && Number(item.receivedAt || 0) >= cutoff);
    for (const record of [...pendingInboundRecords]) {
      if (!record || record.attempts >= PENDING_INBOUND_MAX_ATTEMPTS) {
        markPendingInboundDone(record?.key, 'expired_or_max_attempts', record?.lastError || 'max_attempts');
        continue;
      }
      const history = await getHistory(record.senderNumber);
      if (historyHasAssistantAfterPending(history, record)) {
        markPendingInboundDone(record.key, 'already_replied', 'assistant_history_after_user');
        continue;
      }
      record.attempts += 1;
      record.updatedAt = Date.now();
      persistPendingInboundRecords();
      logEvent('pending_inbound_recovery_start', {
        userNumber: record.senderNumber,
        chatId: record.chatId,
        messageId: record.messageId,
        attempt: record.attempts
      });
      try {
        const profile = await getProfile(record.senderNumber);
        const historyForAi = (history || []).filter(item => !(item?.role === 'user' && String(item?.content || '').trim() === String(record.text || '').trim()));
        const response = await axios.post(`${AI_URL}/ai-chat`, {
          content: record.text,
          history: historyForAi,
          profile,
          userNumber: record.senderNumber,
          knowledgeContext: 'RECOVERY_CONTEXT: Balas pesan terakhir customer yang belum sempat terjawab karena koneksi WhatsApp terputus. Jangan minta customer mengirim ulang pesan.'
        }, axiosConfig);
        let aiReply = String(response.data?.choices?.[0]?.message?.content || '').trim();
        const aiMeta = response.data?._meta || {};
        if (!aiReply) throw new Error('empty_ai_reply');
        aiReply = aiReply.replace(/diskon\s+\d+%/gi, '').replace(/promo\s+diskon[^.!?\n]*/gi, '').replace(/knowledge base/gi, '').replace(/klik FAQ/gi, 'tanyakan langsung').trim();
        await saveProfile(record.senderNumber, aiMeta.profile_updates, aiMeta.summary);
        const bubbles = splitAiReplyForWhatsApp(aiReply, aiMeta, splitAiOutputIntoBubbles);
        const recoveryRunId = nextDebounceRunId(record.chatId);
        const recoveryScheduleVersion = nextDebounceScheduleVersion(record.chatId);
        const sequence = startReplySequence(record.chatId, recoveryRunId, recoveryScheduleVersion, 'recovery');
        const sent = await sendDebouncedReplySequenceWithRetry(sock, record.from, record.senderNumber, bubbles, {
          chatId: record.chatId,
          sequence,
          mode: 'recovery',
          messageId: record.messageId,
          sendOptions: { skipQuoted: true },
          fastFirstReply: true
        });
        if (!sent.length) throw new Error('recovery_send_failed');
        await saveHistory(record.senderNumber, 'assistant', sent.map(item => item.text).join('\n.\n'));
        markPendingInboundDone(record.key, 'replied', 'recovery_sent');
        logEvent('pending_inbound_recovery_sent', {
          userNumber: record.senderNumber,
          chatId: record.chatId,
          messageId: record.messageId,
          bubbles: sent.length,
          intent: aiMeta.intent,
          agent: aiMeta.agent
        });
      } catch (e) {
        record.lastError = e.message;
        record.updatedAt = Date.now();
        persistPendingInboundRecords();
        lastInboundRecoveryError = e.message;
        log('WARN', `Pending inbound recovery failed ${record.senderNumber}: ${e.message}`);
      }
    }
    if (pendingInboundRecords.length) schedulePendingInboundRecovery(PENDING_INBOUND_RECOVERY_DELAY_MS);
  } finally {
    pendingInboundRecoveryRunning = false;
  }
}

function isRetryableSendFailure(errorText = '') {
  return RETRYABLE_SEND_ERROR_PATTERN.test(String(errorText || ''));
}

function pendingReplyRetryDelayMs(attempt) {
  const index = Math.max(0, Math.min(attempt - 1, PENDING_REPLY_RETRY_DELAYS_MS.length - 1));
  return PENDING_REPLY_RETRY_DELAYS_MS[index] || 5000;
}

function schedulePendingReplyDrain(delayMs = 0) {
  if (pendingReplyDrainTimer) clearTimeout(pendingReplyDrainTimer);
  pendingReplyDrainTimer = setTimeout(() => {
    pendingReplyDrainTimer = null;
    drainPendingReplyQueue().catch(error => log('ERROR', `Pending reply drain error: ${error.message}`));
  }, Math.max(0, delayMs));
}

function enqueuePendingReply({ from, senderNumber, chatId, runId, messageId, text, reason, attempt = 0 }) {
  const cleanText = String(text || '').trim();
  if (!from || !cleanText) return;
  const duplicate = pendingReplyQueue.some(item => item.from === from && item.text === cleanText && item.messageId === messageId);
  if (duplicate) return;
  const item = {
    from,
    senderNumber,
    chatId,
    runId,
    messageId,
    text: cleanText,
    reason: String(reason || 'send_failed'),
    attempt,
    createdAt: Date.now(),
    nextAttemptAt: Date.now() + pendingReplyRetryDelayMs(attempt + 1)
  };
  pendingReplyQueue.push(item);
  logEvent('reply_retry_queued', {
    userNumber: senderNumber,
    chatId,
    runId,
    messageId,
    attempt: item.attempt + 1,
    queueSize: pendingReplyQueue.length,
    reason: item.reason
  });
  schedulePendingReplyDrain(item.nextAttemptAt - Date.now());
}

async function sendDebouncedReplySequenceWithRetry(sockRef, from, senderNumber, bubbles, options = {}) {
  const sent = await sendDebouncedReplySequence(sockRef, from, senderNumber, bubbles, options);
  const failedBubbles = Array.isArray(sent.failedBubbles) ? sent.failedBubbles : [];
  const retryableFailedBubbles = failedBubbles.filter(item => isRetryableSendFailure(item.reason));
  if (retryableFailedBubbles.length) {
    for (const failedBubble of retryableFailedBubbles) {
      enqueuePendingReply({
        from,
        senderNumber,
        chatId: options.chatId,
        runId: options.sequence?.runId,
        messageId: options.debounceGuard?.messageId || options.messageId || '',
        text: failedBubble.text,
        reason: failedBubble.reason || 'debounced_send_failed'
      });
    }
  }
  return sent;
}

async function drainPendingReplyQueue() {
  if (pendingReplyDrainRunning) return;
  if (!pendingReplyQueue.length) return;
  if (!sock || !isReady) {
    schedulePendingReplyDrain(5000);
    return;
  }
  pendingReplyDrainRunning = true;
  try {
    const now = Date.now();
    let nextDueInMs = null;
    for (let index = 0; index < pendingReplyQueue.length; index += 1) {
      const item = pendingReplyQueue[index];
      if (!item || item.nextAttemptAt > now) {
        if (item) {
          const dueIn = item.nextAttemptAt - now;
          nextDueInMs = nextDueInMs === null ? dueIn : Math.min(nextDueInMs, dueIn);
        }
        continue;
      }
      item.attempt += 1;
      log('INFO', `Retry pending reply ${item.senderNumber || cleanNumber(item.from)} attempt=${item.attempt}/${PENDING_REPLY_MAX_ATTEMPTS} chat=${item.chatId}`);
      const result = await sendMessageWithDelay(sock, item.from, { text: item.text }, { skipDelay: true, skipQuoted: true, skipAlternateSend: true });
      if (result) {
        pendingReplyQueue.splice(index, 1);
        index -= 1;
        await saveHistory(item.senderNumber, 'assistant', item.text);
        logEvent('reply_retry_sent', {
          userNumber: item.senderNumber,
          chatId: item.chatId,
          runId: item.runId,
          messageId: item.messageId,
          attempt: item.attempt,
          queueSize: pendingReplyQueue.length
        });
        continue;
      }
      if (item.attempt >= PENDING_REPLY_MAX_ATTEMPTS) {
        pendingReplyQueue.splice(index, 1);
        index -= 1;
        logEvent('reply_failed_permanent', {
          userNumber: item.senderNumber,
          chatId: item.chatId,
          runId: item.runId,
          messageId: item.messageId,
          attempts: item.attempt,
          reason: item.reason
        });
        continue;
      }
      item.nextAttemptAt = Date.now() + pendingReplyRetryDelayMs(item.attempt + 1);
      const dueIn = item.nextAttemptAt - Date.now();
      nextDueInMs = nextDueInMs === null ? dueIn : Math.min(nextDueInMs, dueIn);
    }
    if (pendingReplyQueue.length) schedulePendingReplyDrain(nextDueInMs === null ? 5000 : nextDueInMs);
  } finally {
    pendingReplyDrainRunning = false;
  }
}

function clearConnectionTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    reconnectDueAt = null;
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
    scheduleBackoffReconnect('connect_watchdog_timeout');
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

function scheduleReconnect(delayMs = 5000, reason = "scheduled") {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  lastReconnectReason = String(reason || "scheduled");
  lastReconnectDelayMs = Math.max(0, delayMs);
  reconnectDueAt = Date.now() + delayMs;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectDueAt = null;
    connectToWhatsApp().catch(error => {
      log("ERROR", "WA reconnect crashed: " + error.message);
      setWAStatus("disconnected", "reconnect_crashed:" + error.message);
      scheduleBackoffReconnect("reconnect_crashed");
    });
  }, delayMs);
}

function armManualQrFastRetry() {
  manualQrFastRetryUntil = Date.now() + 90000;
  resetReconnectBackoff();
}

function isManualQrFastRetryActive() {
  return manualQrFastRetryUntil > Date.now();
}

function resetReconnectBackoff() {
  reconnectBackoffAttempt = 0;
}

function recordReconnectEvent(reason, delayMs) {
  const now = Date.now();
  reconnectEvents.push({
    reason: String(reason || "unknown"),
    delayMs: Math.max(0, delayMs || 0),
    at: new Date(now).toISOString()
  });
  const cutoff = now - 15 * 60 * 1000;
  while (reconnectEvents.length && Date.parse(reconnectEvents[0].at) < cutoff) reconnectEvents.shift();
  if (reconnectEvents.length > 100) reconnectEvents.splice(0, reconnectEvents.length - 100);
}

function reconnectSummary() {
  const now = Date.now();
  const recent = reconnectEvents.filter(item => Date.parse(item.at) >= now - 15 * 60 * 1000);
  return {
    last15m: recent.length,
    lastReason: recent.length ? recent[recent.length - 1].reason : lastReconnectReason,
    lastDelayMs: recent.length ? recent[recent.length - 1].delayMs : lastReconnectDelayMs,
    recent: recent.slice(-5)
  };
}

function scheduleBackoffReconnect(reason) {
  const backoffSteps = String(process.env.WA_RECONNECT_BACKOFF_MS || '5000,15000,30000,60000,120000')
    .split(',')
    .map(value => parseInt(value.trim(), 10))
    .filter(value => Number.isFinite(value) && value > 0);
  const steps = backoffSteps.length ? backoffSteps : [5000, 15000, 30000, 60000, 120000];
  const index = Math.min(reconnectBackoffAttempt, steps.length - 1);
  const baseDelayMs = steps[index];
  const jitterMs = WA_RECONNECT_JITTER_MS ? Math.floor(Math.random() * WA_RECONNECT_JITTER_MS) : 0;
  const delayMs = baseDelayMs + jitterMs;
  reconnectBackoffAttempt += 1;
  recordReconnectEvent(reason || 'unknown', delayMs);
  log('WARN', 'Connection closed (' + (reason || 'unknown') + '), reconnecting in ' + Math.round(delayMs / 1000) + 's... backoffAttempt=' + reconnectBackoffAttempt + ' baseDelayMs=' + baseDelayMs + ' jitterMs=' + jitterMs);
  scheduleReconnect(delayMs, reason || 'unknown');
}

function isTransientNetworkClose(errorDetail, errorMessage = '') {
  return /\b(EAI_AGAIN|ENOTFOUND|ECONNRESET|ETIMEDOUT|getaddrinfo|network|websocket error|connection was lost)\b/i
    .test(String(errorDetail || "") + " " + String(errorMessage || ""));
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

function uniqueOrderSessionKeys(...values) {
  const keys = [];
  for (const value of values) {
    const key = String(value || '').trim();
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

function orderSessionKeys(from, rawFrom, senderNumber) {
  const phoneJid = phoneJidFromNumber(senderNumber);
  const cleanFrom = cleanNumber(from);
  const cleanRaw = cleanNumber(rawFrom);
  return uniqueOrderSessionKeys(from, rawFrom, phoneJid, cleanFrom, cleanRaw, normalizePhoneNumber(senderNumber));
}

function adoptOrderSessionAlias(primaryKey, aliases) {
  if (!primaryKey || orderSessions[primaryKey]) return;
  const sourceKey = (aliases || []).find(key => key && key !== primaryKey && orderSessions[key]);
  if (!sourceKey) return;
  setOrderSession(primaryKey, { ...orderSessions[sourceKey], lastActivity: Date.now() });
  log('INFO', 'Order session alias adopted ' + sourceKey + ' -> ' + primaryKey);
}

// Jalankan cleanup setiap 5 menit
setInterval(cleanupSessions, 5 * 60 * 1000);

// ------------------------------------------------------------------
// 4. HELPERS (Moved to src/helpers.js)
const {
  cleanNumber,
  numberFromPhoneJid,
  phoneJidFromNumber,
  resolveSenderNumber,
  isLidJid,
  resolvePhoneForLid,
  resolveMessageAddress,
  normalizePhoneNumber,
  connectedPhoneNumber,
  boundedRandomMs,
  sleep,
  createCombinedTextFromBatch,
  isPromoGreetingText,
  normalizedPromoGreetingReply,
  orderDataForm,
  orderHowToReply,
  isPriceSummaryText,
  isCompositionReplyText,
  isDosageReplyText,
  splitAiOutputIntoBubbles,
  splitLongTextIntoBubbles,
  textBubblesFromTemplate,
  normalizedRecentReplyText,
  isOrderCriticalReplyText,
  wasRecentReplyTextSent,
  markRecentReplyTextSent,
  startReplySequence,
  cancelPendingReplySequence,
  isReplySequenceStillValid,
  ensureReplySequenceStillValid,
  presenceTargetJids,
  sendPresenceWithLog,
  waitReplySequenceMs,
  waitDebouncedInitialTyping,
  sendDebouncedReplySequence,
  sendMediaAfterDebouncedText,
  debounceChatId,
  nextDebounceRunId,
  isDebounceRunCurrent,
  nextDebounceScheduleVersion,
  isDebounceScheduleCurrent,
  ensureDebounceScheduleCurrent,
  markInboundSeen,
  debounceAbortError,
  isDebounceAbortError,
  ensureDebounceRunCurrent,
  normalizeReplyFingerprint,
  debounceReplyFingerprint,
  ensureDebounceReplyNotDuplicate,
  markDebounceReplySent,
  waitForChatProcessingSlot,
  queueDebouncedInboundMessage,
  sendDebounceTyping,
  finalizeDebouncedProcessing,
  parseOrderIdentity,
  cleanDisplayName,
  isAlreadyProvidedReply,
  isClosingThanksReply,
  isSelfRecipientReply,
  parseQuantity,
  normalizeFormLabel,
  cleanFlexibleOrderValue,
  titleCaseFlexibleOrder,
  isFlexibleOrderNoiseLine,
  inferIndonesianProvince,
  extractFlexibleOrderLocation,
  parseFlexibleOrderForm,
  hasConsultationOnlySignal,
  isDirectConsultationStartRequest,
  directConsultationStartReply,
  generalQuestionStartReply,
  isGreetingOnlyStart,
  hasProductInfoQuestionSignal,
  hasOrderDataSignal,
  isGeneralQuestionStart,
  isPackageOrderShortcut,
  shouldSkipOrderFormParsing,
  parseStructuredOrderForm,
  buildOrderPrefill,
  inferOrderPackage,
  buildOrderProductAndTotal,
  orderSubtotalFromQuantity,
  calculateConfirmedOrderTotal,
  shippingCourierLabelFromData,
  applyShippingAuditToOrderData,
  normalizeAddressPart,
  captureAddressPart,
  normalizeStructuredOrderFields,
  cleanOrderStreetForAddress,
  compactRtRwPart,
  buildOrderAddress,
  displayOrderPayment,
  displayOrderMoney,
  cleanProductName,
  formatCleanOrderConfirmation,
  mergeStructuredOrderFields,
  structuredOrderPartialFields,
  missingStructuredOrderReply,
  storeStructuredOrderPartial,
  validateStructuredOrder,
  paymentMode,
  compactRevisionText,
  normalizeRevisionCompare,
  orderPaymentDisplay,
  orderPaymentPatchValue,
  activeOrderPayment,
  isOrderRevisionRequest,
  isNoRevisionMessage,
  isRevisionApproval,
  isRevisionCancel,
  cleanRevisionValue,
  stopAtOtherRevisionField,
  extractRevisionMatch,
  inferProductRevision,
  buildRevisionPatch,
  orderFieldDisplay,
  orderFieldOldValue,
  buildRevisionDiff,
  unchangedRevisionSummary,
  formatRevisionDraftReply,
  formatNoRevisionReply,
  formatRevisionAppliedReply,
  startOrderRevisionDraft,
  applyOrderRevisionDraft,
  handleStructuredOrderForm,
  isDirectCustomerJid,
  notifAdminEskalasi,
  getHistory,
  saveHistory,
  unwrapMessageContent,
  textFromMessageContent,
  quotedTextFromMessage,
  incomingPaymentProofMedia,
  incomingStickerMessage,
  hasCompletedPostOrderContext,
  stickerAutoReply,
  looksLikePaymentProofContext,
  summarizeMediaDownloadError,
  bufferFromStream,
  bufferFromBaileysMedia,
  handleIncomingPaymentProofMedia,
  quotedMessageForJid,
  quotedMessageForMessage,
  sendMessageWithDelay,
  sendTextAndRemember,
  getProfile,
  looksLikeIncomingOrderData,
  isOrderStatusQuestion,
  getOrderStatusReply,
  saveProfile,
  getActiveHandoff,
  getAiSystemContext,
  getChatPriority,
  checkRateLimitSpam
} = require('./src/helpers');
// 5. INTENT DETECTION (Moved to src/intentDetection.js)
const {
  hasMaleHealthContext,
  isExplicitOrderRequest,
  isShortProductRequest,
  isProductPackagingQuestion,
  isShippingEstimateQuestion,
  isShippingCourierQuestion,
  localBenefitReply,
  localCompositionReply,
  localHalalReply,
  localBpomReply,
  isSideEffectQuestion,
  localSideEffectReply,
  localPriceReply,
  isPackageRecommendationRequest,
  localPainAreaFromContext,
  localPainTimingHint,
  localPainPackageRecommendation,
  localPackageRecommendationReply,
  localContextualPriceReply,
  localPainQualityFromText,
  localPainLocationsFromText,
  localFormatList,
  localPainDurationFromText,
  isConsultOnlyRequest,
  consultationResetProfileUpdates,
  localPainTimingFromText,
  localPainContextFromHistory,
  localPainRedFlagState,
  localPainRecommendation,
  localNegativePainRecommendation,
  localPainConsultationReply,
  localDigestiveRedFlagState,
  localDigestiveDetailLabel,
  localDigestiveTriggerLabel,
  localDigestiveRedFlagQuestion,
  localIndonesianNumberValue,
  localDurationValueFromText,
  localDigestiveFollowupReply,
  localAgeValueFromText,
  localVitalityContextFromHistory,
  localRecentVitalityAgeFromHistory,
  localVitalityFollowupReply,
  localConsultationReply,
  localAgeEligibilityReply,
  isAgeEligibilityQuestion,
  isHealthSafetyQuestion,
  localHealthSafetyReply,
  localDosageReply,
  localConsumptionReply,
  isConsumptionQuestion,
  localCourierReply,
  localShippingEstimateReply,
  isShippingCostQuestion,
  inferProvinceFromShippingText,
  parseShippingLocationForQuote,
  localShippingCostReply,
  compactShippingDestination,
  shippingQuoteReplyText,
  formatRupiahLabel,
  localShippingQuoteReply,
  extractOrderReference,
  hasRecentComplaintContext,
  localOperationalComplaintFollowupReply,
  isOperationalComplaint,
  localOperationalComplaintReply,
  hasConsultationTopicSignal,
  localConsultationTopicReply,
  localMultiTopicReply,
  localMultiTopicReplyWithFaqs,
  isTestimonialRequest,
  isProductPhotoRequest,
  productPhotoReply,
  selectProductPhotoMedia,
  productPackagingReply,
  isVideoUrl,
  mediaUrl,
  sendCatalogMedia,
  isShortPurchaseRequest,
  isOrderStartTemplateRequest,
  lastAssistantHasProductContext,
  hasPostOrderContext,
  isFaqFirstProductQuestion,
  hasLocalTemplateSignal,
  localTemplateReply,
  isOrderSessionSideQuestion,
  localOrderFormReply,
  localPackageOrderPrefill,
  localPackageOrderReply,
  localTransferInfoReply,
  localTransferFollowupReply,
  localPaymentQuestionReply,
  promoGreetingOpening,
  localGreetingReply,
  localSafeFallbackReply,
  isOfferAcceptance,
  hasMaleHealthConsultationContext,
  shouldStartOrderFlow,
  detectByKeyword,
  detectByAI,
  detectIntent,
  markIncomingMessageRead,
  previewForContext,
  buildPreReplyContextAnalysis,
  formatPreReplyContextAnalysis
} = require('./src/intentDetection');
// 6. CLOSINGAN HANDLER (Moved to src/closingHandler.js)
const {
  handleClosingan
} = require('./src/closingHandler');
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
  return /\b(cod|bayar|bayaran|bayar\s+di\s+tempat|tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening|pembayaran)\b/i.test(lower)
    && (/[?]/.test(lower) || /\b(bisa|boleh|minta|mintak|kirim|kirimkan|share|ada|tersedia|pakai|pake|support|gimana|bagaimana|kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|baik|ok|oke|siap|iya|ya|segera|nanti|besok|akan|sudah|udah|mau|untuk|bayar|pembayaran)\b/i.test(lower));
}

function orderPaymentQuestionReply(text, session, paymentInfo) {
  const lower = String(text || '').toLowerCase().trim();
  const wantsCod = /\b(cod|bayar\s+di\s+tempat)\b/i.test(lower);
  const wantsTransfer = /\b(tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  session.data = session.data || {};
  const prefill = session.data.order_prefill || {};
  if (wantsCod && !prefill.payment) prefill.payment = 'COD';
  if (wantsTransfer && !prefill.payment) prefill.payment = 'TRF';
  if (Object.keys(prefill).length) session.data.order_prefill = prefill;
  const asksAccount = /[?]/.test(lower) || /\b(kemana|ke\s*mana|mana|tujuan|nomor|norek|rekening|rek|no\s*rek|nomor\s*rekening)\b/i.test(lower);
  const transferFollowup = wantsTransfer && /\b(habis\s+ini|setelah\s+ini|sudah|udah)\b/i.test(lower);
  if (transferFollowup && !asksAccount) return localTransferFollowupReply();

  if (wantsCod && wantsTransfer) {
    return 'Bisa Kak, pembayaran tersedia COD dan transfer. Untuk COD, bayarnya ke kurir saat paket sampai; total akhirnya CS Syifa bantu hitungkan setelah alamat lengkap karena ongkir dan biaya COD menyesuaikan wilayah.\n\n' + localTransferInfoReply(paymentInfo);
  }
  if (wantsCod) {
    return 'Bisa COD ya Kak. Nanti bayarnya ke kurir saat paket sampai. Total akhirnya CS Syifa bantu hitungkan setelah alamat lengkap, karena ongkir dan biaya COD menyesuaikan wilayah.\n\nSilakan lanjut isi form ordernya ya Kak. Di bagian pembayaran tulis COD.';
  }
  if (wantsTransfer) {
    return localTransferInfoReply(paymentInfo);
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
    const paymentInfo = await fetchDynamicPaymentInfo();
    reply = orderPaymentQuestionReply(text, session, paymentInfo);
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
      } catch (e) {
        log('WARN', `Gagal ambil product list saat order flow ${senderNumber}: ${e.message}`);
      }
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
    } catch (e) {
      log('WARN', `Gagal hitung total order lokal ${senderNumber}: ${e.message}`);
    }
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
          user_number: senderNumber,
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
          idempotency_key: d.idempotency_key || `${senderNumber}-${session.startedAt || session.lastActivity}`
        }, axiosConfig);
        const orderId = res.data.order_id;
        const paymentLabel = d.payment || ((String(d.notes || '').match(/Pembayaran:\s*([^\n]+)/i) || [])[1]) || '-';
        const displayPay = paymentMode(paymentLabel) === 'COD' ? 'COD' : 'Transfer';
        if (quote && quote.success && quote.total_label) {
          let transferInfo = '';
          if (displayPay === 'Transfer') {
            const paymentInfo = await fetchDynamicPaymentInfo(log);
            transferInfo = `\n\nSilakan transfer ke rekening berikut ya Kak:\n${paymentInfo}\n\nKalau sudah transfer, boleh kirim bukti transaksinya di sini ya Kak.`;
          }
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
            user_wa: senderNumber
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
        } catch (e) {
          log('WARN', `Gagal simpan profile post-order ${senderNumber}: ${e.message}`);
        }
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
  if (/\b(pegal|linu|ngilu|nyeri|sakit|kaku|kram|sendi|otot|lutut|pinggang|punggung|bahu|kaki|betis|paha|telapak|kesemutan|kebas)\b|\b(saraf|syaraf)\s+(kejepit|terjepit|kepencet|ketekan|tertekan|ketarik|tertarik|bermasalah|nyeri|sakit)\b|\b(kejepit|terjepit|kepencet|ketekan)\s+(saraf|syaraf)\b|\bhnp\b|\biskias\b|\bsciatica\b/i.test(lower)) return 'pain';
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
  const pendingInboundKeyValue = upsertPendingInboundBatch({
    debounceBatch,
    from,
    rawFrom,
    senderNumber,
    userName,
    text: combinedText,
    messageId: combinedMessageId,
    batchMessages
  });
  const guard = { chatId: debounceBatch.chatId, runId: debounceBatch.runId, messageId: combinedMessageId };
  const quoted = rawFrom && rawFrom !== from ? null : quotedMessageForMessage(from, lastBubble.msg || firstBubble.msg);
  const sessionAliases = orderSessionKeys(from, rawFrom, senderNumber);
  adoptOrderSessionAlias(from, sessionAliases);

  logEvent('inbound_batch', {
    userNumber: senderNumber,
    chatId: debounceBatch.chatId,
    runId: debounceBatch.runId,
    messageId: combinedMessageId,
    batchCount: batchMessages.length,
    textLength: combinedText.length
  });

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
      markPendingInboundDone(pendingInboundKeyValue, 'skipped_handoff', String(activeHandoff.id || 'active_handoff'));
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

    if (orderSessions[from]) {
      const session = orderSessions[from];
      const lastActivity = session.lastActivity || session.startedAt || 0;
      if (Date.now() - lastActivity > 2 * 60 * 60 * 1000) { // 2 hours timeout
        removeOrderSession(from);
        log('INFO', `Order session cleared for timeout context ${senderNumber}`);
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
    const greetingOnly = isGreetingOnlyStart(combinedText);
    if (orderSessions[from] && (directConsultationStart || greetingOnly || isGeneralQuestionStart(combinedText) || hasConsultationOnlySignal(combinedText) || (hasProductInfoQuestionSignal(combinedText) && !hasOrderDataSignal(combinedText)))) {
      const sessionStep = String(orderSessions[from]?.step || '');
      if (directConsultationStart || sessionStep === 'form_partial' || sessionStep === 'name' || sessionStep === 'phone' || sessionStep === 'address') {
        const reason = greetingOnly ? 'greeting' : (isGeneralQuestionStart(combinedText) ? 'general_question' : (hasProductInfoQuestionSignal(combinedText) && !hasOrderDataSignal(combinedText) ? 'product_info' : 'consultation'));
        removeOrderSession(from);
        log('INFO', `Order session cleared for ${reason} context ${senderNumber}: ${sessionStep || '-'} -> ${reason}`);
      }
    }

    if (isGeneralQuestionStart(combinedText)) {
      const reply = generalQuestionStartReply();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, [reply], {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'general_question_start');
      log('INFO', `General question start reply used for ${senderNumber}`);
      return true;
    }

    const orderSeedFields = structuredOrderPartialFields(from);
    const activeOrderStep = String(orderSessions[from]?.step || '');
    if (activeOrderStep === 'confirm' || activeOrderStep === 'revision_confirm') {
      await handleOrderFlow(from, combinedText, sock, senderNumber);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'order_flow');
      return true;
    }
    const standalonePaymentQuestion = isOrderPaymentQuestion(combinedText)
      && !/\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\b/i.test(combinedText)
      && !/\b(mau|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b/i.test(combinedText)
      && !/\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b|\b(alamat|jalan|jl|jln|rt|rw|kelurahan|desa|kecamatan|kabupaten|kota|provinsi|no\.?\s*hp|nomor\s*hp|nama\s*:|penerima)\b/i.test(combinedText);
    if (standalonePaymentQuestion) {
      const paymentInfo = await fetchDynamicPaymentInfo(log);
      const reply = localPaymentQuestionReply(combinedText, false, paymentInfo);
      if (reply) {
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', reply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'standalone_payment_question');
        log('INFO', `Standalone payment question reply used for ${senderNumber}`);
        return true;
      }
    }
    if (await handleStructuredOrderForm(from, combinedText, sock, senderNumber)) {
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'structured_order_form');
      return true;
    }
    if (looksLikeIncomingOrderData(combinedText, orderSeedFields)) {
      log('INFO', `Order status lookup skipped for ${senderNumber}: incoming message looks like current order data`);
    }
    const orderStatusReply = await getOrderStatusReply(senderNumber, combinedText, orderSeedFields);
    if (orderStatusReply) {
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(orderStatusReply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', orderStatusReply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'order_status');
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
        ? localOrderFormReply('', prefill)
        : await orderHowToReply();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard,
        sendOptions: { skipQuoted: true }
      });
      await saveHistory(senderNumber, 'assistant', reply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'order_start_template');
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
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'package_order_shortcut');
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



    if (isProductPhotoRequest(combinedText)) {
      const reply = productPhotoReply(combinedText, dbHistory, profile);
      const mediaItem = await selectProductPhotoMedia();
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, "template");
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: "template",
        debounceGuard: guard,
        sendOptions: { skipQuoted: true }
      });
      await saveHistory(senderNumber, "assistant", reply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'product_photo');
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
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, [reply], {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'side_effect');
      log('INFO', 'Side-effect FAQ reply used for ' + senderNumber);
      return true;
    }

    if (orderSessions[from] && isOrderSessionSideQuestion(combinedText)) {
      let reply = '';
      if (isOrderPaymentQuestion(combinedText)) {
        const paymentInfo = await fetchDynamicPaymentInfo(log);
        reply = orderPaymentQuestionReply(combinedText, orderSessions[from], paymentInfo);
        persistOrderSessions();
      }
      if (!reply) reply = await localTemplateReply(combinedText, dbHistory, profile, true) || await localSafeFallbackReply(combinedText, dbHistory, profile, true);
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard
      });
      await saveHistory(senderNumber, 'assistant', reply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'order_side_question');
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
      if (handledRevision) {
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'order_revision_draft');
        return true;
      }

      if (intent === 'order' && !canStartOrder) {
        log('INFO', 'Order intent held for consultation context');
      } else if (intent === 'order' && isShortConfirm && !hasProductContext) {
        log('INFO', 'Context check: shortConfirm=' + isShortConfirm + ', hasProductContext=' + hasProductContext + ', historyCount=' + dbHistory.length);
      } else if (intent === 'order') {
        const data = {};
        const prefill = await localPackageOrderPrefill(combinedText);
        if (Object.keys(prefill).length) data.order_prefill = prefill;
        setOrderSession(from, { step: 'name', data, lastActivity: Date.now(), startedAt: Date.now() });
        const reply = localPackageOrderReply(combinedText) || localOrderFormReply('Baik Kak, CS Syifa bantu pemesanan ya. Boleh lengkapi data berikut.', prefill);
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', reply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'legacy_order_intent');
        return true;
      }

      if (isGreetingOnlyStart(combinedText)) {
        const reply = localGreetingReply(combinedText);
        const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(reply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', reply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'greeting_only_start');
        await saveProfile(senderNumber, {
          active_flow: 'triage',
          active_stage: 'awaiting_choice',
          last_question_id: 'choose_product_or_consult',
          pending_slot: 'conversation_choice',
          last_offer_type: 'choice',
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
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, [consultationFollowupReply], {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', consultationFollowupReply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'consultation_followup');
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
        const faqMultiTopicBubbles = splitAiReplyForWhatsApp(
          faqMultiTopicReply,
          { agent: 'syifa_multi_topic_template' },
          splitAiOutputIntoBubbles
        );
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, faqMultiTopicBubbles, {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', faqMultiTopicReply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'faq_multi_topic');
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
          await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, [reply], {
            chatId: debounceBatch.chatId,
            sequence,
            mode: 'template',
            debounceGuard: guard
          });
          await saveHistory(senderNumber, 'assistant', reply);
          markPendingInboundDone(pendingInboundKeyValue, 'replied', 'faq_first');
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
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(shippingQuoteReply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', shippingQuoteReply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'shipping_quote');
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
        await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(templateReply), {
          chatId: debounceBatch.chatId,
          sequence,
          mode: 'template',
          debounceGuard: guard
        });
        await saveHistory(senderNumber, 'assistant', templateReply);
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'local_template');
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
      } catch (e) {
        log('WARN', `Gagal ambil knowledge context admin untuk ${senderNumber}: ${e.message}`);
      }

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
      } catch (e) {
        log('WARN', `Gagal ambil riwayat order untuk AI context ${senderNumber}: ${e.message}`);
      }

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

      const priority = getChatPriority(from, combinedText);
      const aiStartedAt = Date.now();
      logEvent('ai_request', {
        userNumber: senderNumber,
        chatId: debounceBatch.chatId,
        runId: debounceBatch.runId,
        messageId: combinedMessageId,
        priority,
        historyCount: historyForAi.length
      });
      const response = await aiQueue.add(priority, { chatId: debounceBatch.chatId }, 
        () => axios.post(`${AI_URL}/ai-chat`, {
          content: combinedText,
          history: historyForAi,
          profile,
          userNumber: senderNumber,
          knowledgeContext: knowledgeContext + orderContext,
          contextAnalysis: preReplyContextAnalysis,
          companyInfo,
          photoCatalog
        }, axiosConfig),
        async (position) => {
          log('INFO', `Chat ${senderNumber} masuk antrean AI posisi ke-${position}`);
          const waitMsgs = [
            "Mohon tunggu sebentar ya Kak, chat Kakak sudah masuk dan akan segera dibalas oleh CS Syifa 😊",
            "Sebentar ya Kak, Syifa lagi balas chat customer yang lain dulu. Chat Kakak segera dibalas kok 🙏",
            "Halo Kak! Pesannya sudah masuk ya. Mohon ditunggu sebentar, CS sedang melayani antrean di atas Kakak."
          ];
          const waitMsg = waitMsgs[Math.floor(Math.random() * waitMsgs.length)];
          const waitSequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
          await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, [waitMsg], {
            chatId: debounceBatch.chatId,
            sequence: waitSequence,
            mode: 'template',
            debounceGuard: guard
          });
        }
      );

      let aiReply = response.data.choices[0].message.content;
      const aiMeta = response.data._meta || {};
      logEvent('ai_response', {
        userNumber: senderNumber,
        chatId: debounceBatch.chatId,
        runId: debounceBatch.runId,
        messageId: combinedMessageId,
        intent: aiMeta.intent,
        agent: aiMeta.agent,
        activeFlow: aiMeta.profile_updates && aiMeta.profile_updates.active_flow,
        pendingSlot: aiMeta.profile_updates && aiMeta.profile_updates.pending_slot,
        needsHandoff: Boolean(aiMeta.needs_handoff),
        latencyMs: Date.now() - aiStartedAt
      });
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
      const aiBubbles = splitAiReplyForWhatsApp(aiReply, aiMeta, (text) => {
        if (aiMeta.agent === 'syifa_consumption_template' || isConsumptionQuestion(combinedText)) return [text];
        return splitAiOutputIntoBubbles(text);
      });
      const sent = await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, aiBubbles, {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'ai',
        debounceGuard: guard
      });
      if (sent.length) {
        await saveHistory(senderNumber, 'assistant', sent.map(item => item.text).join('\n.\n'));
        markPendingInboundDone(pendingInboundKeyValue, 'replied', 'ai_reply_sent');
      }
      const failedBubbles = Array.isArray(sent.failedBubbles) ? sent.failedBubbles : [];
      const retryableFailedBubbles = failedBubbles.filter(item => isRetryableSendFailure(item.reason));
      if (sent.length) {
        logEvent('reply_sent', {
          userNumber: senderNumber,
          chatId: debounceBatch.chatId,
          runId: debounceBatch.runId,
          messageId: combinedMessageId,
          intent: aiMeta.intent,
          agent: aiMeta.agent,
          bubbles: sent.length,
          failedBubbles: failedBubbles.length,
          queuedBubbles: retryableFailedBubbles.length
        });
      } else {
        logEvent('reply_failed', {
          userNumber: senderNumber,
          chatId: debounceBatch.chatId,
          runId: debounceBatch.runId,
          messageId: combinedMessageId,
          intent: aiMeta.intent,
          agent: aiMeta.agent,
          expectedBubbles: sent.expectedBubbles || aiBubbles.length,
          failedBubbles: failedBubbles.length,
          queuedBubbles: retryableFailedBubbles.length,
          reason: failedBubbles[0]?.reason || 'send_failed'
        });
      }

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
      } catch (e) {
        log('WARN', `Gagal simpan log conversation ${senderNumber}: ${e.message}`);
      }

      return true;
    } catch (err) {
      if (isDebounceAbortError(err)) {
        log('INFO', `Debounce chat ${senderNumber}: stale reply aborted run=${debounceBatch.runId}`);
        return false;
      }
      log('ERROR', `Error processing message: ${err.message}`);
      logEvent('message_processing_error', {
        userNumber: senderNumber,
        chatId: debounceBatch.chatId,
        runId: debounceBatch.runId,
        messageId: combinedMessageId,
        error: err.message
      });
      const fallbackHistory = quotedContextText
        ? [...(dbHistory || []), { role: 'assistant', content: quotedContextText, timestamp: new Date(Date.now() - 1000).toISOString() }]
        : (dbHistory || []);
      const fallbackPaymentInfo = isOrderPaymentQuestion(combinedText) ? await fetchDynamicPaymentInfo(log) : '';
      const fallbackReply = await localSafeFallbackReply(combinedText, fallbackHistory, profile || {}, false, fallbackPaymentInfo);
      const sequence = startReplySequence(debounceBatch.chatId, debounceBatch.runId, debounceBatch.scheduleVersion, 'template');
      log('INFO', `AI fallback fast reply used for ${senderNumber}`);
      await sendDebouncedReplySequenceWithRetry(sock, from, senderNumber, textBubblesFromTemplate(fallbackReply), {
        chatId: debounceBatch.chatId,
        sequence,
        mode: 'template',
        debounceGuard: guard,
        fastFirstReply: true
      });
      await saveHistory(senderNumber, 'assistant', fallbackReply);
      markPendingInboundDone(pendingInboundKeyValue, 'replied', 'fallback_reply');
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
  if (sock) {
    stopCurrentSocket();
  }
  clearConnectionTimers();
  lastQR = null;
  isReady = false;
  connectStartedAt = new Date().toISOString();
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
      defaultQueryTimeoutMs: WA_DEFAULT_QUERY_TIMEOUT_MS,
      qrTimeout: WA_QR_TIMEOUT_MS,
      keepAliveIntervalMs: WA_KEEPALIVE_INTERVAL_MS,
      connectTimeoutMs: WA_SOCKET_CONNECT_TIMEOUT_MS
    });
    sock = currentSock;
  } catch (e) {
    log('ERROR', `Failed to start WA socket: ${e.message}`);
    setWAStatus('disconnected', `start_failed:${e.message}`);
    scheduleBackoffReconnect('start_failed');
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

    if (checkRateLimitSpam(senderNumber)) {
      return;
    }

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
      await handleClosingan(currentSock, from, text, senderNumber);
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


  currentSock.ev.on('connection.update', async (update) => {
    if (generation !== connectionGeneration || sock !== currentSock) {
      const now = Date.now();
      if (now - lastStaleConnectionEventLogAt >= 30000) {
        lastStaleConnectionEventLogAt = now;
        log('INFO', 'Ignoring stale WA connection event; old socket event discarded');
      }
      return;
    }
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      if (connectWatchdogTimer) {
        clearTimeout(connectWatchdogTimer);
        connectWatchdogTimer = null;
      }
      manualQrFastRetryUntil = 0;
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
      if (connectWatchdogTimer) {
        clearTimeout(connectWatchdogTimer);
        connectWatchdogTimer = null;
      }
      connectedUser = currentSock.user || null;
      const dynamicWaNumber = await fetchDynamicWaNumber(log);
      const expectedNumber = normalizePhoneNumber(dynamicWaNumber);
      const actualNumber = connectedPhoneNumber(connectedUser);
      if (expectedNumber && actualNumber && actualNumber !== expectedNumber) {
        log("ERROR", `WA connected to wrong number ${actualNumber}; expected ${expectedNumber}. Resetting session for correct QR scan.`);
        isReady = false;
        setWAStatus("wrong_number", `connected:${actualNumber}:expected:${expectedNumber}`);
        try { currentSock.logout(); } catch (e) { log("WARN", `Logout wrong WA number failed: ${e.message}`); }
        resetAuthDir();
        scheduleReconnect(3000, 'short_reconnect');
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
        schedulePendingReplyDrain(0);
        schedulePendingInboundRecovery(0);
      }, 5000);
    }
    if (connection === 'close') {
      if (connectWatchdogTimer) {
        clearTimeout(connectWatchdogTimer);
        connectWatchdogTimer = null;
      }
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
      lastDisconnectDetail = errorDetail;
      setWAStatus('disconnected', `closed:${reason || 'unknown'}:${lastDisconnect?.error?.message || '-'}`);
      log('WARN', `Connection close detail: ${errorDetail}`);
      if (reason === DisconnectReason.loggedOut) {
        log('WARN', 'Connection logged out, resetting auth and waiting for QR');
        resetAuthDir();
        scheduleReconnect(3000, 'short_reconnect');
      } else if (isManualQrFastRetryActive()) {
        log('WARN', 'Connection closed (' + (reason || 'unknown') + ') during manual QR flow, retrying quickly');
        resetReconnectBackoff();
        scheduleReconnect(2000, 'quick_reconnect');
      } else if ((reason === DisconnectReason.timedOut || reason === 408) && isTransientNetworkClose(errorDetail, lastDisconnect?.error?.message)) {
        log('WARN', 'Connection closed (' + reason + ') due to transient network/DNS issue, using backoff reconnect');
        scheduleBackoffReconnect(reason);
      } else if (reason === DisconnectReason.timedOut || reason === 408 || reason === DisconnectReason.restartRequired) {
        log('WARN', 'Connection closed (' + reason + '), using backoff reconnect to avoid rapid socket churn');
        scheduleBackoffReconnect(reason);
      } else {
        scheduleBackoffReconnect(reason);
      }
    }
  });
}

// ------------------------------------------------------------------
// 10. HTTP ENDPOINTS
// ------------------------------------------------------------------
app.post('/send-message', requireInternalAuth, async (req, res) => {
  const { to, message } = req.body || {};
  const cleanTo = String(to || '').trim();
  const cleanMessage = String(message || '').trim();
  if (!cleanTo || !cleanMessage) return res.status(400).json({ success: false, error: 'Nomor tujuan dan pesan wajib diisi' });
  if (!sock || !isReady) return res.status(503).json({ success: false, error: 'WA not ready' });
  try {
    const normalizedTo = cleanTo.includes("@") ? cleanTo : normalizePhoneNumber(cleanTo);
    if (!normalizedTo) return res.status(400).json({ success: false, error: "Nomor tujuan tidak valid" });
    const jid = normalizedTo.includes("@") ? normalizedTo : normalizedTo + "@s.whatsapp.net";
    const result = await sendMessageWithDelay(sock, jid, { text: cleanMessage }, { skipDelay: true });
    if (!result) return res.status(502).json({ success: false, error: sendMessageWithDelay.lastErrorSummary || "Gagal mengirim pesan WhatsApp" });
    res.json({ success: true, messageId: result && result.key ? result.key.id : null });
  } catch (e) {
    log('ERROR', `send-message failed: ${summarizeBaileysError(e)}`);
    res.status(500).json({ success: false, error: e.message || 'Gagal mengirim pesan WhatsApp' });
  }
});

app.get('/wa-status', requireInternalAuth, (req, res) => res.json({
  status: waStatus,
  detail: waStatusDetail,
  updatedAt: waStatusUpdatedAt,
  isReady,
  hasQR: lastQR !== null,
  hasSocket: !!sock,
  reconnecting: !!reconnectTimer,
  pendingReplyQueue: pendingReplyQueue.length,
  pendingInbound: pendingInboundSummary(),
  healthMonitor: {
    downSince: waDownSince ? new Date(waDownSince).toISOString() : '',
    downForMs: waDownSince ? Math.max(0, Date.now() - waDownSince) : 0,
    alertAfterMs: WA_DOWN_ALERT_AFTER_MS,
    alertCooldownMs: WA_DOWN_ALERT_COOLDOWN_MS,
    adminAlertEndpoint: `${ADMIN_URL}/api/internal/telegram-alert`,
    telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID)
  },
  retryInMs: reconnectDueAt ? Math.max(0, reconnectDueAt - Date.now()) : 0,
  lastDisconnectCode,
  lastDisconnectDetail,
  connectStartedAt,
  reconnectBackoffAttempt,
  lastReconnectReason,
  lastReconnectDelayMs,
  reconnectSummary: reconnectSummary(),
  connectedUser
}));

app.get('/wa-qr', requireInternalAuth, (req, res) => {
  if (!lastQR) return res.json({ success: false });
  res.json({ success: true, qr: lastQR });
});

app.post('/wa-disconnect', requireInternalAuth, async (req, res) => {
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

app.post('/wa-reconnect', requireInternalAuth, async (req, res) => {
  try {
    connectionGeneration++;
    clearConnectionTimers();
    stopCurrentSocket();
    lastQR = null;
    isReady = false;
    lastDisconnectCode = null;
    setWAStatus('connecting', 'manual_reconnect_keep_auth');
    setTimeout(() => connectToWhatsApp().catch(error => { log('ERROR', 'Manual reconnect failed: ' + error.message); scheduleBackoffReconnect('manual_reconnect_failed'); }), 800);
    res.json({ success: true, status: waStatus, detail: waStatusDetail, authPreserved: true });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post('/wa-reset-session', requireInternalAuth, async (req, res) => {
  try {
    connectionGeneration++;
    clearConnectionTimers();
    stopCurrentSocket();
    resetAuthDir();
    lastQR = null;
    isReady = false;
    lastDisconnectCode = null;
    armManualQrFastRetry();
    setWAStatus('connecting', 'manual_reset_session');
    setTimeout(() => connectToWhatsApp().catch(error => { log('ERROR', 'Manual reconnect failed: ' + error.message); scheduleBackoffReconnect('manual_reconnect_failed'); }), 800);
    res.json({ success: true, status: waStatus, detail: waStatusDetail });
  } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Health check
app.get('/health', (req, res) => res.json({
  status: 'ok',
  version: 'v2.6-save-creds-scope-fix',
  waStatus,
  isReady
}));

// ------------------------------------------------------------------
// 11. START SERVER
// ------------------------------------------------------------------
app.listen(PORT, () => {
  log('INFO', `WA Gateway v2.6-save-creds-scope-fix on port ${PORT}`);
  startWAHealthMonitor();
  connectToWhatsApp().catch(error => {
    log('ERROR', 'Initial WA connect failed: ' + error.message);
    scheduleBackoffReconnect('initial_connect_failed');
  });
});
