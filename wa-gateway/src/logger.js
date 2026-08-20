const fs = require('fs');
const path = require('path');
const LOG_FILE = process.env.WA_GATEWAY_LOG_FILE || path.join(__dirname, "..", "wa-gateway.log");

function log(level, message) {
  const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const line = `[${timestamp}] [${level}] ${message}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\\n'); } catch (e) { }
}

function logEvent(event, fields = {}) {
  const payload = { service: 'wa-gateway', event, ...fields };
  log('INFO', JSON.stringify(payload));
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
  if (err.stack) parts.push(`stack=${String(err.stack).split('\\n')[0]}`);
  return parts.join(' | ');
}

function statusName(status) {
  const names = { 0: "ERROR", 1: "PENDING", 2: "SERVER_ACK", 3: "DELIVERY_ACK", 4: "READ", 5: "PLAYED" };
  return names[status] || String(status ?? "-");
}

module.exports = {
  log,
  logEvent,
  summarizeBaileysError,
  statusName
};
