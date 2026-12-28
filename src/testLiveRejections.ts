import assert from "node:assert/strict";
import { selectEditorialCandidates } from "./editorialSelection.js";
import { qualifyEditorialCandidates } from "./editorialQualification.js";
import { selectEditorialThesis } from "./editorialThesis.js";
import { loadLiveRejections, toLiveCandidate, type LiveItem } from "./liveRejections.js";
import { applyJudgeVerdicts, articleEvidenceUrls, validateVerdict, type JudgeVerdict } from "./relevanceJudge.js";

const items = loadLiveRejections();
const pool = items.map(toLiveCandidate);
assert.equal(items.length, 25);
assert.equal(new Set(items.map(({ url }) => url)).size, 25);
assert.equal(items.filter(({ expected }) => expected === "keep").length, 7);

// --- Without the judge, the fixture reproduces the live run ---
assert.equal(qualifyEditorialCandidates(pool).qualifiedCandidates.length, 25, "all 25 reached selection in the live run");
const baseline = selectEditorialCandidates(pool);
assert.equal(baseline.qualifiedCandidates.length, 0);
const rejectionText = {
  mission: "does not satisfy the DS × AI Curator mission",
  value: "does not change how a mature Design System team works",
  monday: "Monday Morning Test produced no concrete team change"
};
for (const { id, url, recorded } of items) {
  const decision = baseline.decisions.find((entry) => entry.url === url)!;
  const scores = decision.selectionReason.match(/workflow-impact score (\d+), audience score (\d+)/)!;
  assert.ok(decision.rejectionReason.includes(rejectionText[recorded.rejection]), `${id}: rejection`);
  assert.equal(decision.editorialMissionMatch, recorded.missionMatch, `${id}: mission`);
  assert.equal(decision.editorialValueMatch, recorded.valueMatch, `${id}: value`);
  assert.equal(decision.topicGroup, recorded.topicGroup, `${id}: topic group`);
  assert.equal(decision.sourceCategory, recorded.sourceCategory, `${id}: source category`);
  assert.equal(decision.editorialScore.totalScore, recorded.editorialScore, `${id}: editorial score`);
  assert.equal(Number(scores[1]), recorded.workflowImpact, `${id}: workflow impact`);
  // The rebuilt teasers are off by up to 5 points here on five items.
  assert.ok(Math.abs(Number(scores[2]) - recorded.audienceScore) <= 5, `${id}: audience score`);
}

// --- With the judge enforced ---

// Recorded verdicts go through today's validator again, against a page holding
// the quotes that were found in the live run. Storybook 11.1.0 failed on
// formatting only, so its page text is given as page extraction writes it.
const storybookPage =
  "Storybook 11.1 contains dozens of fixes and improvements including:. \u{1f7e6} TypeScript 7.1 support for React and Svelte docgen, set up by init and upgrade. ";
function recordedVerdict(item: LiveItem): JudgeVerdict {
  const live = item.recordedVerdict!;
  const page = [live.dsQuoteVerified ? live.dsQuote : "", live.aiQuoteVerified ? live.aiQuote : "", item.id === "live-04" ? storybookPage : ""];
  const { dsQuoteVerified, aiQuoteVerified, ...raw } = live;
  return validateVerdict(
    { id: 0, ...raw },
    { ...item, published_date: "", body: page.join("\n"), bodyIsArticle: !/no body/.test(live.reason) }
  );
}
// The other 14 verdicts were not captured. These are ASSUMPTIONS, with a
// placeholder sentence as the quote: they test the gates, not the judge.
function assumedVerdict(item: LiveItem, verdict: "keep" | "reject"): JudgeVerdict {
  const quote = "Placeholder sentence about a design system, not a real quote.";
  return validateVerdict(
    { id: 0, verdict, dsSubstance: 4, aiOrPracticeSubstance: 4, specificity: 4, audienceFit: 4, dsQuote: quote, aiQuote: "", reason: "assumed" },
    { ...item, published_date: "", body: quote, bodyIsArticle: true }
  );
}

const recorded = new Map(items.filter((item) => item.recordedVerdict).map((item) => [item.id, recordedVerdict(item)]));
assert.equal(recorded.size, 11);
assert.equal(recorded.get("live-01")!.verdict, "keep");
assert.equal(recorded.get("live-02")!.verdict, "borderline", "the tooltip quote names nothing about design systems");
assert.equal(recorded.get("live-04")!.dsQuoteVerified, true, "the Storybook 11.1.0 quote now verifies");
assert.equal(recorded.get("live-08")!.verdict, "borderline", "neither does the recorded quote of 'Reaching is not knowing'");
assert.equal(recorded.get("live-11")!.verdict, "keep", "the judge does keep a Style Dictionary patch note");

function enforced(unrecorded: (item: LiveItem) => "keep" | "reject") {
  const verdicts = items.map((item) => recorded.get(item.id) ?? assumedVerdict(item, unrecorded(item)));
  const judgedPool = applyJudgeVerdicts(pool, verdicts);
  const evidence = articleEvidenceUrls(verdicts);
  const ids = (list: { url: string }[]) => list.map(({ url }) => items.find((item) => item.url === url)!.id).sort();
  return {
    accepted: ids(selectEditorialCandidates(judgedPool, evidence).qualifiedCandidates),
    thesis: ids(selectEditorialThesis(judgedPool, evidence).selectionResult.selectedCandidates)
  };
}
const report = (label: string, accepted: string[]) => {
  const keeps = items.filter(({ expected }) => expected === "keep").map(({ id }) => id);
  const hits = accepted.filter((id) => keeps.includes(id)).length;
  console.log(`${label}: accepted ${accepted.length}, precision ${accepted.length ? `${hits}/${accepted.length}` : "n/a"}, recall ${hits}/${keeps.length}`);
};

// PR-136: the fixture had this article under Sparkbox Foundry, on a made-up URL.
const live22 = items.find(({ id }) => id === "live-22")!;
assert.deepEqual(
  [live22.title, live22.source, live22.url, live22.urlKnown],
  ["Putting AI & Design Systems to work", "Brad Frost", "https://bradfrost.com/blog/post/making-better-products-with-design-systems/", true]
);

// If the judge agrees with our labels on the unrecorded items, five of the
// seven expected keeps pass and no expected reject does.
const agreeing = enforced(({ expected }) => expected);
assert.deepEqual(agreeing.accepted, ["live-01", "live-15", "live-22", "live-24", "live-25"]);
// The thesis may only be built on items that are about AI: not live-01.
assert.ok(agreeing.thesis.length > 0 && agreeing.thesis.every((id) => agreeing.accepted.includes(id) && id !== "live-01"));

// If the judge wrongly kept every unrecorded item, the untouched checks still
// stop the papers, patch notes and mobile articles. Four thin non-AI items get
// through selection, and none of them can carry the thesis.
const careless = enforced(() => "keep");
const leaked = careless.accepted.filter((id) => !agreeing.accepted.includes(id));
assert.deepEqual(leaked, ["live-16", "live-17", "live-21", "live-23"]);
assert.ok(!careless.thesis.some((id) => leaked.includes(id)));

report("judge off or shadow", []);
report("enforce, judge agrees with our labels", agreeing.accepted);
report("enforce, judge keeps every unrecorded item", careless.accepted);
console.log("Live rejections test passed.");
