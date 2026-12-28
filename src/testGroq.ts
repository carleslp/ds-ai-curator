import assert from "node:assert/strict";
import { getDailyDigest } from "./digestService.js";
import { buildDebugResponse } from "./digestResponse.js";

// PR-115: Groq as an optional failover for the ranking step. The real pipeline
// runs with only the network mocked: feeds, article pages, Gemini and Groq.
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
  `<html><body><article><h1>Article ${n}</h1>${`<p>${BODY_MARK}, and an agent reads that contract over MCP before it writes any React code for page ${n}.</p>`.repeat(6)}${n === 1 ? THESIS_TEXT : ""}</article></body></html>`;

const GROQ_KEY = "gsk_test-secret-groq-key-999";
const GEMINI_KEY = "test-gemini-key";
process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = GEMINI_KEY;
process.env.RECOMMENDED_READING_FETCH_BODIES = "false";
process.env.RELEVANCE_JUDGE = "off";
delete process.env.OPENAI_API_KEY;
delete process.env.GROQ_MODEL;

type RankCandidate = { title: string; source: string; url: string };
type GroqCall = { url: string; headers: Record<string, string>; body: any };
let geminiCalls = 0;
let groqCalls: GroqCall[] = [];
let geminiMode: "ok" | "down" = "ok";
// What the mocked Groq does: a function of the prompt, or a ready Response.
let groqAnswer: (prompt: string) => Response = () => new Response("unset", { status: 500 });
const pageResponse = (_index: number) => new Response("", { status: 404 });
const omittedTitles: string[] = [];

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

const geminiReply = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }));
const groqReply = (text: string, finish = "stop") =>
  new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { role: "assistant", content: text } }] }));

globalThis.fetch = (async (input: unknown, init?: { body?: unknown; headers?: unknown }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    geminiCalls += 1;
    if (geminiMode === "down") return new Response("bad request", { status: 400 });
    return geminiReply(rankReply(JSON.parse(String(init?.body)).contents[0].parts[0].text));
  }
  if (url.includes("api.groq.com")) {
    const body = JSON.parse(String(init?.body));
    groqCalls.push({ url, headers: init?.headers as Record<string, string>, body });
    const user = body.messages.find((message: { role: string }) => message.role === "user").content as string;
    return groqAnswer(user);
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
console.log = (...args: unknown[]) => void logged.push(args.join(" "));
console.warn = (...args: unknown[]) => void logged.push(args.join(" "));
console.error = (...args: unknown[]) => void logged.push(args.join(" "));

async function run() {
  geminiCalls = 0;
  groqCalls = [];
  logged.length = 0;
  const result = await getDailyDigest();
  return { result, debug: buildDebugResponse(result) };
}
const everywhere = (ran: { result: unknown; debug: unknown }) =>
  JSON.stringify(ran.result) + JSON.stringify(ran.debug) + logged.join("\n");

// Gemini is fine: Groq is never called, even with a key.
process.env.GROQ_API_KEY = GROQ_KEY;
const healthy = await run();
assert.equal(healthy.result.providerUsed, "gemini");
assert.equal(healthy.result.mode, "liveGemini");
assert.equal(healthy.result.synthesisMode, "live");
assert.equal(groqCalls.length, 0, "Groq is a failover, never the first call");

// Gemini down, Groq answers: Groq is used, and every attempt is on record.
geminiMode = "down";
groqAnswer = (prompt) => groqReply(rankReply(prompt));
const failover = await run();
assert.equal(failover.result.providerUsed, "groq");
assert.equal(failover.result.mode, "liveGroq");
assert.equal(failover.result.synthesisMode, "providerFallback");
assert.equal(failover.result.degraded, false, "same rule as OpenAI->Gemini: a clean answer from a later provider is not degraded");
assert.deepEqual(
  failover.result.providerAttempts.map(({ provider, status }) => `${provider}:${status}`),
  ["gemini:failed", "groq:success"]
);
assert.deepEqual(failover.result.providerFailures.map(({ provider }) => provider), ["gemini"]);
assert.ok(failover.result.digest.resources.length + (failover.result.digest.editorsPick ? 1 : 0) > 0);
assert.equal(failover.result.digest.resources.length + (failover.result.digest.editorsPick ? 1 : 0), healthy.result.digest.resources.length + (healthy.result.digest.editorsPick ? 1 : 0), "same content as the primary path");
assert.equal(groqCalls.length, 1);
const [call] = groqCalls;
assert.equal(call.url, "https://api.groq.com/openai/v1/chat/completions");
assert.equal(call.headers.Authorization, `Bearer ${GROQ_KEY}`);
assert.ok(!call.url.includes(GROQ_KEY) && !/[?&]key=/.test(call.url), "key never in the URL");
assert.equal(call.body.model, "llama-3.3-70b-versatile");
assert.deepEqual(call.body.response_format, { type: "json_object" });
assert.ok(call.body.messages[0].content.includes('"trend_summary"'), "the schema reaches a json_object call");
assert.ok(!everywhere(failover).includes(GROQ_KEY), "key must not appear in telemetry or logs");
assert.equal(buildDebugResponse(failover.result).providerUsed, "groq");

// GROQ_MODEL is honoured.
process.env.GROQ_MODEL = "llama-3.1-8b-instant";
await run();
assert.equal(groqCalls[0].body.model, "llama-3.1-8b-instant");
delete process.env.GROQ_MODEL;

// Both down: the existing deterministic fallback, degraded, every failure kept.
groqAnswer = () => new Response("upstream down", { status: 400 });
const bothDown = await run();
assert.equal(bothDown.result.mode, "candidateFallback");
assert.equal(bothDown.result.synthesisMode, "candidateFallback");
assert.equal(bothDown.result.degraded, true);
assert.equal(bothDown.result.providerUsed, null);
assert.ok(bothDown.result.degradedReason.length > 0);
assert.deepEqual(bothDown.result.providerAttempts.map(({ provider, status }) => `${provider}:${status}`), ["gemini:failed", "groq:failed"]);
assert.deepEqual(bothDown.result.providerFailures.map(({ provider }) => provider), ["gemini", "groq"]);
assert.match(bothDown.result.providerFailures[1].error, /HTTP 400/);

// Groq invalid JSON: rejected, not patched.
for (const text of ['{"date": "2026-12-28", "resources": [', "Sure! Here is your digest.", "[]", "{}"]) {
  groqAnswer = () => groqReply(text);
  const bad = await run();
  assert.equal(bad.result.providerUsed, null, `Groq text ${JSON.stringify(text)} must not be used`);
  assert.equal(bad.result.degraded, true);
  assert.equal(bad.result.providerFailures[1]?.provider, "groq");
  assert.equal(groqCalls.length, 1, "an invalid answer is not retried or patched");
  assert.ok(!bad.result.providerFailures[1].error.includes("Sure! Here"), "model text stays out of telemetry");
}
// A cut-off answer is rejected too.
groqAnswer = (prompt) => groqReply(rankReply(prompt), "length");
const cut = await run();
assert.equal(cut.result.providerUsed, null);
assert.match(cut.result.providerFailures[1].error, /cut off/);

// The key echoed by the provider never reaches telemetry or logs.
groqAnswer = () => new Response(`Invalid API Key ${GROQ_KEY} (Authorization: Bearer ${GROQ_KEY})`, { status: 401 });
const echoed = await run();
assert.equal(echoed.result.providerFailures[1].provider, "groq");
assert.ok(echoed.result.providerFailures[1].error.includes("[REDACTED]"));
assert.ok(!everywhere(echoed).includes(GROQ_KEY));
groqAnswer = () => {
  throw new TypeError(`connect failed Bearer ${GROQ_KEY}`);
};
const thrown = await run();
assert.ok(!everywhere(thrown).includes(GROQ_KEY));
assert.equal(thrown.result.providerFailures[1].provider, "groq");

// No GROQ_API_KEY (unset or blank): zero Groq calls, today's behaviour.
for (const value of [undefined, "", "  "]) {
  if (value === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = value;
  const inert = await run();
  assert.equal(groqCalls.length, 0);
  assert.deepEqual(inert.result.providerAttempts.map(({ provider }) => provider), ["gemini"]);
  assert.equal(inert.result.degraded, true);
}

// Groq is never primary: with only GROQ_API_KEY configured nothing is called.
process.env.GROQ_API_KEY = GROQ_KEY;
delete process.env.GEMINI_API_KEY;
const groqOnly = await run();
assert.equal(groqCalls.length, 0);
assert.equal(geminiCalls, 0);
assert.equal(groqOnly.result.providerUsed, null);
assert.equal(groqOnly.result.degraded, true);

process.stdout.write("Groq failover tests passed.\n");
