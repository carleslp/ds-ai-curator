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
| `CURATOR_MAX_AGE_DAYS` | days; older dated items are dropped | `60` |
| `GEMINI_API_KEY` | required by the judge | none |

- `off`: no judge call and no body fetch.
- `shadow`: verdicts are recorded and do not change the issue.
- `enforce`: rejected items are removed before selection. An item the judge kept after reading the fetched article no longer has to pass the checks that look for keywords in the teaser. It still has to pass the mission check. If every item is rejected, `/api/daily-digest` returns 503 and Make sends nothing.

`shadow` and `enforce` also read the publication date from each fetched page when the source gave none. An item that turns out older than `CURATOR_MAX_AGE_DAYS` is dropped. With `off` no page is fetched, so undated items stay undated and can be old.

A redeploy is needed for a changed value to take effect.

## What to look at in `/api/debug-digest`

- `judge.status`: `ok`, `partial`, `failed`, `skipped` or `off`. On `partial` and `failed`, items without a verdict go through unjudged. This does not set `degraded`, so check it here.
- `judge.verdicts`: one entry per item, with scores, quotes and a reason.
- `judge.removedUrls`: what enforce mode removed.
- `editorialSelection[].articleEvidence`: `true` when a judge verdict replaced the teaser checks for that item.
- `judge.emptySelection`: present only when selection returned nothing although the judge had kept something. It lists those items, the one that can go out as the only item, and why the others cannot. In shadow mode it only reports.
- `bodyFetch`: how many article bodies were read, refused or out of time, with a reason for each miss.
- `pipelineCounts.staleDroppedCount`: dated items dropped for being older than `CURATOR_MAX_AGE_DAYS`, including those dated from their own page (`datedFromPageCount` says how many were). Items with no date anywhere are not affected.
- `omittedByModel`: items the ranking model left out. They stay out of the issue.
