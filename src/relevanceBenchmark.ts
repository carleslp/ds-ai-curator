// Offline relevance benchmark (PR-82).
//
// Runs a scoring function over a hand-labelled fixture
// (src/fixtures/relevanceLabelled.json), ranks the items by
// worthYourTimeScore and reports how well the ranking separates items worth a
// mature design-system team's time ("keep") from noise ("reject").
//
// No network, no model calls. "borderline" items are ranked out of the
// picture entirely: they appear in no metric.
//
// This module measures; it asserts nothing about quality. The labels are
// judgement calls (see the fixture's _meta) and need owner review.

import { readFileSync } from "node:fs";
import { scoreCandidate, scrapingArtifactReason, type CandidateResource, type UnscoredCandidateResource } from "./collectCandidates.js";
import { curatedSources } from "./sources.js";
import { matchesTerm } from "./termMatch.js";
import { scoredRawText } from "./scoringText.js";
import { hasDesignSystemAnchor } from "./designSystemAnchors.js";

export type BenchmarkLabel = "keep" | "reject" | "borderline";

export type FixtureItem = {
  id: string;
  title: string;
  source: string;
  url: string;
  published_date: string;
  snippet: string;
  label: BenchmarkLabel;
  reason: string;
  tags?: string[];
};

export type Fixture = {
  _meta: { referenceDate: string; [key: string]: unknown };
  items: FixtureItem[];
};

export type BenchmarkScore = Pick<CandidateResource, "worthYourTimeScore"> & Partial<CandidateResource>;
export type ScoreFn = (candidate: UnscoredCandidateResource) => BenchmarkScore;

export type RankedItem = {
  rank: number;
  item: FixtureItem;
  score: BenchmarkScore;
  // Production-style composite (worth weighted with the other signals), used
  // as the tie-break inside a worthYourTimeScore band and for the secondary
  // "composite" ranking.
  composite: number;
};

export type HighRankedReject = {
  rank: number;
  id: string;
  title: string;
  source: string;
  worthYourTimeScore: number;
  relevanceScore?: number;
  tags: string[];
  matchedDirectTerms: string[];
  matchedActionTerms: string[];
  matchedTechnicalTerms: string[];
  matchedNoveltyTerms: string[];
  evidenceAnchor: string;
  reason: string;
};

export type BenchmarkMetrics = {
  precisionAt10: number;
  precisionAt20: number;
  recallKeepsInTop30: number;
  noiseRateTop10: number;
};

export type BenchmarkReport = {
  counts: { total: number; keep: number; reject: number; borderline: number; adversarialRejects: number; trickyKeeps: number };
  metrics: BenchmarkMetrics;
  // Same metrics when ranking by the production composite instead of
  // worthYourTimeScore first. Informational.
  compositeMetrics: BenchmarkMetrics;
  rejectsInTop20: HighRankedReject[];
  trickyKeepsInTop30: { found: number; total: number };
  adversarialRejectsInTop30: { found: number; total: number };
  // worthYourTimeScore is an integer 1-5, so ties are large. This shows how
  // coarse the primary ranking is.
  scoreDistribution: Array<{ worthYourTimeScore: number; keep: number; reject: number }>;
  topScoreTieSize: number;
  // Rejects that production's scrapingArtifactReason would drop before scoring
  // (informational: they are scored here anyway).
  rejectsCaughtByArtifactFilter: number;
  // Items whose diagnostic term recomputation disagrees with the scoring
  // function's own sub-scores (only checked when the sub-scores are present).
  // Non-zero means the diagnostic term lists below have drifted.
  diagnosticDrift: number;
  ranking: Array<{ rank: number; id: string; label: BenchmarkLabel; worthYourTimeScore: number; title: string }>;
};

// ---------------------------------------------------------------------------
// Fixture loading and validation

function readFixtureFile(): string {
  const candidates = [
    new URL("./fixtures/relevanceLabelled.json", import.meta.url), // tsx from src/
    new URL("../../src/fixtures/relevanceLabelled.json", import.meta.url) // compiled dist/src/
  ];
  let lastError: unknown;
  for (const url of candidates) {
    try {
      return readFileSync(url, "utf8");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export function loadFixture(): Fixture {
  return JSON.parse(readFixtureFile()) as Fixture;
}

export function validateFixture(fixture: Fixture): string[] {
  const problems: string[] = [];
  const knownSources = new Set(curatedSources.map((source) => source.name));
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  for (const item of fixture.items) {
    const where = `item ${item.id ?? "(no id)"}`;
    if (!item.id) problems.push(`${where}: missing id`);
    if (seenIds.has(item.id)) problems.push(`${where}: duplicate id`);
    seenIds.add(item.id);

    if (!["keep", "reject", "borderline"].includes(item.label)) problems.push(`${where}: invalid label "${item.label}"`);
    if (!item.title?.trim()) problems.push(`${where}: empty title`);
    if (!item.source?.trim()) problems.push(`${where}: empty source`);
    else if (!knownSources.has(item.source)) problems.push(`${where}: source "${item.source}" is not in curatedSources`);
    if (!item.url?.trim()) problems.push(`${where}: empty url`);
    if (!item.reason?.trim()) problems.push(`${where}: empty reason`);
    if (typeof item.snippet !== "string") problems.push(`${where}: snippet must be a string`);
    if (item.published_date && Number.isNaN(Date.parse(item.published_date))) problems.push(`${where}: unparseable published_date`);

    if (seenUrls.has(item.url)) problems.push(`${where}: duplicate url`);
    seenUrls.add(item.url);
    const titleKey = `${item.source}|${item.title}`.toLowerCase();
    if (seenTitles.has(titleKey)) problems.push(`${where}: duplicate source+title`);
    seenTitles.add(titleKey);

    const tags = item.tags ?? [];
    if (tags.includes("adversarial") && item.label !== "reject") problems.push(`${where}: adversarial tag on a non-reject`);
    if (tags.includes("tricky") && item.label !== "keep") problems.push(`${where}: tricky tag on a non-keep`);
  }

  if (Number.isNaN(Date.parse(fixture._meta?.referenceDate))) problems.push("_meta.referenceDate is missing or unparseable");
  return problems;
}

// ---------------------------------------------------------------------------
// Conversion to scoring input

function toCandidate(item: FixtureItem, dateShiftMs: number): UnscoredCandidateResource {
  const source = curatedSources.find((candidate) => candidate.name === item.source);
  const published = item.published_date ? Date.parse(item.published_date) : Number.NaN;
  return {
    title: item.title,
    url: item.url,
    source: item.source,
    // Re-based so item ages stay constant however long after the reference
    // date the benchmark runs. Dateless items stay dateless.
    published_date: Number.isNaN(published) ? "" : new Date(published + dateShiftMs).toISOString(),
    snippet: item.snippet,
    cleanSummary: item.snippet,
    rawText: item.snippet,
    sourceTier: source?.tier ?? 3,
    sourceScore: source?.sourceScore ?? 3
  };
}

// ---------------------------------------------------------------------------
// Diagnostic term matching.
//
// scoreCandidate keeps its term lists private and does not report which terms
// matched. These are COPIES, used only to explain why a reject ranks high.
// They do not influence any metric. runBenchmark counts items where the copy
// disagrees with the scoring function's own sub-scores (diagnosticDrift), so a
// change to the production lists is noticed rather than silently explained
// wrongly.

const directDsSignals = [
  "design system", "design systems", "component library", "design tokens", "storybook", "figma", "design-to-code",
  "accessibility", "governance", "design qa", "visual regression", "model context protocol", " mcp "
];
const actionSignals = [
  "release", "changelog", "documentation", "docs", "guide", "workflow", "integration", "testing", "qa", "automation",
  "migration", "api", "tokens", "agent"
];
const technicalSignals = ["api", "github", "storybook", "react", "react native", "code", "component", "tokens", "mcp", "schema", "metadata", "testing", "architecture"];
const noveltySignals = ["new", "introducing", "launch", "release", "beta", "mcp", "agent", "ai", "automation", "generation", "design-to-code"];

function scoringText(candidate: UnscoredCandidateResource): string {
  return ` ${candidate.title} ${candidate.source} ${candidate.snippet} ${scoredRawText(candidate.rawText)} `.toLowerCase();
}

function matched(text: string, terms: string[]): string[] {
  return terms.filter((term) => matchesTerm(text, term)).map((term) => term.trim());
}

function bandFor(matchCount: number): number {
  return Math.max(1, Math.min(5, 2 + Math.min(3, matchCount)));
}

// ---------------------------------------------------------------------------
// Ranking and metrics

function compositeOf(score: BenchmarkScore): number {
  const audience = (score.readerValue ?? 0) + (score.learningValue ?? 0);
  return (
    (score.relevanceScore ?? 0) * 14 + (score.sourceScore ?? 0) * 10 + (score.recencyScore ?? 0) * 6 + audience * 0.35
  );
}

function metricsFor(ranked: RankedItem[], totalKeeps: number): BenchmarkMetrics {
  const keepsIn = (n: number) => ranked.slice(0, n).filter((entry) => entry.item.label === "keep").length;
  const rejectsIn = (n: number) => ranked.slice(0, n).filter((entry) => entry.item.label === "reject").length;
  return {
    precisionAt10: keepsIn(10) / Math.min(10, ranked.length),
    precisionAt20: keepsIn(20) / Math.min(20, ranked.length),
    recallKeepsInTop30: totalKeeps === 0 ? 0 : keepsIn(30) / totalKeeps,
    noiseRateTop10: rejectsIn(10) / Math.min(10, ranked.length)
  };
}

export function runBenchmark(scoreFn: ScoreFn = scoreCandidate, fixture: Fixture = loadFixture()): BenchmarkReport {
  const problems = validateFixture(fixture);
  if (problems.length > 0) {
    throw new Error(`Fixture is not well-formed:\n${problems.join("\n")}`);
  }

  const dateShiftMs = Date.now() - Date.parse(fixture._meta.referenceDate);
  const labelled = fixture.items.filter((item) => item.label !== "borderline");

  let diagnosticDrift = 0;
  const scored = labelled.map((item) => {
    const candidate = toCandidate(item, dateShiftMs);
    const score = scoreFn(candidate);
    const text = scoringText(candidate);
    const checks: Array<[number | undefined, number]> = [
      [score.relevanceScore, hasDesignSystemAnchor(text) ? bandFor(Math.max(1, matched(text, directDsSignals).length)) : 2],
      [score.practicalityScore, bandFor(matched(text, actionSignals).length)],
      [score.technicalDepthScore, bandFor(matched(text, technicalSignals).length)],
      [score.noveltyScore, bandFor(matched(text, noveltySignals).length)]
    ];
    if (checks.some(([actual, expected]) => actual !== undefined && actual !== expected)) {
      diagnosticDrift += 1;
    }
    return { item, score, composite: compositeOf(score), text };
  });

  const byWorthThenComposite = [...scored].sort(
    (a, b) =>
      b.score.worthYourTimeScore - a.score.worthYourTimeScore ||
      b.composite - a.composite ||
      a.item.id.localeCompare(b.item.id)
  );
  const byComposite = [...scored].sort(
    (a, b) =>
      b.score.worthYourTimeScore * 20 + b.composite - (a.score.worthYourTimeScore * 20 + a.composite) ||
      a.item.id.localeCompare(b.item.id)
  );

  const rank = (list: typeof scored): RankedItem[] =>
    list.map((entry, index) => ({ rank: index + 1, item: entry.item, score: entry.score, composite: entry.composite }));
  const ranked = rank(byWorthThenComposite);
  const textById = new Map(scored.map((entry) => [entry.item.id, entry.text]));

  const totalKeeps = labelled.filter((item) => item.label === "keep").length;
  const adversarial = labelled.filter((item) => item.tags?.includes("adversarial"));
  const tricky = labelled.filter((item) => item.tags?.includes("tricky"));
  const top30Ids = new Set(ranked.slice(0, 30).map((entry) => entry.item.id));

  const rejectsInTop20: HighRankedReject[] = ranked
    .slice(0, 20)
    .filter((entry) => entry.item.label === "reject")
    .map((entry) => {
      const text = textById.get(entry.item.id) ?? "";
      return {
        rank: entry.rank,
        id: entry.item.id,
        title: entry.item.title,
        source: entry.item.source,
        worthYourTimeScore: entry.score.worthYourTimeScore,
        relevanceScore: entry.score.relevanceScore,
        tags: entry.item.tags ?? [],
        matchedDirectTerms: matched(text, directDsSignals),
        matchedActionTerms: matched(text, actionSignals),
        matchedTechnicalTerms: matched(text, technicalSignals),
        matchedNoveltyTerms: matched(text, noveltySignals),
        evidenceAnchor: entry.score.directDesignSystemEvidence ?? "",
        reason: entry.item.reason
      };
    });

  const distribution = new Map<number, { keep: number; reject: number }>();
  for (const entry of ranked) {
    const bucket = distribution.get(entry.score.worthYourTimeScore) ?? { keep: 0, reject: 0 };
    if (entry.item.label === "keep") bucket.keep += 1;
    else bucket.reject += 1;
    distribution.set(entry.score.worthYourTimeScore, bucket);
  }
  const topScore = Math.max(...ranked.map((entry) => entry.score.worthYourTimeScore));

  return {
    counts: {
      total: fixture.items.length,
      keep: totalKeeps,
      reject: labelled.length - totalKeeps,
      borderline: fixture.items.length - labelled.length,
      adversarialRejects: adversarial.length,
      trickyKeeps: tricky.length
    },
    metrics: metricsFor(ranked, totalKeeps),
    compositeMetrics: metricsFor(rank(byComposite), totalKeeps),
    rejectsInTop20,
    trickyKeepsInTop30: { found: tricky.filter((item) => top30Ids.has(item.id)).length, total: tricky.length },
    adversarialRejectsInTop30: { found: adversarial.filter((item) => top30Ids.has(item.id)).length, total: adversarial.length },
    scoreDistribution: [...distribution.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([worthYourTimeScore, counts]) => ({ worthYourTimeScore, ...counts })),
    topScoreTieSize: ranked.filter((entry) => entry.score.worthYourTimeScore === topScore).length,
    rejectsCaughtByArtifactFilter: labelled.filter((item) => item.label === "reject" && scrapingArtifactReason(item.title) !== "").length,
    diagnosticDrift,
    ranking: ranked.map((entry) => ({
      rank: entry.rank,
      id: entry.item.id,
      label: entry.item.label,
      worthYourTimeScore: entry.score.worthYourTimeScore,
      title: entry.item.title
    }))
  };
}

// ---------------------------------------------------------------------------
// Formatting

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

export function formatMetricsTable(report: BenchmarkReport): string {
  const rows: Array<[string, string, string]> = [
    ["precision@10", pct(report.metrics.precisionAt10), pct(report.compositeMetrics.precisionAt10)],
    ["precision@20", pct(report.metrics.precisionAt20), pct(report.compositeMetrics.precisionAt20)],
    ["recall of keeps in top 30", pct(report.metrics.recallKeepsInTop30), pct(report.compositeMetrics.recallKeepsInTop30)],
    ["noise rate, top 10", pct(report.metrics.noiseRateTop10), pct(report.compositeMetrics.noiseRateTop10)]
  ];
  const width = Math.max(...rows.map((row) => row[0].length));
  return [
    `${"metric".padEnd(width)}  worth-first  composite`,
    ...rows.map(([name, worth, composite]) => `${name.padEnd(width)}  ${worth.padStart(11)}  ${composite.padStart(9)}`)
  ].join("\n");
}

export function formatHighRankedRejects(report: BenchmarkReport): string {
  if (report.rejectsInTop20.length === 0) return "(none)";
  return report.rejectsInTop20
    .map((entry) => {
      const terms = [
        entry.matchedDirectTerms.length ? `DS: ${entry.matchedDirectTerms.join(", ")}` : "",
        entry.matchedActionTerms.length ? `action: ${entry.matchedActionTerms.join(", ")}` : "",
        entry.matchedNoveltyTerms.length ? `novelty: ${entry.matchedNoveltyTerms.join(", ")}` : ""
      ]
        .filter(Boolean)
        .join(" | ");
      return [
        `#${entry.rank} [${entry.id}] ${entry.title} (${entry.source}) worth=${entry.worthYourTimeScore} relevance=${entry.relevanceScore ?? "?"}${entry.tags.length ? ` tags=${entry.tags.join(",")}` : ""}`,
        `     why it is a reject: ${entry.reason}`,
        `     matched terms: ${terms || "(none)"}`
      ].join("\n");
    })
    .join("\n");
}

export function formatReport(report: BenchmarkReport): string {
  const c = report.counts;
  return [
    `Relevance benchmark: ${c.total} items (${c.keep} keep, ${c.reject} reject, ${c.borderline} borderline excluded; ${c.adversarialRejects} adversarial rejects, ${c.trickyKeeps} tricky keeps)`,
    "",
    formatMetricsTable(report),
    "",
    `Tricky keeps in top 30: ${report.trickyKeepsInTop30.found}/${report.trickyKeepsInTop30.total}`,
    `Adversarial rejects in top 30: ${report.adversarialRejectsInTop30.found}/${report.adversarialRejectsInTop30.total}`,
    `Items tied at the top worthYourTimeScore: ${report.topScoreTieSize}`,
    `Rejects the artifact filter would drop before scoring: ${report.rejectsCaughtByArtifactFilter}/${c.reject}`,
    `Score distribution (worthYourTimeScore: keep/reject): ${report.scoreDistribution.map((row) => `${row.worthYourTimeScore}: ${row.keep}/${row.reject}`).join("  ")}`,
    report.diagnosticDrift > 0 ? `WARNING: diagnostic term lists disagree with the scorer on ${report.diagnosticDrift} items; matched terms below may be wrong.` : "",
    "",
    `Rejects in the top 20 (${report.rejectsInTop20.length}):`,
    formatHighRankedRejects(report)
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}
