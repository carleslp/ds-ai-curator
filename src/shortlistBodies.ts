import { fetchBodiesForShortlist } from "./articleBody.js";
import { calculateRecencyScore, trustedPublishedTime, type CandidateResource } from "./collectCandidates.js";

// The whole shortlist (collection keeps at most 30). At 15, items ranked lower
// were judged on their teaser, and dateless pages always rank lower.
export const maxShortlistBodies = 30;
// The limit of two requests per site still applies.
const bodyFetchConcurrency = 8;
export const defaultBodyFetchBudgetMs = 12000;

// The body sits beside the candidate, never on it: the ranking prompt serialises
// whole candidates, and every keyword scorer reads rawText.
export type ShortlistedCandidate = {
  candidate: CandidateResource;
  articleBody?: string;
};

// attempted = ok + blocked + budgetSkipped + failed.
export type BodyFetchTelemetry = {
  attempted: number;
  ok: number;
  // The site refused: a login, bot or paywall page, or HTTP 401/403/429.
  blocked: number;
  // Not finished, or not started, inside the time budget.
  budgetSkipped: number;
  // Everything else: other errors, PDFs, pages with no readable article.
  failed: number;
  durationMs: number;
  failures: { url: string; reason: string }[];
  // Set only when the whole step broke; every candidate then goes on without a body.
  error?: string;
};

export function emptyBodyFetchTelemetry(): BodyFetchTelemetry {
  return { attempted: 0, ok: 0, blocked: 0, budgetSkipped: 0, failed: 0, durationMs: 0, failures: [] };
}

export function bodyFetchBudgetMs(): number {
  const parsed = Number(process.env.BODY_FETCH_BUDGET_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultBodyFetchBudgetMs;
}

const refusedStatuses = new Set([401, 403, 429]);

// Scraped cards carry no date. The article page usually does. A date the source
// gave is never replaced.
function withPageDate(candidate: CandidateResource, pageDate: string | undefined): CandidateResource {
  if (!pageDate || trustedPublishedTime(candidate.published_date) !== undefined || trustedPublishedTime(pageDate) === undefined) {
    return candidate;
  }
  return { ...candidate, published_date: pageDate, recencyScore: calculateRecencyScore(pageDate) };
}

// Returns every candidate, in order; only the first maxShortlistBodies are
// fetched. Never throws: a missing body never removes a candidate.
export async function loadShortlistBodies(
  candidates: readonly CandidateResource[],
  options: { fetchBodies?: typeof fetchBodiesForShortlist } = {}
): Promise<{ shortlist: ShortlistedCandidate[]; telemetry: BodyFetchTelemetry }> {
  const startedAt = Date.now();
  const urls = [...new Set(candidates.slice(0, maxShortlistBodies).map(({ url }) => url))];
  const telemetry = { ...emptyBodyFetchTelemetry(), attempted: urls.length };
  const bodies = new Map<string, string>();
  const pageDates = new Map<string, string>();

  try {
    const results = await (options.fetchBodies ?? fetchBodiesForShortlist)(urls, {
      totalBudgetMs: bodyFetchBudgetMs(),
      concurrency: bodyFetchConcurrency
    });
    for (const url of urls) {
      const result = results.get(url);
      if (result?.ok && result.publishedDate) pageDates.set(url, result.publishedDate);
      // A meta description is a teaser like the snippet, not the article.
      if (result?.ok && result.text && result.method !== "og-description") {
        bodies.set(url, result.text);
        telemetry.ok += 1;
        continue;
      }
      const reason = !result ? "no-result" : result.ok ? result.blockedReason ?? result.method : result.reason;
      if (result && (result.ok ? result.method === "blocked" : refusedStatuses.has(result.status ?? 0))) {
        telemetry.blocked += 1;
      } else if (reason === "budget") {
        telemetry.budgetSkipped += 1;
      } else {
        telemetry.failed += 1;
      }
      telemetry.failures.push({ url, reason });
    }
  } catch (error) {
    bodies.clear();
    pageDates.clear();
    telemetry.error = error instanceof Error ? error.message : String(error);
    Object.assign(telemetry, { ok: 0, blocked: 0, budgetSkipped: 0, failed: urls.length, failures: [] });
  }

  telemetry.durationMs = Date.now() - startedAt;
  if (telemetry.ok < telemetry.attempted) {
    console.error(
      `[bodyFetch] ${telemetry.attempted - telemetry.ok}/${telemetry.attempted} bodies missing, continuing without them. ` +
        (telemetry.error ?? telemetry.failures.map(({ url, reason }) => `${url}: ${reason}`).join("; "))
    );
  }
  return {
    shortlist: candidates.map((original) => {
      const candidate = withPageDate(original, pageDates.get(original.url));
      const articleBody = bodies.get(candidate.url);
      return articleBody ? { candidate, articleBody } : { candidate };
    }),
    telemetry
  };
}
