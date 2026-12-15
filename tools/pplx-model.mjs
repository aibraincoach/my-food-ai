const modelAliases = new Map([
  ["gemini 4 neon", "geminineon"],
  ["geminineon", "geminineon"],
  ["gemini 4 hydrogen", "gemini4hydrogen"],
  ["gemini4hydrogen", "gemini4hydrogen"],
]);

export function sameGeminiModel(left, right) {
  const model = modelAliases.get(String(left ?? "").trim().toLowerCase());
  return model !== undefined && model === modelAliases.get(String(right ?? "").trim().toLowerCase());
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
