const config = require('./config');
const { log, summarizeBaileysError, statusName } = require('./logger');
const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PORT, ADMIN_URL, AI_URL, MAX_HISTORY, ADMIN_WA, EXPECTED_WA_NUMBER, INTERNAL_API_KEY, INBOUND_BURST_DEBOUNCE_MS, SEND_MESSAGE_TIMEOUT_MS, DEBOUNCE_IDLE_MIN_MS, DEBOUNCE_IDLE_MAX_MS, DEBOUNCE_TYPING_MIN_MS, DEBOUNCE_TYPING_MAX_MS, INITIAL_TYPING_MIN_MS, INITIAL_TYPING_MAX_MS, INTER_BUBBLE_GAP_MIN_MS, INTER_BUBBLE_GAP_MAX_MS, FOLLOWUP_TYPING_MIN_MS, FOLLOWUP_TYPING_MAX_MS, MEDIA_AFTER_TEXT_DELAY_MIN_MS, MEDIA_AFTER_TEXT_DELAY_MAX_MS, PAYMENT_PROOF_REPLY_DELAY_MIN_MS, PAYMENT_PROOF_REPLY_DELAY_MAX_MS, WA_CONNECT_WATCHDOG_MS, requireInternalAuth, axiosConfig, getDashboardPackagePrice, dashboardPriceLines } = config;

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
  userRateLimits,
  orderSessions,
  persistOrderSessions,
  removeOrderSession,
  setOrderSession
} = require('./state');

// ------------------------------------------------------------------
function cleanNumber(jid) {
  return String(jid || '').replace('@s.whatsapp.net', '').replace('@lid', '');
}

const SPAM_THRESHOLD = 10;
const SPAM_WINDOW_MS = 2000;
const SPAM_COOLDOWN_MS = 10000;

function checkRateLimitSpam(senderNumber) {
  const now = Date.now();
  if (!userRateLimits.has(senderNumber)) {
    userRateLimits.set(senderNumber, { count: 1, firstMessageTime: now, isBlockedUntil: 0 });
    return false;
  }

  const rateData = userRateLimits.get(senderNumber);

  if (now < rateData.isBlockedUntil) {
    return true; // Still in cooldown
  }

  if (now - rateData.firstMessageTime > SPAM_WINDOW_MS) {
    // Reset window
    rateData.count = 1;
    rateData.firstMessageTime = now;
    rateData.isBlockedUntil = 0;
    return false;
  }

  rateData.count++;
  if (rateData.count >= SPAM_THRESHOLD) {
    // Block for a short time
    log('WARN', `User ${senderNumber} terdeteksi spamming (${rateData.count} pesan dalam ${SPAM_WINDOW_MS}ms). Mengabaikan pesan selama ${SPAM_COOLDOWN_MS / 1000} detik.`);
    rateData.isBlockedUntil = now + SPAM_COOLDOWN_MS;
    return true;
  }

  return false;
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
  const fastFirstReply = Boolean(options.fastFirstReply);
  const sendOptions = { ...(options.sendOptions || {}), skipDelay: true };
  const sent = [];
  const failed = [];
  const cleanBubbles = (bubbles || []).map(part => String(part || '').trim()).filter(Boolean).filter(part => part !== '.');

  for (let index = 0; index < cleanBubbles.length; index += 1) {
    const allowAfterFirst = allowTemplateAfterFirst && sequence.firstSent;
    ensureReplySequenceStillValid(chatId, sequence, allowAfterFirst);

    if (index === 0) {
      if (fastFirstReply) {
        log('INFO', `Debounce reply fast first bubble ${senderNumber} sequence=${sequence.sequenceId}`);
      } else {
        await waitDebouncedInitialTyping(sockRef, from, senderNumber, chatId, sequence);
      }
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
    if (!result) {
      const errorSummary = sendMessageWithDelay.lastErrorSummary || 'send_failed';
      log('WARN', `Debounce reply bubble gagal terkirim ${senderNumber} ${index + 1}/${cleanBubbles.length} sequence=${sequence.sequenceId}`);
      for (let failedIndex = index; failedIndex < cleanBubbles.length; failedIndex += 1) {
        failed.push({
          text: cleanBubbles[failedIndex],
          index: failedIndex,
          total: cleanBubbles.length,
          reason: errorSummary
        });
      }
      break;
    }
    markRecentReplyTextSent(chatId, cleanBubbles[index]);
    sequence.firstSent = true;
    activeReplySequencesByChatId.set(chatId, sequence);
    sent.push({ text: cleanBubbles[index], result });
    log('INFO', `Debounce reply bubble terkirim ${senderNumber} ${index + 1}/${cleanBubbles.length} sequence=${sequence.sequenceId}`);
  }

  await sendPresenceWithLog(sockRef, from, 'paused', chatId, senderNumber);
  sent.failedBubbles = failed;
  sent.expectedBubbles = cleanBubbles.length;
  return sent;
}

async function sendMediaAfterDebouncedText(sockRef, from, chatId, sequence, item) {
  ensureReplySequenceStillValid(chatId, sequence, true);
  const mediaDelayMs = boundedRandomMs(MEDIA_AFTER_TEXT_DELAY_MIN_MS, MEDIA_AFTER_TEXT_DELAY_MAX_MS, 3000, 8000);
  log('INFO', `Menunda media ${item.type}:${item.id} selama ${mediaDelayMs}ms sequence=${sequence.sequenceId}`);
  await waitReplySequenceMs(chatId, sequence, mediaDelayMs, true);
  ensureReplySequenceStillValid(chatId, sequence, true);
  const { sendCatalogMedia } = require('./intentDetection');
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

function getChatPriority(from, text) {
  const lower = String(text || '').toLowerCase();
  const hasOrderSession = !!orderSessions[from];
  const isOrderRelated = hasOrderSession || /\b(beli|pesan|pesen|order|checkout|co|transfer|trf|cod|rekening)\b/i.test(lower);
  
  if (isOrderRelated) return 3; // Highest priority
  
  const isAfterSales = /\b(resi|kurir|pengiriman|sampai|estimasi|komplain|rusak|bocor|palsu|kurang)\b/i.test(lower);
  
  if (isAfterSales) return 2; // Medium priority
  
  return 1; // Normal priority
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
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/g, '');
  if (!lower) return false;
  const hasClosing = /\b(?:terima\s*kasih|terimakasih|trimakasih|trima\s*kasih|trims?|trim\s*kasih|makasih|makasi|makasii+h*|maksih|mksh|mks|mksi|maaci+h*|maacih|maaciw|thanks?|thank\s*you|thx|tks|tq|tengkyu|tenkyu|thankyou|nuhun|hatur\s*nuhun|suwun|matur\s*suwun|matursuwun|sama-?sama|bye|dadah|sampai\s+jumpa)\b/i.test(lower)
    || /\b(?:cukup\s+dulu|sudah\s+cukup|udah\s+cukup|cukup\s+ya|nanti\s+(?:saya|aku)?\s*chat\s+lagi|nanti\s+kabari\s+lagi)\b/i.test(lower);
  if (!hasClosing) return false;
  return !/\b(?:mau|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co|cod|tf|trf|transfer|harga|harganya|ongkir|ongkos\s+kirim|resi|alamat|jalan|jl|jln|kecamatan|kabupaten|kota|provinsi|nama|hp|wa|nomor|no\s*hp|berapa|brp|bisa|boleh|gimana|bagaimana|apa|apakah|kapan|cek|tanya)\b/i.test(lower);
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

function inferIndonesianProvinceInText(value) {
  const normalized = cleanFlexibleOrderValue(value).toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  const provinceNames = [
    'papua barat daya', 'papua pegunungan', 'papua selatan', 'papua tengah', 'papua barat',
    'kepulauan bangka belitung', 'kepulauan riau', 'sumatera selatan', 'sumatera utara', 'sumatera barat',
    'kalimantan selatan', 'kalimantan tengah', 'kalimantan timur', 'kalimantan utara', 'kalimantan barat',
    'sulawesi tenggara', 'sulawesi selatan', 'sulawesi tengah', 'sulawesi utara', 'sulawesi barat',
    'nusa tenggara barat', 'nusa tenggara timur', 'di yogyakarta', 'jawa tengah', 'jawa timur', 'jawa barat',
    'dki jakarta', 'maluku utara', 'papua', 'maluku', 'gorontalo', 'bali', 'banten', 'lampung', 'bengkulu', 'jambi', 'riau', 'aceh',
    'jabar', 'jateng', 'jatim', 'sumut', 'sumbar', 'sumsel', 'kepri', 'jogja', 'ntb', 'ntt', 'kalbar', 'kalteng', 'kalsel', 'kaltim', 'kaltara', 'sulut', 'sulteng', 'sulbar', 'sulsel', 'sultra'
  ];
  const match = provinceNames.find(name => new RegExp(`(^|\\s)${name.replace(/ /g, '\\s+')}($|\\s)`, 'i').test(normalized));
  return match ? inferIndonesianProvince(match) || titleCaseFlexibleOrder(match) : '';
}

function extractFlexibleOrderLocation(text, fields) {
  const full = String(text || '').replace(/\r/g, ' ');
  const capture = pattern => {
    const match = full.match(pattern);
    if (!match || !match[1]) return '';
    const value = cleanInlineFlexibleOrderChunk(match[1]);
    return value ? titleCaseFlexibleOrder(value) : '';
  };
  const found = { ...fields };
  if (!found.village) found.village = capture(/\b(?:kel(?:urahan)?|desa)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?|mau|ingin|pengen|order|pesan|pesen|paket|produk|pembayaran|cod|tf|trf|transfer|keluhan|catatan)\b|[,;\n]|$)/i);
  if (!found.district) found.district = capture(/\b(?:kec(?:amatan)?)\.?\s+(.+?)(?=\s+\b(?:kel(?:urahan)?|desa|kab(?:upaten)?|kota|prov(?:insi)?|mau|ingin|pengen|order|pesan|pesen|paket|produk|pembayaran|cod|tf|trf|transfer|keluhan|catatan)\b|[,;\n]|$)/i);
  if (!found.city) found.city = capture(/\b(?:kab(?:upaten)?|kota)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kel(?:urahan)?|desa|prov(?:insi)?|mau|ingin|pengen|order|pesan|pesen|paket|produk|pembayaran|cod|tf|trf|transfer|keluhan|catatan)\b|[,;\n]|$)/i);
  if (!found.province) found.province = capture(/\b(?:prov(?:insi)?)\.?\s+(.+?)(?=\s+\b(?:kec(?:amatan)?|kel(?:urahan)?|desa|kab(?:upaten)?|kota|mau|ingin|pengen|order|pesan|pesen|paket|produk|pembayaran|cod|tf|trf|transfer|keluhan|catatan)\b|[,;\n]|$)/i);
  if (!found.province) {
    const tail = full.split(/[,;\n]/).map(part => part.trim()).filter(Boolean).pop() || '';
    found.province = inferIndonesianProvince(tail) || inferIndonesianProvinceInText(full);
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


function cleanInlineFlexibleOrderChunk(value) {
  return cleanFlexibleOrderValue(value)
    .replace(/\b(?:mau|ingin|pengen)?\s*(?:order|pesan|pesen|beli|ambil)?\s*(?:sukumba\s*)?(?:1|2|satu|dua)\s*(?:box|bok|paket|pcs|botol)\b.*$/i, '')
    .replace(/\b(?:cod|bayar\s+di\s+tempat|tf|trf|transfer|pembayaran)\b.*$/i, '')
    .replace(/\b(?:keluhan|catatan|note)\b.*$/i, '')
    .replace(/\b(?:no\.?\s*hp|nomor\s*hp|hp|wa)\b\s*[:：-]?\s*\+?\d[\d\s().-]{7,}\d\b/ig, '')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractInlineFlexibleOrderFields(text, fields = {}) {
  const full = String(text || '').replace(/\r/g, ' ').replace(/\s+/g, ' ').trim();
  const found = { ...(fields || {}) };
  if (!full) return found;

  if (!found.name) {
    const nameMatch = full.match(/\b(?:nama|penerima|atas\s+nama)\s*(?:saya|aku)?\s*[:：-]?\s*([a-zA-ZÀ-ÿ\s.'-]{2,60}?)(?=\s+\b(?:hp|no\.?\s*hp|nomor\s*hp|wa|alamat|jalan|jl|jln|rt|rw|desa|kel(?:urahan)?|kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?|paket|produk|order|pesan|pesen|cod|tf|trf|transfer|pembayaran|keluhan|catatan)\b|[,;\n]|$)/i);
    if (nameMatch && nameMatch[1]) found.name = cleanDisplayName(nameMatch[1]);
  }

  if (!found.phone) {
    const phoneMatch = full.match(/\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b/);
    if (phoneMatch) found.phone = phoneMatch[0];
  }

  if (!found.street) {
    const addressMatch = full.match(/\b(?:alamat(?:\s+(?:lengkap|jalan|kirim|pengiriman))?|jalan|jl|jln)\s*[:：-]?\s+(.+?)(?=\s+\b(?:nama|penerima|hp|no\.?\s*hp|nomor\s*hp|wa|rt|rw|desa|kel(?:urahan)?|kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?|paket|produk|mau|ingin|pengen|order|pesan|pesen|cod|tf|trf|transfer|pembayaran|keluhan|catatan)\b|$)/i);
    if (addressMatch && addressMatch[1]) {
      const street = cleanInlineFlexibleOrderChunk(addressMatch[1]);
      if (street.length >= 5) found.street = titleCaseFlexibleOrder(street);
    }
  }

  return extractFlexibleOrderLocation(full, found);
}

function isStructuredOrderLabelLine(line) {
  return /^(?:nama|nama\s+penerima|penerima|no\.?\s*hp|nomor\s*hp|hp|wa|alamat|alamat\s+lengkap|alamat\s+jalan|jalan|patokan|rt|rw|desa|kelurahan|kecamatan|kec|kab\/?kota|kabupaten|kota|provinsi|prov|paket|produk|order|pesanan|pembayaran|metode\s+pembayaran|keluhan|catatan|note)\s*[:：]/i.test(cleanFlexibleOrderValue(line));
}

function parseFlexibleOrderForm(text, seedFields = {}) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(line => line && !isFlexibleOrderNoiseLine(line));
  if (!lines.length) return null;

  const fields = extractInlineFlexibleOrderFields(raw, extractFlexibleOrderLocation(raw, { ...seedFields }));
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
    if (isStructuredOrderLabelLine(line)) return;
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
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?]+$/g, '');
  if (!lower) return false;
  
  return /^(?:assalamu?alaikum|assalamualaikum|salam|halo|hai|hallo|helo|hello|pagi|siang|sore|malam|selamat\s+(?:pagi|siang|sore|malam)|semangat\s+pagi|permisi|punten|samlekom)\s*(?:kak|min|admin|cs|ya|yak|syifa)?$/.test(lower);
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

function hasRealCustomerOrderDataForParsing(text, seedFields = {}) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const seed = seedFields && typeof seedFields === 'object' ? seedFields : {};
  const hasSeedOrderData = Boolean(seed.phone || seed.street || seed.district || seed.city || seed.province || seed.name);
  if (hasSeedOrderData) return true;
  return /\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b|\b(nama\s*:|penerima\s*:|atas\s+nama|alamat\s*:|alamat\s+lengkap|jalan\s*:|jl\.?\s+|jln\.?\s+|rt\s*[:/]|rw\s*[:/]|kelurahan\s*:|desa\s*:|kecamatan\s*:|kab(?:upaten)?\/?kota\s*:|kota\s*:|provinsi\s*:|no\.?\s*hp|nomor\s*hp)\b/i.test(lower);
}

function isStandalonePaymentQuestionForOrderParsing(text, seedFields = {}) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!lower) return false;
  const hasPayment = /\b(cod|bayar\s+di\s+tempat|tf|trf|transfer|rekening|rek|norek|no\s*rek|nomor\s*rekening|pembayaran)\b/i.test(lower);
  if (!hasPayment) return false;
  const hasQuestionStyle = /[?]|\b(bisa|boleh|ada|tersedia|support|pakai|pake|gimana|bagaimana|ngga|nggak|ga|gak|untuk|bayar|pembayaran)\b/i.test(lower);
  const hasOrderAction = /\b(mau|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b/i.test(lower);
  const hasPackageChoice = /\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\b/i.test(lower);
  return hasQuestionStyle && !hasRealCustomerOrderDataForParsing(lower, seedFields) && !hasOrderAction && !hasPackageChoice;
}

function isShortQuestionOrIntentWithoutCustomerData(text, seedFields = {}) {
  const lower = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!lower || hasRealCustomerOrderDataForParsing(lower, seedFields)) return false;

  const compactWords = lower.split(/\s+/).filter(Boolean);
  const shortEnough = lower.length <= 90 && compactWords.length <= 14;
  if (!shortEnough) return false;

  const asksKnownTopic = hasProductInfoQuestionSignal(lower)
    || /\b(ongkir|ongkos\s+kirim|estimasi|jne|jnt|sicepat|anteraja|kurir|resi|pengiriman)\b/i.test(lower)
    || /\b(cod|bayar\s+di\s+tempat|tf|trf|transfer|rekening|pembayaran)\b/i.test(lower)
    || /\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\b/i.test(lower);
  const questionStyle = /[?]|\b(berapa|brp|bisa|boleh|ada|tersedia|gimana|bagaimana|apa|apakah|minta|lihat|cek|tanya|untuk|harga|harganya)\b/i.test(lower);
  if (asksKnownTopic && questionStyle) return true;

  const intentOnlyOrder = /\b(mau|ingin|pengen|pesan|pesen|order|beli|ambil|checkout|co)\b/i.test(lower)
    && (/\b(?:1|2|satu|dua)\s*(?:box|bok|paket)\b/i.test(lower) || /\b(cod|tf|trf|transfer)\b/i.test(lower) || /\bsukumba\b/i.test(lower));
  return intentOnlyOrder;
}

function shouldSkipOrderFormParsing(text, seedFields = {}) {
  if (isClosingThanksReply(text)) return true;
  if (isGreetingOnlyStart(text)) return true;
  if (isStandalonePaymentQuestionForOrderParsing(text, seedFields)) return true;
  if (isShortQuestionOrIntentWithoutCustomerData(text, seedFields)) return true;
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
  const raw = String(text || '').trim();
  if (!raw || shouldSkipOrderFormParsing(raw, seedFields)) return null;

  const fields = { ...(seedFields || {}) };
  const labelMap = {
    nama: 'name', namapenerima: 'name', penerima: 'name',
    nohp: 'phone', nomorhp: 'phone', nohandphone: 'phone', nomorhandphone: 'phone', hp: 'phone', wa: 'phone', whatsapp: 'phone',
    alamat: 'street', alamatlengkap: 'street', alamatkirim: 'street', alamatpengiriman: 'street', jalan: 'street',
    patokan: 'landmark', kecamatan: 'district', kec: 'district',
    kabkota: 'city', kabupatenkota: 'city', kabupaten: 'city', kab: 'city', kota: 'city',
    provinsi: 'province', prov: 'province', paket: 'package', produk: 'product', order: 'package', pesanan: 'package',
    pembayaran: 'payment', tfcod: 'payment', codtf: 'payment', metodepembayaran: 'payment',
    usia: 'age', umur: 'age', keluhan: 'complaint', catatan: 'notes', note: 'notes',
  };

  let currentField = '';
  const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const line of lines) {
    const match = line.match(/^([^:：]{2,35})\s*[:：]\s*(.*)$/);
    if (match) {
      const key = labelMap[normalizeFormLabel(match[1])];
      if (!key) {
        currentField = '';
        continue;
      }
      currentField = key;
      const value = cleanFlexibleOrderValue(match[2]);
      if (value && value !== '-') {
        if (key === 'phone') fields.phone = normalizePhoneNumber(value) || value;
        else if (key === 'payment') fields.payment = paymentMode(value) || value.toUpperCase();
        else if (key === 'package') {
          const pkg = value.match(/\b(1|2|satu|dua)\s*(?:box|bok|paket|pcs|botol)?\b/i);
          fields.package = pkg ? `${/^(2|dua)$/i.test(pkg[1]) ? '2' : '1'} box` : value;
          if (!fields.product && /\bsukumba\b/i.test(value)) fields.product = value;
        } else if (key === 'product') {
          fields.product = value;
          const pkg = value.match(/\b(1|2|satu|dua)\s*(?:box|bok|paket|pcs|botol)?\b/i);
          if (pkg && !fields.package) fields.package = `${/^(2|dua)$/i.test(pkg[1]) ? '2' : '1'} box`;
        } else {
          fields[key] = value;
        }
      }
      continue;
    }

    if (currentField === 'street') {
      const value = cleanFlexibleOrderValue(line);
      if (value && value !== '-' && !isStructuredOrderLabelLine(line)) fields.street = [fields.street, value].filter(Boolean).join('\n');
    }
  }

  const flexible = parseFlexibleOrderForm(raw, fields) || {};
  const merged = mergeStructuredOrderFields(fields, flexible);
  if (!merged.phone) {
    const phoneMatch = raw.match(/\b(?:\+?62|0)\d[\d\s().-]{7,}\d\b/);
    if (phoneMatch) merged.phone = phoneMatch[0];
  }
  if (!merged.payment) {
    if (/\b(cod|bayar\s+di\s+tempat)\b/i.test(raw)) merged.payment = 'COD';
    else if (/\b(tf|trf|transfer)\b/i.test(raw)) merged.payment = 'TRF';
  }
  if (!merged.package) {
    const pkg = raw.match(/\b(?:sukumba\s*)?(1|2|satu|dua)\s*(?:box|bok|paket|pcs|botol)\b/i);
    if (pkg) merged.package = `${/^(2|dua)$/i.test(pkg[1]) ? '2' : '1'} box`;
  }

  const signalCount = [merged.name, merged.phone, merged.street, merged.district, merged.city, merged.province, merged.package || merged.product, merged.payment].filter(Boolean).length;
  if (signalCount < 2) return null;
  return normalizeParsedOrderFields(merged);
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
  if (!match || !match[1]) return '';
    const value = cleanInlineFlexibleOrderChunk(match[1]);
    return value ? titleCaseFlexibleOrder(value) : '';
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

function trimKnownAreaFromStreet(street) {
  return String(street || '')
    .replace(/\s+\b(?:kel(?:urahan)?|desa|kec(?:amatan)?|kab(?:upaten)?|kota|prov(?:insi)?)\b\.?\s+.+$/i, '')
    .replace(/\s+\b(?:jawa\s+barat|jawa\s+tengah|jawa\s+timur|dki\s+jakarta|banten|lampung|bali|riau|jambi|bengkulu|aceh|papua)\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeParsedOrderFields(fields = {}) {
  const normalized = normalizeStructuredOrderFields(fields || {});
  const phone = normalizePhoneNumber(normalized.phone || '');
  if (phone) normalized.phone = phone;
  normalized.payment = paymentMode(normalized.payment) || String(normalized.payment || '').toUpperCase();
  if (normalized.street) {
    const trimmedStreet = trimKnownAreaFromStreet(normalized.street);
    if (trimmedStreet && trimmedStreet.length >= 5) normalized.street = trimmedStreet;
  }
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
  const areaHead = [rtRw, fields.village, fields.district ? `Kec. ${fields.district}` : ''].filter(Boolean).join(' ');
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

function missingStructuredOrderReply(missing, fields = {}) {
  const list = (missing || []).filter(Boolean);
  const lowerSet = new Set(list.map(item => String(item || '').toLowerCase()));
  const hasIdentity = Boolean(fields.name || fields.phone);
  const hasAddressPart = Boolean(fields.street || fields.district || fields.city || fields.province);
  const hasProductPart = Boolean(fields.package || fields.product || fields.payment);

  if (!list.length) return 'Data ordernya sudah CS Syifa terima ya Kak. Boleh tunggu sebentar, CS bantu cek dulu.';

  const asks = [];
  if (lowerSet.has('nama')) asks.push('nama penerima');
  if (lowerSet.has('no. hp')) asks.push('nomor HP aktif');
  const addressMissing = list.filter(item => /alamat|kecamatan|kab|kota|provinsi/i.test(item));
  if (addressMissing.length) {
    asks.push('alamat lengkap: jalan/no rumah, patokan, kecamatan, kab/kota, dan provinsi');
  }
  if (lowerSet.has('pembayaran cod/trf')) asks.push('pilihan pembayaran COD atau transfer');
  if (lowerSet.has('produk/paket')) asks.push('pilihan paket 1 box atau 2 box');

  const receivedParts = [];
  if (hasIdentity) receivedParts.push('data penerima');
  if (hasAddressPart) receivedParts.push('alamat sebagian');
  if (hasProductPart) receivedParts.push('pilihan paket/pembayaran');
  const receivedText = receivedParts.length ? ` Yang sudah masuk: ${receivedParts.join(', ')}.` : '';

  if (addressMissing.length && list.length === addressMissing.length) {
    return `Siap Kak, data ordernya sudah CS Syifa terima.${receivedText}

Boleh lengkapi alamatnya ya Kak, formatnya:
Jalan/no rumah:
Patokan:
Kecamatan:
Kab/Kota:
Provinsi:`;
  }

  if (list.length <= 2) {
    return `Siap Kak, data ordernya sudah CS Syifa terima.${receivedText}

Boleh kirim ${asks.join(' dan ')} ya Kak?`;
  }

  return `Siap Kak, data ordernya sudah CS Syifa terima.${receivedText}

Masih perlu dilengkapi: ${asks.join('; ')}.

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
  const fields = normalizeParsedOrderFields(mergeStructuredOrderFields(previousFields, parsedFields));
  const prefill = buildOrderPrefill(orderSessions[from]);

  const missing = validateStructuredOrder(fields, prefill);
  if (missing.length) {
    storeStructuredOrderPartial(from, fields, missing);
    await sendTextAndRemember(
      sock,
      from,
      senderNumber,
      missingStructuredOrderReply(missing, fields)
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
    if (!ADMIN_WA) {
      log('WARN', `Eskalasi notif skipped; ADMIN_WA belum dikonfigurasi untuk ${cleanNumber(from)}`);
      return;
    }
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
  return /bukti\s*transaksi|bukti\s*transfer|setelah transfer|rekening|pembayaran|order id|pesanan berhasil|sudah transfer|segera transfer/i.test(recent);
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
  sendMessageWithDelay.lastErrorSummary = '';
  if (!sock) throw new Error('WA socket belum tersedia');

  const isCustomer = isDirectCustomerJid(from);
  if (isCustomer && options.quoted === undefined && options.skipQuoted !== true && process.env.WA_QUOTE_REPLIES !== '0') {
    const quoted = activeQuotedMessagesByJid.get(from) || quotedMessageForJid(from);
    if (quoted) options.quoted = quoted;
  }
  const adminJid = ADMIN_WA ? ADMIN_WA + '@s.whatsapp.net' : '';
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
    const errorSummary = summarizeBaileysError(e);
    sendMessageWithDelay.lastErrorSummary = errorSummary;
    log('ERROR', `Gagal kirim balasan ke ${cleanNumber(from)}: ${errorSummary}`);

    const alternateTargets = (options.alternateJids || replyJidAlternates.get(from) || [])
      .filter(jid => jid && jid !== from);
    if (isCustomer && !options.skipAlternateSend && alternateTargets.length && message?.text) {
      for (const altJid of alternateTargets.slice(0, 2)) {
        try {
          log('INFO', 'Mencoba alternate send setelah gagal primary ke ' + cleanNumber(altJid));
          const altResult = await sock.sendMessage(altJid, message, { skipDelay: true, skipAlternateSend: true, skipQuoted: true });
          const altId = altResult && altResult.key ? altResult.key.id : '-';
          log('INFO', 'Alternate send terkirim ke ' + cleanNumber(altJid) + ' messageId=' + altId);
          trackOutboundAck(altId, altJid, preview);
          return altResult;
        } catch (altError) {
          sendMessageWithDelay.lastErrorSummary = summarizeBaileysError(altError) || errorSummary;
          log('ERROR', 'Alternate send gagal ke ' + cleanNumber(altJid) + ': ' + summarizeBaileysError(altError));
        }
      }
    }
    return null;
  }
}

async function sendTextAndRemember(sock, from, senderNumber, text, options = {}) {
  const result = await sendMessageWithDelay(sock, from, { text }, options);
  if (result) await saveHistory(senderNumber, 'assistant', text);
  return result;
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
  const { isShippingEstimateQuestion, isShippingCourierQuestion, isShippingCostQuestion } = require('./intentDetection');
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

module.exports = {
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
  normalizeParsedOrderFields,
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
};
