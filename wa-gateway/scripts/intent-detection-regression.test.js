'use strict';

process.env.ORDER_SESSION_FILE = process.env.ORDER_SESSION_FILE || '/tmp/wa_gateway_intent_detection_test_sessions.json';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  localBenefitReply,
  localGreetingReply,
  localPaymentQuestionReply,
  localMultiTopicReply,
  localSafeFallbackReply,
  localConsultationReply,
  localOrderFormReply,
} = require('../src/intentDetection');

test('local greeting reply stays human and open-ended', () => {
  const salam = localGreetingReply('assalamualaikum min');
  assert.match(salam, /Waalaikumsalam Kak/);
  assert.match(salam, /CS Syifa/);
  assert.match(salam, /Ada yang bisa saya bantu\?/);
  assert.doesNotMatch(salam, /promo Sukumba atau konsultasi/i);

  const pagi = localGreetingReply('pagi');
  assert.match(pagi, /Halo Kak/);
  assert.match(pagi, /Ada yang bisa saya bantu\?/);
  assert.doesNotMatch(pagi, /promo Sukumba atau konsultasi/i);
});

test('local benefit reply contains the updated Sukumba positioning', () => {
  const reply = localBenefitReply();
  assert.match(reply, /Manfaat Sukumba/i);
  assert.match(reply, /SUKUMBA/i);
  assert.match(reply, /pegal linu/i);
  assert.match(reply, /stamina tubuh/i);
});

test('local COD answer asks for package choice outside order flow', () => {
  const reply = localPaymentQuestionReply('COD bisa kak?');
  assert.match(reply, /Bisa COD/i);
  assert.match(reply, /pilih paket 1 box atau 2 box/i);
  assert.match(reply, /alamat lengkap/i);
});

test('local COD answer continues the form inside order flow', () => {
  const reply = localPaymentQuestionReply('COD bisa kak?', true);
  assert.match(reply, /Bisa COD/i);
  assert.match(reply, /Silakan lanjut isi form ordernya/i);
  assert.match(reply, /pembayaran tulis COD/i);
});

test('local multi-topic reply separates product answers cleanly', async () => {
  const reply = await localMultiTopicReply('manfaat nya apa kak\nkomposisi nya apa kak');
  assert.match(reply, /Manfaat Sukumba/i);
  assert.match(reply, /Komposisi Sukumba/i);
  assert.match(reply, /\n\.\n/);
});

test('safe fallback still uses local product reply when AI service is unavailable', async () => {
  const reply = await localSafeFallbackReply('manfaat nya apa kak');
  assert.match(reply, /Manfaat Sukumba/i);
  assert.match(reply, /pegal linu/i);
});

test('local consultation follow-up preserves pain context', () => {
  const history = [
    { role: 'user', content: 'pegal di kaki kak' },
    { role: 'assistant', content: 'Baik Kak, saya pahami pegal/linunya terasa di kaki ya. Keluhan ini sudah berapa lama, dan munculnya lebih sering setelah aktivitas, saat istirahat, atau terasa terus?' },
    { role: 'user', content: 'sudah 1 bulan' },
    { role: 'assistant', content: 'pegal/linu di kaki sudah sekitar 1 bulan ya. Biasanya lebih terasa setelah aktivitas, saat bangun tidur, atau saat digerakkan Kak?' },
  ];
  const profile = {
    active_flow: 'consultation',
    consultation_topic: 'general_health',
    complaint: 'pegal/linu di kaki',
    complaint_detail: 'pegal/linu di kaki sudah 1 bulan',
    pending_slot: 'pain_detail',
    last_question_id: 'ask_pain_detail',
  };

  const reply = localConsultationReply('saat naik turun tangga kak', history, profile);
  assert.match(reply, /pegal|linu|kaki|aktivitas|digerakkan|mengganggu/i);
  assert.doesNotMatch(reply, /vitalitas|ereksi|cepat keluar|usia Kakak/i);
});

test('local order form keeps package and COD prefill visible', () => {
  const reply = localOrderFormReply('', { package: '2 box', payment: 'COD' });
  assert.match(reply, /pemesanan SUKUMBA 2 box COD/i);
  assert.match(reply, /Paket: 2 box/i);
  assert.match(reply, /Pembayaran: COD/i);
});
