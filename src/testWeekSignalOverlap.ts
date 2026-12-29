import assert from "node:assert/strict";
import { prepareCarriedSections } from "./carriedSections.js";
import { checkWeekRepeat, dropSignalRepeatingWeek, maxWeekSignalSimilarity, minSharedRunWords } from "./weekSignalOverlap.js";
import type { Digest, Resource } from "./emailTemplate.js";

// PR-170: The Week and The Signal said the same thing in the live run of
// 2026-12-29. The Signal, which comes second, gives way.

// Both texts as the log of that run shows them (cut short there).
const liveWeek =
  "Brad Frost describes running twenty plus business websites exclusively powered by an enterprise design system using AI tools, validating a continuous loop where product changes strengthen system foundations. Meanwhile, the Design Systems Collective reports on agent-native UI design workflows turning out to be knowledge problems where unwritten rules decide the result.";
const liveSignal =
  "Brad Frost describes running twenty plus business websites exclusively powered by an enterprise design system using AI tools, while the Design Systems Collective reports that agent-native UI design workflows turn out to be knowledge problems where unwritten rules decide the result.";

// Two sections on the same articles that say different things.
const goodWeek = liveWeek;
const goodSignal =
  "A mature system team can treat its written rules as the product agents consume, so the review that matters moves from pixels to whether a rule is stated at all. Start by listing which decisions still live only in reviewers' heads.";

const goodSignalAlt = "Brad Frost's example suggests mature teams should measure whether product changes flow back into the system, not only whether sites ship from it.";
assert.equal(checkWeekRepeat(goodWeek, goodSignalAlt).repeats, false);
assert.equal(checkWeekRepeat(liveWeek, liveSignal).similarity, 0.7);

const live = checkWeekRepeat(liveWeek, liveSignal);
assert.equal(live.repeats, true);
assert.ok(live.sharedRunWords >= 8, `shared run ${live.sharedRunWords}`);
assert.ok(live.sharedRun.startsWith("brad frost describes running twenty plus"));

const good = checkWeekRepeat(goodWeek, goodSignal);
assert.equal(good.repeats, false, JSON.stringify(good));
assert.equal(good.sharedRun, "");
assert.ok(good.similarity < maxWeekSignalSimilarity / 2, `similarity ${good.similarity}`);

// Seven shared words are not a repeat; eight are. Case and punctuation do not matter.
assert.equal(checkWeekRepeat("One two three four five six seven eight nine.", "ONE, two; three four five six seven! Else entirely.").repeats, false);
assert.equal(checkWeekRepeat("One two three four five six seven eight nine.", "ONE, two; three four five six seven eight! Else.").repeats, true);

// Similarity alone: no run of eight, but the same words in another order.
const shuffledWeek = "Tokens drift between Figma libraries, Storybook docs, release notes, review comments, migration guides.";
const shuffledSignal = "Review comments, migration guides, release notes, Storybook docs, Figma libraries, tokens drift between.";
const shuffled = checkWeekRepeat(shuffledWeek, shuffledSignal);
assert.equal(shuffled.sharedRun, "");
assert.ok(shuffled.similarity > maxWeekSignalSimilarity);
assert.equal(shuffled.repeats, true);

// In the pipeline: the Signal is cut before the first copied sentence, with no
// template in its place, and the debug says why.
const card: Resource = { title: "Component contracts", url: "https://example.com/c", source: "Example", type: "Article", summary: "A team rewrote prose guidance as testable rules.", why_it_matters_to_our_team: "Variant choice stops living in reviewer heads." };
const digest: Digest = {
  date: "2026-12-29", trend_summary: liveWeek, theSignal: liveSignal, executiveBrief: "", editorsPick: card,
  supportingSignals: ["Variant rules moved into metadata."], thisWeeksSignals: [], suggestedExperiment: "Because agents read component docs, start with one button.",
  teamDiscussionQuestions: ["Which rule is still tribal knowledge?", "Who owns the contract?"],
  nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."], resources: [card]
};
const omitted = dropSignalRepeatingWeek(prepareCarriedSections(digest), liveWeek);
assert.equal(omitted.theSignal, "");
assert.equal(omitted.debug.theSignal.status, "omitted");
assert.equal(omitted.debug.theSignal.repeatsTheWeek?.repeats, true);
assert.deepEqual(omitted.debug.theSignal.removed, [liveSignal]);
assert.equal(omitted.debug.theSignal.originalText, liveSignal);

const partly = dropSignalRepeatingWeek(
  prepareCarriedSections({ ...digest, theSignal: "Systems with written rules are easier for agents to use. Brad Frost describes running twenty plus business websites exclusively powered by an enterprise design system." }),
  liveWeek
);
assert.equal(partly.theSignal, "Systems with written rules are easier for agents to use.");
assert.equal(partly.debug.theSignal.status, "repaired");

const kept = dropSignalRepeatingWeek(prepareCarriedSections({ ...digest, theSignal: goodSignal.split(". ")[0] + "." }), goodWeek);
assert.equal(kept.debug.theSignal.status, "carried");
assert.equal(kept.debug.theSignal.repeatsTheWeek?.repeats, false);
assert.equal(minSharedRunWords, 8);

console.log("Week and Signal overlap test passed.");
