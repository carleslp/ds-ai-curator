// Whole-word keyword matching shared by every keyword gate.
//
// Plain text.includes(term) matched inside unrelated words: "rag" in
// "storage", "llm" in "fulfillment", "api" in "capital", "agent" in "reagent".

// Compounds that carry the same meaning as the listed word. Whole-word matching
// alone would lose them.
const compoundForms: Record<string, string[]> = {
  agent: ["agentic", "subagent"],
  gpt: ["chatgpt"]
};

// Words whose "plural" is a different word ("news", "reacts").
const noPlural = new Set(["new", "react", "ai"]);

const separators = "[\\s\\-/_]+";
const patternCache = new Map<string, RegExp>();
let lastText = "";
let lastNormalized = "";

function normalizeForMatching(text: string): string {
  if (text === lastText) return lastNormalized;
  lastNormalized = text
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc\uff07]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-");
  lastText = text;
  return lastNormalized;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A term with URL or punctuation edges ("/topics/", "release:") is literal.
function isLiteral(term: string): boolean {
  return /[/:.$]/.test(term);
}

function withPlural(term: string): string {
  const words = term.split(/[\s-]+/).filter(Boolean);
  const last = words[words.length - 1];
  const escaped = words.map(escapeRegExp);
  if (/[a-z]$/.test(last) && !last.endsWith("s") && !noPlural.has(last)) {
    escaped[escaped.length - 1] = /[^aeiou]y$/.test(last)
      ? `${escapeRegExp(last.slice(0, -1))}(?:y|ies)`
      : `${escapeRegExp(last)}(?:es|s)?`;
  }
  return escaped.join(separators);
}

function patternFor(term: string): RegExp {
  const cached = patternCache.get(term);
  if (cached) return cached;

  const normalized = normalizeForMatching(term).trim();
  const words = normalized.split(/[\s-]+/);
  const last = words[words.length - 1];
  const variants = [
    normalized,
    ...(compoundForms[last] ?? []).map((form) => [...words.slice(0, -1), form].join(" "))
  ];
  const body = isLiteral(normalized) ? escapeRegExp(normalized) : `(?:${variants.map(withPlural).join("|")})`;
  // "ai" must not match the .ai top-level domain in a URL.
  const before = `${normalized === "ai" ? "(?<![\\p{L}\\p{N}]\\.)" : ""}${/^[a-z0-9]/.test(normalized) ? "(?<![\\p{L}\\p{N}])" : ""}`;
  // A digit may follow a word ("figma2code", "gpt4") but not a number ("101").
  const after = /[a-z]$/.test(normalized) ? "(?!\\p{L})" : /[0-9]$/.test(normalized) ? "(?![\\p{L}\\p{N}])" : "";
  const pattern = new RegExp(`${before}${body}${after}`, "u");
  patternCache.set(term, pattern);
  return pattern;
}

// "design-to-code" and "design to code" are one term, not two.
export function canonicalTerm(term: string): string {
  return normalizeForMatching(term).trim().replace(/[\s-]+/g, " ");
}

export function matchesTerm(text: string, term: string): boolean {
  const pattern = patternFor(term);
  return pattern.test(normalizeForMatching(text));
}

export function hasAnyTerm(text: string, terms: readonly string[]): boolean {
  return terms.some((term) => matchesTerm(text, term));
}

export function hasAllTerms(text: string, terms: readonly string[]): boolean {
  return terms.every((term) => matchesTerm(text, term));
}

export function firstMatchingTerm(text: string, terms: readonly string[]): string | undefined {
  return terms.find((term) => matchesTerm(text, term));
}

export function countMatchingTerms(text: string, terms: readonly string[]): number {
  return new Set(terms.filter((term) => matchesTerm(text, term)).map(canonicalTerm)).size;
}
