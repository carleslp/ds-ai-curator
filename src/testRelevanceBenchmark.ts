import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { scoreCandidate } from "./collectCandidates.js";
import {
  formatHighRankedRejects,
  formatMetricsTable,
  formatReport,
  loadFixture,
  runBenchmark,
  validateFixture,
  type ScoreFn
} from "./relevanceBenchmark.js";

// This test asserts that the fixture is well-formed and the benchmark runs and
// measures correctly. It deliberately asserts NOTHING about how good the
// production scorer is: no quality thresholds yet.

const fixture = loadFixture();
const items = fixture.items;

// --- fixture is well-formed
assert.deepEqual(validateFixture(fixture), [], "fixture must have no validation problems");
assert.equal(items.length, 120, "fixture has 120 items");

const count = (predicate: (item: (typeof items)[number]) => boolean) => items.filter(predicate).length;
const keeps = count((item) => item.label === "keep");
const rejects = count((item) => item.label === "reject");
const borderline = count((item) => item.label === "borderline");
assert.equal(keeps + rejects + borderline, items.length, "every item has a valid label");
assert.equal(borderline, 6, "six borderline items");
const keepShare = keeps / (keeps + rejects);
assert.ok(keepShare >= 0.35 && keepShare <= 0.45, `keep share of labelled items is about 40% (got ${keepShare})`);
assert.ok(count((item) => item.label === "reject" && Boolean(item.tags?.includes("adversarial"))) >= 25, "at least 25 adversarial rejects");
assert.ok(count((item) => item.label === "keep" && Boolean(item.tags?.includes("tricky"))) >= 15, "at least 15 tricky keeps");
assert.equal(new Set(items.map((item) => item.id)).size, items.length, "ids are unique");
assert.equal(new Set(items.map((item) => item.url)).size, items.length, "urls are unique");

// validateFixture actually catches problems
const broken = { ...fixture, items: [...items, { ...items[0] }, { ...items[1], id: "x1", label: "maybe" as never }] };
const brokenProblems = validateFixture(broken).join("\n");
assert.match(brokenProblems, /duplicate id/);
assert.match(brokenProblems, /invalid label/);

// --- the report runs against the production scorer
const report = runBenchmark(scoreCandidate);
assert.equal(report.counts.total, 120);
assert.equal(report.ranking.length, keeps + rejects, "borderline items are excluded from the ranking");
assert.ok(!report.ranking.some((entry) => entry.label === "borderline"), "no borderline item in the ranking");
for (const value of [...Object.values(report.metrics), ...Object.values(report.compositeMetrics)]) {
  assert.ok(Number.isFinite(value) && value >= 0 && value <= 1, "metrics are fractions");
}
assert.ok(report.rejectsInTop20.length <= 20);
assert.ok(report.rejectsInTop20.every((entry) => entry.rank <= 20), "high-ranked rejects are inside the top 20");
assert.equal(report.diagnosticDrift, 0, "diagnostic term lists match the production scorer (update relevanceBenchmark.ts if the scorer's lists changed)");

// --- metrics are computed correctly, checked with oracle scorers
const keepUrls = new Set(items.filter((item) => item.label === "keep").map((item) => item.url));
const oracle: ScoreFn = (candidate) => ({ worthYourTimeScore: keepUrls.has(candidate.url) ? 5 : 1 });
const inverse: ScoreFn = (candidate) => ({ worthYourTimeScore: keepUrls.has(candidate.url) ? 1 : 5 });
const best = runBenchmark(oracle);
assert.equal(best.metrics.precisionAt10, 1);
assert.equal(best.metrics.precisionAt20, 1);
assert.equal(best.metrics.noiseRateTop10, 0);
assert.equal(best.metrics.recallKeepsInTop30, 30 / keeps);
assert.equal(best.rejectsInTop20.length, 0);
const worst = runBenchmark(inverse);
assert.equal(worst.metrics.precisionAt10, 0);
assert.equal(worst.metrics.noiseRateTop10, 1);
assert.equal(worst.metrics.recallKeepsInTop30, 0);
assert.equal(worst.rejectsInTop20.length, 20);

// --- the production run is repeatable
const again = runBenchmark(scoreCandidate);
assert.deepEqual(again.metrics, report.metrics, "benchmark is deterministic");
assert.deepEqual(again.ranking, report.ranking, "ranking is deterministic");

// --- print the report
console.log(formatReport(report));

// `npm run test:bench -- --write-baseline` rewrites BASELINE.md from the
// current numbers, so later PRs can show before/after.
if (process.argv.includes("--write-baseline")) {
  const c = report.counts;
  const lines = [
    "# Relevance benchmark baseline",
    "",
    "Current production scoring (`scoreCandidate` in `src/collectCandidates.ts`) measured over",
    `\`src/fixtures/relevanceLabelled.json\` (${c.total} items: ${c.keep} keep, ${c.reject} reject, ${c.borderline} borderline excluded from every metric;`,
    `${c.adversarialRejects} adversarial rejects, ${c.trickyKeeps} tricky keeps).`,
    "",
    "Regenerate with `npm run test:bench -- --write-baseline`. Metrics are deterministic and offline.",
    "Later PRs should quote this table before/after; there are no quality thresholds asserted yet.",
    "",
    "**Labels are one reviewer's judgement (written by an AI assistant as a proxy for a Principal DS designer) and need the owner's review before being treated as ground truth.**",
    "",
    "## Metrics",
    "",
    "```",
    formatMetricsTable(report),
    "```",
    "",
    "`worth-first` ranks by worthYourTimeScore (integer 1-5) with the production composite as tie-break, as specified for this benchmark.",
    "`composite` ranks by the production composite (worth weighted with relevance, source, recency and audience values).",
    "",
    "## Shape of the ranking",
    "",
    `- Tricky keeps in top 30: ${report.trickyKeepsInTop30.found}/${report.trickyKeepsInTop30.total}`,
    `- Adversarial rejects in top 30: ${report.adversarialRejectsInTop30.found}/${report.adversarialRejectsInTop30.total}`,
    `- Items tied at the top worthYourTimeScore: ${report.topScoreTieSize}`,
    `- Rejects the artifact filter would drop before scoring (scored here regardless): ${report.rejectsCaughtByArtifactFilter}/${c.reject}`,
    `- worthYourTimeScore distribution (score: keep/reject): ${report.scoreDistribution.map((row) => `${row.worthYourTimeScore}: ${row.keep}/${row.reject}`).join(", ")}`,
    "",
    `## Rejects ranked in the top 20 (${report.rejectsInTop20.length})`,
    "",
    "```",
    formatHighRankedRejects(report),
    "```",
    ""
  ];
  writeFileSync("BASELINE.md", lines.join("\n"));
  console.log("\nWrote BASELINE.md");
}

console.log("\nRelevance benchmark test passed.");
