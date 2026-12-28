import assert from "node:assert/strict";
import { finalizeCandidates, scoreCandidate, type CandidateResource } from "./collectCandidates.js";
import { scoreEditorialCandidate } from "./editorialEngine.js";
import { evaluateEditorialQualification } from "./editorialQualification.js";
import { assignEditorialRoles } from "./editorialRoles.js";
import { selectEditorialCandidates } from "./editorialSelection.js";
import { selectEditorialThesis } from "./editorialThesis.js";
import { aiEvidenceForText, designSystemEvidenceForText } from "./filterCandidates.js";
import { curatedSources } from "./sources.js";
import { classifyCandidateTopics } from "./topicClassifier.js";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

type Raw = { title: string; snippet?: string; url?: string; source?: string; days?: number; sourceScore?: number };

function raw({ title, snippet = "", url, source = "Example Blog", days = 2, sourceScore = 4 }: Raw) {
  return {
    title,
    url: url ?? `https://blog.example.com/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    source,
    published_date: daysAgo(days),
    snippet,
    cleanSummary: snippet,
    rawText: `${title} ${snippet}`,
    sourceTier: 1,
    sourceScore
  } as never;
}

// Real collection scoring, not hand-written scores.
function collected(item: Raw): CandidateResource {
  const { candidates } = finalizeCandidates([raw(item)], { allowDateless: true });
  assert.equal(candidates.length, 1, `Fixture "${item.title}" should pass collection.`);
  return candidates[0];
}

// PR-90G: an item that editorial selection rejects must never become the lead.
const blobStorage = collected({
  title: "Introducing blob storage for agents",
  url: "https://vercel.com/blog/blob-storage-for-agents",
  source: "Vercel",
  sourceScore: 5,
  snippet: "Agents can now read and write files through our MCP server and React SDK. Read the docs to get started with your frontend."
});
const storybookMetadata = collected({
  title: "Storybook MCP exposes component metadata to agents",
  url: "https://storybook.js.org/blog/component-metadata-agents",
  source: "Storybook Blog",
  sourceScore: 5,
  snippet: "How a design system team uses Storybook component metadata, docgen and an MCP workflow so AI agents reuse the component library."
});

const blobOnly = selectEditorialThesis([blobStorage]);
assert.equal(blobOnly.leadSignal, null, "A selection-rejected blob storage post must not become the lead.");
assert.equal(blobOnly.selectionResult.selectedCandidates.length, 0);
assert.equal(blobOnly.promotedEvidenceCount, 0);
assert.match(blobOnly.evidencePromotionRejections[0].reason, /rejected by editorial selection/, "The rejection must stay visible in debug.");

const mixedPool = selectEditorialThesis([blobStorage, storybookMetadata]);
assert.equal(mixedPool.leadSignal?.resourceUrl, storybookMetadata.url, "An accepted on-topic item still leads.");
assert.ok(!mixedPool.leadSignal?.evidence.some((item) => item.resourceRef.url === blobStorage.url));

// Topic-diversity skips are not rejections: both accepted items stay eligible.
const secondStorybook = collected({
  title: "Storybook docgen workflow for AI-readable component metadata",
  url: "https://design.example.org/storybook-docgen",
  source: "Design Engineering Notes",
  snippet: "A design system workflow that checks Storybook component metadata and docgen output before AI agents consume it."
});
assert.equal(
  selectEditorialThesis([storybookMetadata, secondStorybook]).promotedEvidenceCount,
  2,
  "An item skipped only for topic diversity is still promoted."
);

// PR-91G: keyword lists match whole words, not fragments of other words.
const lookalikeText = "Capital storage, reagent fulfillment and rapid agency news";
assert.equal(aiEvidenceForText(lookalikeText), "", "storage/reagent/fulfillment/agency are not AI evidence.");
const lookalike = collected({ title: lookalikeText, snippet: "The average order leaves our storage within a day." });
assert.deepEqual(classifyCandidateTopics(lookalike).aiTopics, [], "No AI topic from lookalike words.");
assert.equal(lookalike.technicalDepthScore, 2, "\"api\" must not match capital or rapid.");
assert.equal(lookalike.noveltyScore, 2, "\"new\" must not match news, nor \"agent\" reagent.");
assert.equal(scoreEditorialCandidate(lookalike).aiScore, 0);

const realAi = collected({ title: "Agentic design-to-code with LLMs", snippet: "MCP, agents and component libraries." });
assert.deepEqual(classifyCandidateTopics(realAi).aiTopics, ["LLM", "Agents", "MCP", "Design-to-Code"]);
assert.equal(
  scoreEditorialCandidate(collected({ title: "A design-to-code retrospective", snippet: "What design to code changed for us." })).workflowScore,
  10,
  "Two spellings of design-to-code score once."
);

// A documentation essay must not be hard-rejected as an index page.
const docsEssay = collected({
  title: "Writing documentation people read",
  snippet: "How our design systems group rewrote its guidance in Figma and Storybook."
});
assert.equal(evaluateEditorialQualification(docsEssay).qualificationDecision, "qualified");

// PR-92G: weak words are not Design System proof on their own.
const llmTokens = collected({
  title: "Cutting the cost of a million-token context window",
  snippet: "How we reduced input tokens per request, with docs, a schema for the API and better developer experience for React and frontend teams."
});
assert.deepEqual(classifyCandidateTopics(llmTokens).designSystemTopics, [], "LLM context tokens are not Design Tokens.");
assert.equal(evaluateEditorialQualification(llmTokens).qualificationDecision, "rejected");
assert.equal(selectEditorialCandidates([llmTokens]).decisions[0].editorialMissionMatch, false);
assert.equal(llmTokens.relevanceScore, 2);

for (const text of [
  "Accessibility and governance for new API code",
  "AI governance framework for agents",
  "React documentation for tokens and auth tokens",
  "Session tokens and API tokens: a governance guide",
  "LLM token usage with typography in dark mode"
]) {
  assert.equal(designSystemEvidenceForText(text), "", `"${text}" has no Design System anchor.`);
}
for (const text of [
  "Design token governance across brands",
  "Design token usage in 40 apps",
  "Tokens compiled to CSS variables for React Native",
  "Migrating to DTCG with Style Dictionary",
  "Accessibility checks in Storybook",
  "Code Connect in practice",
  "From design to code"
]) {
  assert.notEqual(designSystemEvidenceForText(text), "", `"${text}" is Design System material.`);
}

// LLM tokens mentioned inside Figma news do not make it a Design Tokens item;
// weak words do count once an anchor is present.
const figmaTokenUsage = collected({ title: "Figma MCP cuts token usage by 40%", snippet: "Fewer context tokens per screen, with updated docs." });
assert.deepEqual(classifyCandidateTopics(figmaTokenUsage).designSystemTopics, ["Figma", "Documentation"]);
const tokenGovernance = collected({ title: "Design token governance with agents", snippet: "A design system workflow for naming tokens, with accessibility checks." });
assert.ok(classifyCandidateTopics(tokenGovernance).designSystemTopics.includes("Design Tokens"));
assert.equal(evaluateEditorialQualification(tokenGovernance).qualificationDecision, "qualified");

// PR-93G: keyword density must not fill the shortlist ahead of recent items.
// The 60-day window (PR-106) is opened so that this still tests the ranking.
process.env.CURATOR_MAX_AGE_DAYS = "730";
const denseSnippet =
  "Design systems, component library, design tokens, Storybook and Figma guide: governance, accessibility, documentation, docs, workflow, testing, migration, API, tokens, React, code, schema, metadata, architecture, examples, checklist and case study.";
const oldDenseGuide = { title: "The complete design system guide", snippet: denseSnippet, source: "Medium Design Systems", days: 700, sourceScore: 5 };
const freshOnTopic = { title: "What agents read in our design system docs", snippet: "Notes from two weeks of logs.", source: "Brad Frost", days: 2 };
assert.deepEqual(
  finalizeCandidates([raw(oldDenseGuide), raw(freshOnTopic)], { allowDateless: true }).candidates.map((item) => item.title),
  [freshOnTopic.title, oldDenseGuide.title],
  "A 2-day-old on-topic item outranks a 700-day-old keyword-dense guide."
);

const denseArchive = Array.from({ length: 48 }, (_, i) =>
  raw({ ...oldDenseGuide, title: `${["Atlas", "Beacon", "Cedar", "Delta"][i % 4]} ${i} design system guide`, source: `Archive ${Math.floor(i / 4)}` })
);
const crowded = finalizeCandidates([...denseArchive, raw(freshOnTopic)], { allowDateless: true }).candidates;
assert.equal(crowded.length, 30);
assert.equal(crowded[0].title, freshOnTopic.title, "48 dense old guides cannot push the fresh item out of the 30.");

const oneProlificSource = Array.from({ length: 12 }, (_, i) => raw({ ...freshOnTopic, title: `${i} design system field notes`, days: 1 }));
assert.equal(
  finalizeCandidates([...oneProlificSource, ...denseArchive], { allowDateless: true }).candidates.filter((item) => item.source === freshOnTopic.source).length,
  4,
  "The per-family cap still applies to fresh items."
);
const freshOffTopic = raw({ title: "A quarterly funding round", source: "Vercel", days: 1, sourceScore: 5 });
assert.equal(
  finalizeCandidates([freshOffTopic, raw({ ...freshOnTopic, days: 120 })], { allowDateless: true }).candidates[0].title,
  freshOnTopic.title,
  "Recency alone does not lift an off-topic item over an on-topic one."
);

// PR-94G: AI vocabulary or one off-domain word must not reject an item that is
// explicitly about Design Systems.
for (const title of [
  "Rebuilding our design system",
  "Rebuilding our design system with an agent",
  "Rebuilding our design systems with agents",
  "Rebuilding our design system for education and finance products"
]) {
  assert.equal(evaluateEditorialQualification(collected({ title })).qualificationDecision, "qualified", title);
}
for (const title of [
  "An agent benchmark for finance",
  "Figma: Towards fine-grained music retrieval",
  "Figma reports quarterly finance results",
  "Prompt engineering for an LLM agent"
]) {
  assert.equal(evaluateEditorialQualification(collected({ title })).qualificationDecision, "rejected", title);
}

// PR-95G: a long body must not add keyword matches from beyond its opening.
const officeMove = { title: "We moved to a bigger office", snippet: "Photos from the new space and a word on the commute.", source: "Example Blog" };
const filler = "The movers arrived early and the plants survived the trip. ".repeat(12);
const longBody = `${officeMove.snippet} ${filler} Along the way we mention our design system, component library, design tokens, Storybook, Figma, governance, a workflow, an MCP agent and React docs.`;
const officeShort = finalizeCandidates([raw(officeMove)], { allowDateless: true }).candidates[0];
const officeLong = finalizeCandidates([{ ...(raw(officeMove) as object), rawText: longBody } as never], { allowDateless: true }).candidates[0];
assert.equal(officeLong.relevanceScore, officeShort.relevanceScore, "A rambling body does not raise relevance.");
assert.equal(evaluateEditorialQualification(officeLong).qualificationDecision, "rejected");
assert.deepEqual(classifyCandidateTopics(officeLong), classifyCandidateTopics(officeShort));
assert.equal(scoreEditorialCandidate(officeLong).totalScore, scoreEditorialCandidate(officeShort).totalScore);
assert.equal(officeLong.rawText, longBody, "The full text still reaches the writer.");

// PR-96G: source category is not guessed from fragments of a host or a word.
// Scored directly: some source URLs below are listing pages, which collection drops.
const categoryOf = (item: Raw) => scoreCandidate(raw(item)).sourceCategory;
assert.notEqual(categoryOf({ title: "Design system audits", source: "Sparkbox Foundry", url: "https://sparkbox.com/foundry/audits" }), "Social");
assert.equal(categoryOf({ title: "Design system audits", source: "X", url: "https://x.com/someone/status/1" }), "Social");
assert.notEqual(categoryOf({ title: "Managing worker threads and configuration" }), "Social");
assert.notEqual(categoryOf({ title: "Configuring design tokens for React" }), "Talk");
assert.equal(categoryOf({ title: "Design tokens at Config", source: "Config 2026" }), "Talk");

// PR-119: every source declares its category. It differs from the inferred one
// only where inference had no better answer than its "Official" default.
const articleUrl = (name: string, url: string) => (name === "Design Systems Collective" ? "https://www.designsystemscollective.com/post" : url);
const changed = curatedSources.filter(({ name, url, category }) => categoryOf({ title: "Notes on component contracts", source: name, url: articleUrl(name, url) }) !== category);
assert.deepEqual(changed.map(({ name, category }) => [name, category]), [
  ["Design Systems Collective", "Practical"],
  ["Sparkbox Foundry", "Practical"],
  ["Brad Frost", "Practical"]
]);
for (const { name, category } of curatedSources) if (/Releases$|^GitHub|Playwright MCP/.test(name)) assert.equal(category, "Official", name);
// It opens the Pick to an essay and nothing else: scores, gates and the role
// other sections read stay as they were.
const rolesOf = (item: Raw) => {
  const essay = collected(item);
  const editorialSelection = selectEditorialCandidates([essay]).decisions;
  const [{ primaryRole, pickRole }] = assignEditorialRoles({ candidates: [essay], editorialQualification: [evaluateEditorialQualification(essay)], editorialSelection, topicClassifications: [] }).roleAssignments;
  return { category: essay.sourceCategory, rejection: editorialSelection[0].rejectionReason, primaryRole, pickRole };
};
const essay = { title: "Building design systems for an agentic future", snippet: "New episode.", url: "https://bradfrost.com/blog/post/agentic" };
const known = rolesOf({ ...essay, source: "Brad Frost" });
assert.equal(known.category, "Official");
assert.equal(known.primaryRole, "Evidence");
assert.notEqual(known.pickRole, "Evidence");
assert.match(known.rejection, /./, "a declared category does not lift a selection check");
assert.equal(rolesOf({ ...essay, source: "An unlisted blog" }).pickRole, "Evidence");
assert.equal(rolesOf({ title: "Storybook 11.1 docgen", source: "Storybook Releases", url: "https://github.com/storybookjs/storybook/releases/tag/v11.1.0" }).pickRole, "Evidence");

// PR-97G: our own evidence label ("Storybook workflow anchor") is not article text.
const wallpaper = collected({ title: "Storybook wallpaper pack", snippet: "Ten free backgrounds with the Storybook logo." });
assert.match(wallpaper.directDesignSystemEvidence, /workflow/, "The generated label contains the word workflow.");
const wallpaperDecision = selectEditorialCandidates([wallpaper]).decisions[0];
assert.equal(wallpaperDecision.actionabilityScore, 2, "Only \"Storybook\" itself counts, not the label.");
assert.equal(wallpaperDecision.mondayMorningChange, "nothing");
assert.equal(wallpaperDecision.editorialValueMatch, false);

console.log("Relevance gates test passed.");
