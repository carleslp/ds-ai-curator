import assert from "node:assert/strict";
import { prepareCarriedSections } from "./carriedSections.js";
import { buildEditorialContexts } from "./editorialContexts.js";
import { splitSentences } from "./editorialContracts.js";
import { applyEditorialWritingLayer } from "./editorialWritingLayer.js";
import type { Digest, Resource } from "./emailTemplate.js";

// PR-41: on a live run the model's own Signal, Supporting Signals and
// Watchlist reach the reader. Text that fails a contract is trimmed or left
// out, never replaced with a template.
const card: Resource = {
  title: "Component contracts",
  url: "https://example.com/contracts",
  source: "Example",
  type: "Article",
  summary: "A team rewrote prose guidance as testable rules.",
  why_it_matters_to_our_team: "Variant choice stops living in reviewer heads."
};
const digest: Digest = {
  date: "2026-12-28",
  trend_summary: "",
  theSignal: "Contracts decide whether agents reuse a system. Teams that write them down review less.",
  executiveBrief: "",
  editorsPick: card,
  supportingSignals: ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."],
  thisWeeksSignals: [],
  suggestedExperiment: "Because agents read component docs, start with one button and write down its variant rules.",
  teamDiscussionQuestions: ["Which rule is still tribal knowledge?", "Who owns the contract?"],
  nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
  resources: [card]
};

const clean = prepareCarriedSections(digest);
assert.equal(clean.theSignal, digest.theSignal);
assert.deepEqual(clean.supportingSignals, digest.supportingSignals);
assert.deepEqual(clean.nextWeekWatchlist, digest.nextWeekWatchlist);
assert.ok(Object.values(clean.debug).every(({ status }) => status === "carried"));

// Signal: keep leading whole sentences, never a later one on its own.
const signalOf = (theSignal: string) => prepareCarriedSections({ ...digest, theSignal });
assert.equal(signalOf("One holds. Two holds. Three is over the limit.").theSignal, "One holds. Two holds.");
assert.equal(signalOf("One holds. The evidence agrees.").theSignal, "One holds.");
assert.equal(signalOf("The evidence is in. It changes reviews.").debug.theSignal.status, "omitted");
assert.deepEqual(splitSentences("Tools, e.g. Figma 2.5, help. Done."), ["Tools, e.g. Figma 2.5, help.", "Done."]);

// Lists: drop failing items; omit the Watchlist below its two-item minimum.
const lists = prepareCarriedSections({
  ...digest,
  supportingSignals: ["The top candidate won.", "Token names carry intent.", "Accessibility gaps surface late."],
  nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Token linting."]
});
assert.deepEqual(lists.supportingSignals, ["Token names carry intent.", "Accessibility gaps surface late."]);
assert.deepEqual(lists.debug.supportingSignals.originalCheck.offendingTerms, ["candidate"]);
assert.deepEqual(lists.nextWeekWatchlist, []);
assert.equal(lists.debug.watchlist.status, "omitted");

// Even when another section forces the full template fallback, the carried
// sections stay the model's, and the omission is reported.
const leaking: Resource = { ...card, isDeterministicFallback: true, ignore_risk: "The evidence is ignored." };
const assembled: Digest = {
  ...digest,
  supportingSignals: lists.supportingSignals,
  nextWeekWatchlist: lists.nextWeekWatchlist,
  resources: [leaking]
};
const contexts = buildEditorialContexts({ leadSignal: null, editorsPick: card, resources: [leaking] });
const layered = applyEditorialWritingLayer(assembled, contexts, null, lists);
const debug = layered.editorialWritingLayer;
assert.ok(debug.rewriteReasons.some((reason) => reason.includes("full deterministic fallback")), "Fixture should force the full fallback.");
assert.ok(debug.templatedSections.includes("suggestedExperiment"));
assert.equal(layered.digest.theSignal, digest.theSignal);
assert.deepEqual(layered.digest.supportingSignals, lists.supportingSignals);
assert.deepEqual(layered.digest.nextWeekWatchlist, []);
assert.ok(!debug.templatedSections.some((section) => ["theSignal", "supportingSignals", "watchlist"].includes(section)));
assert.equal(debug.finalContractPass, false);
assert.equal(debug.carriedSections?.watchlist.status, "omitted");
assert.equal(debug.sections.supportingSignals.machineryLeakPass, false, "Debug should judge the model's text, not the trimmed text.");

// Without carried sections (every fallback path) the old behaviour holds.
const uncarried = applyEditorialWritingLayer(assembled, contexts, null);
assert.ok(uncarried.editorialWritingLayer.templatedSections.includes("theSignal"));
assert.ok(uncarried.digest.nextWeekWatchlist.length >= 2);
assert.equal(uncarried.editorialWritingLayer.carriedSections, undefined);

console.log("Carried sections test passed.");
