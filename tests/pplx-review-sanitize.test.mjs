import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { redactSensitiveReviewText } from "../tools/pplx-review-sanitize.mjs";

// Every value here is made up.
const ID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const COMMITS = new Set(["c0ffee1", "c0ffee12"]);
const clean = (text) => redactSensitiveReviewText(text, (value) => COMMITS.has(value));

test("private values are removed", () => {
  for (const value of [
    ID,
    ID.toUpperCase(),
    "a1b2c3d4",
    "4a7b-8c9d-0e1f2a3b4c5d",
    "8c9d-0e1f2a3b4c5d",
    "0e1f2a3b4c5d",
    "a1b2c3d4-e5f6",
    "a1b2c3d4e5",
    "a1b2c3d4e5f64a7b8c9d0e1f2a3b4c5d",
  ]) {
    assert.equal(clean(`see \`${value}\` here`), "see `[id removed]` here", value);
  }
  assert.equal(clean(`post_${ID}`), "post_[id removed]");
  assert.equal(clean(`meals${ID}.`), "meals[id removed].");
  assert.equal(clean("write to someone+x@example.com now"), "write to [email removed] now");
  assert.equal(clean("in /home/someone/x.md, line 4"), "in [path removed] line 4");
});

test("ordinary text, commits and made-up ids stay", () => {
  for (const text of [
    "c0ffee1",
    "c0ffee12",
    "c0ffee1234c0ffee1234c0ffee1234c0ffee1234",
    "20261225 rows",
    "1048576 bytes",
    "the page was defaced",
    "2026-12-25T07:26:00Z",
    "2026-1225",
    "comment 8056919619",
    "src/app/page.tsx:120-1405",
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-0000-0000-000000000000",
  ]) {
    assert.equal(clean(text), text);
  }
});

test("a finding keeps every word except the id", () => {
  assert.equal(
    clean(`High: \`load(${ID})\` in src/a.ts line 12 never retries, so the meal is lost.`),
    "High: `load([id removed])` in src/a.ts line 12 never retries, so the meal is lost.",
  );
});

test("a real #1980-style finding paragraph is unchanged when it has no private literals", () => {
  const excerpt = readFileSync(new URL("./fixtures/pplx-1980-finding-excerpt.txt", import.meta.url), "utf8");
  assert.equal(redactSensitiveReviewText(excerpt), excerpt);
});