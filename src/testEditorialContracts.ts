import assert from "node:assert/strict";
import { styleWarningsFor, unsupportedIntensifiers, validateSectionContracts } from "./editorialContracts.js";
import { buildEditorialBrief } from "./editorialBrief.js";
import { buildEditorialContexts } from "./editorialContexts.js";
import type { CandidateSignal } from "./editorialThesis.js";
import { emptyNarrativeExtraction } from "./narrativeExtraction.js";
import { applyEditorialWritingLayer } from "./editorialWritingLayer.js";
import type { Digest, Resource } from "./emailTemplate.js";

// PR-17: whyItMatters() used to embed resource.directDesignSystemEvidence
// directly into reader copy -- collectCandidates.ts's evidenceSentence()
// shape ("${label}: ${terms} evidence in title/snippet. ${sourceText}").
// publicationSafeText() launders the standalone word "evidence" to "signal"
// before this check ever runs, so the check must catch the surrounding
// machinery ("anchor:", "in title/snippet") on its own.

function resource(overrides: Partial<Resource>): Resource {
  return {
    title: "Untitled",
    url: "https://example.com/untitled",
    source: "Example",
    type: "article",
    summary: "A clean, reader-facing summary of the article.",
    cleanSummary: "A clean, reader-facing summary of the article.",
    why_it_matters_to_our_team: "This changes how the team documents component states before AI-assisted review.",
    why_selected: "It connects a concrete workflow implication to the week's thesis.",
    expected_impact_on_workflow: "Review one component's documentation for machine-readable gaps.",
    ignore_risk: "We may keep relying on undocumented tribal knowledge.",
    ...overrides
  };
}

function digestWith(resources: Resource[]): Digest {
  return {
    date: "2026-07-16",
    trend_summary: "",
    theSignal: "AI-assisted work only earns trust when system context is explicit enough to verify against.",
    executiveBrief: "AI-assisted work only earns trust when system context is explicit enough to verify against.",
    editorsPick: null,
    supportingSignals: ["One observation that supports the thesis."],
    thisWeeksSignals: ["One observation that supports the thesis."],
    suggestedExperiment: "Pick one component and document the assumptions an agent should not have to infer.",
    teamDiscussionQuestions: ["Which workflow still depends on interpretation rather than an explicit rule?"],
    nextWeekWatchlist: ["Watch for tools that expose component metadata directly to AI agents."],
    resources
  };
}

// The leak: real shape produced by collectCandidates.ts's evidenceSentence().
const leakedResource = resource({
  title: "Storybook ships component metadata for AI agents",
  url: "https://example.com/storybook-metadata",
  why_it_matters_to_our_team:
    "Use this to find where Figma and Storybook need clearer machine-readable guidance; the useful clue is " +
    "Direct Design System anchor: design system signal in title/snippet."
});

const leakedResult = validateSectionContracts(digestWith([leakedResource]), null);
assert.equal(
  leakedResult.sectionContracts.supportingResources.machineryLeakPass,
  false,
  "machineryLeakPass should fail when reader copy contains evidenceSentence() machinery text."
);
assert.ok(
  leakedResult.sectionContracts.supportingResources.offendingTerms.some((term) => term.includes("anchor") || term.includes("title/snippet")),
  "offendingTerms should name the anchor/title-snippet machinery, not just the already-laundered word 'evidence'."
);

// Regression: clean, reader-facing copy with no machinery vocabulary must
// still pass. The check should catch the leak, not become a false-positive
// trap for ordinary prose.
const cleanResult = validateSectionContracts(digestWith([resource({})]), null);
assert.equal(
  cleanResult.sectionContracts.supportingResources.machineryLeakPass,
  true,
  "Clean resource copy with no machinery vocabulary should still pass machineryLeakPass."
);

// PR-39: a tension-honesty mismatch is a recorded warning, not a violation.
// As a violation it could not be repaired per section, so one "but" in
// Supporting Signals replaced all seven sections with templates.
const inventedTension = "appears to invent tension";
const missingTension = "should surface a real counter-current";
const contractCleanDigest: Digest = {
  ...digestWith([resource({})]),
  editorsPick: resource({ title: "Component contracts", url: "https://example.com/contracts" }),
  supportingSignals: ["Token names carry intent, but raw values still leak through."],
  suggestedExperiment: "Because agents read component docs, start with one button and write down its variant rules.",
  teamDiscussionQuestions: ["Which rule is still tribal knowledge?", "Who owns the contract?"],
  nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting reaches generated branches."]
};

const inventedResult = validateSectionContracts(contractCleanDigest, null);
assert.equal(inventedResult.tensionHonesty.conformant, false);
assert.deepEqual(inventedResult.sectionContractViolations, [], "Invented tension must not be a violation.");
assert.ok(inventedResult.sectionContractWarnings.some((warning) => warning.includes(inventedTension)), "Invented tension must still be recorded.");

const contradictedSignal = { evidence: [{ stance: "contradicts" }] } as unknown as CandidateSignal;
const missingResult = validateSectionContracts(
  { ...contractCleanDigest, supportingSignals: ["Token names carry intent."] },
  contradictedSignal
);
assert.deepEqual(missingResult.sectionContractViolations, [], "Missing tension must not be a violation.");
assert.ok(missingResult.sectionContractWarnings.some((warning) => warning.includes(missingTension)), "Missing tension must still be recorded.");

const conformantResult = validateSectionContracts(contractCleanDigest, contradictedSignal);
assert.ok(
  !conformantResult.sectionContractWarnings.some((warning) => warning.includes(inventedTension) || warning.includes(missingTension)),
  "Conformant tension must not warn."
);

const layered = applyEditorialWritingLayer(
  contractCleanDigest,
  buildEditorialContexts({
    leadSignal: null,
    editorsPick: contractCleanDigest.editorsPick,
    resources: contractCleanDigest.resources
  }),
  null
);
assert.deepEqual(layered.editorialWritingLayer.templatedSections, [], "A tension mismatch alone must not template any section.");
assert.deepEqual(layered.digest.supportingSignals, contractCleanDigest.supportingSignals);

// The real contract checks still produce violations.
const stillViolating = validateSectionContracts({ ...contractCleanDigest, theSignal: "The top candidate won. Two. Three." }, null);
assert.equal(stillViolating.sectionContracts.theSignal.machineryLeakPass, false);
assert.equal(stillViolating.sectionContracts.theSignal.ownershipPresencePass, false);
assert.equal(stillViolating.sectionContractViolations.length, 2);

// PR-75: style slips are recorded as warnings and change nothing else. The
// first two strings are from the live run that prompted this.
const liveSignal =
  "When artificial intelligence tools derive missing component states and build code directly from Figma and tokens, " +
  "unwritten product rules and hidden assumptions instantly create broken implementations across Storybook and production apps.";
const liveSupporting =
  "Product knowledge bases must replace tribal lore so automated agents can validate accessibility and accessibility logic reliably.";
assert.deepEqual(styleWarningsFor(liveSignal), ['uses the intensifier "instantly"', 'spells out "artificial intelligence"']);
assert.deepEqual(styleWarningsFor(liveSupporting), ['repeats "accessibility" ("accessibility and accessibility")']);

assert.equal(styleWarningsFor("Tokens tokens drift.").length, 1, "A directly repeated word should warn, in any capitalisation.");
for (const word of unsupportedIntensifiers) {
  assert.deepEqual(styleWarningsFor(`This ${word.toUpperCase()} holds.`), [`uses the intensifier "${word}"`]);
}
for (const fine of [
  "Token names carry intent, and AI tools read them.",
  "More and more teams lint tokens.",
  "Reviews check accessibility. Accessibility gaps surface late.",
  "Component and component-level rules differ.",
  "Teams have nevertheless moved on."
]) {
  assert.deepEqual(styleWarningsFor(fine), [], `Should not warn: ${fine}`);
}
const quotedTitle = "Artificial Intelligence Never Sleeps";
assert.deepEqual(styleWarningsFor(`${quotedTitle} ties tokens to review.`, [quotedTitle]), [], "Exact titles are exempt.");

const styleDigest: Digest = { ...contractCleanDigest, theSignal: liveSignal, supportingSignals: [liveSupporting] };
const styleInput = structuredClone(styleDigest);
const styleResult = validateSectionContracts(styleDigest, null);
assert.deepEqual(styleResult.sectionContractViolations, [], "Style slips must not be violations.");
assert.ok(styleResult.sectionContractWarnings.includes('theSignal uses the intensifier "instantly".'));
assert.ok(styleResult.sectionContractWarnings.includes('theSignal spells out "artificial intelligence".'));
assert.ok(styleResult.sectionContractWarnings.some((warning) => warning.startsWith('supportingSignals repeats "accessibility"')));
assert.deepEqual(styleDigest, styleInput, "The check must not alter the digest.");

const styleLayered = applyEditorialWritingLayer(
  styleDigest,
  buildEditorialContexts({ leadSignal: null, editorsPick: styleDigest.editorsPick, resources: styleDigest.resources }),
  null
);
assert.deepEqual(styleLayered.editorialWritingLayer.templatedSections, [], "Style slips must not template any section.");
assert.equal(styleLayered.digest.theSignal, liveSignal);

// PR-134: "start with one high-use component and start with the workflow rule",
// as published on 2026-12-28. The other takeaway is unchanged.
const experimentFor = (readerTakeaway: string) =>
  buildEditorialBrief({
    narrativeFrame: { ...emptyNarrativeExtraction(), headline: "H", narrativeThesis: "T", newReality: "The system now has to carry enough context.", readerTakeaway },
    evidenceReasoning: { entries: [], keptCount: 0, discardedCount: 0, reasoning: [] },
    representativeLeadEvidence: null,
    representativeSupportingEvidence: []
  }).experiment;
assert.equal(
  experimentFor("Start with the workflow rule an internal agent should not have to infer."),
  "Because the system now has to carry enough context, start with one high-use component and write down the workflow rule an internal agent should not have to infer."
);
assert.match(experimentFor("Treat system readability as delivery infrastructure."), /component and treat system readability as delivery infrastructure\.$/);

console.log("Editorial contracts test passed.");
