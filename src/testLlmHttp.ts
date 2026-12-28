import assert from "node:assert/strict";
import { fetchWithSingleRetry, rankAndSummarizeWithGemini, redactApiKey } from "./rankAndSummarize.js";

process.env.GEMINI_API_KEY = "test-secret-key-123";
const realFetch = globalThis.fetch;
type Call = { url: string; init: RequestInit };
let calls: Call[] = [];

function stub(handler: (n: number, init: RequestInit) => Promise<Response> | Response) {
  calls = [];
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return handler(calls.length, init);
  }) as typeof fetch;
}
const res = (status: number, body = "{}") => new Response(body, { status });
const URL_ = "https://generativelanguage.googleapis.com/v1beta/models/x:generateContent";
const INIT: RequestInit = { method: "POST", body: "{}" };

// AbortSignal.timeout timers are unref'd; keep the loop alive while a stubbed fetch waits on one.
const keepAlive = setInterval(() => undefined, 1000);

try {
  // 200: no retry
  stub(() => res(200));
  let r = await fetchWithSingleRetry(URL_, INIT);
  assert.equal(r.response.status, 200);
  assert.equal(r.retried, false);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].init.signal, "request must carry an abort signal");

  // 429 then 200: one retry, success
  stub((n) => (n === 1 ? res(429) : res(200)));
  let t = Date.now();
  r = await fetchWithSingleRetry(URL_, INIT);
  assert.equal(r.response.status, 200);
  assert.equal(r.retried, true);
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - t >= 290, "retry should wait for jitter (>=300ms)");

  // 500 then 500: exactly one retry, final failure returned
  stub(() => res(500));
  r = await fetchWithSingleRetry(URL_, INIT);
  assert.equal(r.response.status, 500);
  assert.equal(calls.length, 2, "never more than one retry");

  // 400 / 404: never retried
  for (const status of [400, 403, 404]) {
    stub(() => res(status));
    r = await fetchWithSingleRetry(URL_, INIT);
    assert.equal(r.response.status, status);
    assert.equal(r.retried, false);
    assert.equal(calls.length, 1, `${status} must not retry`);
  }

  // network error then 200: one retry
  stub((n) => {
    if (n === 1) throw new TypeError("fetch failed");
    return res(200);
  });
  r = await fetchWithSingleRetry(URL_, INIT);
  assert.equal(r.response.status, 200);
  assert.equal(calls.length, 2);

  // timeout (stub honours the abort signal): one retry then rejects
  process.env.GEMINI_TIMEOUT_MS = "50";
  stub(
    (_n, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
      })
  );
  await assert.rejects(() => fetchWithSingleRetry(URL_, INIT));
  assert.equal(calls.length, 2, "timeout retried exactly once");
  delete process.env.GEMINI_TIMEOUT_MS;

  // Full Gemini path: failure surfaces through the thrown error (consumed by digestService
  // into providerAttempts/providerFailures) with the HTTP status intact.
  stub(() => res(500, "boom"));
  await assert.rejects(
    () => rankAndSummarizeWithGemini([]),
    (error: Error) => /^Gemini request failed with HTTP 500 \(after 1 retry\): boom$/.test(error.message)
  );
  assert.equal(calls.length, 2);

  stub(() => res(400, "bad request"));
  await assert.rejects(
    () => rankAndSummarizeWithGemini([]),
    (error: Error) => /^Gemini request failed with HTTP 400: bad request$/.test(error.message)
  );
  assert.equal(calls.length, 1);

  // PR-36: key only in the x-goog-api-key header, never in the URL.
  stub(() => res(500, "boom"));
  await assert.rejects(() => rankAndSummarizeWithGemini([]));
  for (const call of calls) {
    assert.ok(!call.url.includes("test-secret-key-123"), "key must not be in URL");
    assert.ok(!/[?&]key=/.test(call.url), "no key= query param");
    assert.equal((call.init.headers as Record<string, string>)["x-goog-api-key"], "test-secret-key-123");
  }

  // Provider echoing the key/URL in an error body is redacted in the thrown message.
  stub(() => res(400, "bad url ...generateContent?key=test-secret-key-123&x=1 and test-secret-key-123"));
  await assert.rejects(
    () => rankAndSummarizeWithGemini([]),
    (error: Error) => !error.message.includes("test-secret-key-123") && error.message.includes("[REDACTED]")
  );

  // Network errors that embed the URL/key are redacted too.
  stub(() => {
    throw new TypeError("connect failed https://h/x?key=test-secret-key-123");
  });
  await assert.rejects(
    () => rankAndSummarizeWithGemini([]),
    (error: Error) => !error.message.includes("test-secret-key-123") && error.message.includes("Gemini request failed")
  );
  assert.equal(redactApiKey("a?key=abc&b=1", "zzz"), "a?key=[REDACTED]&b=1");

  console.log("LLM HTTP tests passed.");
} finally {
  globalThis.fetch = realFetch;
  clearInterval(keepAlive);
}
