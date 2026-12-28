import assert from "node:assert/strict";
import { mock } from "node:test";
import { callGroqJson } from "./rankAndSummarize.js";
import { resetGroqLimiter, retryAfterMs } from "./groqLimiter.js";

// PR-143: a process-local tokens-per-minute limiter in front of every Groq
// request. Mocked fetch, fake timers (setTimeout and Date), no network.
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
console.warn = () => undefined;

const KEY = "gsk_test-limiter-key";
process.env.GROQ_COMPLETION_RESERVE = "1000";
const ok = () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }] }));
// 5250 chars / 3.5 = 1500 est tokens, plus the 1000 reserved for the answer.
const message = (chars = 5250) => [{ role: "user" as const, content: "x".repeat(chars) }];
const EST = 2500;

type Sent = { at: number; tokens: number };
let sent: Sent[] = [];
let inFlight = 0;
let maxInFlight = 0;
let answer: (n: number) => Response | Promise<Response> = () => ok();
globalThis.fetch = (async () => {
  sent.push({ at: Date.now(), tokens: EST });
  inFlight += 1;
  maxInFlight = Math.max(maxInFlight, inFlight);
  try {
    // A request takes a moment, so overlapping ones would be seen.
    await new Promise((resolve) => setTimeout(resolve, 100));
    return await answer(sent.length);
  } finally {
    inFlight -= 1;
  }
}) as typeof fetch;

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
// Runs fake time forward until every promise has settled.
async function drive<T>(promises: Promise<T>[], maxMs = 300_000): Promise<PromiseSettledResult<T>[]> {
  const all = Promise.allSettled(promises);
  let done = false;
  void all.then(() => (done = true));
  for (let t = 0; t < maxMs && !done; t += 250) {
    await settle();
    mock.timers.tick(250);
  }
  await settle();
  assert.ok(done, "everything settles within the fake time budget");
  return all;
}
function reset(env: Record<string, string | undefined>) {
  for (const name of ["GROQ_TPM", "GROQ_MAX_WAIT_MS"]) delete process.env[name];
  Object.entries(env).forEach(([name, value]) => value !== undefined && (process.env[name] = value));
  resetGroqLimiter();
  sent = [];
  inFlight = 0;
  maxInFlight = 0;
  answer = () => ok();
}
const worstMinute = () =>
  Math.max(...sent.map(({ at }) => sent.filter((other) => other.at >= at && other.at < at + 60_000).reduce((sum, { tokens }) => sum + tokens, 0)));

// Header parsing: Retry-After in seconds, and x-ratelimit-reset-tokens.
assert.equal(retryAfterMs(new Headers({ "retry-after": "3" })), 3000);
assert.equal(retryAfterMs(new Headers({ "retry-after": "0.5" })), 500);
assert.equal(retryAfterMs(new Headers({ "x-ratelimit-reset-tokens": "1.2s" })), 1200);
assert.equal(retryAfterMs(new Headers({ "x-ratelimit-reset-tokens": "430ms" })), 430);
assert.equal(retryAfterMs(new Headers({ "x-ratelimit-reset-tokens": "1m30.5s" })), 90_500);
assert.equal(retryAfterMs(new Headers({ "retry-after": "2", "x-ratelimit-reset-tokens": "9s" })), 2000, "Retry-After wins");
assert.equal(retryAfterMs(new Headers({ "retry-after": "soon" })), undefined);
assert.equal(retryAfterMs(new Headers()), undefined);

// 4 parallel calls (the judge's chunks) go out one at a time and never put more
// than GROQ_TPM into any 60 s window.
reset({ GROQ_TPM: "6500", GROQ_MAX_WAIT_MS: "70000" });
const four = await drive([1, 2, 3, 4].map(() => callGroqJson(message(), { apiKey: KEY })));
assert.deepEqual(four.map(({ status }) => status), ["fulfilled", "fulfilled", "fulfilled", "fulfilled"]);
assert.equal(sent.length, 4);
assert.equal(maxInFlight, 1, "requests are serialised");
assert.ok(worstMinute() <= 6500, `no 60 s window above GROQ_TPM, saw ${worstMinute()}`);
assert.ok(sent[2].at - sent[0].at >= 60_000, "the third waited for the first to leave the window");

// The wait cap: two requests fit (5000 of 6500); the third would need ~60 s and
// the default cap is 30 s. It fails clearly and is not sent; the first two are
// not affected.
reset({ GROQ_TPM: "6500" });
const capped = await drive([1, 2, 3, 4].map(() => callGroqJson(message(), { apiKey: KEY })));
assert.deepEqual(capped.map(({ status }) => status), ["fulfilled", "fulfilled", "rejected", "rejected"]);
assert.equal(sent.length, 2);
assert.match(String((capped[2] as PromiseRejectedResult).reason), /GROQ_MAX_WAIT_MS 30000/);

// A request over GROQ_TPM on its own (the estimate is conservative) is sent
// alone, once the window is empty, instead of being refused here.
reset({ GROQ_TPM: "2000", GROQ_MAX_WAIT_MS: "70000" });
const oversize = await drive([callGroqJson(message(), { apiKey: KEY }), callGroqJson(message(), { apiKey: KEY })]);
assert.deepEqual(oversize.map(({ status }) => status), ["fulfilled", "fulfilled"]);
assert.ok(sent[1].at - sent[0].at >= 60_000, "the second oversize request waited for the minute to drain");
assert.equal(maxInFlight, 1);

// 429 with Retry-After: waits that long (not the 300-800 ms jitter), retries
// once, succeeds, and the wait is on record.
reset({ GROQ_TPM: "6500" });
answer = (n) => (n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "4" } }) : ok());
const notes: string[] = [];
const retried = await drive([callGroqJson(message(), { apiKey: KEY, onNote: (note) => notes.push(note) })]);
assert.equal(retried[0].status, "fulfilled");
assert.equal(sent.length, 2);
assert.ok(sent[1].at - sent[0].at >= 4000, `waited for Retry-After, waited ${sent[1].at - sent[0].at} ms`);
assert.ok(notes.some((note) => /Retry-After.*4\.0s|4\.0s.*Retry-After/.test(note)), notes.join("|"));

// x-ratelimit-reset-tokens is honoured when there is no Retry-After.
reset({ GROQ_TPM: "6500" });
answer = (n) => (n === 1 ? new Response("slow down", { status: 429, headers: { "x-ratelimit-reset-tokens": "1.2s" } }) : ok());
assert.equal((await drive([callGroqJson(message(), { apiKey: KEY })]))[0].status, "fulfilled");
assert.ok(sent[1].at - sent[0].at >= 1200 && sent[1].at - sent[0].at < 2000);

// Retry-After above the cap: no wait, no retry, a clear failure.
reset({ GROQ_TPM: "6500" });
answer = () => new Response("slow down", { status: 429, headers: { "retry-after": "120" } });
const longWait = await drive([callGroqJson(message(), { apiKey: KEY })]);
assert.equal(longWait[0].status, "rejected");
assert.match(String((longWait[0] as PromiseRejectedResult).reason), /Retry-After 120\.0s.*GROQ_MAX_WAIT_MS 30000/);
assert.equal(sent.length, 1);

// Still only one retry: a second 429 is the failure, with the wait in its text.
reset({ GROQ_TPM: "6500" });
answer = () => new Response("slow down", { status: 429, headers: { "retry-after": "1" } });
const twice = await drive([callGroqJson(message(), { apiKey: KEY })]);
assert.equal(twice[0].status, "rejected");
assert.equal(sent.length, 2);
assert.match(String((twice[0] as PromiseRejectedResult).reason), /HTTP 429 \(after 1 retry\).*waited 1\.0s/);

// A failed request does not leave the queue stuck.
reset({ GROQ_TPM: "6500" });
answer = (n) => (n === 1 ? new Response("nope", { status: 400 }) : ok());
const mixed = await drive([callGroqJson(message(), { apiKey: KEY }), callGroqJson(message(), { apiKey: KEY })]);
assert.deepEqual(mixed.map(({ status }) => status), ["rejected", "fulfilled"]);

mock.timers.reset();
console.log("testGroqLimiter: all assertions passed");
