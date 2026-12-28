export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

export function stripHtmlTags(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/?(h[1-6]|p|div|section|article|ul|ol|li|br|tr|td|th)\b[^>]*>/gi, ". ")
    .replace(/<[^>]+>/g, " ");
}

export function cleanText(value: unknown): string {
  const decoded = decodeHtmlEntities(String(value ?? ""));
  const withoutTags = stripHtmlTags(decoded);
  return decodeHtmlEntities(withoutTags)
    .replace(/\s*\.\s*\.\s*/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateText(value: unknown, maxLength: number): string {
  const text = cleanText(value);
  if (text.length <= maxLength) {
    return text;
  }

  // Prefer the last complete sentence that fits the budget, so the shipped
  // text never ends mid-sentence and needs no ellipsis. (?=\s|$) keeps
  // decimals ("3.5") and abbreviations from counting as sentence ends.
  const sentenceEnds = [...text.matchAll(/[.!?](?=\s|$)/g)]
    .map((match) => (match.index ?? -1) + 1)
    .filter((end) => end > 0 && end <= maxLength);
  const lastSentenceEnd = sentenceEnds[sentenceEnds.length - 1];
  if (lastSentenceEnd) {
    return text.slice(0, lastSentenceEnd).trim();
  }

  // No full sentence fits — cut at the last complete word instead. Never cut
  // mid-word (the previous `lastSpace > 120` threshold was an absolute
  // position, not relative to maxLength, so it never fired for the many
  // call sites with maxLength <= 120 and silently produced mid-word cuts).
  const truncated = text.slice(0, Math.max(0, maxLength - 1));
  const lastSpace = truncated.lastIndexOf(" ");
  const safeCut = lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated;
  const withoutDanglingPunctuation = safeCut.trimEnd().replace(/[,;:\-–—]+$/, "");
  return `${withoutDanglingPunctuation}…`;
}

const releaseRelevantKeywords = [
  "ai",
  "mcp",
  "storybook ai",
  "design system",
  "design systems",
  "component",
  "components",
  "docs",
  "documentation",
  "accessibility",
  "testing",
  "test",
  "qa"
];

export function summarizeReleaseText(value: unknown, maxLength = 280): string {
  const text = cleanText(value);
  const sentences = text
    .split(/(?<=[.!?])\s+|(?:\s[-*]\s)+/g)
    .map((sentence) => cleanText(sentence))
    .filter(Boolean);
  const relevant = sentences.filter((sentence) => {
    const lower = sentence.toLowerCase();
    return releaseRelevantKeywords.some((keyword) => lower.includes(keyword));
  });
  return truncateText(relevant.slice(0, 3).join(" "), maxLength);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Feed dates arrive as RFC-822 / ISO strings. Readers get "22 Dec 2026" (UTC
// date); blank or unparseable input yields "" so callers omit the date rather
// than print "Invalid Date" or a raw timestamp.
export function formatDisplayDate(value: unknown): string {
  const raw = cleanText(String(value ?? ""));
  if (!raw) return "";
  const time = Date.parse(raw);
  if (Number.isNaN(time)) return "";
  const d = new Date(time);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// Words that keep their capital inside a sentence: "I", acronyms and mixed-case
// names (AI-assisted, LLMs, GitHub), our own "Design System", and product names.
const keepsCapital =
  /^(?:I\b|[A-Z]\w*[A-Z]|Design (?:System|Token)s?\b|(?:Figma|Storybook|React|Azure|Claude|Cursor|Gemini|Google|Microsoft|Adobe|Brad)\b)/;

// Lowercases the first letter of a sentence so it can follow other words.
export function lowercaseFirst(value: string): string {
  return keepsCapital.test(value) ? value : `${value.charAt(0).toLowerCase()}${value.slice(1)}`;
}
