export const PPLX_REVIEW_MODEL = "Gemini 4 Neon";

const neonLabels = new Set([PPLX_REVIEW_MODEL.toLowerCase(), "geminineon"]);

export function sameGeminiModel(left, right) {
  return neonLabels.has(String(left ?? "").trim().toLowerCase()) &&
    neonLabels.has(String(right ?? "").trim().toLowerCase());
}

/** GitHub logins allowed to post a reusable Perplexity receipt on this repo. */
export function pplxReceiptAuthors() {
  return (process.env.PPLX_RECEIPT_AUTHORS ?? "aibraincoach")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function pplxReceiptAuthorTrusted(login) {
  const normalized = String(login ?? "").trim();
  return normalized.length > 0 && pplxReceiptAuthors().includes(normalized);
}

export function geminiReceiptMatchesHead(body, head) {
  const [signature, evidence] = String(body ?? "").split(/\r?\n\r?\n/, 2);
  const [first, reviewed, afterAnswer, proof] = signature.split(/\r?\n/);
  const match = first.match(/^Reviewer: (.+) via Perplexity \(PPLX\); version reviewed: ([a-f0-9]{40})$/i);
  const sha = String(head).toLowerCase();
  if (!match || match[2].toLowerCase() !== sha || !evidence ||
      reviewed?.toLowerCase() !== "head reviewed: " + sha ||
      afterAnswer?.toLowerCase() !== "head after answer: " + sha) {
    return false;
  }

  const fields = evidence.split(/\r?\n/);
  const read = (prefix) => {
    const matches = fields.filter((line) => line.startsWith(prefix));
    return matches.length === 1 ? matches[0].slice(prefix.length) : undefined;
  };
  const request = read("Model proof: model_preference = ");
  return read("Head at submission: ")?.toLowerCase() === sha &&
    proof === "Model proof: model_preference = " + request &&
    sameGeminiModel(match[1], request) &&
    sameGeminiModel(read("Model picker at submission: "), request) &&
    sameGeminiModel(read("Answer model (follow-up box): "), request);
}