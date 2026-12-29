import assert from "node:assert/strict";
import { createEmergencyFallbackDigest, createEmptySelectionDigest } from "./digestService.js";
import { machineryTermsIn, readerToolingClaims, singleArticleTrendPhrases, styleWarningsFor, unsupportedIntensifiers, validateSectionContracts } from "./editorialContracts.js";
import { buildEditorialBrief } from "./editorialBrief.js";
import { buildEditorialContexts } from "./editorialContexts.js";
import type { CandidateSignal } from "./editorialThesis.js";
import { emptyNarrativeExtraction } from "./narrativeExtraction.js";
import { withEditorialSections } from "./editorial.js";
import { applyEditorialWritingLayer } from "./editorialWritingLayer.js";
import { foreignWordsIn } from "./englishText.js";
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

// PR-137: one article is not a trend. The live sentences of 2026-12-28 (the ends
// are not on record) were published for an issue that showed one article.
const liveWeek = "Mature enterprise design systems face an urgent shift toward strict AI guardrails as agents write more of the code.";
const liveOneSource = "Brad Frost demonstrates that maintaining a 20-product ecosystem now takes machine-readable rules.";
const trendDigest = (articles: number, overrides: Partial<Digest>): Digest => ({
  ...contractCleanDigest,
  editorsPick: resource({ title: "Pick", url: "https://example.com/pick" }),
  resources: Array.from({ length: articles - 1 }, (_, index) => resource({ title: `Card ${index}`, url: `https://example.com/card-${index}` })),
  ...overrides
});
const oneArticle = validateSectionContracts(trendDigest(1, { trend_summary: liveWeek, theSignal: liveOneSource }), null);
assert.ok(oneArticle.sectionContractWarnings.includes('theWeek states a trend ("urgent shift") from 1 article.'));
assert.ok(oneArticle.sectionContractWarnings.includes('theSignal states a trend ("demonstrates that") from 1 article.'));
assert.deepEqual(oneArticle.sectionContractViolations, [], "A warning, not a violation.");
const twoArticles = validateSectionContracts(trendDigest(2, { trend_summary: "Teams are moving to metadata.", theSignal: "Rules are increasingly written down." }), null);
assert.deepEqual(
  twoArticles.sectionContractWarnings.filter((warning) => /states a trend/.test(warning)),
  ['theWeek states a trend ("teams are moving") from 2 articles.', 'theSignal states a trend ("increasingly") from 2 articles.']
);
// The same article twice is still one article.
const twice = validateSectionContracts(trendDigest(1, { trend_summary: liveWeek, resources: [resource({ url: "https://example.com/pick" })] }), null);
assert.ok(twice.sectionContractWarnings.includes('theWeek states a trend ("urgent shift") from 1 article.'));
// Three distinct articles may state a trend; a report of one article may not be flagged.
const three = validateSectionContracts(trendDigest(3, { trend_summary: liveWeek, theSignal: liveOneSource }), null);
assert.deepEqual(three.sectionContractWarnings.filter((warning) => /states a trend/.test(warning)), []);
const reported = validateSectionContracts(trendDigest(1, { trend_summary: "Brad Frost describes 18 months of work on 20 products.", theSignal: "Brad Frost argues that rules must be machine-readable." }), null);
assert.deepEqual(reported.sectionContractWarnings.filter((warning) => /states a trend/.test(warning)), []);
// Every phrase is caught, and none changes the text.
for (const phrase of singleArticleTrendPhrases) {
  const digest = trendDigest(1, { theSignal: `Brad Frost writes that this ${phrase} for teams.` });
  assert.ok(validateSectionContracts(digest, null).sectionContractWarnings.includes(`theSignal states a trend ("${phrase}") from 1 article.`), phrase);
  assert.equal(applyEditorialWritingLayer(digest, buildEditorialContexts({ leadSignal: null, editorsPick: digest.editorsPick, resources: digest.resources }), null).digest.theSignal, digest.theSignal, phrase);
}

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

// PR-139: the fixed copy of an issue with nothing to show passes the contracts
// as they are, in every variant: the emergency issue, the empty-selection issue
// and the contract-mode sections the brief builds when no thesis exists.
const noArticles = { date: "2026-12-28", trend_summary: "No strong resources today.", resources: [] };
const fallbackVariants: [string, Digest][] = [
  ["emergency fallback", createEmergencyFallbackDigest()],
  ["empty selection", createEmptySelectionDigest()],
  ["no thesis, plain sections", withEditorialSections(noArticles)],
  ["no thesis, contract sections", withEditorialSections(noArticles, buildEditorialContexts({ leadSignal: null, editorsPick: null, resources: [] }))]
];
for (const [variant, fallbackDigest] of fallbackVariants) {
  const { sectionContracts, sectionContractViolations } = validateSectionContracts(fallbackDigest, null);
  for (const [section, result] of Object.entries(sectionContracts)) {
    if (section === "editorsPick") continue;
    assert.deepEqual(
      [variant, section, result.offendingTerms, result.ownershipChecks.filter((check) => !check.pass).map((check) => check.label), machineryTermsIn(result.evaluatedText)],
      [variant, section, [], [], []]
    );
  }
  // The one failure left cannot be written away: with no article there is
  // nothing for the Pick to name. The check stays as it is (DIAGNOSIS-r9.md).
  assert.deepEqual(sectionContractViolations, ["editorsPick does not satisfy ownership presence checks: Names a concrete artifact (title and source)."], variant);
  assert.equal(fallbackDigest.editorsPick, null, variant);
}

// PR-157: reader copy is in English. The first sentence is the live Signal of
// 2026-12-28.
const mixedSignal =
  "Brad Frost reports that veinte websites operate entirely on his custom design system via automated code conversion skills that keep generative output tied to core system tokens.";
for (const [text, words] of [
  [mixedSignal, ["veinte"]],
  ["Veinte websites run on one system.", ["veinte"]],
  ["Teams documentan los componentes que usan.", ["los", "que"]],
  ["The audit covered vingt components avec care.", ["avec", "vingt"]],
  ["Tokens und Komponenten stay in sync für everyone.", ["und", "für"]],
  ["The team aligned amb the vendor.", ["amb"]]
] as const) {
  assert.deepEqual(foreignWordsIn(text), words, text);
}
// English, names and loanwords that must not be flagged.
for (const text of [
  "Brad Frost reports that twenty websites operate on his design system.",
  "Teams in Los Angeles and Las Vegas share one MIT-licensed library, like the MIT Media Lab.",
  "The pros and con of a para-level style: plus, once a sans serif ships, die-hard fans say no.",
  "The x and y axes, a del tag, an aux input, et al., est. 2019, and a Cinco de Mayo banner.",
  "Mais Oui and Quince are brands; the war on drift had a hat trick and a gift."
]) {
  assert.deepEqual(foreignWordsIn(text), [], text);
}
assert.deepEqual(foreignWordsIn("The guide Diseño para los equipos covers tokens.", ["Diseño para los equipos"]), [], "a title is printed as published");

// Every reader-facing section is checked. It is a violation, never a template.
const inSpanish = resource({ url: "https://example.com/other", title: "Token audits", ignore_risk: "Agents guess porque nobody wrote it down." });
const mixedDigest: Digest = {
  ...contractCleanDigest,
  trend_summary: "One author runs veinte sites.",
  theSignal: mixedSignal,
  editorsPick: resource({ title: "Component contracts", url: "https://example.com/contracts", summary: "A team wrote veinte rules." }),
  supportingSignals: ["Token names carry intent avec care."],
  suggestedExperiment: "Because agents read component docs, start with one button und write down its variant rules.",
  teamDiscussionQuestions: ["Which rule is still tribal knowledge?", "Who owns los contracts?"],
  nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting reaches veinte branches."],
  resources: [inSpanish]
};
const mixedResult = validateSectionContracts(mixedDigest, null);
assert.deepEqual(
  Object.entries(mixedResult.sectionContracts).map(([name, { englishPass, foreignWords }]) => [name, englishPass, foreignWords.join()]),
  [
    ["theSignal", false, "veinte"], ["editorsPick", false, "veinte"], ["supportingSignals", false, "avec"], ["suggestedExperiment", false, "und"],
    ["questionsForOurTeam", false, "los"], ["watchlist", false, "veinte"], ["supportingResources", false, "porque"]
  ]
);
assert.equal(mixedResult.sectionContractViolations.length, 8);
assert.ok(mixedResult.sectionContractViolations.includes("theWeek contains words that are not English: veinte."));
const mixedLayer = applyEditorialWritingLayer(mixedDigest, buildEditorialContexts({ editorsPick: mixedDigest.editorsPick, resources: [inSpanish] }), null).editorialWritingLayer;
assert.deepEqual(mixedLayer.templatedSections, []);
assert.equal(mixedLayer.finalContractPass, false);

// PR-167: no claim about tools the reader may not have. The first three are from
// the live issue of 2026-12-29.
for (const [text, claims] of [
  ["Fewer gaps when our design agent queries specs.", ["our design agent"]],
  ["Forces our frontend agents to build strictly from system tokens.", ["our frontend agents"]],
  ["Drift spreads across all active product repositories.", ["across all active product repositories"]],
  ["Helps our QA agents catch disconnects.", ["our QA agents"]],
  ["Our Storybook goes stale. Is our agent ready?", ["Our Storybook"]],
  ["Our internal Design System Agent guesses.", ["Our internal Design System Agent"]]
] as const) assert.deepEqual(readerToolingClaims(text), claims, text);
for (const text of [
  "What would our internal Design System Agent need before it could act safely?",
  "Our design system, our tokens and our documentation stay ambiguous.",
  "It exposes our components to agents.",
  "Teams that use agents see drift across every repository.",
  "Brad Frost keeps his agents on system tokens.",
  "Moves the choices out of our reviewers' heads."
]) assert.deepEqual(readerToolingClaims(text), [], text);
const toolingOf = (overrides: Partial<Digest>) => {
  const { suggestedExperiment, questionsForOurTeam } = validateSectionContracts({ ...mixedDigest, ...overrides }, null).sectionContracts;
  return [suggestedExperiment.ownershipPresencePass, questionsForOurTeam.ownershipPresencePass];
};
const asked = ["Which rule would our agents need?", "Who owns the contract?"];
assert.deepEqual(toolingOf({ suggestedExperiment: "Because names drift, start with one button.", teamDiscussionQuestions: asked }), [true, true]);
assert.deepEqual(toolingOf({ suggestedExperiment: "Because our agents guess, start with one button.", teamDiscussionQuestions: asked }), [false, true]);
// Text written here, for a card the model left a line out of, follows the same rule.
for (const words of ["Storybook metadata over MCP for agents.", "Figma library work with agents.", "Documentation people read."]) {
  const card = { ...inSpanish, title: words, summary: words, cleanSummary: words, design_system_angle: words, directDesignSystemEvidence: words, why_it_matters_to_our_team: undefined, ignore_risk: undefined };
  const enriched = withEditorialSections({ date: "", trend_summary: "", editorsPick: card, resources: [card] }).resources[0];
  const templated = applyEditorialWritingLayer({ ...mixedDigest, resources: [card] }, buildEditorialContexts({ editorsPick: null, resources: [card] }), null).digest.resources[0];
  for (const { why_it_matters_to_our_team: why, ignore_risk: risk } of [enriched, templated]) {
    assert.ok(why && risk);
    assert.deepEqual(readerToolingClaims(`${why} ${risk}`), []);
  }
}

console.log("Editorial contracts test passed.");
