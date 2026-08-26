'use strict';

process.env.ORDER_SESSION_FILE = process.env.ORDER_SESSION_FILE || '/tmp/wa_gateway_intent_detection_test_sessions.json';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  localBenefitReply,
  localGreetingReply,
  isExplicitOrderRequest,
  isOrderStartTemplateRequest,
  localPaymentQuestionReply,
  localMultiTopicReply,
  localSafeFallbackReply,
  localConsultationReply,
  localOrderFormReply,
  orderHowToReply,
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

test('greeting-only messages never start order flow', () => {
  for (const text of ['halo', 'halo kak', 'hai min', 'salam', 'pagi kak', 'assalamualaikum min']) {
    assert.equal(isExplicitOrderRequest(text), false, text);
    assert.equal(isOrderStartTemplateRequest(text), false, text);
  }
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

test('safe fallback handles delay decision objection', async () => {
  const reply = await localSafeFallbackReply('nanti ya kak, saya tanya istri dulu kak', [
    { role: 'assistant', content: 'Untuk vitalitas pria yang sudah 1 minggu, Sukumba bisa dibantu sebagai support stamina.' },
  ], { active_flow: 'consultation', consultation_topic: 'male_vitality' });
  assert.match(reply, /Ngga apa-apa/i);
  assert.match(reply, /didiskusikan/i);
  assert.match(reply, /Syifa/i);
  assert.doesNotMatch(reply, /vitalitas|support stamina|konsultasi/i);
});

test('safe fallback handles common customer objections naturally', async () => {
  const history = [
    { role: 'assistant', content: 'Harga Sukumba 1 box 175 ribu dan 2 box lebih hemat ya Kak.' },
  ];
  const profile = { active_flow: 'product', last_question_id: 'ask_product_info' };
  const expensive = await localSafeFallbackReply('mahal ya kak', history, profile);
  assert.match(expensive, /Syifa paham/i);
  assert.match(expensive, /1 box/i);
  assert.match(expensive, /2 box/i);

  const scam = await localSafeFallbackReply('takut penipuan kak', history, profile);
  assert.match(scam, /wajar/i);
  assert.match(scam, /COD/i);
  assert.match(scam, /BPOM/i);

  const budget = await localSafeFallbackReply('oke, nunggu gajian ya min', history, profile);
  assert.match(budget, /santai/i);
  assert.match(budget, /gajian/i);
  assert.match(budget, /Syifa/i);
  assert.doesNotMatch(budget, /ceritakan|keluhan|konsultasi/i);

  const payday = await localSafeFallbackReply('pas tanggal muda aja kak', history, profile);
  assert.match(payday, /santai/i);
  assert.match(payday, /Syifa/i);
  assert.doesNotMatch(payday, /ceritakan|konsultasi/i);

  const fit = await localSafeFallbackReply('takut nggak cocok ada efek samping', history, profile);
  assert.match(fit, /Wajar/i);
  assert.match(fit, /1 box/i);
  assert.match(fit, /aturan/i);
});

test('safe fallback short ack after product stays as soft next step', async () => {
  const reply = await localSafeFallbackReply('oke', [
    { role: 'assistant', content: 'Harga Sukumba 1 box 175 ribu ya Kak. Kalau mau, Syifa bisa bantu order.' },
  ], { active_flow: 'product', last_question_id: 'ask_product_info' });
  assert.match(reply, /Syifa bisa bantu/i);
  assert.doesNotMatch(reply, /vitalitas|support stamina/i);
});

test('safe fallback short ack during package choice reasks options', async () => {
  const reply = await localSafeFallbackReply('siap', [
    { role: 'assistant', content: 'Kakak mau pilih paket 1 box atau 2 box ya?' },
  ], { active_flow: 'order', pending_slot: 'package_choice', last_question_id: 'ask_package_choice' });
  assert.match(reply, /1 box/i);
  assert.match(reply, /2 box/i);
  assert.doesNotMatch(reply, /vitalitas|support stamina/i);
});

test('safe fallback short yes in consultation follows yes-no context', async () => {
  const reply = await localSafeFallbackReply('iya', [
    { role: 'assistant', content: 'Saat keluhannya muncul, ada bengkak, kesemutan/kebas, nyeri tajam, atau sampai mengganggu jalan/duduk tidak Kak?' },
  ], { active_flow: 'consultation', pending_slot: 'consultation_followup', last_question_id: 'ask_pain_detail' });
  assert.match(reply, /salah satu tanda/i);
  assert.match(reply, /bengkak/i);
  assert.doesNotMatch(reply, /mau lanjut info produk|konsultasi dulu/i);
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

test('local order how-to returns order instructions', async () => {
  const reply = await orderHowToReply();
  assert.match(reply, /cara ordernya mudah/i);
  assert.match(reply, /Langkahnya:/i);
  assert.match(reply, /Nama:/i);
  assert.match(reply, /Pembayaran: COD\/TRF/i);
  assert.doesNotMatch(reply, /support stamina/i);
});

test('local order form keeps package and COD prefill visible', () => {
  const reply = localOrderFormReply('', { package: '2 box', payment: 'COD' });
  assert.match(reply, /pemesanan SUKUMBA 2 box COD/i);
  assert.match(reply, /Paket: 2 box/i);
  assert.match(reply, /Pembayaran: COD/i);
});
