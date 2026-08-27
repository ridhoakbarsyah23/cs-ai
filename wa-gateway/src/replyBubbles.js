'use strict';

const MULTI_BUBBLE_AGENTS = new Set([
  'syifa_multi_topic_template',
  'syifa_multi_intent_template',
]);

const LONG_REPLY_AGENTS = new Set([
  'male_health_consultant_agent',
]);

function cleanBubbleParts(parts) {
  return parts
    .map(part => String(part || '').trim())
    .filter(Boolean)
    .filter(part => part !== '.');
}

function capBubbleCount(parts, maxBubbles = 3) {
  if (parts.length <= maxBubbles) return parts;
  const head = parts.slice(0, maxBubbles - 1);
  const tail = parts.slice(maxBubbles - 1).join('\n\n').trim();
  return tail ? [...head, tail] : head;
}

function splitMultiTopicReply(text, maxBubbles = 3) {
  const raw = String(text || '').trim();
  if (!raw) return [];

  const explicitParts = cleanBubbleParts(raw.split(/\n\s*\.\s*\n/g));
  if (explicitParts.length > 1) return capBubbleCount(explicitParts, maxBubbles);

  const paragraphParts = cleanBubbleParts(raw.split(/\n{2,}/g));
  if (paragraphParts.length > 1) return capBubbleCount(paragraphParts, maxBubbles);

  return [raw];
}

function splitLongReply(text, maxBubbles = 3, minChars = 360) {
  const raw = String(text || '').trim();
  if (!raw) return [];

  const explicitParts = cleanBubbleParts(raw.split(/\n\s*\.\s*\n/g));
  if (explicitParts.length > 1) return capBubbleCount(explicitParts, maxBubbles);

  const paragraphParts = cleanBubbleParts(raw.split(/\n{2,}/g));
  if (raw.length >= minChars && paragraphParts.length > 1) {
    return capBubbleCount(paragraphParts, maxBubbles);
  }

  if (raw.length < minChars) return [raw];

  const sentences = cleanBubbleParts(raw.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ú0-9])/g));
  if (sentences.length <= 1) return [raw];

  const targetSize = Math.ceil(raw.length / maxBubbles);
  const parts = [];
  let current = '';
  for (const sentence of sentences) {
    const next = current ? current + ' ' + sentence : sentence;
    if (current && next.length > targetSize && parts.length < maxBubbles - 1) {
      parts.push(current);
      current = sentence;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return capBubbleCount(parts, maxBubbles);
}

function splitAiReplyForWhatsApp(text, aiMeta = {}, fallbackSplitter = null) {
  const raw = String(text || '').trim();
  if (!raw) return [];

  const agent = String(aiMeta?.agent || '').trim();
  if (MULTI_BUBBLE_AGENTS.has(agent)) {
    return splitMultiTopicReply(raw);
  }

  if (LONG_REPLY_AGENTS.has(agent)) {
    return splitLongReply(raw);
  }

  if (typeof fallbackSplitter === 'function') return fallbackSplitter(raw);
  return [raw];
}

module.exports = {
  MULTI_BUBBLE_AGENTS,
  LONG_REPLY_AGENTS,
  splitAiReplyForWhatsApp,
  splitLongReply,
  splitMultiTopicReply,
};
