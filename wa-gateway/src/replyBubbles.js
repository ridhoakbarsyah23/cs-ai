'use strict';

const MULTI_BUBBLE_AGENTS = new Set([
  'syifa_multi_topic_template',
  'syifa_multi_intent_template',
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

function splitAiReplyForWhatsApp(text, aiMeta = {}, fallbackSplitter = null) {
  const raw = String(text || '').trim();
  if (!raw) return [];

  const agent = String(aiMeta?.agent || '').trim();
  if (MULTI_BUBBLE_AGENTS.has(agent)) {
    return splitMultiTopicReply(raw);
  }

  if (typeof fallbackSplitter === 'function') return fallbackSplitter(raw);
  return [raw];
}

module.exports = {
  MULTI_BUBBLE_AGENTS,
  splitAiReplyForWhatsApp,
  splitMultiTopicReply,
};
