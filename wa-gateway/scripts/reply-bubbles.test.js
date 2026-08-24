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
