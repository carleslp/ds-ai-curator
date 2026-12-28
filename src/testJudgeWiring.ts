import assert from "node:assert/strict";
import type { CandidateResource } from "./collectCandidates.js";
import { getDailyDigest } from "./digestService.js";
import { supportedClaimFor } from "./editorialThesis.js";
import { buildDebugResponse, dailyDigestStatusCode } from "./digestResponse.js";
import { renderEmail } from "./emailTemplate.js";
import { resetJudgePacing } from "./relevanceJudge.js";
import { loadShortlistBodies } from "./shortlistBodies.js";
import { lowercaseFirst } from "./textUtils.js";

// Runs the real pipeline with only the network mocked: feeds, article pages and
// Gemini. Covers how article bodies and the relevance judge are wired in.
type Article = { feed: string; title: string; url: string; description: string };
const articles: Article[] = [
  { feed: "design-systems-collective", title: "MCP servers for component metadata", url: "https://medium.com/design-systems-collective/a1", description: "AI agents read design system component metadata through MCP; workflow and implementation notes." },
  { feed: "uxdesign.cc", title: "Accessibility checks for MCP generated screens", url: "https://uxdesign.cc/b2", description: "Accessibility of AI design system output using MCP metadata; workflow checklist." },
  { feed: "bradfrost", title: "Token semantics agents can follow over MCP", url: "https://bradfrost.com/blog/post/c3", description: "Semantic tokens in a design system exposed to AI via MCP metadata; workflow implementation." },
  { feed: "uxdesign.cc", title: "A walkthrough of the component contract our agents read", url: "https://uxdesign.cc/d4", description: "How to give AI agents design system component context over MCP: a guide with examples, documentation and tokens." }
];
let feedArticles = articles;
// Fixed once, so that prompts from two runs can be compared.
const published = new Date(Date.now() - 5 * 864e5).toUTCString();
const BODY_MARK = "Every design system component publishes a contract that names its variants";
// Puts article 1 on this fixture's thesis by its body alone, so Recommended
// Reading wants it even when selection never saw it.
const THESIS_TEXT = "<p>For example, agents need structured design system context before they can act safely in a review.</p>";
const page = (n: number) =>
  `<html><body><article><h1>Article ${n}</h1>${`<p>${BODY_MARK}, and an agent reads that contract over MCP before it writes any React code for page ${n}.</p>`.repeat(6)}${n === 1 ? THESIS_TEXT : ""}${n === 3 ? "<p>For example, the contract names every variant the agent may use.</p>" : ""}</article></body></html>`;

process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = "test-key";
process.env.RECOMMENDED_READING_FETCH_BODIES = "false";
delete process.env.OPENAI_API_KEY;
delete process.env.BODY_FETCH_BUDGET_MS;
delete process.env.RELEVANCE_JUDGE;

type RankCandidate = { title: string; source: string; url: string; sourceExcerpts?: string[] };
let rankPrompts: string[] = [];
let judgePrompts: string[] = [];
let judgeDown = false;
let rankDown = false;
// Titles the mocked judge rejects; it keeps everything else.
let rejectedTitles: string[] = [];
let borderlineTitles: string[] = [];
// Borderline when first asked, keep afterwards.
let firstBorderline: string[] = [];
// Requests after the first are refused.
let votesDown = false;
// Titles the mocked ranking model leaves out of its answer.
let omittedTitles: string[] = [];
let pageResponse: (index: number) => Response | Promise<Response> = () => new Response("", { status: 404 });

const rankCandidates = (prompt: string): RankCandidate[] =>
  JSON.parse(prompt.slice(prompt.lastIndexOf("Candidates:\n") + "Candidates:\n".length));

let supportingSignals = ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."];
function rankReply(prompt: string): string {
  const candidates = rankCandidates(prompt);
  return JSON.stringify({
    date: "2026-12-28",
    trend_summary: "Contracts replace prose.",
    theSignal: "Component contracts now decide whether agents reuse a system. Teams that write them down review less.",
    supportingSignals,
    nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
    needsMoreSources: false,
    resources: candidates.filter(({ title }) => !omittedTitles.includes(title)).map(({ title, source, url }, index) => ({
      title, source, url,
      type: "Article",
      published_date: "2026-12-20",
      summary: `Team ${index} replaced prose guidance with testable contracts.`,
      design_system_angle: "Design system documentation consumed by AI agents.",
      why_it_matters_to_our_team: `Moves variant choice ${index} out of reviewer heads.`,
      why_selected: "Clear practice.",
      expected_impact_on_workflow: "Reviewers check contracts first.",
      who_should_read: "Designer",
      estimated_reading_time: "6 min",
      ignore_risk: `Agents keep guessing ${index}.`,
      impact_score: 4,
      affected_workflow_areas: ["Figma"],
      directDesignSystemEvidence: "design system and AI agents",
      relevance_score: 5,
      worth_your_time_score: 5
    }))
  });
}

let dsQuote = `${BODY_MARK}, and an agent reads that contract over MCP`;
let aiQuote = "an agent reads that contract over MCP before it writes any React code";
function judgeReply(prompt: string): string {
  const blocks = [...prompt.matchAll(/^<<<UNTRUSTED_ITEM (\d+)>>>\nTitle: (.*)$/gm)];
  const label = (title: string) =>
    rejectedTitles.includes(title) ? "reject" : borderlineTitles.includes(title) || (judgePrompts.length === 1 && firstBorderline.includes(title)) ? "borderline" : "keep";
  return JSON.stringify(
    blocks.map(([, id, title]) => ({
      id: Number(id),
      dsQuote,
      aiQuote,
      dsSubstance: 4,
      aiOrPracticeSubstance: 4,
      specificity: 4,
      audienceFit: 4,
      reason: "JUDGE-REASON",
      whyRead: "It turns a naming debate into a contract with one owner and a test.",
      readerGain: "You can choose the first component whose variants need a written contract.",
      verdict: label(title)
    }))
  );
}

const geminiReply = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }));

globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
    if (prompt.startsWith("You are a strict relevance judge")) {
      judgePrompts.push(prompt);
      return judgeDown || (votesDown && judgePrompts.length > 1) ? new Response("bad request", { status: 400 }) : geminiReply(judgeReply(prompt));
    }
    rankPrompts.push(prompt);
    if (rankDown) return new Response("bad request", { status: 400 });
    return geminiReply(rankReply(prompt));
  }
  const index = feedArticles.findIndex((article) => article.url === url);
  if (index >= 0) return pageResponse(index);
  const items = feedArticles
    .filter(({ feed }) => url.includes(feed) && url.includes("feed"))
    .map(({ title, url: link, description }) =>
      `<item><title>${title}</title><link>${link}</link><pubDate>${published}</pubDate><description>${description}</description></item>`
    );
  return items.length > 0 ? new Response(`<rss>${items.join("")}</rss>`) : new Response("", { status: 404 });
}) as typeof fetch;

const logged: string[] = [];
console.log = () => undefined;
console.warn = () => undefined;
console.error = (...args: unknown[]) => void logged.push(args.join(" "));

async function run(thesisEngine = "true") {
  process.env.THESIS_ENGINE = thesisEngine;
  rankPrompts = [];
  judgePrompts = [];
  resetJudgePacing();
  logged.length = 0;
  const result = await getDailyDigest();
  return { result, html: renderEmail(result.digest), debug: buildDebugResponse(result) };
}
const htmlPage = (n: number) => new Response(page(n), { headers: { "content-type": "text/html" } });

// --- Article bodies (PR-88) ---

// No page readable: the run is unaffected, and the failure is reported.
const withoutBodies = await run();
assert.equal(withoutBodies.result.mode, "liveGemini");
const { durationMs, failures, ...counts } = withoutBodies.debug.bodyFetch;
assert.ok(durationMs >= 0);
assert.deepEqual(counts, { attempted: 4, ok: 0, blocked: 0, budgetSkipped: 0, failed: 4 });
assert.deepEqual(failures.map(({ reason }) => reason), articles.map(() => "http-404"));
assert.ok(logged.some((line) => line.includes("[bodyFetch] 4/4 bodies missing")), "missing bodies must be logged");

// PR-112: a sentence placed after other words keeps the capital of a name.
assert.equal(
  withoutBodies.result.digest.suggestedExperiment,
  "Because Design Systems increasingly need to expose structured intent that agents can retrieve, compare, and apply safely, start with one high-use component and treat system readability as delivery infrastructure, not documentation polish."
);
assert.equal(
  withoutBodies.result.digest.teamDiscussionQuestions[0],
  "Where are we still operating as if Design Systems primarily publish guidance that humans interpret during design and implementation?"
);
// PR-113: a question is one question, with no claim glued on after a colon.
assert.equal(
  withoutBodies.result.digest.teamDiscussionQuestions[2],
  "Which governance or accessibility check should run before an AI-assisted change ships?"
);
assert.ok(withoutBodies.result.digest.teamDiscussionQuestions.every((question) => !question.includes(":")));
assert.ok(!/\bdesign Systems?\b|\baI\b/.test(withoutBodies.html));
for (const [sentence, expected] of [
  ["AI-assisted component work can be reviewed.", "AI-assisted component work can be reviewed."],
  ["Design-to-code quality depends on the model.", "design-to-code quality depends on the model."],
  ["Design tokens carry intent.", "design tokens carry intent."],
  ["Generated UI is only useful with context.", "generated UI is only useful with context."],
  ["Storybook documents states.", "Storybook documents states."],
  ["I started with buttons.", "I started with buttons."],
  ["It worked.", "it worked."],
  ["", ""]
]) {
  assert.equal(lowercaseFirst(sentence), expected);
}

// Readable, refused and walled pages are counted apart.
pageResponse = (n) =>
  n === 0 ? htmlPage(n)
  : n === 1 ? new Response("", { status: 403 })
  : new Response("<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>", { headers: { "content-type": "text/html" } });
const mixed = await run();
assert.equal(mixed.debug.bodyFetch.ok, 1);
assert.equal(mixed.debug.bodyFetch.blocked, 3);

// Every body readable: nothing downstream sees it, so the issue is identical.
pageResponse = htmlPage;
const withBodies = await run();
assert.equal(withBodies.debug.bodyFetch.ok, 4);
assert.deepEqual(withBodies.debug.bodyFetch.failures, []);
assert.equal(withBodies.html, withoutBodies.html);
assert.deepEqual(withBodies.debug.editorialScores, withoutBodies.debug.editorialScores);
assert.deepEqual(rankPrompts, [rankPrompts[0]]);
assert.ok(!rankPrompts[0].includes(BODY_MARK), "bodies must not reach the ranking prompt");
assert.ok(!JSON.stringify({ ...withBodies.result, judge: null }).includes(BODY_MARK), "bodies must not be stored on candidates");

// Budget spent: reported as such, and the run goes on.
process.env.BODY_FETCH_BUDGET_MS = "40";
pageResponse = () => new Promise<Response>(() => undefined);
const slow = await run();
assert.equal(slow.result.mode, "liveGemini");
assert.equal(slow.debug.bodyFetch.budgetSkipped, 4);
assert.ok(slow.debug.bodyFetch.durationMs < 2000);
delete process.env.BODY_FETCH_BUDGET_MS;
pageResponse = htmlPage;

// At most 30 fetches; every candidate is returned, in order; a crash fails open.
const many = Array.from({ length: 35 }, (_, n) => ({ url: `https://example.com/${n}` }) as CandidateResource);
let requested: string[] = [];
const loaded = await loadShortlistBodies(many, {
  fetchBodies: async (urls) => {
    requested = urls;
    return new Map(urls.map((url) => [url, { ok: true as const, url, finalUrl: url, status: 200, bodyCapped: false, text: "Body.", method: url.endsWith("/1") ? "og-description" as const : "article" as const, truncated: false }]));
  }
});
assert.equal(requested.length, 30);
assert.deepEqual(loaded.shortlist.map(({ candidate }) => candidate), many);
assert.equal(loaded.shortlist[0].articleBody, "Body.");
assert.equal(loaded.shortlist[1].articleBody, undefined, "a meta description is not the article");
assert.equal(loaded.shortlist[30].articleBody, undefined);
logged.length = 0;
const crashed = await loadShortlistBodies(many, { fetchBodies: async () => { throw new Error("boom"); } });
assert.equal(crashed.shortlist.length, 35);
assert.equal(crashed.telemetry.error, "boom");
assert.equal(crashed.telemetry.failed, 30);
assert.ok(logged[0].includes("boom"));

// --- Relevance judge modes (PR-89) ---

process.env.RECOMMENDED_READING_FETCH_BODIES = "true";
const [lead, accessibility, , walkthrough] = articles;
const setMode = (mode?: string) => (mode === undefined ? delete process.env.RELEVANCE_JUDGE : (process.env.RELEVANCE_JUDGE = mode));
const shown = ({ html }: { html: string }) => articles.filter(({ url }) => html.includes(url)).map(({ title }) => title);
const telemetryKeys = ["synthesisMode", "degraded", "degradedReason", "providerAttempts", "providerUsed", "providerFailures", "fallbackSectionsApplied"] as const;

// off: no judge call, no body fetch.
setMode("off");
const off = await run();
assert.deepEqual(off.debug.judge, { mode: "off", status: "off", removedUrls: [], verdicts: [], telemetry: null });
assert.equal(off.debug.bodyFetch.attempted, 0);
assert.equal(judgePrompts.length, 0);
const offPrompts = [...rankPrompts];
// PR-161: the judge writes the reason to read, so without it nothing is recommended.
assert.deepEqual(shown(off), [lead.title, accessibility.title]);
assert.deepEqual(off.result.digest.resources.map(({ title }) => title), [accessibility.title]);
assert.equal(off.result.learningRecommendation.recommendedReading, null);
assert.match(off.result.learningRecommendation.teachingCandidatesRejected.find(({ url }) => url === walkthrough.url)?.reason ?? "", /reason to read it is missing/);

// shadow (the default, also for an unknown value): even when the judge rejects
// everything, or fails, the issue is identical. Only the debug output changes.
const everything = articles.map(({ title }) => title);
for (const [mode, down] of [[undefined, false], ["shadow", false], ["enforced", false], ["shadow", true]] as const) {
  setMode(mode);
  rejectedTitles = everything;
  judgeDown = down;
  const shadow = await run();
  assert.equal(shadow.html, off.html);
  assert.deepEqual(shadow.result.digest, off.result.digest);
  assert.deepEqual(shadow.result.editorialSelection, off.result.editorialSelection);
  assert.deepEqual(rankPrompts, offPrompts);
  for (const key of telemetryKeys) assert.deepEqual(shadow.debug[key], off.debug[key], key);
  assert.equal(shadow.debug.judge.mode, "shadow");
  assert.equal(shadow.debug.judge.status, down ? "failed" : "ok");
  assert.equal(shadow.debug.judge.verdicts.length, down ? 0 : 4);
  assert.equal(shadow.debug.judge.telemetry?.rejected, down ? 0 : 4);
  assert.deepEqual(shadow.debug.judge.removedUrls, []);
  assert.equal(judgePrompts.length, 1);
  assert.ok(judgePrompts[0].includes(BODY_MARK), "the judge reads the article body");
  assert.ok(!shadow.html.includes("JUDGE-REASON"));
}
judgeDown = false;

// enforce: a reject reaches neither Gemini, the thesis, nor the email. This one
// is also the best article for Recommended Reading.
setMode("enforce");
rejectedTitles = [accessibility.title];
const enforced = await run();
assert.equal(enforced.result.mode, "liveGemini");
assert.deepEqual(enforced.debug.judge.removedUrls, [accessibility.url]);
assert.ok(!rankPrompts.some((prompt) => prompt.includes(accessibility.url)));
assert.ok(!enforced.html.includes(accessibility.url) && !enforced.html.includes(accessibility.title));
assert.ok(!JSON.stringify(enforced.result.digest).includes(accessibility.url));
assert.ok(!enforced.result.editorialSelection.some(({ url }) => url === accessibility.url));
assert.ok(enforced.result.digest.resources.some(({ title }) => title === walkthrough.title));
assert.equal(enforced.result.learningRecommendation.recommendedReading, null, "the only article left to recommend is already a card");
assert.match(enforced.result.learningRecommendation.nullReason, /duplicates one of this issue's cards/);
assert.ok(!JSON.stringify(enforced.result.learningRecommendation.teachingCandidatesConsidered).includes(accessibility.url));
assert.ok(!enforced.html.includes("JUDGE-REASON"));

// PR-130: a borderline the judge read and quoted can still teach. Without a
// verified quote nothing is recommended, and the reason is recorded.
borderlineTitles = [walkthrough.title];
assert.equal((await run()).result.learningRecommendation.recommendedReading?.title, walkthrough.title);

// PR-141: an unlucky first verdict on every article is outvoted.
rejectedTitles = [];
borderlineTitles = [];
firstBorderline = everything;
const voted = await run();
assert.equal(voted.result.mode, "liveGemini");
assert.deepEqual(voted.debug.judge.telemetry?.votes, Object.fromEntries(articles.map(({ url }) => [url, "B,K,K"]).sort()));
assert.equal(voted.debug.judge.telemetry?.kept, 4);
assert.equal(voted.debug.judge.telemetry?.requests, 3);
assert.ok(voted.result.digest.editorsPick);
assert.ok(!voted.html.includes("B,K,K"));
firstBorderline = [];
rejectedTitles = [accessibility.title];
borderlineTitles = [walkthrough.title];

const trueQuote = dsQuote;
dsQuote = "Our design system team invented this sentence";
const unverified = (await run()).result;
assert.equal(unverified.judge.status, "ok");
assert.equal(unverified.digest.learningRecommendation, null);
assert.match(unverified.learningRecommendation.teachingCandidatesRejected.find(({ url }) => url === walkthrough.url)?.reason ?? "", /verified quote/);
assert.match(unverified.learningRecommendation.nullReason, /teachingCandidatesRejected/);
// Missing votes make the judge "partial", but every item has a verdict, so
// Recommended Reading still asks for a verified quote.
votesDown = true;
const votesMissing = (await run()).result;
assert.equal(votesMissing.judge.status, "partial");
assert.equal(votesMissing.judge.telemetry?.itemsUnjudged, 0);
assert.equal(votesMissing.digest.learningRecommendation, null);
votesDown = false;
dsQuote = trueQuote;
borderlineTitles = [];

// PR-109: articles the judge read and kept are not discarded for sharing one
// of the fixed contribution sentences. Without the judge they still are.
const [, , tokenArticle] = articles;
rejectedTitles = [];
const allKept = await run();
assert.deepEqual(shown(allKept), [lead.title, accessibility.title, tokenArticle.title, walkthrough.title]);
assert.equal(allKept.result.learningRecommendation.recommendedReading?.title, walkthrough.title);
// PR-154: the best article for it is already a card, so the next one is
// recommended instead of printing the same article twice.
assert.match(allKept.result.learningRecommendation.recommendedReadingSelectionReason, /"Accessibility checks for MCP generated screens"\) collided with one of this issue's cards/);
assert.equal(allKept.result.evidenceReasoning.discardedCount, 0);
assert.equal(off.result.evidenceReasoning.discardedCount, 2);
const saidOnce = allKept.result.narrativeExtraction.supportingObservations;
assert.equal(new Set(saidOnce).size, saidOnce.length, "a shared contribution is written once");

// enforce, rejecting the lead, with THESIS_ENGINE off as well.
rejectedTitles = [lead.title];
for (const engine of ["true", "false"]) {
  const withoutLead = await run(engine);
  assert.equal(withoutLead.result.mode, "liveGemini");
  assert.ok(!withoutLead.html.includes(lead.url) && !rankPrompts[0].includes(lead.url));
}

// enforce, then every ranking provider fails: the fallback issue has no reject either.
rankDown = true;
const fallback = await run();
assert.equal(fallback.result.mode, "candidateFallback");
assert.ok(fallback.result.digest.resources.length + (fallback.result.digest.editorsPick ? 1 : 0) > 0);
assert.ok(!JSON.stringify(fallback.result.digest).includes(lead.url));
rankDown = false;

// enforce with a failed judge: fails open, visibly.
judgeDown = true;
const failedOpen = await run();
assert.deepEqual(shown(failedOpen), shown(off));
assert.equal(failedOpen.debug.judge.status, "failed");
assert.equal(failedOpen.debug.judge.telemetry?.failedOpen, true);
assert.ok(logged.some((line) => line.includes("[relevanceJudge] FAILED, failing open")));
judgeDown = false;

// enforce, everything rejected: the existing no-candidates path, never a send.
rejectedTitles = everything;
const none = await run();
assert.equal(none.result.mode, "candidateFallbackEmptySelection");
assert.equal(none.result.synthesisMode, "candidateFallback");
assert.deepEqual(none.result.fallbackSectionsApplied, ["candidateFallbackDigest", "emptySelection"]);
assert.equal(dailyDigestStatusCode(none.result, false), 503);
assert.equal(rankPrompts.length, 0, "nothing to rank");
assert.deepEqual(none.result.digest.resources, []);
assert.equal(none.result.digest.editorsPick, null);
assert.equal(none.result.learningRecommendation.recommendedReading, null);
assert.deepEqual(shown(none), []);
assert.equal(none.debug.judge.telemetry?.rejected, 4);
assert.equal(none.debug.judge.removedUrls.length, 4);

// Same, then a later step breaks: the cached issue cites rejected items, so it
// is not served. The control shows the cache is served when nothing was removed.
const crashAt = async (step: string) => {
  const quiet = console.log;
  console.log = (...args: unknown[]) => {
    if (String(args[0]).startsWith(step)) throw new Error("injected failure");
  };
  try {
    return await run();
  } finally {
    console.log = quiet;
  }
};
const afterRejects = await crashAt("Step 5:");
assert.equal(afterRejects.result.mode, "emergencyFallback");
assert.deepEqual(shown(afterRejects), []);
rejectedTitles = [];
const beforeJudge = await crashAt("Step 3:");
assert.equal(beforeJudge.result.mode, "cachedDigest");
assert.ok(shown(beforeJudge).length > 0);

// --- Model omissions (PR-90) ---

// An item the model leaves out stays out, instead of coming back as a stock card.
const STOCK_TEXT = "Worth reviewing because it connects to components";
setMode("off");
process.env.RECOMMENDED_READING_FETCH_BODIES = "false";
for (const [engine, ranked] of [["true", 2], ["false", 1]] as const) {
  const complete = await run(engine);
  assert.deepEqual(complete.debug.omittedByModel, []);
  const sent = rankCandidates(rankPrompts[0]);
  assert.equal(sent.length, ranked, `fixture: items ranked with THESIS_ENGINE=${engine}`);
  for (const { title, url } of sent) {
    omittedTitles = [title];
    const omitted = await run(engine);
    assert.equal(omitted.result.mode, "liveGemini");
    assert.deepEqual(omitted.debug.omittedByModel, [{ title, url }]);
    assert.ok(!omitted.html.includes(url) && !omitted.html.includes(title), `${title} must stay out`);
    assert.ok(!omitted.html.includes(STOCK_TEXT));
    if (engine === "true" && title === lead.title) {
      // The next item takes the Pick in the model's words, not the lead's.
      assert.equal(omitted.result.digest.editorsPick?.summary, "Team 0 replaced prose guidance with testable contracts.");
    }
    omittedTitles = [];
    assert.equal(shown(omitted).length, ranked - 1, "the other items still ship");
  }
}

// PR-111: the model leaves out an article and still cites it. That signal goes
// too; with the article shown, the same signal stays.
const ownSignals = supportingSignals;
const citing = "The UX Collective article warns that generated screens fail checks.";
supportingSignals = [ownSignals[0], ownSignals[1], citing];
const cited = await run();
assert.ok(cited.html.includes(citing));
omittedTitles = [accessibility.title];
const uncited = await run();
assert.deepEqual(uncited.result.editorialWritingLayer.carriedSections?.supportingSignals.untraceable, [{ text: citing, cites: "UX Collective" }]);
// PR-132: one article is left, and signals about it alone only repeat it.
assert.deepEqual(uncited.result.digest.supportingSignals, []);
assert.ok(![citing, ...ownSignals, "Supporting Signals"].some((text) => uncited.html.includes(text)));
const omittedSignals = uncited.result.editorialWritingLayer.carriedSections!.supportingSignals;
assert.deepEqual([omittedSignals.status, omittedSignals.tooFewArticles], ["omitted", { shown: 1, needed: 2 }]);
assert.deepEqual([...omittedSignals.removed].sort(), [...supportingSignals].sort(), "what the model wrote is kept in the debug output");
assert.ok(!uncited.result.editorialWritingLayer.templatedSections.includes("supportingSignals"));
assert.equal(uncited.result.degraded, true);
assert.match(uncited.result.degradedReason, /too few articles.*supportingSignals/);
assert.equal(dailyDigestStatusCode(uncited.result, false), 200);
supportingSignals = ownSignals;
omittedTitles = [];

// The model leaves out everything: no cards at all, and no crash.
omittedTitles = everything;
const allOmitted = await run();
assert.equal(allOmitted.result.mode, "liveGemini");
assert.deepEqual(shown(allOmitted), []);
assert.ok(!allOmitted.html.includes(STOCK_TEXT));
omittedTitles = [];

// Without a model answer the fallback still builds its own cards.
rankDown = true;
const built = await run();
assert.equal(built.result.mode, "candidateFallback");
assert.ok(shown(built).length > 0);
assert.deepEqual(built.debug.omittedByModel, []);
rankDown = false;

// --- Article evidence (PR-103) ---

// Teasers as thin as the live ones. The articles behind them are real reads.
const drift = { feed: "design-systems-collective", title: "Stopping drift between AI output and your design system", url: "https://www.designsystemscollective.com/drift-1", description: "" };
const layers = { feed: "bradfrost", title: "Figma MCP server can now generate design layers from VS Code", url: "https://bradfrost.com/blog/post/layers-2", description: "" };
feedArticles = [drift, layers];
const thinUrls = [drift.url, layers.url];
for (const engine of ["true", "false"]) {
  // off, shadow, a failed judge, and a judge that read no article: as today.
  for (const [mode, down, readable] of [["off", false, true], ["shadow", false, true], ["enforce", true, true], ["enforce", false, false]] as const) {
    setMode(mode);
    judgeDown = down;
    pageResponse = readable ? htmlPage : () => new Response("", { status: 404 });
    const empty = await run(engine);
    assert.equal(empty.result.mode, "candidateFallbackEmptySelection", `${mode} ${engine}`);
    assert.equal(dailyDigestStatusCode(empty.result, false), 503);
  }
  judgeDown = false;
  pageResponse = htmlPage;
  setMode("enforce");
  const read = await run(engine);
  assert.equal(read.result.mode, "liveGemini");
  assert.equal(dailyDigestStatusCode(read.result, false), 200);
  assert.ok(thinUrls.some((url) => read.html.includes(url)));
  assert.ok(read.result.editorialSelection.every(({ articleEvidence }) => articleEvidence));
  for (const { sourceExcerpts } of rankCandidates(rankPrompts[0])) {
    assert.deepEqual(sourceExcerpts, [dsQuote, aiQuote], "the judge's verified quotes are sent (PR-123)");
  }
  assert.ok(!read.html.includes(dsQuote));
  assert.ok(!rankPrompts[0].includes("for page"), "the rest of the body still stays out of the ranking prompt");
  assert.ok(!JSON.stringify([read.result.digest, read.result.editorialSelection]).includes(BODY_MARK));
  assert.ok(rankCandidates(rankPrompts[0]).every((item) => !("worthYourTimeScore" in item)), "teaser scores are not sent for an article that was read");
  for (const internal of ["JUDGE-REASON", "article text, not in the teaser", "lead evidence", "evidence in title/snippet"]) {
    assert.ok(!read.html.toLowerCase().includes(internal.toLowerCase()), `reader copy must not contain "${internal}"`);
  }
}

// --- Fixed claims (PR-114) ---

// The 2026-12-28 card. The title mentions neither metadata nor reuse, so the
// card keeps its own summary, as a card and in the fallback issue alike.
const FIGMA_CLAIM = "Figma metadata is shaping whether generated UI can reuse system components.";
feedArticles = [layers];
const plain = await run();
const card = plain.result.digest.editorsPick ?? plain.result.digest.resources[0];
assert.equal(card.url, layers.url);
assert.equal(card.summary, "Team 0 replaced prose guidance with testable contracts.");
assert.ok(plain.html.includes(card.summary));
rankDown = true;
const plainFallback = await run();
assert.ok(plainFallback.html.includes(layers.url));
rankDown = false;
for (const { html } of [plain, plainFallback]) {
  for (const absent of [FIGMA_CLAIM, "Makes the thesis concrete:", "Reveals how Figma metadata affects"]) assert.ok(!html.includes(absent), absent);
}
feedArticles = [drift, layers];

const claimOf = (title: string, snippet = "") => supportedClaimFor({ title, snippet, cleanSummary: snippet });
assert.equal(claimOf(layers.title), "");
assert.equal(claimOf("Figma component metadata decides what generated code can reuse"), FIGMA_CLAIM);
assert.equal(claimOf(lead.title, lead.description), "Component metadata is becoming executable knowledge for agents.");
assert.equal(claimOf(accessibility.title, accessibility.description), "Accessibility is becoming part of AI-assisted Design System verification.");
assert.equal(claimOf(tokenArticle.title, tokenArticle.description), "Token intent is becoming operational context, not naming convention.");
// One word is not a match: a review is not a QA rule, and LLM tokens are not design tokens.
for (const title of ["An agent wrote my performance review", "Cut the tokens your agent sends as context", "A latest-docs roundup", "Accessibility at our company", "Governance without software"]) {
  assert.equal(claimOf(title), "", title);
}
// A claim the article does support is still printed.
assert.ok(allKept.html.includes("Accessibility is becoming part of AI-assisted Design System verification."));

// --- Empty selection (PR-104) ---

// The model publishes nothing: an empty issue is never sent as a success.
omittedTitles = [drift.title, layers.title];
const unpublished = await run();
assert.equal(unpublished.result.synthesisMode, "candidateFallback");
assert.equal(dailyDigestStatusCode(unpublished.result, false), 503);
omittedTitles = [];

// The judge kept a teaser, without reading the article: reported in shadow,
// used in enforce, as the Editor's Pick and nothing else.
const TEASER = `${BODY_MARK}, and an agent reads that contract over MCP before it writes any React code.`;
const teaserOnly = { ...drift, title: "What agents read before they write UI", url: "https://www.designsystemscollective.com/teaser-3", description: TEASER.replace("MCP", "our") };
const practiceOnly = { ...drift, title: "How we retired forty design system components", url: "https://www.designsystemscollective.com/practice-4", description: "" };
aiQuote = "an agent reads that contract over our";
dsQuote = BODY_MARK;
pageResponse = () => new Response("", { status: 404 });
feedArticles = [teaserOnly];
for (const engine of ["true", "false"]) {
  setMode("shadow");
  const reported = await run(engine);
  assert.equal(dailyDigestStatusCode(reported.result, false), 503);
  assert.equal(reported.debug.judge.emptySelection?.pickUrl, teaserOnly.url);
  assert.equal(reported.debug.judge.emptySelection?.applied, false);
  assert.ok(logged.some((line) => line.includes("[selection] EMPTY, but the relevance judge kept 1 item(s)")));

  setMode("enforce");
  const guarded = await run(engine);
  assert.equal(guarded.result.mode, "liveGemini");
  assert.equal(guarded.debug.judge.emptySelection?.applied, true);
  assert.equal(guarded.result.digest.editorsPick?.url, teaserOnly.url);
  assert.deepEqual(guarded.result.digest.resources, []);
}

// A keep without AI cannot be published, so the issue stays empty and says why.
pageResponse = htmlPage;
feedArticles = [practiceOnly];
const refused = await run("true");
assert.equal(refused.result.mode, "candidateFallbackEmptySelection");
assert.equal(dailyDigestStatusCode(refused.result, false), 503);
assert.equal(refused.debug.judge.emptySelection?.pickUrl, null);
assert.match(refused.debug.judge.emptySelection?.refusals[0].reason ?? "", /no AI evidence/);
feedArticles = articles;

process.stdout.write("Judge wiring test passed.\n");
