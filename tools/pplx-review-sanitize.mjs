/**
 * Redact meal ids and other sensitive literals from Perplexity captures before they are posted publicly.
 * Does not change the review prompt; redaction runs on capture output and PR comments only.
 */

const FULL_UUID =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const HOME_PATH = /\/(?:home|Users)\/[^\s)\]"']+/gi;
const GLUED_MEAL_HEX = /(?<=(?:posts?|meals?))([0-9a-f]{8})(?![0-9a-f])/gi;
const FULL_SHA = /\b[0-9a-f]{40}\b/gi;

export function redactSensitiveReviewText(text) {
  const shaSlots = [];
  let out = String(text ?? '');
  out = out.replace(FULL_SHA, (sha) => {
    shaSlots.push(sha);
    return `__GIT_SHA_${shaSlots.length - 1}__`;
  });
  out = out.replace(FULL_UUID, '[id removed]');
  out = out.replace(GLUED_MEAL_HEX, '[id removed]');
  out = out.replace(/(?<![0-9a-f])[0-9a-f]{7,8}(?![0-9a-f])/gi, '[id removed]');
  out = out.replace(EMAIL, '[email removed]');
  out = out.replace(HOME_PATH, '[path removed]');
  out = out.replace(/__GIT_SHA_(\d+)__/g, (_, index) => shaSlots[Number(index)] ?? '[id removed]');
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