// Preheader and plain-text alternative for the weekly email. Both are built
// from the same reader-facing fields the HTML uses, and run through the same
// machinery-term check, so no internal vocabulary can reach the inbox preview
// or the text part. Make.com consumes buildPlainText via the response's
// optional `text` field.
import { machineryTermsIn } from "./editorialContracts.js";
import type { Digest } from "./emailTemplate.js";
import { cleanText, formatDisplayDate, truncateText } from "./textUtils.js";

const PREHEADER_MIN = 90;
const PREHEADER_MAX = 110;

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= PREHEADER_MIN - 1 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,;:—-]+$/, "")}…`;
}

// 90-110 characters of the Signal (topped up from the first supporting signal
// when the Signal is short). If the text would expose selection machinery the
// preheader is omitted; nothing is substituted.
export function buildPreheader(digest: Pick<Digest, "theSignal" | "executiveBrief" | "supportingSignals" | "thisWeeksSignals">): string {
  let text = cleanText(digest.theSignal || digest.executiveBrief);
  if (!text) return "";
  if (text.length < PREHEADER_MIN) {
    const extra = cleanText((digest.supportingSignals ?? digest.thisWeeksSignals ?? [])[0]);
    if (extra) text = `${text} ${extra}`;
  }
  const preheader = cutAtWord(text, PREHEADER_MAX);
  return machineryTermsIn(preheader).length > 0 ? "" : preheader;
}

const roleNames = new Map([
  ["designer", "Designers"],
  ["frontend ds engineer", "Engineers who build the design system"],
  ["ai engineer", "Engineers who build AI tools"],
  ["designops", "Design operations leads"]
]);

// "Best for" names one audience in plain words (PR-168). "Designer / DesignOps"
// is a list of internal role labels: the line is left out, because picking one
// of them would be a guess. So is a label that is not a reader ("Internal QA Agent").
export function audienceLine(value: string | undefined): string {
  const text = cleanText(value ?? "");
  const known = roleNames.get(text.toLowerCase());
  if (known) return known;
  const parts = text.split(/\s*[/|,;+&]\s*|\s+(?:and|or)\s+/i).map((part) => part.toLowerCase());
  const labels = parts.filter((part) => roleNames.has(part)).length;
  if (/[/|;]/.test(text) || labels > 0 || /^internal\b.*\bagent$/i.test(text) || machineryTermsIn(text).length > 0) return "";
  return text;
}

function section(title: string, lines: string[]): string {
  const body = lines.map((line) => line.trim()).filter(Boolean);
  return body.length === 0 ? "" : [title.toUpperCase(), ...body].join("\n");
}

function bullets(items: string[] | undefined, max = 3): string[] {
  return (items ?? []).map((item) => cleanText(item)).filter(Boolean).slice(0, max).map((item) => `- ${item}`);
}

function cardLines(card: NonNullable<Digest["editorsPick"]>, detailed: boolean): string[] {
  const date = formatDisplayDate(card.published_date || card.date);
  const meta = [cleanText(card.type), date].filter(Boolean).join(" · ");
  const lines = [
    cleanText(card.editorialTitle || card.title),
    meta,
    cleanText(card.cleanSummary ?? card.summary),
    card.why_it_matters_to_our_team ? `Why it matters: ${cleanText(card.why_it_matters_to_our_team)}` : ""
  ];
  if (detailed) {
    const rows: Array<[string, string | undefined]> = [
      ["Why it counts", card.why_selected],
      ["What changes for us", card.expected_impact_on_workflow],
      ["Best for", audienceLine(card.who_should_read)],
      ["Reading time", card.estimated_reading_time]
    ];
    for (const [label, value] of rows) if (value) lines.push(`${label}: ${cleanText(value)}`);
  } else if (card.ignore_risk) {
    lines.push(`If we ignore this: ${cleanText(card.ignore_risk)}`);
  }
  lines.push(`${cleanText(card.source)} — ${card.url}`);
  return lines;
}

export function buildPlainText(digest: Digest): string {
  const rec = digest.learningRecommendation;
  const parts = [
    `DS × AI Curator\n${formatDisplayDate(digest.date) || cleanText(digest.date)}`,
    section("The Week", [cleanText(digest.trend_summary)]),
    section("The Signal", [cleanText(digest.theSignal || digest.executiveBrief)]),
    digest.editorsPick ? section("Editor's Pick", cardLines(digest.editorsPick, true)) : "",
    rec
      ? section("If you read one thing this week", [
          cleanText(rec.title),
          `${cleanText(rec.source)} · ${rec.estimatedMinutes} min`,
          rec.whyRecommended ? `Why this is worth your time: ${truncateText(rec.whyRecommended, 220)}` : "",
          rec.readerGain ? `Reader takeaway: ${truncateText(rec.readerGain, 190)}` : "",
          rec.url
        ])
      : "",
    section("Supporting Signals", bullets(digest.supportingSignals ?? digest.thisWeeksSignals)),
    section(
      "Also worth reading",
      [digest.resources.slice(0, 5).map((resource) => cardLines(resource, false).filter(Boolean).join("\n")).join("\n\n")]
    ),
    section("Suggested Experiment", [cleanText(digest.suggestedExperiment)]),
    section("Questions for our Team", bullets(digest.teamDiscussionQuestions)),
    section("Next Week Watchlist", bullets(digest.nextWeekWatchlist))
  ].filter(Boolean);
  return `${parts.join("\n\n")}\n`;
}
