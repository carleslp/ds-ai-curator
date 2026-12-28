import assert from "node:assert/strict";
import type { DailyDigestResult, GetDailyDigestOptions } from "./digestService.js";
import { readThesisLedger } from "./thesisLedger.js";
import { isDryRun } from "./digestResponse.js";
import debugHandler from "../api/debug-digest.js";
import dailyHandler from "../api/daily-digest.js";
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
const more = ["Design Systems Collective", "UX Collective", "Medium Design Systems", "Medium Figma"].map((source, index) => ({
  title: `Agents reading design system contracts, part ${index + 1}`, source,
  url: `https://example.com/${index + 1}/agents-reading-design-system-contracts`, snippet: "AI agents and design system component contracts over MCP."
}));
const articles = [checks, styleDictionary, bradFrost, sparkbox, github, sidebar, ...more];
const cards = [github, bradFrost, sparkbox, sidebar];

const daysAgo = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
const DS_QUOTE = "Every design system component publishes a contract that names its variants";
const AI_QUOTE = "an agent reads that contract over MCP before it writes any code";
let githubAge = 5;
const page = (url: string) =>
  `<html><head>${url === github.url ? `<meta property="article:published_time" content="${daysAgo(githubAge)}">` : ""}</head><body><article><h1>Post</h1>${`<p>${DS_QUOTE}, and ${AI_QUOTE} for the page.</p>`.repeat(6)}</article></body></html>`;

process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = "test-key";
process.env.DIGEST_API_KEY = "test-digest-key"; // VERCEL=1 makes the routes fail closed without one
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

// One module instance, as in one server process: what a run writes, the next run reads.
const { getDailyDigest } = (await import("./digestService.js")) as { getDailyDigest: (o?: GetDailyDigestOptions) => Promise<DailyDigestResult> };
async function run(options?: GetDailyDigestOptions) {
  judgePrompts = [];
  rankPrompts = [];
  resetJudgePacing();
  const result = await getDailyDigest(options);
  const shown = [result.digest.editorsPick, ...result.digest.resources].filter(Boolean).map((card) => card!.url);
  return { result, shown, lead: result.leadSignal?.resourceUrl ?? null, debug: buildDebugResponse(result) };
}
const ledgerCount = async () => (await readThesisLedger()).length;

// --- persist:false never writes (PR-149) ---
const before = await ledgerCount();
const dryA = await run({ persist: false });
const dryB = await run({ persist: false });
assert.equal(dryA.result.mode, "liveGemini");
assert.ok(dryA.shown.length >= 3, "the fixture shows several articles");
assert.deepEqual(dryB.shown, dryA.shown, "a second dry run shows the same articles");
assert.equal(dryB.lead, dryA.lead, "and the same lead");
assert.equal(await ledgerCount(), before, "no ledger entry was written");
assert.equal(dryA.debug.ledgerPersisted, false);
assert.equal(dryB.debug.thesisLedgerEntryCount, before);
assert.ok(dryA.debug.thesisLedgerEnabled, "the ledger is still read");

// --- routes ---
type Res = { headers: Record<string, string>; code: number; body: unknown; setHeader(n: string, v: string): void; status(c: number): Res; json(b: unknown): void };
const res = (): Res => {
  const r: Res = { headers: { "x-digest-key": "test-digest-key" }, code: 0, body: null, setHeader: (n, v) => void (r.headers[n] = v), status: (c) => ((r.code = c), r), json: (b) => void (r.body = b) };
  return r;
};
const countBefore = await ledgerCount();
const debugRes = res();
await debugHandler({ method: "GET", headers: { "x-digest-key": "test-digest-key" } }, debugRes);
assert.equal(debugRes.code, 200);
assert.equal((debugRes.body as { ledgerPersisted: boolean }).ledgerPersisted, false);
assert.equal(await ledgerCount(), countBefore, "debug-digest never writes");
const dryRes = res();
await dailyHandler({ method: "GET", headers: { "x-digest-key": "test-digest-key" }, query: { dryRun: "true" } }, dryRes);
assert.equal(await ledgerCount(), countBefore, "daily-digest?dryRun=true never writes");
const dryRes1 = res();
await dailyHandler({ method: "GET", headers: { "x-digest-key": "test-digest-key" }, query: { dryRun: ["1"] } }, dryRes1);
assert.equal(await ledgerCount(), countBefore, "daily-digest?dryRun=1 never writes");
const realRes = res();
await dailyHandler({ method: "GET", headers: { "x-digest-key": "test-digest-key" }, query: {} }, realRes);
assert.equal(await ledgerCount(), countBefore + 1, "without the flag daily-digest writes");
assert.equal((realRes.body as { debug: { ledgerPersisted: boolean } }).debug.ledgerPersisted, true);
for (const [value, expected] of [["1", true], ["true", true], [["1"], true], ["0", false], ["false", false], ["", false], [undefined, false]] as const) {
  assert.equal(isDryRun(value as string | string[] | undefined), expected, `dryRun=${JSON.stringify(value)}`);
}

// --- persist:true keeps today's continuity (PR-149) ---
// The real route call above published; what it showed is now history.
const dryC = await run({ persist: false });
const dryD = await run({ persist: false });
assert.deepEqual(dryD.shown, dryC.shown);
assert.notDeepEqual(dryC.shown, dryA.shown, "a published article is suppressed in the next issue, as before");
assert.equal(dryC.debug.thesisLedgerEntryCount, countBefore + 1, "the ledger the dry run reads includes the real run");
assert.equal(await ledgerCount(), countBefore + 1);
const third = await run();
assert.deepEqual(third.shown, dryC.shown, "a dry run previews exactly what the next real run shows");
assert.equal(third.debug.ledgerPersisted, true);
assert.equal(await ledgerCount(), countBefore + 2);
assert.equal(third.debug.thesisLedgerEntryCount, countBefore + 2);

report("Dry run test passed.");
