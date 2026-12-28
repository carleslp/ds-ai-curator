import assert from "node:assert/strict";
import { getDailyDigest } from "./digestService.js";
import { buildDebugResponse } from "./digestResponse.js";
import { forceGeminiFail } from "./groqConfig.js";
import { judgeCandidates, resetJudgePacing, type JudgeItem } from "./relevanceJudge.js";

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
// This suite is about failover wiring, not pacing: many runs in a second must
// not wait on the Groq token window (PR-143). testGroqLimiter covers pacing.
process.env.GROQ_TPM = "10000000";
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

let watchlist = ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."];
let signalText = "Component contracts now decide whether agents reuse a system. Teams that write them down review less.";
let supportingSignals = ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."];
function rankReply(prompt: string): string {
  const candidates = rankCandidates(prompt);
  return JSON.stringify({
    date: "2026-12-28",
    trend_summary: "Contracts replace prose.",
    theSignal: signalText,
    supportingSignals,
    nextWeekWatchlist: watchlist,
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
  if (url.includes("api.openai.com")) return new Response("down", { status: 400 });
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

const pipelineFetch = globalThis.fetch;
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
assert.equal(call.body.model, "openai/gpt-oss-120b");
assert.deepEqual(call.body.response_format, { type: "json_object" });
assert.ok(call.body.messages[0].content.includes('"trend_summary"'), "the schema reaches a json_object call");
assert.ok(!everywhere(failover).includes(GROQ_KEY), "key must not appear in telemetry or logs");
assert.equal(buildDebugResponse(failover.result).providerUsed, "groq");

// PR-163: after a failover, an optional section left out on purpose is still
// degraded in telemetry but does not block the send. Required content does.
// The model-written sections are carried only for Gemini, so the failover here
// is OpenAI -> Gemini.
const { dailyDigestStatusCode } = await import("./digestResponse.js");
const savedGeminiMode = geminiMode;
geminiMode = "ok";
process.env.OPENAI_API_KEY = "sk-test-openai";
process.env.THESIS_ENGINE = "true"; // carried sections need the thesis engine
process.env.VERCEL = "1"; // in-memory ledger
const openaiDown = await run();
assert.equal(openaiDown.result.providerUsed, "gemini");
assert.equal(openaiDown.result.synthesisMode, "providerFallback");
assert.equal(openaiDown.result.degraded, false);
assert.equal(openaiDown.result.degradedOnlyOptionalSections, false);
assert.deepEqual(openaiDown.result.optionalSectionsOmitted, []);
assert.equal(dailyDigestStatusCode(openaiDown.result, false), 200);
// Both items guess what a publisher will publish (PR-162), so the section is omitted.
watchlist = ["Check when Sidebar publishes deeper integration tutorials on token drift.", "Track whether Design Systems Collective publishes follow-up patterns on how agents parse component metadata."];
const noWatchlist = await run();
assert.equal(noWatchlist.result.synthesisMode, "providerFallback");
assert.equal(noWatchlist.result.degraded, true, "still degraded in telemetry");
assert.match(noWatchlist.result.degradedReason, /watchlist/);
assert.deepEqual(noWatchlist.result.optionalSectionsOmitted, ["watchlist"]);
assert.equal(noWatchlist.result.degradedOnlyOptionalSections, true);
assert.equal(noWatchlist.debug.degradedOnlyOptionalSections, true);
assert.equal(noWatchlist.debug.degraded, true);
assert.deepEqual(noWatchlist.result.providerAttempts.map(({ provider, status }) => `${provider}:${status}`), ["openAI:failed", "gemini:success"]);
assert.equal(noWatchlist.result.providerFailures.length, 1);
assert.equal(dailyDigestStatusCode(noWatchlist.result, false), 200);
watchlist = ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."];
// A required section that failed its contract still blocks.
signalText = "Proof: the qualified set had a match count of 3. Consequence: the score was high.";
const badSignal = await run();
assert.equal(badSignal.result.synthesisMode, "providerFallback");
assert.equal(badSignal.result.degraded, true);
assert.equal(badSignal.result.degradedOnlyOptionalSections, false);
assert.equal(dailyDigestStatusCode(badSignal.result, false), 503);
signalText = "Component contracts now decide whether agents reuse a system. Teams that write them down review less.";
delete process.env.OPENAI_API_KEY;
delete process.env.THESIS_ENGINE;
delete process.env.VERCEL;
geminiMode = savedGeminiMode;

// GROQ_MODEL is honoured.
process.env.GROQ_MODEL = "llama-3.1-8b-instant";
await run();
assert.equal(groqCalls[0].body.model, "llama-3.1-8b-instant");
delete process.env.GROQ_MODEL;

// PR-128: a model that refuses response_format is asked once more without it.
// Both requests are on record, and the answer passes the same checks.
const formatRefusal = () =>
  new Response(JSON.stringify({ error: { message: `response_format is not supported for this model ${GROQ_KEY}`, type: "invalid_request_error" } }), { status: 400 });
const unlessJsonMode = (answer: (prompt: string) => Response) => (prompt: string) =>
  groqCalls.at(-1)!.body.response_format ? formatRefusal() : answer(prompt);
groqAnswer = unlessJsonMode((prompt) => groqReply(rankReply(prompt)));
const plain = await run();
assert.equal(plain.result.providerUsed, "groq");
assert.deepEqual(groqCalls.map(({ body }) => "response_format" in body), [true, false]);
assert.deepEqual(groqCalls[1].body.messages, groqCalls[0].body.messages);
assert.deepEqual(
  plain.result.providerAttempts.map(({ provider, status }) => `${provider}:${status}`),
  ["gemini:failed", "groq:failed", "groq:success"]
);
assert.match(plain.result.providerAttempts[1].error ?? "", /HTTP 400.*response_format/);
assert.deepEqual(plain.result.providerFailures.map(({ provider }) => provider), ["gemini"], "Groq answered in the end");
assert.ok(!everywhere(plain).includes(GROQ_KEY));
// Once only, and an answer that is not the digest is still refused.
for (const answer of [formatRefusal, () => groqReply("Sure! Here is your digest."), () => groqReply("{}")]) {
  groqAnswer = unlessJsonMode(answer);
  const refused = await run();
  assert.equal(groqCalls.length, 2);
  assert.equal(refused.result.providerUsed, null);
  assert.deepEqual(refused.result.providerAttempts.map(({ provider, status }) => `${provider}:${status}`), ["gemini:failed", "groq:failed", "groq:failed"]);
}
// Any other 400 is not asked again (the retired default answered 404).
for (const status of [400, 404]) {
  groqAnswer = () => new Response("model_not_found", { status });
  await run();
  assert.equal(groqCalls.length, 1);
}

// PR-143: a 429 with Retry-After is waited out, the retry succeeds, and the
// wait is on the successful attempt as a note (an additive field).
{
  let seen = 0;
  groqAnswer = (prompt) =>
    ++seen === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "1" } }) : groqReply(rankReply(prompt));
  const waited = await run();
  assert.equal(waited.result.providerUsed, "groq");
  assert.equal(groqCalls.length, 2);
  const groqAttempt = waited.result.providerAttempts.find(({ provider, status }) => provider === "groq" && status === "success");
  assert.match(groqAttempt?.note ?? "", /waited 1\.0s for Groq's Retry-After/);
  assert.ok(!("note" in (failover.result.providerAttempts.find(({ provider }) => provider === "groq") ?? {})), "no note when nothing was waited");
}

// PR-147: a 413 that names its limit puts "Limit N, Requested M" (and nothing
// else of the body) in the failed attempt's note; the failure is recorded as usual.
{
  groqAnswer = () =>
    new Response(
      JSON.stringify({ error: { message: "Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 8179, please reduce your message size. secret-ish-detail" } }),
      { status: 413 }
    );
  const tooBig = await run();
  const attempt = tooBig.result.providerAttempts.find(({ provider }) => provider === "groq");
  assert.equal(attempt?.status, "failed");
  assert.equal(attempt?.note, "Limit 8000, Requested 8179");
  assert.match(attempt?.error ?? "", /HTTP 413/);
  assert.deepEqual(tooBig.result.providerFailures.map(({ provider }) => provider), ["gemini", "groq"]);
  assert.equal(tooBig.result.degraded, true);
}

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


// --- PR-116: the relevance judge falls back to Groq per chunk ---

const DS_QUOTE = "Our token pipeline publishes component metadata to Storybook.";
const AI_QUOTE = "An MCP agent reads that metadata before generating React code.";
const judgeItem = (n: number, overrides: Partial<JudgeItem> = {}): JudgeItem => ({
  url: `https://example.com/${n}`,
  title: `Article ${n}`,
  source: "Example",
  published_date: "2026-12-20",
  snippet: "A short teaser.",
  body: `Intro.  ${DS_QUOTE}\n${AI_QUOTE} Outro.`,
  ...overrides
});
const verdictEntry = (id: number, overrides: Record<string, unknown> = {}) => ({
  id, dsQuote: DS_QUOTE, aiQuote: AI_QUOTE, dsSubstance: 4, aiOrPracticeSubstance: 4, specificity: 4, audienceFit: 4,
  reason: "Concrete metadata pipeline.", verdict: "keep", ...overrides
});
// ids in the prompt are chunk-local, as in production.
const idsIn = (prompt: string) => [...prompt.matchAll(/^<<<UNTRUSTED_ITEM (\d+)>>>/gm)].map(([, id]) => Number(id));
const titlesIn = (prompt: string) => [...prompt.matchAll(/^Title: (.*)$/gm)].map(([, title]) => title);

let judgeGemini: (prompt: string) => Response = () => new Response("bad request", { status: 400 });
let judgeGroq: (prompt: string) => Response = () => new Response("unset", { status: 500 });
let judgeGeminiCalls = 0;
let judgeGroqCalls: GroqCall[] = [];
globalThis.fetch = (async (input: unknown, init?: { body?: unknown; headers?: unknown }) => {
  const url = String(input);
  const body = JSON.parse(String(init?.body));
  if (url.includes("generativelanguage")) {
    judgeGeminiCalls += 1;
    return judgeGemini(body.contents[0].parts[0].text);
  }
  judgeGroqCalls.push({ url, headers: init?.headers as Record<string, string>, body });
  return judgeGroq(body.messages.find((message: { role: string }) => message.role === "user").content);
}) as typeof fetch;
const judgeLogged: string[] = [];
console.error = (...args: unknown[]) => void judgeLogged.push(args.join(" "));
const judgeNow = async (items: JudgeItem[], opts = {}) => {
  judgeGeminiCalls = 0;
  judgeGroqCalls = [];
  judgeLogged.length = 0;
  resetJudgePacing();
  return judgeCandidates(items, { apiKey: GEMINI_KEY, ...opts });
};
const groqVerdicts = (prompt: string, overrides: Record<string, unknown> = {}) =>
  groqReply(JSON.stringify({ verdicts: idsIn(prompt).map((id) => verdictEntry(id, overrides)) }));
process.env.GROQ_API_KEY = GROQ_KEY;
process.env.GEMINI_API_KEY = GEMINI_KEY;

// Gemini healthy: no Groq call, telemetry says gemini.
judgeGemini = (prompt) => geminiReply(JSON.stringify(idsIn(prompt).map((id) => verdictEntry(id))));
let judged = await judgeNow([judgeItem(0), judgeItem(1)]);
assert.equal(judged.telemetry.status, "ok");
assert.deepEqual(judged.telemetry.chunkProviders, ["gemini"]);
assert.equal(judged.telemetry.groqModel, undefined);
assert.equal(judgeGroqCalls.length, 0);

// Gemini fails the chunk: Groq judges it with the same prompt.
judgeGemini = () => new Response("bad request", { status: 400 });
judgeGroq = (prompt) => groqVerdicts(prompt);
judged = await judgeNow([judgeItem(0), judgeItem(1)]);
assert.equal(judged.telemetry.status, "ok");
assert.deepEqual(judged.telemetry.chunkProviders, ["groq"]);
assert.equal(judged.telemetry.groqModel, "openai/gpt-oss-120b");
assert.equal(judged.telemetry.model, "gemini-2.5-flash", "existing fields stay");
assert.deepEqual(judged.verdicts.map(({ verdict }) => verdict), ["keep", "keep"]);
assert.equal(judgeGroqCalls.length, 1);
const judgeCall = judgeGroqCalls[0];
assert.equal(judgeCall.headers.Authorization, `Bearer ${GROQ_KEY}`);
assert.deepEqual(judgeCall.body.response_format, { type: "json_object" });
assert.ok(judgeCall.body.messages.some((m: { content: string }) => m.content.startsWith("You are a strict relevance judge")));
assert.ok(!judgeCall.url.includes(GROQ_KEY));
assert.ok(!JSON.stringify(judged.telemetry).includes(GROQ_KEY));

// PR-141: Groq only stands in for the first pass. No vote is asked of a Gemini
// that failed every chunk, and none goes to Groq.
assert.equal(judgeGeminiCalls, 1);
assert.equal(judged.telemetry.passes, 1);
assert.equal(judged.telemetry.requests, 2);

// Five chunks with Gemini overloaded: the cap leaves room for every chunk to
// reach Groq, so none is retried on Gemini first.
judgeGemini = () => new Response("busy", { status: 503 });
judged = await judgeNow(Array.from({ length: 30 }, (_, n) => judgeItem(n)));
assert.equal(judged.telemetry.status, "ok");
assert.deepEqual(judged.telemetry.chunkProviders, Array(5).fill("groq"));
assert.equal(judgeGeminiCalls, 5);
assert.equal(judged.telemetry.requests, 10);
judgeGemini = () => new Response("bad request", { status: 400 });

// The judge asks again without response_format too (PR-128).
judgeGroq = (prompt) => (judgeGroqCalls.at(-1)!.body.response_format ? formatRefusal() : groqVerdicts(prompt));
judged = await judgeNow([judgeItem(0)]);
assert.deepEqual(judged.telemetry.chunkProviders, ["groq"]);
assert.equal(judgeGroqCalls.length, 2);
judgeGroq = (prompt) => groqVerdicts(prompt);

// Per chunk: only the chunk Gemini failed goes to Groq.
judgeGemini = (prompt) =>
  titlesIn(prompt).includes("Article 0")
    ? new Response("overloaded", { status: 400 })
    : geminiReply(JSON.stringify(idsIn(prompt).map((id) => verdictEntry(id))));
judged = await judgeNow([judgeItem(0), judgeItem(1)], { chunkSize: 1 });
assert.deepEqual(judged.telemetry.chunkProviders, ["groq", "gemini"]);
assert.equal(judgeGroqCalls.length, 1);
assert.equal(judged.verdicts.length, 2);

// Gemini answers with invalid JSON: that is a failure too, and Groq takes over.
judgeGemini = () => geminiReply("not json");
judged = await judgeNow([judgeItem(0)]);
assert.deepEqual(judged.telemetry.chunkProviders, ["groq"]);

// Quote verification and the DS anchor apply unchanged to Groq's answers.
judgeGemini = () => new Response("down", { status: 400 });
judgeGroq = (prompt) => groqVerdicts(prompt, { dsQuote: "This sentence is not in the article at all." });
judged = await judgeNow([judgeItem(0)]);
assert.equal(judged.verdicts[0].verdict, "borderline");
assert.equal(judged.verdicts[0].dsQuoteVerified, false);
assert.match(judged.verdicts[0].downgradeReason ?? "", /design-system quote/);
const NO_ANCHOR = "Our rollout plan has four levels of in-app help for every customer.";
judgeGroq = (prompt) => groqVerdicts(prompt, { dsQuote: NO_ANCHOR });
judged = await judgeNow([judgeItem(0, { body: `Intro. ${NO_ANCHOR} ${AI_QUOTE}` })]);
assert.equal(judged.verdicts[0].verdict, "borderline");
assert.match(judged.verdicts[0].downgradeReason ?? "", /names nothing specific to design systems/);
judgeGroq = (prompt) => groqVerdicts(prompt, { dsSubstance: 1 });
judged = await judgeNow([judgeItem(0)]);
assert.equal(judged.verdicts[0].verdict, "reject", "a low core score still rejects");

// Both fail: fail open, nothing patched, both failures recorded, key absent.
for (const answer of [
  () => new Response(`Invalid API Key ${GROQ_KEY}`, { status: 401 }),
  () => groqReply("not json at all"),
  () => groqReply(JSON.stringify([verdictEntry(0)])), // a bare list is not json_object output
  () => groqReply(JSON.stringify({ verdicts: [{ id: 0 }] })), // fails the verdict schema
  () => groqReply(JSON.stringify({ verdicts: [verdictEntry(0)] }), "length")
]) {
  judgeGroq = answer;
  judged = await judgeNow([judgeItem(0)]);
  assert.equal(judged.telemetry.status, "failed");
  assert.equal(judged.telemetry.failedOpen, true);
  assert.deepEqual(judged.telemetry.chunkProviders, [null]);
  assert.deepEqual(judged.verdicts, []);
  assert.match(judged.telemetry.failureReason ?? "", /gemini: HTTP 400.*groq: /);
  assert.equal(judged.telemetry.groqModel, undefined);
  assert.ok(!JSON.stringify(judged.telemetry).includes(GROQ_KEY));
  assert.ok(!judgeLogged.join("\n").includes(GROQ_KEY));
  assert.equal(judgeGroqCalls.length, 1, "no extra Groq call");
}

// No Groq key: today's behaviour, zero Groq calls, plain Gemini reason.
delete process.env.GROQ_API_KEY;
judged = await judgeNow([judgeItem(0)]);
assert.equal(judgeGroqCalls.length, 0);
assert.equal(judged.telemetry.status, "failed");
assert.match(judged.telemetry.failureReason ?? "", /^HTTP 400/);

// Groq is never primary: no Gemini key, no Groq call.
process.env.GROQ_API_KEY = GROQ_KEY;
judged = await judgeNow([judgeItem(0)], { apiKey: "" });
assert.equal(judgeGroqCalls.length, 0);
assert.equal(judgeGeminiCalls, 0);
assert.equal(judged.telemetry.attempted, false);
assert.match(judged.telemetry.failureReason ?? "", /missing GEMINI_API_KEY/);

// The shared deadline still applies: nothing goes to Groq once it has passed.
judgeGemini = () => geminiReply("not json");
const slowGroq = judgeNow([judgeItem(0)], { timeBudgetMs: 30 });
judgeGroq = () => new Response("late", { status: 500 });
judged = await slowGroq;
assert.ok(judged.telemetry.durationMs < 2000);


// --- PR-117: FORCE_GEMINI_FAIL proves failover without a real outage ---

assert.equal(forceGeminiFail({ FORCE_GEMINI_FAIL: "1" }), true);
assert.equal(forceGeminiFail({ FORCE_GEMINI_FAIL: "1", NODE_ENV: "development" }), true);
assert.equal(forceGeminiFail({ FORCE_GEMINI_FAIL: "1", NODE_ENV: "production" }), false, "ignored in production");
assert.equal(forceGeminiFail({ FORCE_GEMINI_FAIL: "1", NODE_ENV: "production", ALLOW_FORCE_GEMINI_FAIL: "1" }), true);
assert.equal(forceGeminiFail({ NODE_ENV: "development" }), false);
assert.equal(forceGeminiFail({ FORCE_GEMINI_FAIL: "true" }), false, "only the exact value 1");

// Judge: Gemini is never contacted, Groq judges the chunk.
process.env.GROQ_API_KEY = GROQ_KEY;
process.env.FORCE_GEMINI_FAIL = "1";
judgeGemini = (prompt) => geminiReply(JSON.stringify(idsIn(prompt).map((id) => verdictEntry(id))));
judgeGroq = (prompt) => groqVerdicts(prompt);
judged = await judgeNow([judgeItem(0)]);
assert.equal(judgeGeminiCalls, 0);
assert.deepEqual(judged.telemetry.chunkProviders, ["groq"]);

// Whole pipeline: the forced Gemini failure is recorded like a real one.
geminiMode = "ok";
globalThis.fetch = pipelineFetch;
process.env.GEMINI_API_KEY = GEMINI_KEY;
groqAnswer = (prompt) => groqReply(rankReply(prompt));
const forced = await run();
assert.equal(geminiCalls, 0, "forced failure sends no Gemini request");
assert.equal(forced.result.providerUsed, "groq");
assert.equal(forced.result.synthesisMode, "providerFallback");
assert.match(forced.result.providerFailures[0].error, /forced by FORCE_GEMINI_FAIL/);
assert.deepEqual(forced.result.providerAttempts.map(({ provider, status }) => `${provider}:${status}`), ["gemini:failed", "groq:success"]);

// In production the flag is ignored: Gemini answers and Groq stays idle.
process.env.NODE_ENV = "production";
const ignored = await run();
assert.equal(ignored.result.providerUsed, "gemini");
assert.equal(groqCalls.length, 0);
process.env.ALLOW_FORCE_GEMINI_FAIL = "1";
const allowed = await run();
assert.equal(allowed.result.providerUsed, "groq");
delete process.env.ALLOW_FORCE_GEMINI_FAIL;
delete process.env.NODE_ENV;
delete process.env.FORCE_GEMINI_FAIL;

process.stdout.write("Groq failover tests passed.\n");
