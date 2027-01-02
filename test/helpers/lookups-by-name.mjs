// lookups-by-name.mjs — every query in src/ that looks a mark up by its name in a table that remembers the marks that have left (POS-1927).
//
// `marks` keeps a row for every mark there ever was, `claims` every claim, `mark_carried` and `amend_carried` every settlement that carried one,
// and `acts` every act on one. Read from the source: each string or template, its comments left out. The one shape not counted is the whole query
// standing-mark.mjs asks: it finds a mark that stands, or nothing.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../../src", import.meta.url));
const PAST = /\b(?:FROM|JOIN)\s+(?:marks|claims|mark_carried|amend_carried)\b/i;
const ACTS_ON_A_MARK = /\b(?:FROM|JOIN)\s+acts\b[^]*\bclass = '(?:mark|holding)'/i;
const BY_NAME = /\b(?:slug|object|mark)\s*(?:=|IN\b|LIKE\b|~)\s*(?:ANY\s*\()?\s*(?:\$\d|\$\{|[a-z]+\.(?:slug|mark|spark)\b)/i;
const STANDING_ONLY = /^SELECT (?:[\w*,: ]|\$\{\w+\})+ FROM marks WHERE slug = \$1 AND status = 'standing'(?: LIMIT 1)?$/;

/** The strings and templates of one source, as written. A template is one string, whatever it nests. */
function literals(s) {
  const out = [];
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "/" && s[i + 1] === "/") { const j = s.indexOf("\n", i); i = j < 0 ? s.length : j; continue; }
    if (c === "/" && s[i + 1] === "*") { const j = s.indexOf("*/", i + 2); i = j < 0 ? s.length : j + 2; continue; }
    if (c === '"' || c === "'") { let j = i + 1; while (j < s.length && s[j] !== c && s[j] !== "\n") j += s[j] === "\\" ? 2 : 1; out.push(s.slice(i + 1, j)); i = j + 1; continue; }
    if (c === "`") {
      let j = i + 1, deep = 0;
      for (; j < s.length && !(s[j] === "`" && !deep); j += 1) { if (s[j] === "\\") j += 1; else if (s[j] === "$" && s[j + 1] === "{") deep += 1; else if (s[j] === "}" && deep) deep -= 1; }
      out.push(s.slice(i + 1, j)); i = j + 1; continue;
    }
    i += 1;
  }
  return out;
}

/** One source's lookups, each on one line. */
export const lookupsIn = (source) => literals(source).map((q) => q.replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").trim())
  .filter((q) => (PAST.test(q) || ACTS_ON_A_MARK.test(q)) && BY_NAME.test(q) && !STANDING_ONLY.test(q));

/** `Map(file → its lookups)`, for every file of src/ that has any. */
export function lookups(dir = SRC) {
  const files = readdirSync(dir, { recursive: true }).map(String).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".mjs") && !/^(?:town|world)-pins\//.test(f)).sort();
  return new Map(files.map((f) => [f, lookupsIn(readFileSync(join(dir, f), "utf8"))]).filter(([, l]) => l.length));
}
