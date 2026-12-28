import { z } from "zod";

// Content-based relevance judge. Everything it returns is DEBUG-ONLY: verdicts,
// scores, quotes and reasons are internal vocabulary and must never be rendered
// in reader-facing copy. It can remove or demote candidates, never add them.

export type JudgeItem = {
  url: string;
  title: string;
  source: string;
  published_date: string;
  snippet: string;
  body?: string;
};

export type JudgeVerdictLabel = "keep" | "borderline" | "reject";

export type JudgeVerdict = {
  url: string;
  verdict: JudgeVerdictLabel;
  dsSubstance: number;
  aiOrPracticeSubstance: number;
  specificity: number;
  audienceFit: number;
  dsQuote: string;
  aiQuote: string;
  dsQuoteVerified: boolean;
  aiQuoteVerified: boolean;
  reason: string;
  // Set only when code overrode the model's "keep".
  downgradeReason?: string;
};

export const maxReasonLength = 160;
export const maxSpecificityWithoutBody = 3;
// A one-word "quote" is a substring of almost anything, so it proves nothing.
export const minQuoteLength = 20;

const score = z.number().int().min(0).max(5);

// What the model returns for one item. `id` is the item's position in the
// prompt: echoing a short integer is more reliable than echoing a URL.
export const RawJudgeVerdictSchema = z.object({
  id: z.number().int(),
  verdict: z.enum(["keep", "borderline", "reject"]),
  dsSubstance: score,
  aiOrPracticeSubstance: score,
  specificity: score,
  audienceFit: score,
  dsQuote: z.string(),
  aiQuote: z.string(),
  reason: z.string()
});

export type RawJudgeVerdict = z.infer<typeof RawJudgeVerdictSchema>;

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Page text that addresses the judge is not evidence, even when quoted verbatim.
const instructionLike = /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules|rubric|prompt)\b/i;

export function isVerifiedQuote(quote: string, item: JudgeItem): boolean {
  const needle = collapse(quote).toLowerCase();
  if (needle.length < minQuoteLength || instructionLike.test(needle)) {
    return false;
  }
  // Fields are checked separately so a quote cannot straddle two of them.
  return [item.body ?? "", item.snippet, item.title].some((field) => collapse(field).toLowerCase().includes(needle));
}

export function hasBody(item: JudgeItem): boolean {
  return collapse(item.body ?? "").length > 0;
}

// The model proposes; this decides. A "keep" survives only with a verified
// design-system quote AND either a verified AI quote or the practice-only path
// (mature practice that transfers without mentioning AI). The practice-only
// path never waives the design-system quote: self-reported scores alone must
// not be able to carry a fabricated one.
export function validateVerdict(raw: RawJudgeVerdict, item: JudgeItem): JudgeVerdict {
  const specificity = hasBody(item) ? raw.specificity : Math.min(raw.specificity, maxSpecificityWithoutBody);
  const dsQuoteVerified = isVerifiedQuote(raw.dsQuote, item);
  const aiQuoteVerified = isVerifiedQuote(raw.aiQuote, item);
  const practiceOnly = raw.dsSubstance >= 4 && specificity >= 4;

  let downgradeReason: string | undefined;
  if (raw.verdict === "keep") {
    if (!dsQuoteVerified) {
      downgradeReason = "design-system quote missing or not found in the supplied text";
    } else if (!aiQuoteVerified && !practiceOnly) {
      downgradeReason = "AI quote missing or not found in the supplied text, and practice-only bar not met";
    }
  }

  return {
    url: item.url,
    verdict: downgradeReason ? "borderline" : raw.verdict,
    dsSubstance: raw.dsSubstance,
    aiOrPracticeSubstance: raw.aiOrPracticeSubstance,
    specificity,
    audienceFit: raw.audienceFit,
    dsQuote: raw.dsQuote,
    aiQuote: raw.aiQuote,
    dsQuoteVerified,
    aiQuoteVerified,
    reason: collapse(raw.reason).slice(0, maxReasonLength),
    ...(downgradeReason ? { downgradeReason } : {})
  };
}

const severity: Record<JudgeVerdictLabel, number> = { keep: 0, borderline: 1, reject: 2 };

// Only removes or demotes; never adds, edits or promotes a judged candidate.
//   demote: keep/unjudged first, then borderline, then reject.
//   filter: same order, with rejects removed.
// A candidate without a verdict stays with the keeps, so an empty verdict list
// (judge failed) returns the candidates unchanged. Order is stable in each group.
export function applyJudgeVerdicts<T extends { url: string }>(
  candidates: readonly T[],
  verdicts: readonly JudgeVerdict[],
  mode: "demote" | "filter"
): T[] {
  const severityByUrl = new Map<string, number>();
  for (const { url, verdict } of verdicts) {
    severityByUrl.set(url, Math.max(severityByUrl.get(url) ?? 0, severity[verdict]));
  }
  const severityOf = (candidate: T) => severityByUrl.get(candidate.url) ?? 0;
  return candidates
    .filter((candidate) => mode === "demote" || severityOf(candidate) < severity.reject)
    .sort((a, b) => severityOf(a) - severityOf(b));
}
