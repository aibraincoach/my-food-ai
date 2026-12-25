#!/usr/bin/env node
/**
 * PPLX review via Firefox WebDriver BiDi. Ported from naval-association-calgary on 2026-10-14 with head identity checking,
 * resource scheduling, a tab capacity (PPLX_MAX_TABS, default 29) and PR receipt comments.
 * Single: PPLX_BIDI_WS=ws://127.0.0.1:9223/session node tools/pplx-review.mjs <GitHub PR URL> <head sha> <capture file>
 * Post:   node tools/pplx-review.mjs --post <PR URL> <head sha> <draft comment file from capture.post.md>
 * Batch:  PPLX_BIDI_WS=ws://127.0.0.1:9223/session node tools/pplx-review.mjs --tabs <N> <PR URL>… --out <dir outside the repo>
 * Prerequisite: Firefox headless listening on PPLX_BIDI_WS with signed-in Perplexity profile.
 * Exit 0: success. Exit 2: timeout or error. Exit 3: DEVIATION (Searching the web). Exit 4: the request carried no model_preference or one disagreeing with the selected model, or the answer omits or disagrees with the requested Gemini model. Exit 5: the model could not be selected. Exit 6: requested head moved. Resource pressure or tab capacity serializes instead of refusing. Prior claims warn; exact-head PPLX receipts are reused without a new review (PPLX_FORCE=1 requests a fresh review).
 * On every exit (success, error, timeout) it closes its tab(s) and ends the BiDi session (session.end), so the next run
 * can open a new session on the same Firefox. After the capture is written a 10-second hard-exit timer guards the
 * close, so a hung browsingContext.close or session.end cannot hold the process.
 * Inspect the authenticated page every second; fail fast on missing input. The capture deadline is an automation safety limit, not provider latency.
 * The ask-box wait and the answer polling both use the time left; "Elapsed since Enter" is a diagnostic.
 * Batch mode serializes typing and Enter under a foreground lock so background tabs do not drop keystrokes.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { assertMemory } from "./mem-guard.mjs";
import { geminiReceiptMatchesHead, PPLX_REVIEW_MODEL, sameGeminiModel } from "./pplx-model.mjs";
import { redactSensitiveReviewText } from "./pplx-review-sanitize.mjs";

const REVIEW_OUTPUT_RULES =
  'Look for every kind of fault and explain each one fully, with file and line. If a fault involves a real meal id, caption, email address or meal data, report it all the same, but write "[removed]" in place of the value itself.';
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const RUNNER_PATH = fileURLToPath(import.meta.url);

const LIMIT_MS = 120_000;
const WS_URL = process.env.PPLX_BIDI_WS || "ws://127.0.0.1:9222/session";
const CLOSE_TIMEOUT_MS = 5_000;
const HARD_EXIT_MS = 10_000;
const MAX_TABS = Number.parseInt(process.env.PPLX_MAX_TABS || "29", 10);
const CLAIM_FRESH_MS = 30 * 60_000;

const USAGE = `Usage:
  node tools/pplx-review.mjs <PR_URL> <head_sha> <capture_out>
  node tools/pplx-review.mjs --post <PR_URL> <head_sha> <draft_comment_file>
  node tools/pplx-review.mjs --tabs <N> <PR URL>… --out <dir>`;

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    return { mode: "help" };
  }
  if (args[0] === "--post") {
    const [prUrl, headAt, draftPath] = args.slice(1);
    if (prUrl && headAt && draftPath) return { mode: "post", prUrl, headAt, draftPath };
    return { mode: "help" };
  }
  if (args[0] !== "--tabs") {
    const [prUrl, headAt, out] = args;
    if (prUrl && headAt && out) return { mode: "single", prUrl, headAt, out };
    return { mode: "help" };
  }
  const tabs = Number.parseInt(args[1], 10);
  if (!Number.isFinite(tabs) || tabs < 1) return { mode: "help" };
  const urls = [];
  let i = 2;
  while (i < args.length && args[i] !== "--out") {
    urls.push(args[i]);
    i += 1;
  }
  const outDir = args[i + 1];
  if (args[i] !== "--out" || !outDir || urls.length === 0) return { mode: "help" };
  if (urls.length !== tabs) {
    console.error(`--tabs ${tabs} requires exactly ${tabs} PR URL(s), got ${urls.length}`);
    process.exit(2);
  }
  return { mode: "batch", tabs, urls, outDir };
}

function parsePrUrl(url) {
  const m = String(url).match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/);
  if (!m) return null;
  return { owner: m[1], repo: m[2], number: m[3] };
}

function prNumberFromUrl(url) {
  return parsePrUrl(url)?.number ?? null;
}

function captureBasename(prUrl, headAt) {
  return `mfa-pplx-pr${prNumberFromUrl(prUrl)}-${String(headAt).slice(0, 7)}`;
}

function headShaForUrl(prUrl) {
  if (!parsePrUrl(prUrl)) throw new Error(`not a GitHub PR URL: ${prUrl}`);
  return execFileSync("gh", ["pr", "view", prUrl, "--json", "headRefOid", "-q", ".headRefOid"], {
    encoding: "utf8",
    timeout: 15_000,
  }).trim();
}

class ReviewPreflightError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** Bind source review to the requested current head; deployment is not a prerequisite. */
function requireCurrentHead(prUrl, expectedSha) {
  const parsed = parsePrUrl(prUrl);
  if (!parsed) throw new ReviewPreflightError(`not a GitHub PR URL: ${prUrl}`, 2);
  const headNow = headShaForUrl(prUrl);
  const sha = (expectedSha ?? headNow).trim().toLowerCase();
  if (headNow.toLowerCase() !== sha) {
    throw new ReviewPreflightError("head moved since it was read; re-run on the current head", 6);
  }
}

function ghJson(args) {
  const out = execFileSync("gh", args, { encoding: "utf8", timeout: 20_000, maxBuffer: 5 * 1024 * 1024 }).trim();
  return out ? JSON.parse(out) : [];
}

/** Prior claims are observations; a completed exact-head PPLX receipt is reusable evidence. */
function claimReview(prUrl, headAt) {
  const parsed = parsePrUrl(prUrl);
  const force = process.env.PPLX_FORCE === "1";
  const pages = ghJson(["api", `repos/${parsed.owner}/${parsed.repo}/issues/${parsed.number}/comments`, "--paginate", "--slurp"]);
  const comments = Array.isArray(pages) ? pages.flat() : [];
  const now = Date.now();
  for (const c of comments) {
    const first = String(c.body ?? "").split(/\r?\n/)[0];
    if (first.startsWith("Review in progress: PPLX") && now - Date.parse(c.created_at) < CLAIM_FRESH_MS && !force) {
      console.error(`Prior review claim observed (${c.created_at}); it is not an owner work gate.`);
    }
    if (!force && geminiReceiptMatchesHead(c.body, headAt)) {
      return { body: String(c.body ?? ""), url: c.html_url ?? "" };
    }
  }
  const claim = `Review in progress: PPLX ${hostname()} ${new Date().toISOString()} head ${headAt}`;
  execFileSync("gh", ["pr", "comment", prUrl, "--body", claim], { encoding: "utf8", timeout: 20_000 });
}

function writeReusedReceipt(out, requestedHead, receipt) {
  writeCapture(out,
    `Evidence: reused completed Perplexity receipt; no new request submitted\nRequested source head: ${requestedHead}\nReused receipt: ${receipt.url || "URL not provided"}`,
    receipt.body);
}

/** Build the redacted PR receipt body. The first line is the signature the review index reads. */
function buildReceiptComment(tab, header, text) {
  const headNow = headShaForUrl(tab.prUrl);
  if (headNow.toLowerCase() !== tab.headAt.toLowerCase()) {
    throw new ReviewPreflightError("head moved before receipt posting", 6);
  }
  const modelProof = (header.match(/Model proof: .*/) || ["Model proof: MISSING"])[0];
  const safeText = redactSensitiveReviewText(text);
  const safeHeader = redactSensitiveReviewText(header);
  const body = [
    `Reviewer: ${tab.modelLabel || "Perplexity offered model"} via Perplexity (PPLX); version reviewed: ${tab.headAt}`,
    `Head reviewed: ${tab.headAt}`,
    `Head after answer: ${headNow}`,
    modelProof,
    "",
    safeHeader,
    "",
    safeText,
  ].join("\n");
  if (!geminiReceiptMatchesHead(body, tab.headAt)) {
    throw new ReviewPreflightError("Gemini receipt attestation incomplete", 4);
  }
  return body;
}

/** Save a redacted draft PR comment; a human reads it before posting. */
function writeDraftReceipt(tab, header, text) {
  const body = buildReceiptComment(tab, header, text);
  const draftPath = `${tab.outPath}.post.md`;
  writeFileSync(draftPath, body);
  console.error(`Draft PR comment written to ${draftPath}`);
  console.error(`Post after reading: node tools/pplx-review.mjs --post ${tab.prUrl} ${tab.headAt} ${draftPath}`);
  console.log(body);
  return draftPath;
}

/** Post a draft comment file after head check. */
function postReceipt(tab, header, text) {
  const body = buildReceiptComment(tab, header, text);
  const file = join(tmpdir(), `mfa-pplx-receipt-${process.pid}-${prNumberFromUrl(tab.prUrl)}.md`);
  writeFileSync(file, body);
  execFileSync("gh", ["pr", "comment", tab.prUrl, "--body-file", file], { encoding: "utf8", timeout: 20_000 });
}

function postReceiptFromDraft(prUrl, headAt, draftPath) {
  requireCurrentHead(prUrl, headAt);
  const body = readFileSync(draftPath, "utf8");
  if (!geminiReceiptMatchesHead(body, headAt)) {
    throw new ReviewPreflightError("draft receipt attestation incomplete", 4);
  }
  execFileSync("gh", ["pr", "comment", prUrl, "--body-file", draftPath], { encoding: "utf8", timeout: 20_000 });
}

const parsed = parseArgs(process.argv);
if (parsed.mode === "help") {
  console.error(USAGE);
  const isHelpFlag = process.argv.includes("--help") || process.argv.includes("-h");
  process.exit(isHelpFlag ? 0 : 2);
}

let id = 0;
const pending = new Map();
let ws;
let sessionOpen = false;
const openTabContexts = new Set();

function send(method, params = {}, timeoutMs = 120_000) {
  const msgId = ++id;
  ws.send(JSON.stringify({ id: msgId, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(msgId, { resolve, reject });
    setTimeout(() => {
      if (pending.has(msgId)) {
        pending.delete(msgId);
        reject(new Error(`timeout ${method}`));
      }
    }, timeoutMs);
  });
}

function onMessage(raw) {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.type === "error") reject(new Error(JSON.stringify(msg)));
    else resolve(msg.result);
  }
}

async function evalScript(context, expression) {
  const r = await send("script.callFunction", {
    functionDeclaration: `function() { return (${expression}); }`,
    target: { context },
    awaitPromise: true,
    arguments: [],
  });
  return r?.result?.value ?? r?.value;
}

async function pointerClick(context, elementExpression) {
  const raw = await evalScript(
    context,
    `(function(){const e=(${elementExpression});if(!e)return '';const r=e.getBoundingClientRect();return JSON.stringify({x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)})})()`,
  );
  if (!raw) return false;
  const p = JSON.parse(raw);
  await send("input.performActions", {
    context,
    actions: [
      {
        type: "pointer",
        id: "mouse1",
        parameters: { pointerType: "mouse" },
        actions: [
          { type: "pointerMove", x: p.x, y: p.y },
          { type: "pointerDown", button: 0 },
          { type: "pointerUp", button: 0 },
        ],
      },
    ],
  });
  return true;
}

async function closeTabContext(context) {
  if (!openTabContexts.has(context)) throw new Error("Cannot close a context not owned by this run");
  if (!ws || ws.readyState !== 1) throw new Error(`Close unconfirmed for owned context ${context}: connection unavailable`);
  await send("browsingContext.close", { context }, CLOSE_TIMEOUT_MS);
  // Retain ownership on rejection/timeout so shutdown can retry and report it.
  openTabContexts.delete(context);
}

async function endSession() {
  if (!sessionOpen || !ws || ws.readyState !== 1) return;
  sessionOpen = false;
  try {
    await send("session.end", {}, CLOSE_TIMEOUT_MS);
  } catch {
    /* ignore */
  }
}

async function shutdownAll(code) {
  const hardExit = setTimeout(() => {
    console.error(`hard exit after ${HARD_EXIT_MS / 1000}s: tab close or session end hung`);
    process.exit(code || 2);
  }, HARD_EXIT_MS);
  for (const context of [...openTabContexts]) {
    try {
      await closeTabContext(context);
    } catch (error) {
      code ||= 2;
      console.error(`Owned context cleanup unconfirmed (${context}): ${error}`);
    }
  }
  if (openTabContexts.size) code ||= 2;
  await endSession();
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  clearTimeout(hardExit);
  process.exit(code);
}

function writeCapture(outPath, header, body) {
  const safeHeader = redactSensitiveReviewText(header);
  const safeBody = redactSensitiveReviewText(body);
  writeFileSync(outPath, `${safeHeader}\n\n${safeBody}`);
}

function makeTabState({ context, prUrl, headAt, outPath }) {
  const prompt = `code review ${prUrl}\n\n${REVIEW_OUTPUT_RULES}`;
  const tab = {
    context,
    tabOpenedAt: Date.now(),
    prUrl,
    headAt,
    outPath,
    prompt,
    enterAt: 0,
    timeLeft() {
      return LIMIT_MS - (Date.now() - this.tabOpenedAt);
    },
    sinceTabOpen() {
      return ((Date.now() - this.tabOpenedAt) / 1000).toFixed(1);
    },
  };
  return tab;
}

function submissionExpired(tab) {
  if (tab.timeLeft() > 0) return false;
  recordFailure(tab, {
    code: 2,
    message: `Automation deadline before submission: ${tab.sinceTabOpen()}s since tab open`,
    header: `Head at submission: ${tab.headAt}\nElapsed since tab open: ${tab.sinceTabOpen()}s\n`,
    text: "",
  });
  tab.resultCode = 2;
  return true;
}

const ASK_INPUT_PROBE = `(function(){
  const el = document.querySelector('#ask-input')
    || document.querySelector('[aria-label="Ask anything…"]')
    || document.querySelector('main [role="textbox"]')
    || document.querySelector('main [contenteditable="true"]');
  return !!el && el.getBoundingClientRect().width > 40;
})()`;

const ASK_INPUT_FOCUS = `(function(){
  const el = document.querySelector('#ask-input')
    || document.querySelector('[aria-label="Ask anything…"]')
    || document.querySelector('main [role="textbox"]')
    || document.querySelector('main [contenteditable="true"]');
  if (!el || el.getBoundingClientRect().width <= 40) return false;
  el.focus();
  document.execCommand('selectAll', false, null);
  document.execCommand('insertText', false, PROMPT_PLACEHOLDER);
  return true;
})()`;

async function waitAskInput(tab) {
  for (let second = 1; second <= 5 && tab.timeLeft() > 0; second++) {
    const snapshot = await evalScript(tab.context, `JSON.stringify({title:document.title, ready:document.readyState, ask:${ASK_INPUT_PROBE}, main:(document.querySelector('main')?.innerText||'').slice(0,300)})`);
    console.error(`${tab.prUrl}: page inspection ${second}s: ${snapshot}`);
    if (JSON.parse(snapshot).ask) return true;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  console.error(`${tab.prUrl}: input absent; inspect the authenticated Firefox. This is an automation/page-state failure, not PPLX response latency.`);
  return false;
}

async function ensureModel(tab) {
  const incLabel = await evalScript(
    tab.context,
    `(document.querySelector('[aria-label*="ncognito"]')||{}).getAttribute?.('aria-label')||''`,
  );
  if (String(incLabel).startsWith("Use")) {
    await evalScript(tab.context, `document.querySelector('[aria-label*="ncognito"]').click()`);
    await new Promise((r) => setTimeout(r, 1500));
  }

  const MODEL_BUTTON = `(document.querySelector('button[aria-label="Model"]') || [...document.querySelectorAll('button')].find((b) => /^(Gemini|GPT|Claude|Kimi|GLM|Grok|Nemotron|Best|Google)/.test(b.getAttribute('aria-label') || '')))`;
  // The picker's name for the selected model: its aria-label, or, when that is only the generic
  // "Model" (seen 2026-11-16, #929), the first line of its visible text. "" = no button, "generic" = a
  // button that names no model. The runner needs a named picker before submission.
  const modelLabel = () =>
    evalScript(tab.context, `(() => { const b = ${MODEL_BUTTON}; if (!b) return ''; const named = (s) => (s && !/^(model|models|choose a model|select a model|select model)$/i.test(s.trim())) ? s.trim() : ''; return named(b.getAttribute('aria-label') || '') || named(((b.innerText || '').trim().split('\\n')[0]) || '') || 'generic'; })()`);
  let label = await modelLabel();
  for (let wait = 0; !label && wait < 8; wait++) {
    await new Promise((r) => setTimeout(r, 500));
    label = await modelLabel();
  }
  if (label !== PPLX_REVIEW_MODEL) {
    const opened = await pointerClick(tab.context, MODEL_BUTTON);
    await new Promise((r) => setTimeout(r, 1500));
    const modelItem = `[...document.querySelectorAll('[role="menuitemradio"]')].find((e) =>
      (e.innerText || '').trim().split('\\n')[0] === ${JSON.stringify(PPLX_REVIEW_MODEL)} &&
      e.getBoundingClientRect().width > 0 && e.getAttribute('aria-disabled') !== 'true')`;
    const picked = opened && await pointerClick(tab.context, modelItem);
    await new Promise((r) => setTimeout(r, 1500));
    label = await modelLabel();
    if (!picked || label !== PPLX_REVIEW_MODEL) {
      return { ok: false, code: 5, message: "GEMINI MODEL NOT SELECTED" };
    }
  }
  tab.modelLabel = label;
  return { ok: true };
}

async function installFetchHook(tab) {
  await evalScript(
    tab.context,
    `(function(){
      window.__asks = window.__asks || [];
      const orig = window.fetch;
      if (!window.__fetchWrapped) {
        window.__fetchWrapped = true;
        window.fetch = function(...args) {
          const p = orig.apply(this, args);
          try {
            const u = String(args[0]);
            if (u.includes('perplexity_ask') && args[1]?.body) window.__asks.push(String(args[1].body));
          } catch(e) {}
          return p;
        };
      }
      return true;
    })()`,
  );
}

async function typePrompt(tab) {
  const typed = await evalScript(
    tab.context,
    ASK_INPUT_FOCUS.replace("PROMPT_PLACEHOLDER", JSON.stringify(tab.prompt)),
  );
  if (!typed) {
    return { ok: false, code: 2, message: "ask input not found for typing" };
  }
  const boxText = await evalScript(
    tab.context,
    `(function(){
      const el = document.querySelector('#ask-input')
        || document.querySelector('[aria-label="Ask anything…"]')
        || document.querySelector('main [role="textbox"]')
        || document.querySelector('main [contenteditable="true"]');
      return (el?.innerText || el?.textContent || '').trim();
    })()`,
  );
  if (boxText !== tab.prompt) {
    return { ok: false, code: 2, message: `box mismatch: ${JSON.stringify(boxText)}` };
  }
  return { ok: true };
}

async function pressEnter(tab) {
  if (submissionExpired(tab)) return false;
  await send("browsingContext.activate", { context: tab.context });
  // Activation is asynchronous: recheck immediately before dispatching the Enter action.
  if (submissionExpired(tab)) return false;
  tab.enterAt = Date.now();
  await send("input.performActions", {
    context: tab.context,
    actions: [
      {
        type: "key",
        id: "k1",
        actions: [
          { type: "keyDown", value: "\uE007" },
          { type: "keyUp", value: "\uE007" },
        ],
      },
    ],
  });
  tab.submitted = true;
  return true;
}

// The model named after "Ask a follow-up" at the end of the page text, or "" when none is named.
function answerModelOf(text) {
  const lines = String(text || "").split("\n").map((line) => line.trim()).filter(Boolean);
  const at = lines.lastIndexOf("Ask a follow-up");
  if (at < 0) return "";
  const last = lines.at(-1);
  if (lines.length - at > 6 || /^(model|search|computer|ask a follow-up)$/i.test(last)) return "";
  return last;
}

async function pollAnswer(tab) {
  let text = "";
  let stable = 0;
  let lastLen = 0;
  let timedOut = false;
  while (true) {
    if (tab.timeLeft() <= 0) {
      timedOut = true;
      break;
    }
    await new Promise((r) => setTimeout(r, Math.max(500, Math.min(1000, tab.timeLeft()))));
    text = await evalScript(tab.context, `(document.querySelector('main')||{}).innerText||''`);
    if (text.includes("Searching the web")) {
      const elapsed = ((Date.now() - tab.enterAt) / 1000).toFixed(1);
      const header = `Head at submission: ${tab.headAt}\nModel proof: model_preference = MISSING\nElapsed since Enter: ${elapsed}s\nElapsed since tab open: ${tab.sinceTabOpen()}s\nPrompt submitted: ${tab.prompt}`;
      return { ok: false, code: 3, message: "DEVIATION: Searching the web", header, text };
    }
    const len = text.length;
    console.error(`${tab.prUrl}: inspected answer at ${((Date.now()-tab.enterAt)/1000).toFixed(1)}s; ${len} characters`);
    // The current UI labels a completed answer with a standalone "Finished".
    // Keep the same length, stability, deadline and model-proof requirements.
    const researched = text.includes("Researched") || text.includes("Reviewed")
      || /^\s*Finished\s*$/m.test(text);
    if (len >= 400 && researched && len === lastLen) stable++;
    else stable = 0;
    lastLen = len;
    if (stable >= 2) break;
  }

  const elapsedSinceEnter = ((Date.now() - tab.enterAt) / 1000).toFixed(1);
  const asks = await evalScript(tab.context, `JSON.stringify(window.__asks||[])`);
  let modelPref = "";
  try {
    for (const body of JSON.parse(asks || "[]")) {
      const m = body.match(/"model_preference":"([^"]+)"/);
      if (m) modelPref = m[1];
    }
  } catch {
    /* ignore */
  }

  const header = `Head at submission: ${tab.headAt}\nModel proof: model_preference = ${modelPref || "MISSING"}\nModel picker at submission: ${tab.modelLabel || "MISSING"}\nElapsed since Enter: ${elapsedSinceEnter}s\nElapsed since tab open: ${tab.sinceTabOpen()}s\nPrompt submitted: ${tab.prompt}`;

  if (timedOut) {
    return {
      ok: false,
      code: 2,
      message: `Automation capture deadline: ${tab.sinceTabOpen()}s since tab open (limit ${LIMIT_MS / 1000}s), ${elapsedSinceEnter}s since Enter`,
      header,
      text,
    };
  }
  if (!sameGeminiModel(tab.modelLabel, modelPref)) {
    return { ok: false, code: 4, message: "WRONG MODEL", header, text };
  }
  // #929: the model that answered. The follow-up box under a finished answer names it on the last line of
  // the page text. On 2026-11-03 the request carried gemini38flash while this line read GPT-6.1 Sol, and
  // five such answers were posted as reviews. The answer must name the same Gemini model as the request.
  const answerModel = answerModelOf(text);
  const answerLine = `Answer model (follow-up box): ${answerModel || "not shown"}`;
  if (!sameGeminiModel(answerModel, modelPref)) {
    return { ok: false, code: 4, message: "WRONG ANSWER MODEL", header: `${header}\n${answerLine}`, text };
  }
  return { ok: true, header: `${header}\n${answerLine}`, text };
}

function recordFailure(tab, result) {
  const header = result.header || `Head at submission: ${tab.headAt}\n`;
  writeCapture(tab.outPath, header, result.text || result.message || "");
  console.error(`${tab.prUrl}: ${result.message}`);
}

/** Finish one tab and retain its capture even if the receipt cannot be posted. */
async function finishReview(tab) {
  let answer;
  try {
    answer = await pollAnswer(tab);
    if (!answer.ok) {
      recordFailure(tab, answer);
      return answer.code;
    }

    writeCapture(tab.outPath, answer.header, answer.text);
    writeDraftReceipt(tab, answer.header, answer.text);
    console.log(`${tab.prUrl}:\n${answer.header}`);
    return 0;
  } catch (error) {
    const message = `Review finalization failed: ${error.message}`;
    const header = answer?.header ?? `Head at submission: ${tab.headAt}`;
    try {
      recordFailure(tab, { message, header: `${header}\n${message}`, text: answer?.text });
    } catch (captureError) {
      console.error(`${tab.prUrl}: ${message}. Capture write failed: ${captureError.message}`);
    }
    return error.exitCode ?? 2;
  }
}

async function connectBiDi() {
  ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => {
    ws.addEventListener("open", () => res(), { once: true });
    ws.addEventListener("error", (e) => rej(e), { once: true });
  });
  ws.addEventListener("message", (ev) => onMessage(ev.data));
  await send("session.new", { capabilities: { alwaysMatch: {} } });
  sessionOpen = true;
}

async function openTab() {
  const { context } = await send("browsingContext.create", { type: "tab" });
  openTabContexts.add(context);
  send("browsingContext.navigate", { context, url: "https://www.perplexity.ai/", wait: "none" }).catch(() => {});
  return context;
}

async function runSingleReview(tab) {
  await send("browsingContext.activate", { context: tab.context });
  if (!(await waitAskInput(tab))) {
    recordFailure(tab, {
      code: 2,
      message: `No input found during live page inspections (${tab.sinceTabOpen()}s); inspect browser/authentication`,
      header: `Head at submission: ${tab.headAt}\n`,
      text: "",
    });
    return 2;
  }

  let model = await ensureModel(tab);
  if (!model.ok) {
    recordFailure(tab, { ...model, header: `Head at submission: ${tab.headAt}\n`, text: "" });
    return model.code;
  }

  await installFetchHook(tab);
  const typed = await typePrompt(tab);
  if (!typed.ok) {
    recordFailure(tab, { ...typed, header: `Head at submission: ${tab.headAt}\n`, text: "" });
    return typed.code;
  }

  if (!(await pressEnter(tab))) return 2;
  return finishReview(tab);
}

function runPostMode({ prUrl, headAt, draftPath }) {
  try {
    postReceiptFromDraft(prUrl, headAt, draftPath);
    process.exit(0);
  } catch (e) {
    console.error(String(e));
    process.exit(e.exitCode ?? 2);
  }
}

async function runSingleMode({ prUrl, headAt, out }) {
  try {
    requireCurrentHead(prUrl, headAt);
    const existing = claimReview(prUrl, headAt);
    if (existing) {
      writeReusedReceipt(out, headAt, existing);
      await shutdownAll(0);
      return;
    }
    assertMemory({ tabs: 1 });
    await connectBiDi();
    const context = await openTab();
    const tab = makeTabState({ context, prUrl, headAt, outPath: out });
    const code = await runSingleReview(tab);
    try {
      await closeTabContext(context);
    } catch (error) {
      console.error(`Owned context cleanup unconfirmed (${context}): ${error}`);
      try {
        writeCapture(`${out}.cleanup.md`, `Evidence: PPLX owned context close unconfirmed\nRequested PR: ${prUrl}\nRequested source head: ${headAt}\nReview result before cleanup: ${code}`, String(error));
      } catch (captureError) {
        console.error(`cleanup capture write failed: ${captureError}`);
      }
      await shutdownAll(Math.max(code, 2));
      return;
    }
    await shutdownAll(code);
  } catch (e) {
    const code = e.exitCode ?? 2;
    console.error(String(e));
    try {
      const header = `Head at submission: ${headAt || "unknown"}\n`;
      writeCapture(out, header, String(e));
    } catch (captureError) {
      console.error(`capture write failed: ${captureError}`);
    } finally {
      await shutdownAll(code);
    }
  }
}

async function runBatchMode({ urls, outDir }) {
  mkdirSync(outDir, { recursive: true });
  const schedule = assertMemory({ tabs: urls.length });
  if (schedule.recommendedTabs < urls.length || urls.length > MAX_TABS) {
    let exitCode = 0;
    for (const [index, prUrl] of urls.entries()) {
      let headAt;
      try {
        if (!prNumberFromUrl(prUrl)) throw new ReviewPreflightError(`not a GitHub PR URL: ${prUrl}`, 2);
        headAt = headShaForUrl(prUrl);
        const out = join(outDir, `${captureBasename(prUrl, headAt)}.md`);
        const result = spawnSync(process.execPath,
          [RUNNER_PATH, prUrl, headAt, out], { stdio: "inherit", env: process.env });
        if (result.error) throw result.error;
        exitCode = Math.max(exitCode, result.status ?? 2);
      } catch (error) {
        exitCode = Math.max(exitCode, error.exitCode ?? 2);
        console.error(`${prUrl}: ${error}`);
        try {
          writeCapture(join(outDir, `mfa-pplx-batch-item-${index + 1}-preflight.md`),
            `Evidence: PPLX batch preflight failed; no review request submitted\nRequested PR: ${prUrl}\nRequested source head: ${headAt || "unknown"}`,
            String(error));
        } catch (captureError) {
          console.error(`capture write failed: ${captureError}`);
        }
      }
    }
    await shutdownAll(exitCode);
    return;
  }

  let exitCode = 0;
  let typingLock = Promise.resolve();
  const withTypingLock = (fn) => {
    const run = typingLock.then(fn);
    typingLock = run.catch(() => {});
    return run;
  };
  const failItem = ({ index, prUrl, headAt }, error) => {
    exitCode = Math.max(exitCode, error.exitCode ?? 2);
    console.error(`${prUrl}: ${error}`);
    try {
      writeCapture(join(outDir, `mfa-pplx-batch-item-${index + 1}-preflight.md`),
        `Evidence: PPLX batch preflight failed; no review request submitted\nRequested PR: ${prUrl}\nRequested source head: ${headAt || "unknown"}`,
        String(error));
    } catch (captureError) {
      console.error(`capture write failed: ${captureError}`);
    }
  };
  const closeOwnedTab = async (tab) => {
    try {
      await closeTabContext(tab.context);
    } catch (error) {
      try {
        writeCapture(`${tab.outPath}.cleanup.md`,
          `Evidence: PPLX owned context close unconfirmed\nRequested PR: ${tab.prUrl}\nRequested source head: ${tab.headAt}\nReview submitted: ${Boolean(tab.submitted)}\nOwned context: ${tab.context}`,
          String(error));
      } catch (captureError) {
        console.error(`cleanup capture write failed: ${captureError}`);
      }
      throw error; // Do not submit or replace work under an unconfirmed reduction.
    }
  };
  const reviewWave = async (tabs) => {
    await Promise.all(
      tabs.map(async (tab) => {
        if (!(await waitAskInput(tab))) {
          recordFailure(tab, {
            code: 2,
            message: `No input found during live page inspections (${tab.sinceTabOpen()}s); inspect browser/authentication`,
            header: `Head at submission: ${tab.headAt}\n`,
            text: "",
          });
          tab.resultCode = 2;
        }
      }),
    );

    for (const tab of tabs) {
      if (tab.resultCode != null) continue;
      await withTypingLock(async () => {
        if (tab.resultCode != null) return;
        if (submissionExpired(tab)) return;
        await send("browsingContext.activate", { context: tab.context });
        let model = await ensureModel(tab);
        if (!model.ok) {
          recordFailure(tab, { ...model, header: `Head at submission: ${tab.headAt}\n`, text: "" });
          tab.resultCode = model.code;
          return;
        }
        await installFetchHook(tab);
        const typed = await typePrompt(tab);
        if (!typed.ok) {
          recordFailure(tab, { ...typed, header: `Head at submission: ${tab.headAt}\n`, text: "" });
          tab.resultCode = typed.code;
          return;
        }
        if (submissionExpired(tab)) return;
        await pressEnter(tab);
      });
    }

    await Promise.all(
      tabs.map(async (tab) => {
        if (tab.resultCode != null || !tab.submitted) return;
        tab.resultCode = await finishReview(tab);
      }),
    );

    for (const tab of tabs) {
      if (tab.resultCode == null) {
        recordFailure(tab, {
          code: 2,
          message: "review not submitted",
          header: `Head at submission: ${tab.headAt}\n`,
          text: "",
        });
        tab.resultCode = 2;
      }
    }

    exitCode = tabs.reduce((worst, tab) => Math.max(worst, tab.resultCode ?? 2), exitCode);
  };

  try {
    const pendingReviews = [];
    for (const [index, prUrl] of urls.entries()) {
      const item = { index, prUrl };
      try {
        if (!prNumberFromUrl(prUrl)) throw new ReviewPreflightError(`not a GitHub PR URL: ${prUrl}`, 2);
        item.headAt = headShaForUrl(prUrl);
        requireCurrentHead(prUrl, item.headAt);
        const existing = claimReview(prUrl, item.headAt);
        if (existing) {
          writeReusedReceipt(join(outDir, `${captureBasename(prUrl, item.headAt)}.md`), item.headAt, existing);
        } else pendingReviews.push(item);
      } catch (error) {
        failItem(item, error);
      }
    }
    if (!pendingReviews.length) { await shutdownAll(exitCode); return; }
    // Recommendations may fall after GitHub preflight or while opening tabs. Once
    // pressure is observed, retain the smaller wave size for the rest of this run.
    let capacity = Math.min(MAX_TABS, schedule.recommendedTabs);
    const reschedule = (tabs) => {
      capacity = Math.max(1, Math.min(capacity, assertMemory({ tabs }).recommendedTabs));
    };
    reschedule(pendingReviews.length);
    await connectBiDi();
    while (pendingReviews.length) {
      const tabs = [], cleanupErrors = [];
      let waveError;
      try {
        while (pendingReviews.length) {
          reschedule(pendingReviews.length + tabs.length);
          if (tabs.length >= capacity) break;
          const item = pendingReviews.shift();
          try {
            requireCurrentHead(item.prUrl, item.headAt);
            const outPath = join(outDir, `${captureBasename(item.prUrl, item.headAt)}.md`);
            const context = await openTab();
            tabs.push({ ...makeTabState({ ...item, context, outPath }), index: item.index });
          } catch (error) {
            failItem(item, error);
          }
        }
        reschedule(pendingReviews.length + tabs.length);
        // No wave tab has submitted yet. Close only this wave's excess owned
        // contexts, retaining the original claim/head pair for a later wave.
        while (tabs.length > capacity) {
          const tab = tabs.pop();
          await closeOwnedTab(tab);
          pendingReviews.unshift({ index: tab.index, prUrl: tab.prUrl, headAt: tab.headAt });
        }
        if (tabs.length) await reviewWave(tabs);
      } catch (error) {
        waveError = error;
      } finally {
        for (const tab of tabs) {
          try {
            await closeOwnedTab(tab);
          } catch (error) {
            cleanupErrors.push(error);
            console.error(`${tab.prUrl}: wave cleanup unconfirmed: ${error}`);
          }
        }
      }
      // Cleanup failures have their own per-tab captures. Never replace an
      // active review/shrink error (or its code), and never skip later closes.
      if (waveError) throw waveError;
      if (cleanupErrors.length) throw new AggregateError(cleanupErrors, `${cleanupErrors.length} wave-owned context close(s) unconfirmed`);
    }
    await shutdownAll(exitCode);
  } catch (e) {
    console.error(String(e));
    await shutdownAll(Math.max(exitCode, e.exitCode ?? 2));
  }
}

if (parsed.mode === "post") {
  runPostMode(parsed);
} else if (parsed.mode === "single") {
  runSingleMode(parsed);
} else {
  runBatchMode(parsed);
}
