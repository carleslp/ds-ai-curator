import assert from "node:assert/strict";
import { finalizeCandidates, type CandidateResource } from "./collectCandidates.js";
import { scoreEditorialCandidate } from "./editorialEngine.js";
import { evaluateEditorialQualification } from "./editorialQualification.js";
import { selectEditorialThesis } from "./editorialThesis.js";
import { aiEvidenceForText } from "./filterCandidates.js";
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

console.log("Relevance gates test passed.");
