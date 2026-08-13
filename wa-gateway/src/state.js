const fs = require('fs');
const path = require('path');
const { log } = require('./logger');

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
const userRateLimits = new Map();

const SESSION_FILE = process.env.ORDER_SESSION_FILE || '/app/data/order_sessions.json';
fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
const orderSessions = {};

try {
  if (fs.existsSync(SESSION_FILE)) {
    Object.assign(orderSessions, JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) || {});
  }
} catch (error) {
  log('WARN', `Gagal membaca order session: ${error.message}`);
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

module.exports = {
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
};
