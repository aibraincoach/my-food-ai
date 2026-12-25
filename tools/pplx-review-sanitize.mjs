/**
 * Public-review hygiene for Perplexity captures and PR comments.
 * Findings must cite paths and lines only; never ship quoted meal ids, captions, emails, or home paths.
 */

const FULL_UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const HOME_PATH = /\/(?:home|Users)\/[^\s)\]"']+/gi;
const GLUED_MEAL_HEX = /(?<=(?:posts?|meals?))([0-9a-f]{8})(?![0-9a-f])/gi;
const FULL_SHA = /\b[0-9a-f]{40}\b/gi;

export const REVIEW_OUTPUT_RULES =
  'Findings must cite repository paths and line numbers only. Never quote meal ids, UUID fragments, captions, emails, nutrition figures tied to real meals, or home-directory paths. Refer to "a meal id" or "[id removed]" instead.';

export function buildReviewPrompt(prUrl) {
  return `code review ${prUrl}. ${REVIEW_OUTPUT_RULES}`;
}

export function redactSensitiveReviewText(text) {
  let out = String(text ?? '');
  out = out.replace(FULL_UUID, '[id removed]');
  out = out.replace(GLUED_MEAL_HEX, '[id removed]');
  out = out.replace(EMAIL, '[email removed]');
  out = out.replace(HOME_PATH, '[path removed]');
  return out;
}

export function assertPublicReviewTextSafe(text, label = 'review text') {
  let body = String(text ?? '');
  body = body.replace(FULL_SHA, '');
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(body)) {
    throw new Error(`${label} still contains an email after redaction`);
  }
  if (/\/(?:home|Users)\/[^\s)\]"']+/.test(body)) {
    throw new Error(`${label} still contains a home path after redaction`);
  }
  for (const m of body.matchAll(FULL_UUID)) {
    const lower = m[0].toLowerCase();
    if (!lower.startsWith('00000000-0000-0000-0000-')) {
      throw new Error(`${label} still contains a UUID after redaction`);
    }
  }
}

export function preparePublicReviewText(text, label) {
  const redacted = redactSensitiveReviewText(text);
  assertPublicReviewTextSafe(redacted, label);
  return redacted;
}