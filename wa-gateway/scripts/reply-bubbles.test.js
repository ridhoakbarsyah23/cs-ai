'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  splitAiReplyForWhatsApp,
  splitMultiTopicReply,
} = require('../src/replyBubbles');

test('multi-topic agent splits paragraph topics into separate bubbles', () => {
  const reply = [
    'Manfaat Sukumba ya Kak: membantu support badan saat pegal linu.',
    'Komposisi Sukumba ya Kak:\n1. Susu Kuda Sumbawa\n2. Krimer Nabati',
  ].join('\n\n');

  assert.deepEqual(
    splitAiReplyForWhatsApp(reply, { agent: 'syifa_multi_topic_template' }),
    [
      'Manfaat Sukumba ya Kak: membantu support badan saat pegal linu.',
      'Komposisi Sukumba ya Kak:\n1. Susu Kuda Sumbawa\n2. Krimer Nabati',
    ],
  );
});

test('multi-intent agent splits explicit topic delimiter', () => {
  const reply = [
    'Harga 1 box 175 ribu ya Kak.',
    'Cara ordernya mudah, pilih paket lalu isi data penerima.',
  ].join('\n.\n');

  assert.deepEqual(
    splitAiReplyForWhatsApp(reply, { agent: 'syifa_multi_intent_template' }),
    [
      'Harga 1 box 175 ribu ya Kak.',
      'Cara ordernya mudah, pilih paket lalu isi data penerima.',
    ],
  );
});

test('local FAQ multi-topic replies split through the multi-topic agent flag', () => {
  const reply = [
    'Manfaat Sukumba ya Kak: membantu support badan saat pegal linu.',
    'Komposisi Sukumba ya Kak:\n1. Susu Kuda Sumbawa\n2. Krimer Nabati',
  ].join('\n.\n');

  assert.deepEqual(
    splitAiReplyForWhatsApp(reply, { agent: 'syifa_multi_topic_template' }),
    [
      'Manfaat Sukumba ya Kak: membantu support badan saat pegal linu.',
      'Komposisi Sukumba ya Kak:\n1. Susu Kuda Sumbawa\n2. Krimer Nabati',
    ],
  );
});

test("male health LLM agent splits long paragraph replies into bubbles", () => {
  const reply = [
    "Baik Kak, keluhan yang diduga saraf kejepit sudah sekitar 5 minggu ya. Syifa belum bisa memastikan diagnosis lewat chat, jadi lokasi dan tanda beratnya perlu dicek dulu.",
    "Bagian yang terasa di mana Kak? Apakah ada kesemutan atau kebas, nyeri menjalar, kelemahan anggota tubuh, atau sampai sulit berjalan?",
    "Kalau ada kelemahan, sulit berjalan, atau nyeri berat yang makin menjadi, lebih aman segera periksa ke tenaga medis ya Kak.",
  ].join(' ');

  const bubbles = splitAiReplyForWhatsApp(reply, { agent: 'male_health_consultant_agent' });

  assert.ok(bubbles.length > 1);
  assert.ok(bubbles.length <= 3);
  assert.equal(bubbles.join(' '), reply);
});

test('normal AI agents stay in one bubble even with paragraph breaks', () => {
  const reply = 'Manfaat Sukumba ya Kak.\n\nKalau Kakak mau, Syifa bantu pilihkan paket.';

  assert.deepEqual(
    splitAiReplyForWhatsApp(reply, { agent: 'syifa_benefit_template' }),
    [reply],
  );
});

test('multi-topic split is capped to three bubbles', () => {
  assert.deepEqual(
    splitMultiTopicReply('A\n\nB\n\nC\n\nD'),
    ['A', 'B', 'C\n\nD'],
  );
});
