import { execFileSync } from "node:child_process";

// Removes private values from a Perplexity answer before it is saved or posted.
// No list of real ids lives here, not even as fingerprints. A caption or a food
// note can't be matched by a pattern: a person reads the text before posting.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const HOME_PATH = /\/(?:home|Users)\/[^\s)\]"'`]+/g;
// A whole id, or any two or more neighbouring groups of one, even glued to a word.
const ID_GROUPS =
  /(?<![0-9a-f])(?:[0-9a-f]{8}|[0-9a-f]{4})(?:-[0-9a-f]{4})*-(?:[0-9a-f]{12}|[0-9a-f]{4})(?![0-9a-f])/gi;
const MADE_UP = /^0{8}-0{4}-[0-9]0{3}-[089ab]?0{3,4}-0{6,}[0-9]*$/i;
const HEX_RUN = /(?<![0-9a-f])[0-9a-f]{7,40}(?![0-9a-f])/gi;
const mixed = (value) => /[0-9]/.test(value) && /[a-f]/i.test(value);

export function gitKnowsCommit(value) {
  try {
    execFileSync("git", ["cat-file", "-e", `${value}^{commit}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function redactSensitiveReviewText(text, isCommit = gitKnowsCommit) {
  return String(text ?? "")
    .replace(EMAIL, "[email removed]")
    .replace(HOME_PATH, "[path removed]")
    .replace(ID_GROUPS, (value) =>
      MADE_UP.test(value) || (!mixed(value) && !/^[0-9a-f]{8}-/i.test(value)) ? value : "[id removed]",
    )
    .replace(HEX_RUN, (value) => {
      if (value.length === 40) return value;
      if (!mixed(value) && value.length < 32) return value;
      return isCommit(value) ? value : "[id removed]";
    });
}