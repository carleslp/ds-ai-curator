# Operations notes

## Before deploying the relevance judge

1. **Make:** set the HTTP module's timeout to 300 seconds. It was 40. At 40, Make can give up while the function is still working, and no email goes out.
2. **Vercel:** confirm the 300 second limit took effect on the deployment (below).

If Make cannot be changed first, deploy with `RELEVANCE_JUDGE=off`. That skips both new steps.

## Manual calls: `?dryRun=1`

A normal `/api/daily-digest` call is a real issue: it adds the lead thesis to the thesis ledger, remembers the articles it showed so the next issue skips them, and caches the digest. When you call it by hand to look at the result, add `?dryRun=1` (or `?dryRun=true`). The run reads that history but writes none of it, so the next call shows the same articles. Without a durable ledger the history lives in the process; with one, a manual call without the flag before the weekly send would use up that week's best articles.

- `/api/debug-digest` never writes, with or without the flag.
- **Make must NOT send `dryRun`.** The weekly send has to write, or the next issue repeats this one.
- The debug payload has `ledgerPersisted`: `true` only if that call added a ledger entry. After a dry run it is `false`.
- A dry run still makes the real provider requests and uses their quota.

## Where the time goes

Limits set in code, not measurements:

| Step | Limit |
|---|---|
| Article bodies (up to 30 items) | 12 s |
| Relevance judge | 15 s |
| Ranking, each configured provider | about 51 s with its one retry |

Collecting sources and fetching the Recommended Reading candidates come on top. Shadow mode takes as long as enforce mode.

Recommended Reading appears only in enforce mode: the judge writes the reason to read the article and the reader takeaway. If it writes neither, or they fail the checks, the section is omitted.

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
- `enforce`: rejected items are removed before selection. An item the judge kept after reading the article (the fetched page, or a whole post in the feed when the site refuses the page, as Medium does) no longer has to pass the checks that look for keywords in the teaser, nor the score and keyword checks on what the ranking model wrote about it. It still has to pass the mission check, where the judge's verified design-system quote counts as the direct Design System evidence of an item about AI. If every item is rejected, `/api/daily-digest` returns 503 and Make sends nothing.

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
- `optionalSectionsOmitted`, `degradedOnlyOptionalSections` (PR-163): `optionalSectionsOmitted` lists the optional sections left out on purpose (`supportingSignals`, `watchlist`: a publisher guess, too few valid items, fewer than two articles shown). `degraded`, `degradedReason` and `editorialWritingLayer.carriedSections` still record the omission as before. `degradedOnlyOptionalSections` is `true` when that omission is the only reason `degraded` is `true`; then the 503 gate ignores `degraded`, so an issue after a provider failover (`synthesisMode` `providerFallback`) is still sent with status 200. A repaired or dropped resource, an omitted Signal or The Week, an empty selection or a whole-run fallback leaves it `false`, and the 503 stays.

## Groq failover (optional)

Groq is a failover, never the primary. It is inert unless `GROQ_API_KEY` is set, and it is only tried after every primary provider that is configured has failed. With only `GROQ_API_KEY` set, nothing is called.

| Variable | Meaning | Default |
|---|---|---|
| `GROQ_API_KEY` | Enables the failover. Sent only in the `Authorization` header. | unset (no Groq calls) |
| `GROQ_MODEL` | Groq model id. Overrides the default | `openai/gpt-oss-120b` |
| `GROQ_TPM` | Tokens per rolling 60 s the process may put into Groq requests (prompt estimate plus a reserve for the answer). Set under the real cap of 8000. | `7500` |
| `GROQ_MAX_WAIT_MS` | Longest a request waits, for room in that window or for a 429's Retry-After. Past it the request fails and is not sent or retried. | `30000` |
| `GROQ_COMPLETION_RESERVE` | Tokens counted for each answer when pacing the window. Estimation only; not sent as `max_tokens`. Ranking counts at least 2000. It is not taken off the prompt budget. | `1000` |
| `GROQ_RANKING_MARGIN` | How far under `GROQ_TPM` the ranking prompt is kept (the prompt budget is `GROQ_TPM` minus this). Covers the estimate's error. | `500` |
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

Verified live on 2026-12-28 (model `openai/gpt-oss-120b`, `on_demand` tier): the cap is **8000 tokens per minute**. A ranking request answered `HTTP 413 ... Request too large ... on tokens per minute (TPM): Limit 8000, Requested 8179`, and the same request went through on another run, so it sits right at the limit. Judge chunks sent in quick succession got `HTTP 429` after the one retry on 2-3 of 4 chunks. The request-per-minute and per-day figures older notes gave (about 30 and 1,000) were not re-checked and are not what limits a run; check console.groq.com for your model.

Pacing (PR-143, `src/groqLimiter.ts`): every Groq request estimates its tokens (characters / 3.8, plus `GROQ_COMPLETION_RESERVE`), goes through a queue one at a time, and waits until the last 60 s hold less than `GROQ_TPM` including it. So the judge's parallel chunks go out one after another. A wait that would pass `GROQ_MAX_WAIT_MS` fails that request with a message naming both numbers; it is not sent. A request whose estimate alone is over `GROQ_TPM` is sent by itself once the window is empty (the estimate is conservative; Groq decides). On a 429 the retry waits for `Retry-After` (seconds) or, without it, `x-ratelimit-reset-tokens` (`1.2s`, `430ms`), up to the same maximum, and is still one retry. The wait is on record: in `providerAttempts[].note` for ranking (additive field, only present when something was waited), and in the error text of a failed ranking or judge chunk. Prompt budget (PR-144, ranking only): if the estimated ranking request (system schema + prompt) is over `GROQ_TPM` minus `GROQ_RANKING_MARGIN` (PR-146; 7000 with the defaults), the input is shrunk in a fixed order, stopping as soon as it fits: (1) the verified-excerpt text of the lowest-ranked resources is dropped, (2) `snippet`, `cleanSummary` and `rawText` are cut to 240 characters, lowest-ranked first, (3) candidates are removed from the bottom of the list; the first candidate (the lead) is never removed and the order never changes. What was trimmed is in `providerAttempts[].note` of the Groq attempt and in a `console.warn`. If it is still over the budget after trimming (PR-147) but at most 1.25 x `GROQ_TPM` (9,375 with the defaults), it is **sent anyway** and the attempt's note says `sent above the estimated budget (N est vs M); Groq decides`: the estimate is only an estimate, and a real HTTP 413 then shows up as an ordinary failed Groq attempt in `providerAttempts` and `providerFailures`. Only above 1.25 x `GROQ_TPM` does the attempt fail with `prompt too large for Groq free tier (N est tokens)` and nothing is sent. **Reading the Limit/Requested note:** when Groq answers 413 or 429 with a body containing `Limit N, Requested M`, exactly that text (numbers only) is added to the failed attempt's `providerAttempts[].note`. `Requested` is Groq's own token count for the request; compare it with the `N est` in the sent-above note (or the `est ... tokens` of a trim note) to get the real chars-per-token for your prompts, and tune `GROQ_TPM` / `GROQ_RANKING_MARGIN` from it (a 413 with Requested over Limit means lower the margin's ceiling, i.e. raise `GROQ_RANKING_MARGIN`). Failed Groq attempts now also carry any other note (trim, wait) the attempt produced. The answer is checked against the full candidate list, and Gemini and OpenAI always get the untrimmed prompt. **Why the answer's reserve is not in the prompt budget (PR-146):** Groq's 413 request-size check counts the prompt; the answer's tokens count only against the rolling minute, which the limiter already paces with `GROQ_COMPLETION_RESERVE`. Subtracting the reserve from the prompt budget (PR-144) left about 4,500 tokens for a fixed rubric and schema of about 6,200 estimated tokens (chars / 3.8; about 6,700 at the old 3.5), so ranking on Groq could never run. With the defaults (`GROQ_TPM` 7500, margin 500) the budget is 7,000: the fixed part fits and a few candidates go with it. Judge chunks are small and are not affected.

State is per process, so on serverless two instances do not see each other's use.

### Quality is UNPROVEN

Groq output quality is **UNPROVEN**. The tests are offline with mocked responses; they show the wiring, not that `openai/gpt-oss-120b` writes an issue that passes the editorial checks. Treat it as proven only after a real `force_failover.mjs` run where the issue reads correctly, `judge.telemetry.quotesFailed` is 0 or explained, and the carried-section checks (`editorialWritingLayer.carriedSections`) are clean. Until then, a Groq-written issue should be read before it is sent.

- The Signal repeating The Week (PR-170): The Signal shares a run of 8 or more words with The Week (case and punctuation ignored), or the two have word-set Jaccard similarity above 0.6 (words of 4+ letters; the live pair of 2026-12-29 measures 0.70, legitimate pairs 0.05 to 0.08). The Signal is cut before the first sentence with the copied run, or omitted whole when only the similarity trips; nothing replaces it. `editorialWritingLayer.carriedSections.theSignal.repeatsTheWeek` records `sharedRun`, `sharedRunWords`, `similarity`, `repeats`; `removed` and `status` say what was cut; `degraded`/`degradedReason` name it. `theSignal` is not an optional section, so `degradedOnlyOptionalSections` stays `false`: after a provider failover (`synthesisMode` not `live`) the existing 503 applies unchanged; on a `live` run the issue is sent with `degraded` true. The 503 gate is not changed.
