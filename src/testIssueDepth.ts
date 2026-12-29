import assert from "node:assert/strict";
import type { DailyDigestResult } from "./digestService.js";
import { resetJudgePacing } from "./relevanceJudge.js";
import { buildDebugResponse, dailyDigestStatusCode } from "./digestResponse.js";
import { renderEmail } from "./emailTemplate.js";
import { loadLiveRejections } from "./liveRejections.js";
import { curatedSources } from "./sources.js";

// The live run of 2026-12-28, which showed one nine-month-old article and no
// Editor's Pick. The real pipeline runs with only the network mocked. Titles and
// teasers come from the live fixture; page text, dates and verdicts are invented.
const live = (id: string) => {
  const { title, source, url, snippet } = loadLiveRejections().find((item) => item.id === id)!;
  return { title, source, url, snippet };
};
const checks = live("live-01"); // no AI in the title or teaser
const styleDictionary = live("live-11");
const bradFrost = live("live-15");
// live-22 is Brad Frost's own article (PR-136), so a second source needs an article
// that is not in the fixture. Made up, with the old teaser; the judge is mocked.
const sparkbox = {
  title: "Letting AI & Design Systems share one contract", source: "Sparkbox Foundry",
  url: "https://sparkbox.com/foundry/letting-ai-design-systems-share-one-contract", snippet: "A new article."
};
const github = live("live-24");
const sidebar = live("live-25");
const articles = [checks, styleDictionary, bradFrost, sparkbox, github, sidebar];
const cards = [github, bradFrost, sparkbox, sidebar];

const daysAgo = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const DS_QUOTE = "Every design system component publishes a contract that names its variants";
const AI_QUOTE = "an agent reads that contract over MCP before it writes any code";
let githubAge = 297;
const page = (url: string) =>
  `<html><head>${url === github.url ? `<meta property="article:published_time" content="${daysAgo(githubAge)}">` : ""}</head><body><article><h1>Post</h1>${`<p>${DS_QUOTE}, and ${AI_QUOTE} for the page.</p>`.repeat(6)}</article></body></html>`;

process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = "test-key";
process.env.THESIS_ENGINE = "true";
process.env.RELEVANCE_JUDGE = "enforce";
for (const name of ["OPENAI_API_KEY", "CURATOR_MAX_AGE_DAYS", "CURATOR_ALLOW_DATELESS"]) delete process.env[name];

let judgePrompts: string[] = [];
let rankPrompts: string[] = [];
// The judge's verdict on every article, per time it is asked; the last repeats.
let verdictsInTurn = ["keep"];
let omitted: string[] = [];
const ownSignals = ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."];
let supportingSignals = ownSignals;
let rankDown = false;
let theSignal = "Component contracts now decide whether agents reuse a system. Teams that write them down review less.";

// Changes the mocked model makes to its card for one article, by title.
let rewritten: Record<string, object> = {};

type Ranked = { title: string; source: string; url: string; sourceExcerpts?: string[] };
const sent = (): Ranked[] => rankPrompts.flatMap((prompt) => JSON.parse(prompt.slice(prompt.lastIndexOf("Candidates:\n") + 12)));

const verdictsFor = (prompt: string) =>
  [...prompt.matchAll(/^<<<UNTRUSTED_ITEM (\d+)>>>$/gm)].map(([, id]) => ({
    id: Number(id), dsQuote: DS_QUOTE, aiQuote: AI_QUOTE, dsSubstance: 4, aiOrPracticeSubstance: 4, specificity: 4, audienceFit: 4, reason: "JUDGE-REASON", verdict: verdictsInTurn[Math.min(judgePrompts.length, verdictsInTurn.length) - 1]
  }));
const issueFor = (candidates: Ranked[]) => ({
  date: "", trend_summary: "Contracts replace prose.", theSignal,
  supportingSignals,
  nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
  needsMoreSources: false,
  resources: candidates.filter(({ title }) => !omitted.includes(title)).map(({ title, source, url }) => ({
    title, source, url, type: "Article", published_date: "2026-03-06",
    summary: `What ${source} found about AI agents.`,
    design_system_angle: "Design system documentation consumed by AI agents.",
    why_it_matters_to_our_team: `Moves the choices ${source} describes out of reviewer heads.`,
    why_selected: "Clear practice.", expected_impact_on_workflow: "Reviewers check contracts first.",
    who_should_read: "Designer", estimated_reading_time: "6 min", ignore_risk: `Agents keep guessing about ${source}.`,
    impact_score: 4, affected_workflow_areas: ["Figma"], directDesignSystemEvidence: "design system and AI agents",
    relevance_score: 5, worth_your_time_score: 5, ...rewritten[title]
  }))
});

const sourceByUrl = new Map(curatedSources.map((source) => [source.url, source]));
globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
    const judging = prompt.startsWith("You are a strict relevance judge");
    (judging ? judgePrompts : rankPrompts).push(prompt);
    if (rankDown && !judging) return new Response("bad request", { status: 400 });
    const text = JSON.stringify(judging ? verdictsFor(prompt) : issueFor(sent()));
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  }
  if (articles.some((article) => article.url === url)) return new Response(page(url), { headers: { "content-type": "text/html" } });
  const source = sourceByUrl.get(url);
  const items = articles.filter((article) => article.source === source?.name);
  if (items.length === 0) return new Response("", { status: 404 });
  return new Response(
    source!.kind === "html"
      ? items.map((item) => `<article><a href="${item.url}"><h3>${item.title}</h3></a><p>${item.snippet}</p></article>`).join("")
      : `<rss>${items.map((item) => `<item><title>${item.title.replace(/&/g, "&amp;")}</title><link>${item.url}</link><pubDate>${daysAgo(5)}</pubDate><description>${item.snippet}</description></item>`).join("")}</rss>`
  );
}) as typeof fetch;

const report = console.log;
console.log = console.warn = console.error = () => undefined;

let runs = 0;
async function run() {
  judgePrompts = [];
  rankPrompts = [];
  resetJudgePacing();
  // A fresh copy each time: the module remembers what earlier runs published.
  const service = `./digestService.js?run=${(runs += 1)}`;
  const result: DailyDigestResult = await (await import(service)).getDailyDigest();
  const html = renderEmail(result.digest);
  return {
    result,
    html,
    ranked: sent(),
    prompt: rankPrompts.join(),
    debug: buildDebugResponse(result),
    pick: result.digest.editorsPick?.source ?? null,
    others: result.digest.resources.map(({ source }) => source)
  };
}
const outcome = ({ pick, others }: { pick: string | null; others: string[] }) =>
  `${others.length + (pick ? 1 : 0)} article(s): ${[...(pick ? [`${pick} (Pick)`] : []), ...others].join(", ")}`;

// --- Dates from the article page (PR-118) ---

const issue = await run();
assert.equal(issue.result.mode, "liveGemini");
assert.ok(!issue.html.includes(github.url), "an article its own page dates nine months ago stays out");
assert.ok(!judgePrompts.join().includes(github.title), "and costs no judge call");
assert.ok(!JSON.stringify(issue.result.learningRecommendation).includes(github.url), "nor does it return as Recommended Reading");
assert.equal(issue.debug.pipelineCounts.staleDroppedCount, 1);
assert.equal(issue.debug.pipelineCounts.datedFromPageCount, 1);

// A recent one stays, and its card shows the date from its page.
githubAge = 5;
const recent = await run();
assert.ok(recent.html.includes(github.url));
assert.equal(recent.debug.pipelineCounts.staleDroppedCount, 0);
const githubCard = [recent.result.digest.editorsPick, ...recent.result.digest.resources].find((card) => card?.url === github.url);
assert.equal(githubCard?.published_date, daysAgo(5).slice(0, 10));

// --- Source category (PR-119) ---

// An essay by a practitioner can be the Pick. A changelog entry still cannot.
assert.equal(issue.pick, bradFrost.source);
assert.equal(issue.result.editorialSelection.find(({ url }) => url === bradFrost.url)?.sourceCategory, "Official", "only the Pick check reads the declared category");
assert.notEqual(recent.pick, github.source);

// --- Pick from the next article (PR-120) ---

// GitHub Blog leads this issue and is refused, so the next article is tried. The
// refused lead stays, as the first card.
assert.equal(recent.result.leadSignal?.resourceUrl, github.url);
assert.equal(recent.pick, sidebar.source);
assert.equal(recent.others[0], github.source);
const pickCard = recent.result.digest.editorsPick!;
assert.equal(pickCard.title, sidebar.title, "the Pick is not described with the lead's title or claim");
assert.equal(pickCard.summary, "What Sidebar found about AI agents.");
assert.ok(!pickCard.why_selected?.includes(github.title));

// With no other article to try, there is still no Pick.
omitted = [sidebar.title, bradFrost.title, sparkbox.title];
const refused = await run();
assert.equal(refused.pick, null);
assert.deepEqual(refused.others, [github.source]);
omitted = [];

// --- Articles from other stories (PR-121) ---

// Each kept article formed a story of its own, and only the strongest one shipped.
const sources = (list: { source: string }[]) => list.map(({ source }) => source).sort();
assert.deepEqual(sources(issue.ranked), sources([bradFrost, sparkbox, sidebar]));
assert.deepEqual([issue.pick, ...issue.others].sort(), sources([bradFrost, sparkbox, sidebar]));
assert.deepEqual(sources(recent.ranked), sources(cards), "four at most");
// The checks before this one still apply: no AI, or a patch note, is not sent.
for (const { title } of [checks, styleDictionary]) assert.ok(!issue.ranked.some((item) => item.title === title), title);
// They take no part in the thesis.
assert.deepEqual(issue.result.leadSignal?.evidence.map(({ resourceRef }) => resourceRef.url), [bradFrost.url]);
assert.ok(!issue.html.includes("another story"));

// The model decides which connect, and a signal citing one it left out goes too.
githubAge = 297;
omitted = [sparkbox.title];
supportingSignals = ["Variant rules moved into metadata.", "The Sparkbox Foundry article warns about review time.", "The Sidebar article says drift starts early."];
const connected = await run();
assert.deepEqual([connected.pick, ...connected.others].sort(), sources([bradFrost, sidebar]));
assert.deepEqual(connected.debug.omittedByModel.map(({ url }) => url), [sparkbox.url]);
assert.ok(!connected.html.includes("Sparkbox Foundry") && connected.html.includes(supportingSignals[2]));
omitted = [];
supportingSignals = ownSignals;

// Without a model answer nothing has checked that they connect.
rankDown = true;
const fallback = await run();
assert.equal(fallback.result.mode, "candidateFallback");
assert.deepEqual([fallback.pick, ...fallback.others].filter(Boolean), [bradFrost.source]);
rankDown = false;

// --- The Signal names only what is shown (PR-122) ---

const ownSignal = theSignal;
omitted = [sparkbox.title];
theSignal = "Component contracts now decide whether agents reuse a system. The Sparkbox Foundry article shows how teams write them.";
const trimmed = await run();
assert.ok(trimmed.html.includes("Component contracts now decide whether agents reuse a system."));
assert.ok(!trimmed.html.includes("Sparkbox Foundry"));
assert.equal(trimmed.result.editorialWritingLayer.carriedSections?.theSignal.status, "repaired");
assert.equal(trimmed.result.degraded, false);
// With the article shown, the same Signal is published whole.
omitted = [];
theSignal = "Brad Frost says component contracts decide whether agents reuse a system. The Sparkbox Foundry article shows how teams write them.";
const whole = await run();
assert.ok(whole.html.includes(theSignal), "the Pick and one other article (PR-166)");
assert.deepEqual(whole.result.editorialWritingLayer.carriedSections?.theSignal.pickAnchor, { pick: bradFrost.title, otherArticles: [sparkbox.title], anchored: true });
// Nothing left: the section is missing and the run says so. Never a template.
omitted = [sparkbox.title];
theSignal = "The Sparkbox Foundry article shows how teams write contracts.";
const unsigned = await run();
assert.equal(unsigned.result.digest.theSignal, "");
assert.equal(unsigned.result.degraded, true);
assert.match(unsigned.result.degradedReason, /theSignal/);
omitted = [];
theSignal = ownSignal;

// --- Source excerpts (PR-123) ---

// The model writes from the title, the teaser and the sentences the judge quoted.
for (const { sourceExcerpts, title } of issue.ranked) assert.deepEqual(sourceExcerpts, [DS_QUOTE, AI_QUOTE], title);
for (const internal of ["JUDGE-REASON", "dsQuote", "audienceFit"]) assert.ok(!issue.prompt.includes(internal), internal);

// --- The check on the model's answer (PR-126) ---

// The live failure: the model described an article the judge had read without an
// AI keyword and scored it low, and its whole answer was thrown away.
const drift = {
  summary: "Where drift starts.", design_system_angle: "Design system maintenance.",
  directDesignSystemEvidence: "The design system drifts from its code.", relevance_score: 1, worth_your_time_score: 1
};
rewritten = { [sidebar.title]: drift };
const kept = await run();
assert.equal(kept.result.mode, "liveGemini");
assert.equal(kept.result.degraded, false);
assert.deepEqual([kept.pick, ...kept.others].sort(), sources([bradFrost, sparkbox, sidebar]));

// One refused article does not take the answer with it (PR-127), and nothing in
// the issue cites it.
rewritten = { [sparkbox.title]: { directDesignSystemEvidence: " " } };
supportingSignals = [ownSignals[0], ownSignals[1], "The Sparkbox Foundry article says drift starts early."];
theSignal = "Component contracts now decide whether agents reuse a system. The Sparkbox Foundry article dates the drift.";
const dropped = await run();
assert.equal(dropped.result.mode, "liveGemini");
assert.deepEqual([dropped.pick, ...dropped.others].sort(), sources([bradFrost, sidebar]));
assert.deepEqual(dropped.debug.resourceDrops.map(({ url }) => url), [sparkbox.url]);
assert.equal(dropped.result.degraded, true);
assert.equal(dailyDigestStatusCode(dropped.result, false), 200);
assert.deepEqual(dropped.debug.omittedByModel, [], "dropped here, not left out by the model");
assert.ok(dropped.html.includes("Component contracts now decide") && !dropped.html.includes("The Sparkbox Foundry article"));
rewritten = {};
supportingSignals = ownSignals;
theSignal = ownSignal;

// --- Contested verdicts (PR-141) ---

// The live failure: the judge called these borderline on one run and keep on the
// next, and with no keep the issue fell back (HTTP 503). Now it is outvoted.
verdictsInTurn = ["borderline", "keep", "keep"];
const unlucky = await run();
assert.equal(unlucky.result.mode, "liveGemini");
assert.equal(dailyDigestStatusCode(unlucky.result, false), 200);
assert.equal(unlucky.pick, issue.pick);
assert.deepEqual(unlucky.others, issue.others);
// Twice borderline stays borderline, and still falls back.
verdictsInTurn = ["borderline"];
assert.equal((await run()).result.mode, "candidateFallbackEmptySelection");
verdictsInTurn = ["keep"];

// --- The Pick is named to the model (PR-166) ---

const featured = (prompt: string) => prompt.match(/This issue features (".*") \((.*)\)\. Return it/)?.[2];
assert.equal(featured(issue.prompt), issue.pick);
// GitHub Blog leads that issue and cannot be its Pick, so the next article is named.
assert.equal(featured(recent.prompt), recent.pick);
assert.notEqual(recent.ranked[0].source, recent.pick);

report(`2026-12-28 as it was: ${outcome(issue)}`);
report(`With the GitHub article five days old: ${outcome(recent)}`);
report("Issue depth test passed.");
