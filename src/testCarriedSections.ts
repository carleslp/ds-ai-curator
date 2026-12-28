import assert from "node:assert/strict";
import { dropUntraceableSignals, omitSignalsWithoutSupport, prepareCarriedSections, prepareTheWeek } from "./carriedSections.js";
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

// PR-111: a supporting signal that cites an article the issue does not show is
// removed. First case: the 2026-12-28 run.
const shownItems = [{ title: "Figma MCP server can now generate design layers from VS Code", source: "GitHub Blog" }];
const hiddenItems = [
  { title: "How to prevent drift in your Design System", source: "Sidebar" },
  { title: "Tokens", source: "Cursor" }
];
const trace = (supportingSignals: string[], shown = shownItems) =>
  dropUntraceableSignals(prepareCarriedSections({ ...digest, supportingSignals }), shown, hiddenItems);
const fromGitHub = "The GitHub Blog post titled Figma MCP server can now generate design layers from VS Code moves layers out of code.";
const fromSidebar = "The Sidebar article warns that generated code frequently severs the link to tokens.";
const live = trace([fromGitHub, fromSidebar, "Token names carry intent."]);
assert.deepEqual(live.supportingSignals, [fromGitHub, "Token names carry intent."]);
assert.equal(live.debug.supportingSignals.status, "repaired");
assert.deepEqual(live.debug.supportingSignals.removed, [fromSidebar]);
assert.deepEqual(live.debug.supportingSignals.untraceable, [{ text: fromSidebar, cites: "Sidebar" }]);

for (const [text, cites] of [
  ["Teams that read How to Prevent Drift in Your Design System review less.", hiddenItems[0].title],
  ["According to Brad Frost, agents need contracts.", "Brad Frost"],
  ["Cursor's changelog adds token lookups.", "Cursor"],
  ["A post from Smashing Newsletter asks for contracts.", "Smashing Newsletter"],
  ["The article “Drift is a people problem” blames handoff.", "Drift is a people problem"]
]) {
  assert.deepEqual(trace([text]).debug.supportingSignals.untraceable, [{ text, cites }], text);
}
for (const text of [
  "Agents in Cursor read tokens before they write code.",
  "The sidebar article layout reuses one component.",
  "Tokens carry intent.",
  "GitHub Blog reports layers generated from code.",
  "The post “Figma MCP server can now generate design layers” moves layers out of code.",
  "Variant rules moved into metadata."
]) {
  const result = trace([text]);
  assert.deepEqual(result.supportingSignals, [text], text);
  assert.equal(result.debug.supportingSignals.status, "carried");
}
// Shown as Recommended Reading or as a card: the same sentence stays.
assert.deepEqual(trace([fromSidebar], [...shownItems, hiddenItems[0]]).supportingSignals, [fromSidebar]);
// Nothing left: omitted, not templated.
const nothing = trace([fromSidebar]);
assert.deepEqual(nothing.supportingSignals, []);
assert.equal(nothing.debug.supportingSignals.status, "omitted");
const withoutSignals = applyEditorialWritingLayer({ ...digest, supportingSignals: [] }, contexts, null, nothing);
assert.deepEqual(withoutSignals.digest.supportingSignals, []);
assert.ok(!withoutSignals.editorialWritingLayer.templatedSections.includes("supportingSignals"));

// PR-132: supporting signals need two articles on show.
assert.equal(omitSignalsWithoutSupport(clean, 2), clean);
const alone = omitSignalsWithoutSupport(clean, 1);
assert.deepEqual([alone.supportingSignals, alone.theSignal], [[], clean.theSignal]);
assert.deepEqual(alone.debug.supportingSignals.removed, digest.supportingSignals);

// PR-157: a sentence that changes language is removed, never translated or
// replaced. The Signal is the live one of 2026-12-28.
const veinte =
  "Brad Frost reports that veinte websites operate entirely on his custom design system via automated code conversion skills that keep generative output tied to core system tokens.";
const mixed = prepareCarriedSections({
  ...digest,
  theSignal: veinte,
  supportingSignals: ["Token names carry intent.", "Agents read los tokens first.", "Accessibility gaps surface late."],
  nextWeekWatchlist: [...digest.nextWeekWatchlist, "Watch whether veinte tools follow."]
});
assert.equal(mixed.theSignal, "");
assert.equal(mixed.debug.theSignal.status, "omitted");
assert.deepEqual(mixed.debug.theSignal.originalCheck.foreignWords, ["veinte"]);
assert.deepEqual(mixed.debug.theSignal.removed, [veinte]);
assert.deepEqual(mixed.supportingSignals, ["Token names carry intent.", "Accessibility gaps surface late."]);
assert.deepEqual(mixed.nextWeekWatchlist, digest.nextWeekWatchlist);
assert.equal(signalOf(`One holds. ${veinte}`).theSignal, "One holds.");
const weekOf = (trend_summary: string) => prepareTheWeek({ ...digest, trend_summary });
assert.deepEqual(weekOf(`One holds.  Two holds. ${veinte} Four leans on three.`), {
  text: "One holds. Two holds.",
  debug: { status: "repaired", originalText: `One holds.  Two holds. ${veinte} Four leans on three.`, removed: [veinte, "Four leans on three."], foreignWords: ["veinte"] }
});
assert.deepEqual([weekOf(veinte).text, weekOf(veinte).debug.status], ["", "omitted"]);
assert.equal(weekOf("Kept  as written.").text, "Kept  as written.");


// PR-162: a watchlist item that guesses what a publisher will publish is removed.
// All but the last two are from the live runs of 2026-12-28.
const good = ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."];
const watching = (...items: string[]) => prepareCarriedSections({ ...digest, nextWeekWatchlist: items });
for (const [text, publisher] of [
  ["Check when Sidebar publishes deeper integration tutorials on token drift.", "Sidebar"],
  ["Track whether Design Systems Collective publishes follow-up patterns on how agents parse component metadata.", "Design Systems Collective"],
  ["Check when Sidebar features new integration guides for maintaining token connections in generated code.", "Sidebar"],
  ["Track whether Brad Frost ships updates to his custom development skills.", "Brad Frost"],
  ["When Brad Frost ships updates to his custom product inspection skills, look for new checks targeting token compliance.", "Brad Frost"],
  ["Watch for the Smashing Newsletter to cover contracts next.", "Smashing Newsletter"],
  ["Watch whether the Sidebar newsletter will soon share more on drift.", "Sidebar"]
]) {
  const result = watching(text, ...good);
  assert.deepEqual(result.nextWeekWatchlist, good, text);
  assert.equal(result.debug.watchlist.status, "repaired");
  assert.deepEqual(result.debug.watchlist.removed, [text]);
  assert.deepEqual(result.debug.watchlist.publisherGuesses, [{ text, publisher }]);
  assert.ok(result.debug.watchlist.originalCheck.ownershipChecks.some(({ label, pass }) => /publisher/.test(label) && !pass));
}
for (const text of [
  "Look if the Figma MCP server releases new component linking tools.",
  "When the Figma MCP server ships its next update, look for component links in the code it returns.",
  "Track whether Cursor adds token lookups.",
  "Check whether the Sidebar ships a collapsed state in the next Carbon release.",
  "Watch whether Brad Frost releases version 2.0 of the Eddie design system.",
  "Check when Into Design Systems announces the 2027 conference dates.",
  "Watch whether the checks Brad Frost describes reach Storybook."
]) {
  const result = watching(text, good[0]);
  assert.deepEqual(result.nextWeekWatchlist, [text, good[0]], text);
  assert.equal(result.debug.watchlist.publisherGuesses, undefined);
}
// One item left is below the minimum: omitted, not filled up from a template.
const oneLeft = watching("Check when Sidebar publishes deeper integration tutorials on token drift.", good[0]);
assert.deepEqual(oneLeft.nextWeekWatchlist, []);
assert.equal(oneLeft.debug.watchlist.status, "omitted");
const withoutWatchlist = applyEditorialWritingLayer({ ...digest, nextWeekWatchlist: [] }, contexts, null, oneLeft);
assert.deepEqual(withoutWatchlist.digest.nextWeekWatchlist, []);
assert.ok(!withoutWatchlist.editorialWritingLayer.templatedSections.includes("watchlist"));

console.log("Carried sections test passed.");
