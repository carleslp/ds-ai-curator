# Operations notes

## Before deploying the relevance judge

1. **Make:** set the HTTP module's timeout to 300 seconds. It was 40. At 40, Make can give up while the function is still working, and no email goes out.
2. **Vercel:** confirm the 300 second limit took effect on the deployment (below).

If Make cannot be changed first, deploy with `RELEVANCE_JUDGE=off`. That skips both new steps.

## Where the time goes

Limits set in code, not measurements:

| Step | Limit |
|---|---|
| Article bodies (up to 30 items) | 12 s |
| Relevance judge | 15 s |
| Ranking, each configured provider | about 51 s with its one retry |

Collecting sources and fetching the Recommended Reading candidates come on top. Shadow mode takes as long as enforce mode.

## Function duration on Vercel

`vercel.json` sets `builds[].config.maxDuration` to 300 for both digest functions. The plan's maximum still applies.

Check it on a real deployment with `vercel inspect <deployment-url> --json`: each function's `timeout` should be 300. The check matters because `@vercel/node` 44.0.0 takes this value from the function file, and nothing in that package reads it from `builds[].config`. If `timeout` is not 300, add this to `api/daily-digest.ts` and `api/debug-digest.ts`:

```ts
export const config = { maxDuration: 300 };
```

## Environment variables

| Variable | Values | Default |
|---|---|---|
| `RELEVANCE_JUDGE` | `off`, `shadow`, `enforce` | `shadow` |
| `BODY_FETCH_BUDGET_MS` | milliseconds | `12000` |
| `CURATOR_JUDGE_MAX_REQUESTS` | most judge requests per issue, retries included | `10` |
| `CURATOR_MAX_AGE_DAYS` | days; older dated items are dropped | `60` |
| `GEMINI_API_KEY` | required by the judge | none |

- `off`: no judge call and no body fetch.
- `shadow`: verdicts are recorded and do not change the issue.
- `enforce`: rejected items are removed before selection. An item the judge kept after reading the fetched article no longer has to pass the checks that look for keywords in the teaser, nor the score and keyword checks on what the ranking model wrote about it. It still has to pass the mission check. If every item is rejected, `/api/daily-digest` returns 503 and Make sends nothing.

`shadow` and `enforce` also read the publication date from each fetched page when the source gave none. An item that turns out older than `CURATOR_MAX_AGE_DAYS` is dropped. With `off` no page is fetched, so undated items stay undated and can be old.

The judge asks more than once. Pass 1 judges every item. Pass 2 judges the keeps and borderlines again, in other chunks. Pass 3 judges only the items on which the first two differ. The most common verdict wins, and a tie goes to the stricter one. All passes share the 15 seconds.

Judge requests to Gemini are held to 8 in any minute per process, to leave room for ranking within the free tier's 10 or so. Only pass 1 is exempt. So within the 15 seconds an issue normally stops at 8 requests, and the cap of 10 matters mainly when Gemini fails and chunks go to Groq. Two runs within a minute of each other leave the second one short of votes: wait a minute between test runs.

A redeploy is needed for a changed value to take effect.

## What to look at in `/api/debug-digest`

- `judge.status`: `ok`, `partial`, `failed`, `skipped` or `off`. On `partial` and `failed`, items without a verdict go through unjudged. `partial` with `judge.telemetry.itemsUnjudged` at 0 means something milder: every item has a verdict, but some are missing a second or third vote (`failureReason` says why). This does not set `degraded`, so check it here.
- `judge.verdicts`: one entry per item, with scores, quotes and a reason.
- `judge.telemetry.votes`: each item's verdicts in order, such as `K,B,K` (keep, borderline, reject). `flippedItems` counts the items whose votes differ, `passes` how many passes ran, and `requests` how many requests were made. `chunks`, `chunksFailed` and `chunkProviders` describe pass 1 only.
- `judge.removedUrls`: what enforce mode removed.
- `editorialSelection[].articleEvidence`: `true` when a judge verdict replaced the teaser checks for that item.
- `judge.emptySelection`: present only when selection returned nothing although the judge had kept something. It lists those items, the one that can go out as the only item, and why the others cannot. In shadow mode it only reports.
- `bodyFetch`: how many article bodies were read, refused or out of time, with a reason for each miss.
- `pipelineCounts.staleDroppedCount`: dated items dropped for being older than `CURATOR_MAX_AGE_DAYS`, including those dated from their own page (`datedFromPageCount` says how many were). Items with no date anywhere are not affected.
- `omittedByModel`: items the ranking model left out. They stay out of the issue.
- `resourceDrops`: items the ranking model returned that failed a check, with the reason. They get no card and the rest of the answer is used. `degraded` is `true`; the status stays 200 when the first provider answered, and is 503 when a later one did. If nothing is left, or the Signal opens on a dropped item, the whole answer counts as failed instead.

## Groq failover (optional)

Groq is a failover, never the primary. It is inert unless `GROQ_API_KEY` is set, and it is only tried after every primary provider that is configured has failed. With only `GROQ_API_KEY` set, nothing is called.

| Variable | Meaning | Default |
|---|---|---|
| `GROQ_API_KEY` | Enables the failover. Sent only in the `Authorization` header. | unset (no Groq calls) |
| `GROQ_MODEL` | Groq model id. Overrides the default | `openai/gpt-oss-120b` |
| `FORCE_GEMINI_FAIL` | `1` makes every Gemini call fail before a request is sent. Ignored when `NODE_ENV=production`. | unset |
| `ALLOW_FORCE_GEMINI_FAIL` | `1` lets `FORCE_GEMINI_FAIL` work under `NODE_ENV=production`. Do not set it on a deployment. | unset |

Groq renames and retires models. The previous default, `llama-3.3-70b-versatile`, was shut down on 2026-08-16 and now answers HTTP 404 `model_not_found`. If you see that error, pick a current production model from console.groq.com/docs/models, set `GROQ_MODEL` and redeploy.

Requests ask for `response_format: json_object`. If the model refuses that with an HTTP 400 that names `response_format`, the same request goes out once more without it, and the answer has to pass the same JSON and schema checks. For ranking, `providerAttempts` then shows `groq: failed` followed by the result of the second request. For the judge it is only in the function log. Whether `openai/gpt-oss-120b` accepts the setting has not been checked with a real request.

Order for ranking: OpenAI (if its key is set), Gemini, then Groq. For the relevance judge: Gemini, then Groq, per chunk, in pass 1 only. Same prompt, same timeout and single retry, same validation. A Groq answer that is not valid JSON, is cut off, or fails the schema is rejected, not repaired. Quote verification and the design-system anchor apply to Groq verdicts unchanged.

What you will see in `/api/debug-digest` after a ranking failover: `providerUsed: "groq"`, `mode: "liveGroq"`, `synthesisMode: "providerFallback"`, `providerAttempts` with the failed attempts first and `groq: success` last, and the failed providers in `providerFailures`. `degraded` follows the existing rule (a clean answer from a later provider is not degraded; repairs and omissions still are), so check `synthesisMode`, not `degraded`, to see that a failover happened. If Groq fails too, the run falls back as before, with `degraded: true` and every failure listed. For the judge, `judge.telemetry.chunkProviders` lists the provider per chunk (`null` = failed everywhere) and `groqModel` appears when Groq judged any chunk.

### Prove it on your machine

1. `npm run build`
2. `GEMINI_API_KEY=... GROQ_API_KEY=... node scripts/force_failover.mjs` (unset `OPENAI_API_KEY` if you have it, or OpenAI answers first).
3. Read the report. It exits 0 only if ranking went Gemini failed, Groq answered, and every judge chunk was judged by Groq. It makes real requests to feeds, article pages and Groq, and sends no email.

The same effect on a normal run: `FORCE_GEMINI_FAIL=1 node ...` outside production.

### Free-tier caveats

Groq's free tier was about 30 requests per minute and about 1,000 requests per day when this was written. These numbers change; check console.groq.com for your model. One run uses one ranking call plus one judge call per chunk of up to 6 items, each with a possible single retry. A 429 is retried once, then counts as a failure.

### Quality is UNPROVEN

Groq output quality is **UNPROVEN**. The tests are offline with mocked responses; they show the wiring, not that `openai/gpt-oss-120b` writes an issue that passes the editorial checks. Treat it as proven only after a real `force_failover.mjs` run where the issue reads correctly, `judge.telemetry.quotesFailed` is 0 or explained, and the carried-section checks (`editorialWritingLayer.carriedSections`) are clean. Until then, a Groq-written issue should be read before it is sent.
