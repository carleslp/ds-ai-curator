import assert from "node:assert/strict";
import type { CandidateResource } from "./collectCandidates.js";
import { getDailyDigest } from "./digestService.js";
import { buildDebugResponse } from "./digestResponse.js";
import { renderEmail } from "./emailTemplate.js";
import { loadShortlistBodies } from "./shortlistBodies.js";

// Runs the real pipeline with only the network mocked: feeds, article pages and
// Gemini. Covers how article bodies and the relevance judge are wired in.
type Article = { feed: string; title: string; url: string; description: string };
const articles: Article[] = [
  { feed: "design-systems-collective", title: "MCP servers for component metadata", url: "https://medium.com/design-systems-collective/a1", description: "AI agents read design system component metadata through MCP; workflow and implementation notes." },
  { feed: "uxdesign.cc", title: "Accessibility checks for MCP generated screens", url: "https://uxdesign.cc/b2", description: "Accessibility of AI design system output using MCP metadata; workflow checklist." },
  { feed: "bradfrost", title: "Token semantics agents can follow over MCP", url: "https://bradfrost.com/blog/post/c3", description: "Semantic tokens in a design system exposed to AI via MCP metadata; workflow implementation." }
];
const BODY_MARK = "Every component publishes a contract that names its variants";
const page = (n: number) =>
  `<html><body><article><h1>Article ${n}</h1>${`<p>${BODY_MARK}, and an agent reads that contract over MCP before it writes any React code for page ${n}.</p>`.repeat(6)}</article></body></html>`;

process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = "test-key";
process.env.RECOMMENDED_READING_FETCH_BODIES = "false";
delete process.env.OPENAI_API_KEY;
delete process.env.BODY_FETCH_BUDGET_MS;

type RankCandidate = { title: string; source: string; url: string };
let rankPrompts: string[] = [];
let pageResponse: (index: number) => Response | Promise<Response> = () => new Response("", { status: 404 });

function rankReply(prompt: string): string {
  const candidates: RankCandidate[] = JSON.parse(prompt.slice(prompt.lastIndexOf("Candidates:\n") + "Candidates:\n".length));
  return JSON.stringify({
    date: "2026-12-28",
    trend_summary: "Contracts replace prose.",
    theSignal: "Component contracts now decide whether agents reuse a system. Teams that write them down review less.",
    supportingSignals: ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."],
    nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
    needsMoreSources: false,
    resources: candidates.map(({ title, source, url }, index) => ({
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

const geminiReply = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }));

globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
    rankPrompts.push(prompt);
    return geminiReply(rankReply(prompt));
  }
  const index = articles.findIndex((article) => article.url === url);
  if (index >= 0) return pageResponse(index);
  const items = articles
    .filter(({ feed }) => url.includes(feed) && url.includes("feed"))
    .map(({ title, url: link, description }) =>
      `<item><title>${title}</title><link>${link}</link><pubDate>${new Date(Date.now() - 5 * 864e5).toUTCString()}</pubDate><description>${description}</description></item>`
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
assert.deepEqual(counts, { attempted: 3, ok: 0, blocked: 0, budgetSkipped: 0, failed: 3 });
assert.deepEqual(failures.map(({ reason }) => reason), ["http-404", "http-404", "http-404"]);
assert.ok(logged.some((line) => line.includes("[bodyFetch] 3/3 bodies missing")), "missing bodies must be logged");

// Readable, refused and walled pages are counted apart.
pageResponse = (n) =>
  n === 0 ? htmlPage(n)
  : n === 1 ? new Response("", { status: 403 })
  : new Response("<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>", { headers: { "content-type": "text/html" } });
const mixed = await run();
assert.equal(mixed.debug.bodyFetch.ok, 1);
assert.equal(mixed.debug.bodyFetch.blocked, 2);

// Every body readable: nothing downstream sees it, so the issue is identical.
pageResponse = htmlPage;
const withBodies = await run();
assert.equal(withBodies.debug.bodyFetch.ok, 3);
assert.deepEqual(withBodies.debug.bodyFetch.failures, []);
assert.equal(withBodies.html, withoutBodies.html);
assert.deepEqual(withBodies.debug.editorialScores, withoutBodies.debug.editorialScores);
assert.deepEqual(rankPrompts, [rankPrompts[0]]);
assert.ok(!rankPrompts[0].includes(BODY_MARK), "bodies must not reach the ranking prompt");
assert.ok(!JSON.stringify(withBodies.result).includes(BODY_MARK), "bodies must not be stored on candidates");

// Budget spent: reported as such, and the run goes on.
process.env.BODY_FETCH_BUDGET_MS = "40";
pageResponse = () => new Promise<Response>(() => undefined);
const slow = await run();
assert.equal(slow.result.mode, "liveGemini");
assert.equal(slow.debug.bodyFetch.budgetSkipped, 3);
assert.ok(slow.debug.bodyFetch.durationMs < 2000);
delete process.env.BODY_FETCH_BUDGET_MS;
pageResponse = htmlPage;

// At most 15 fetches; every candidate is returned, in order; a crash fails open.
const many = Array.from({ length: 20 }, (_, n) => ({ url: `https://example.com/${n}` }) as CandidateResource);
let requested: string[] = [];
const loaded = await loadShortlistBodies(many, {
  fetchBodies: async (urls) => {
    requested = urls;
    return new Map(urls.map((url) => [url, { ok: true as const, url, finalUrl: url, status: 200, bodyCapped: false, text: "Body.", method: url.endsWith("/1") ? "og-description" as const : "article" as const, truncated: false }]));
  }
});
assert.equal(requested.length, 15);
assert.deepEqual(loaded.shortlist.map(({ candidate }) => candidate), many);
assert.equal(loaded.shortlist[0].articleBody, "Body.");
assert.equal(loaded.shortlist[1].articleBody, undefined, "a meta description is not the article");
assert.equal(loaded.shortlist[15].articleBody, undefined);
logged.length = 0;
const crashed = await loadShortlistBodies(many, { fetchBodies: async () => { throw new Error("boom"); } });
assert.equal(crashed.shortlist.length, 20);
assert.equal(crashed.telemetry.error, "boom");
assert.equal(crashed.telemetry.failed, 15);
assert.ok(logged[0].includes("boom"));

process.stdout.write("Judge wiring test passed.\n");
