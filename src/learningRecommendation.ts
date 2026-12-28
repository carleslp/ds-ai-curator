import { scrapingArtifactReason, type CandidateResource } from "./collectCandidates.js";
import type { EditorialBrief } from "./editorialBrief.js";
import type { EditorialQualification } from "./editorialQualification.js";
import type { EditorialRoleAssignment, EditorialRoleDebug, EditorialRoleFit } from "./editorialRoles.js";
import type { EditorialSelectionDecision } from "./editorialSelection.js";
import type { CandidateSignal, SignalEvidence } from "./editorialThesis.js";
import { machineryTermsIn } from "./editorialContracts.js";
import { foreignWordsIn } from "./englishText.js";
import { cleanText, decodeHtmlEntities, stripHtmlTags } from "./textUtils.js";

export type LearningRecommendation = {
  title: string;
  url: string;
  author: string;
  source: string;
  format: string;
  estimatedMinutes: number;
  readerGain: string;
  whyRecommended: string;
  confidence: number;
};

export type LearningRecommendationDebug = {
  recommendation: LearningRecommendation | null;
  recommendedReading: LearningRecommendation | null;
  recommendedReadingSelectionReason: string;
  // The second-ranked Stage 2 candidate, already written up (see PR-30) so
  // it can be promoted without re-fetching if the top pick turns out to
  // collide with Editor's Pick. Null when no second qualified candidate
  // survived Stage 2 that week.
  runnerUpRecommendation: LearningRecommendation | null;
  // Third and later, for an issue that already shows the first two.
  laterRecommendations: LearningRecommendation[];
  teachingCandidatesConsidered: TeachingCandidateDebug[];
  teachingCandidatesRejected: TeachingCandidateRejectionDebug[];
  evidenceVsTeachingSeparation: string;
  whyItWon: string;
  alternativesLost: Array<{
    title: string;
    url: string;
    source: string;
    sourceCategory: CandidateResource["sourceCategory"];
    score: number;
    reason: string;
  }>;
  nullConsidered: boolean;
  nullReason: string;
};

export type TeachingCandidateDebug = {
  title: string;
  url: string;
  source: string;
  primaryRole: EditorialRoleAssignment["primaryRole"];
  teachingFit: EditorialRoleFit["fit"];
  qualified: boolean;
  connectedToThesis: boolean;
  score: number;
  reason: string;
};

export type TeachingCandidateRejectionDebug = {
  title: string;
  url: string;
  source: string;
  primaryRole: EditorialRoleAssignment["primaryRole"];
  reason: string;
};

// Stage 2 fetches the full article body for the shortlisted Teaching candidates
// and judges them on that body, not the feed snippet. The fetch is injected so
// the selection logic stays deterministic and unit-testable with fixtures;
// production supplies the real network fetcher (see defaultArticleBodyFetcher).
// A resolved value of null means the body could not be fetched or extracted.
export type ArticleBodyFetcher = (url: string) => Promise<string | null>;

export type LearningRecommendationOptions = {
  fetchArticleBody?: ArticleBodyFetcher;
  maxTeachingFetches?: number;
};

// A Stage 1 survivor: it cleared every metadata-reliable eliminator and is
// eligible for the expensive Stage 2 body fetch. Note there is no teaching
// score here on purpose — a title cannot support one, so Stage 1 only decides
// eligibility, never ranking.
type Stage1Survivor = {
  assignment: EditorialRoleAssignment;
  candidate: CandidateResource;
  teachingFit: EditorialRoleFit;
};

// A Stage 2 result: thesis-connection and teaching comparison computed against
// the fetched body.
type Stage2Judged = {
  survivor: Stage1Survivor;
  bodyFetched: boolean;
  // Written by the judge from the article; both passed readingNoteProblem.
  whyRead: string;
  readerGain: string;
  thesisTermMatches: number;
  connectedToThesis: boolean;
  teachingSignalCount: number;
  score: number;
  reason: string;
};

const defaultMaxTeachingFetches = 8;
const articleFetchTimeoutMs = 6000;

type LearningRecommendationInput = {
  editorialBrief: EditorialBrief;
  thesis: CandidateSignal | null;
  evidence: SignalEvidence[];
  qualifiedResources: CandidateResource[];
  editorialQualification?: EditorialQualification[];
  allResources?: CandidateResource[];
  selectionDecisions: EditorialSelectionDecision[];
  editorialRoles?: EditorialRoleDebug;
  // The articles the relevance judge read and backed with a verified quote. Set
  // only when it judged every item in enforce mode; nothing else is recommended.
  verifiedUrls?: ReadonlySet<string>;
  // What the judge wrote for the reader, by URL. An article without usable notes
  // is not recommended.
  readingNotes?: ReadonlyMap<string, ReadingNotes>;
};

export type ReadingNotes = { whyRead?: string; readerGain?: string };

const stopWords = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "into",
  "where",
  "what",
  "when",
  "which",
  "will",
  "would",
  "should",
  "could",
  "about",
  "because",
  "before",
  "after",
  "than",
  "then",
  "week",
  "teams",
  "system",
  "systems"
]);

// Beginner markers — metadata-reliable: a title/URL that advertises 101,
// getting-started, or crash-course material is education for newcomers, not a
// senior-team teaching artifact. Mirrors the beginner penalty in editorialEngine.
const beginnerMarkers = [
  "101",
  "beginner",
  "beginner's",
  "beginners",
  "for beginners",
  "getting started",
  "intro to",
  "introduction to",
  "crash course",
  "from scratch",
  "step-by-step guide for new"
];

// Teaching cues we look for in the fetched body (Stage 2). Unlike title cues,
// these are read against the full article text, where they actually mean the
// piece explains something rather than merely names a topic.
const teachingBodySignals = [
  "for example",
  "for instance",
  "step ",
  "first,",
  "next,",
  "here's how",
  "here is how",
  "how to",
  "walkthrough",
  "walk through",
  "let's",
  "in practice",
  "the key idea",
  "the takeaway",
  "consider",
  "imagine",
  "case study",
  "lesson",
  "pattern",
  "principle",
  "rule of thumb"
];

function hostAndPath(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname.toLowerCase(), path: parsed.pathname.toLowerCase() };
  } catch {
    const lower = url.toLowerCase();
    return { host: lower, path: lower };
  }
}

// Stage 1 metadata-reliable genre classifier. Returns a human-readable genre
// label when the URL/format alone proves the artifact can never be Teaching,
// otherwise null. Deliberately conservative: it keys off URL structure and
// unambiguous format words, never off teaching "quality", which a title cannot
// carry.
function nonTeachingGenre(candidate: CandidateResource): string | null {
  const { host, path } = hostAndPath(candidate.url);
  const text = textForCandidate(candidate);

  // Changelogs / release notes.
  if (
    /\/(releases?|changelog|release-notes|tags?)(\/|$)/.test(path) ||
    path.endsWith("releases.atom") ||
    hasAny(text, ["release notes", "changelog", "releases.atom", "github.com/releases"])
  ) {
    return "changelog/release notes (Evidence, not Teaching)";
  }

  // Documentation / reference / help-center / search-result pages.
  if (
    /\/(docs?|documentation|reference|api|manual|handbook)(\/|$)/.test(path) ||
    /\/(search|hc)(\/|$|\?)/.test(path) ||
    host.startsWith("help.") ||
    hasAny(text, ["api reference", "reference documentation", "documentation index", "docs index", "help center", "help center search"])
  ) {
    return "documentation/reference page (Reference, not Teaching)";
  }

  // Event / ticket / RSVP pages.
  if (
    ["eventbrite.com", "lu.ma", "meetup.com", "ti.to", "hopin.com"].some((eventHost) => host === eventHost || host.endsWith(`.${eventHost}`)) ||
    /\/(events?|tickets?|register|rsvp)(\/|$)/.test(path) ||
    hasAny(text, ["buy tickets", "register now", "rsvp", "get your ticket"])
  ) {
    return "event/ticket page (not Teaching)";
  }

  // GitHub topic / org / collection listing pages (and bare user/topic landings),
  // which are indexes, not articles.
  if (host === "github.com" || host.endsWith(".github.com")) {
    const segments = path.split("/").filter(Boolean);
    if (segments[0] === "topics" || segments[0] === "orgs" || segments[0] === "collections" || segments.length <= 1) {
      return "GitHub topic/listing page (not Teaching)";
    }
  }

  if (isPromotional(candidate.title, candidate.snippet || candidate.cleanSummary)) return promotionalGenre;

  return null;
}

// Only the title and the opening are searched. An essay that mentions a book, a
// launch or a webinar further down is still an essay.
const promotionalOpeningChars = 600;
const promotedThing = "(?:book|e-?book|course|webinar|workshop|masterclass|bootcamp|newsletter|conference|event|podcast|product)";
const promotionalTitle = new RegExp(
  [
    `^(?:new |free |upcoming )*${promotedThing} (?:announcement|launch|release|sale)\\s*(?:[:|–—-]|$)`,
    "^(?:announcing|now available|pre-?order|save the date|join us)\\b",
    "^(?:free |live |upcoming |on-demand )*webinar\\s*[:|–—-]",
    "\\b(?:subscribe to|sign up for) (?:our|my|the) newsletter\\b",
    "\\b(?:early[- ]bird|black friday|\\d+% off|discount code)\\b"
  ].join("|"),
  "i"
);
// The publisher speaking about its own offer. A third party's launch, reported
// in the opening of an essay, does not match.
const promotionalOpening = new RegExp(
  [
    "\\b(?:we|i)(?:'re| are|'m| am| couldn't be| could not be)(?: \\w+)? (?:thrilled|excited|proud|delighted|pleased|happy) to (?:announce|celebrate|launch)\\b",
    `\\bwe(?:'re| are) launching (?:our|a|the) (?:new |first )?${promotedThing}\\b`,
    "\\bwe think you'll (?:find value|love|enjoy)\\b",
    "\\b(?:pre-?order|order|buy|get|grab) your copy\\b",
    "\\b(?:save|reserve|claim) your (?:seat|spot)\\b",
    `\\b(?:register|sign up|enrol|enroll)(?: now| today)? for (?:our|my|this) (?:free |live |upcoming |new )*(?:course|webinar|workshop|masterclass|bootcamp)\\b`
  ].join("|"),
  "i"
);

export function isPromotional(title: string, text: string): boolean {
  const plain = (value: string) => cleanText(value).replace(/[‘’]/g, "'");
  return promotionalTitle.test(plain(title)) || promotionalOpening.test(plain(text).slice(0, promotionalOpeningChars));
}

const promotionalGenre = "announcement or promotion (it sells something, not Teaching)";

function hasBeginnerMarker(candidate: CandidateResource): boolean {
  const text = `${candidate.title} ${candidate.url}`.toLowerCase();
  return beginnerMarkers.some((marker) => text.includes(marker));
}

function lowTierOrThinSource(candidate: CandidateResource): string | null {
  if (candidate.sourceTier === 3) {
    return "tier-3 source (too low-authority to be the week's recommended reading)";
  }
  if (candidate.sourceCategory === "Social") {
    return "social source (too thin for a teaching recommendation)";
  }
  return null;
}

// ≤8 cap ordering: prefer the most authoritative tier first, then the source
// categories best suited to teaching. No teaching score is involved — this only
// decides which survivors are worth the fetch budget when more than the cap
// clear Stage 1.
function fetchCategoryRank(category: CandidateResource["sourceCategory"]): number {
  if (category === "Practical") return 0;
  if (category === "Talk") return 1;
  if (category === "Community") return 2;
  return 3;
}

function orderSurvivorsForFetch(survivors: Stage1Survivor[]): Stage1Survivor[] {
  return [...survivors].sort((a, b) => {
    if (a.candidate.sourceTier !== b.candidate.sourceTier) {
      return a.candidate.sourceTier - b.candidate.sourceTier;
    }
    return fetchCategoryRank(a.candidate.sourceCategory) - fetchCategoryRank(b.candidate.sourceCategory);
  });
}

function countTeachingBodySignals(bodyText: string): number {
  const lower = bodyText.toLowerCase();
  let count = 0;
  for (const signal of teachingBodySignals) {
    if (lower.includes(signal)) count += 1;
  }
  return count;
}

// Lightweight HTML → article-body extraction. Prefers the semantic <article> or
// <main> region, drops non-content chrome, strips tags/entities, and caps length
// so a single huge page cannot dominate term counting.
function extractArticleBody(html: string): string {
  const withoutChrome = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside[\s\S]*?<\/aside>/gi, " ");

  const articleMatch = withoutChrome.match(/<article[\s\S]*?<\/article>/i);
  const mainMatch = withoutChrome.match(/<main[\s\S]*?<\/main>/i);
  const region = articleMatch?.[0] ?? mainMatch?.[0] ?? withoutChrome;

  const text = cleanText(stripHtmlTags(decodeHtmlEntities(region)));
  return text.slice(0, 20000);
}

export async function defaultArticleBodyFetcher(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), articleFetchTimeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "user-agent": "ds-ai-curator/1.0 (+recommended-reading body fetch)",
        accept: "text/html,application/xhtml+xml"
      }
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("html") && contentType !== "") return null;
    const html = await response.text();
    const body = extractArticleBody(html);
    return body.length >= 200 ? body : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function emptyLearningRecommendation(): LearningRecommendationDebug {
  return {
    recommendation: null,
    recommendedReading: null,
    recommendedReadingSelectionReason: "",
    runnerUpRecommendation: null,
    laterRecommendations: [],
    teachingCandidatesConsidered: [],
    teachingCandidatesRejected: [],
    evidenceVsTeachingSeparation: "",
    whyItWon: "",
    alternativesLost: [],
    nullConsidered: true,
    nullReason: "Learning Recommendation did not run because no qualified resources were available."
  };
}

function normalizeUrl(url: string): string {
  return url.replace(/[#?].*$/, "").replace(/\/$/, "");
}

function uniqueQualifiedResources(resources: CandidateResource[]): CandidateResource[] {
  const seen = new Set<string>();
  const qualified: CandidateResource[] = [];

  for (const resource of resources) {
    const key = normalizeUrl(resource.url);
    if (seen.has(key)) continue;
    qualified.push(resource);
    seen.add(key);
  }

  return qualified;
}

function textForCandidate(candidate: CandidateResource): string {
  return cleanText(`${candidate.title} ${candidate.source} ${candidate.url} ${candidate.snippet} ${candidate.cleanSummary} ${candidate.rawText}`).toLowerCase();
}

function relationTerms(input: LearningRecommendationInput): Set<string> {
  const text = cleanText(
    [
      input.editorialBrief.thesis,
      input.editorialBrief.narrativeHeadline,
      input.editorialBrief.newReality,
      input.editorialBrief.whyNow,
      input.editorialBrief.editorialPosition,
      input.thesis?.claim,
      input.thesis?.whyNow
    ]
      .filter(Boolean)
      .join(" ")
  )
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, " ");

  return new Set(text.split(/\s+/).filter((term) => term.length > 3 && !stopWords.has(term)));
}

function countMatchingTerms(text: string, terms: Set<string>): number {
  let count = 0;
  for (const term of terms) {
    if (text.includes(term)) count += 1;
  }
  return count;
}

function hasAny(text: string, terms: string[]): boolean {
  return terms.some((term) => text.includes(term));
}

function baseLearningDebug(overrides: Partial<LearningRecommendationDebug>): LearningRecommendationDebug {
  const recommendation = overrides.recommendation ?? null;
  return {
    recommendation,
    recommendedReading: overrides.recommendedReading ?? recommendation,
    recommendedReadingSelectionReason: overrides.recommendedReadingSelectionReason ?? overrides.whyItWon ?? "",
    runnerUpRecommendation: overrides.runnerUpRecommendation ?? null,
    laterRecommendations: overrides.laterRecommendations ?? [],
    teachingCandidatesConsidered: overrides.teachingCandidatesConsidered ?? [],
    teachingCandidatesRejected: overrides.teachingCandidatesRejected ?? [],
    evidenceVsTeachingSeparation:
      overrides.evidenceVsTeachingSeparation ??
      "Recommended Reading is reserved for Teaching candidates; Evidence and Watchlist candidates remain proof signals.",
    whyItWon: overrides.whyItWon ?? "",
    alternativesLost: overrides.alternativesLost ?? [],
    nullConsidered: overrides.nullConsidered ?? true,
    nullReason: overrides.nullReason ?? ""
  };
}

function candidateByUrl(resources: CandidateResource[]): Map<string, CandidateResource> {
  return new Map(resources.map((resource) => [normalizeUrl(resource.url), resource]));
}

function qualificationSet(resources: CandidateResource[]): Set<string> {
  return new Set(resources.map((resource) => normalizeUrl(resource.url)));
}

function qualifiedUrlSet(input: LearningRecommendationInput): Set<string> {
  if (input.editorialQualification) {
    return new Set(
      input.editorialQualification
        .filter((qualification) => qualification.qualificationDecision === "qualified")
        .map((qualification) => normalizeUrl(qualification.url))
    );
  }

  return qualificationSet(input.qualifiedResources);
}

function connectedResourceUrls(input: LearningRecommendationInput): Set<string> {
  const urls = new Set<string>();
  if (input.thesis?.resourceUrl) urls.add(normalizeUrl(input.thesis.resourceUrl));
  for (const evidence of input.evidence) {
    urls.add(normalizeUrl(evidence.resourceRef.url));
  }
  for (const decision of input.selectionDecisions) {
    if (decision.selectionReason && !decision.rejectionReason) {
      urls.add(normalizeUrl(decision.url));
    }
  }
  return urls;
}

function teachingFitFor(assignment: EditorialRoleAssignment): EditorialRoleFit | null {
  return (
    assignment.possibleEditorialRoles.find((role) => role.role === "Teaching" && role.shouldBeReaderFacing) ?? null
  );
}

function survivorRef(survivor: Stage1Survivor): TeachingCandidateRejectionDebug {
  return {
    title: survivor.assignment.title,
    url: survivor.assignment.url,
    source: survivor.assignment.source,
    primaryRole: survivor.assignment.primaryRole,
    reason: ""
  };
}

// Stage 1 — metadata-reliable elimination only. No teaching score exists here on
// purpose: a title cannot support one. This decides eligibility using URL/genre
// patterns (changelogs, docs/reference, event/ticket, GitHub topic pages →
// never Teaching), beginner markers, and source tier. Thesis-connection and
// teaching comparison are deferred to Stage 2, where the body is available.
function stage1MetadataShortlist(
  input: LearningRecommendationInput,
  resourcesByUrl: Map<string, CandidateResource>,
  qualifiedUrls: Set<string>
): { survivors: Stage1Survivor[]; rejected: TeachingCandidateRejectionDebug[] } {
  const survivors: Stage1Survivor[] = [];
  const rejected: TeachingCandidateRejectionDebug[] = [];

  for (const assignment of input.editorialRoles?.roleAssignments ?? []) {
    const candidate = resourcesByUrl.get(normalizeUrl(assignment.url));
    const teachingFit = teachingFitFor(assignment);
    const reject = (reason: string) =>
      rejected.push({ title: assignment.title, url: assignment.url, source: assignment.source, primaryRole: assignment.primaryRole, reason });

    if (!candidate) {
      reject("Skipped because the source resource was not available to the recommendation engine.");
      continue;
    }
    if (!teachingFit) {
      reject(`Skipped because its reader-facing role is ${assignment.primaryRole}, not Teaching.`);
      continue;
    }
    // PR-159: a Practice essay may be Recommended Reading when it also has a
    // reader-facing Teaching fit (checked above). Evidence and every other
    // primary role stay out.
    if (assignment.primaryRole !== "Teaching" && assignment.primaryRole !== "Practice") {
      reject("Skipped because Recommended Reading requires Teaching (or Practice with a Teaching fit) as the primary role.");
      continue;
    }
    if (!qualifiedUrls.has(normalizeUrl(candidate.url))) {
      reject("Skipped because it did not pass Editorial Qualification.");
      continue;
    }

    if (input.verifiedUrls && !input.verifiedUrls.has(candidate.url)) {
      reject("Skipped because the relevance judge did not back it with a verified quote from the article.");
      continue;
    }
    const titleProblem = scrapingArtifactReason(candidate.title);
    if (titleProblem) {
      reject(`Skipped by Stage 1 metadata: ${titleProblem}`);
      continue;
    }
    if (!cleanText(candidate.cleanSummary || candidate.snippet)) {
      reject("Skipped by Stage 1 metadata: the source gave no teaser or summary.");
      continue;
    }

    const genre = nonTeachingGenre(candidate);
    if (genre) {
      reject(`Skipped by Stage 1 metadata: ${genre}.`);
      continue;
    }
    if (hasBeginnerMarker(candidate)) {
      reject("Skipped by Stage 1 metadata: beginner marker (101 / getting started / intro), which is newcomer education, not senior-team Teaching.");
      continue;
    }
    const lowTier = lowTierOrThinSource(candidate);
    if (lowTier) {
      reject(`Skipped by Stage 1 metadata: ${lowTier}.`);
      continue;
    }

    survivors.push({ assignment, candidate, teachingFit });
  }

  return { survivors, rejected };
}

// Stage 2 — for the shortlisted survivors only, fetch and extract the article
// body and run thesis-connection + teaching comparison against that body (never
// the snippet). Fetches run in parallel within the ≤8 budget. A survivor whose
// body cannot be fetched, or whose body is not about the thesis, is excluded
// honestly rather than judged on its title/snippet.
async function stage2BodyJudgment(
  shortlist: Stage1Survivor[],
  connectedUrls: Set<string>,
  thesisTerms: Set<string>,
  fetchArticleBody: ArticleBodyFetcher,
  readingNotes: ReadonlyMap<string, ReadingNotes>
): Promise<{ judged: Stage2Judged[]; rejected: TeachingCandidateRejectionDebug[] }> {
  const rejected: TeachingCandidateRejectionDebug[] = [];
  const bodies = await Promise.all(
    shortlist.map((survivor) => fetchArticleBody(survivor.candidate.url).catch(() => null))
  );

  const judged: Stage2Judged[] = [];
  shortlist.forEach((survivor, index) => {
    const body = bodies[index];
    const directlyConnected = connectedUrls.has(normalizeUrl(survivor.candidate.url));

    if (!body) {
      rejected.push({
        ...survivorRef(survivor),
        reason: "Skipped in Stage 2 because the article body could not be fetched or extracted; Recommended Reading is judged on the body, not the snippet."
      });
      return;
    }

    // The feed teaser may leave out what the page opens with.
    if (isPromotional(survivor.candidate.title, body)) {
      rejected.push({ ...survivorRef(survivor), reason: `Skipped in Stage 2: ${promotionalGenre}.` });
      return;
    }

    const bodyText = body.toLowerCase();
    const thesisTermMatches = countMatchingTerms(bodyText, thesisTerms);
    const connectedToThesis = directlyConnected || thesisTermMatches >= 3;
    const teachingSignalCount = countTeachingBodySignals(body);

    if (!connectedToThesis) {
      rejected.push({
        ...survivorRef(survivor),
        reason: `Skipped in Stage 2 because the fetched body is not about this week's thesis (only ${thesisTermMatches} thesis term(s) present in the article).`
      });
      return;
    }

    // Both lines are the judge's, written after reading the article. Without
    // either, the card would be a bare title that gives no reason to read it.
    const { candidate } = survivor;
    const { whyRead = "", readerGain = "" } = readingNotes.get(candidate.url) ?? {};
    const pageText = [body, candidate.snippet, candidate.cleanSummary].join(" | ");
    const names = [candidate.title, candidate.source];
    const whyProblem = readingNoteProblem(whyRead, pageText, names);
    const gainProblem =
      readingNoteProblem(readerGain, pageText, names) ??
      (wordsOf(readerGain).join(" ") === wordsOf(whyRead).join(" ") ? "repeats the reason to read it" : null);
    if (whyProblem || gainProblem) {
      const problems = [whyProblem && `the reason to read it ${whyProblem}`, gainProblem && `the reader takeaway ${gainProblem}`];
      rejected.push({ ...survivorRef(survivor), reason: `Skipped in Stage 2 because ${problems.filter(Boolean).join(" and ")}.` });
      return;
    }

    const score = thesisTermMatches * 8 + teachingSignalCount * 5 + (directlyConnected ? 15 : 0);
    judged.push({
      survivor,
      bodyFetched: true,
      whyRead,
      readerGain,
      thesisTermMatches,
      connectedToThesis,
      teachingSignalCount,
      score,
      reason: `body carries ${thesisTermMatches} thesis-term match(es) and ${teachingSignalCount} teaching cue(s)${directlyConnected ? ", and is directly part of the evidence set" : ""}`
    });
  });

  return { judged, rejected };
}

async function selectRoleBasedRecommendation(
  input: LearningRecommendationInput,
  options: LearningRecommendationOptions
): Promise<LearningRecommendationDebug | null> {
  if (!input.editorialRoles) return null;

  const allResources = uniqueQualifiedResources([...(input.allResources ?? []), ...input.qualifiedResources]);
  const resourcesByUrl = candidateByUrl(allResources);
  const qualifiedUrls = qualifiedUrlSet(input);
  const connectedUrls = connectedResourceUrls(input);
  const thesisTerms = relationTerms(input);
  const fetchArticleBody = options.fetchArticleBody ?? defaultArticleBodyFetcher;
  const maxFetches = Math.max(1, options.maxTeachingFetches ?? defaultMaxTeachingFetches);

  // Stage 1: metadata-only elimination → eligible Teaching survivors.
  const { survivors, rejected: stage1Rejected } = stage1MetadataShortlist(input, resourcesByUrl, qualifiedUrls);
  const ordered = orderSurvivorsForFetch(survivors);
  const shortlist = ordered.slice(0, maxFetches);
  const overflow = ordered.slice(maxFetches);

  const rejected: TeachingCandidateRejectionDebug[] = [...stage1Rejected];
  for (const survivor of overflow) {
    rejected.push({
      ...survivorRef(survivor),
      reason: `Skipped because the Stage 1 shortlist is capped at ${maxFetches}; higher-tier Teaching candidates were fetched first.`
    });
  }

  // Stage 2: body-based thesis-connection + teaching comparison, shortlist only.
  const { judged, rejected: stage2Rejected } = await stage2BodyJudgment(shortlist, connectedUrls, thesisTerms, fetchArticleBody, input.readingNotes ?? new Map());
  rejected.push(...stage2Rejected);

  const considered: TeachingCandidateDebug[] = judged.map((item) => ({
    title: item.survivor.assignment.title,
    url: item.survivor.assignment.url,
    source: item.survivor.assignment.source,
    primaryRole: item.survivor.assignment.primaryRole,
    teachingFit: item.survivor.teachingFit.fit,
    qualified: true,
    connectedToThesis: item.connectedToThesis,
    score: item.score,
    reason: `Stage 2 (body): ${item.reason}`
  }));

  judged.sort((a, b) => b.score - a.score);
  const best = judged[0] ?? null;
  const nullReason =
    "No Teaching candidate passed every check (see teachingCandidatesRejected), so Recommended Reading was omitted instead of falling back to evidence, docs, or changelogs.";

  if (!best) {
    return baseLearningDebug({
      recommendation: null,
      recommendedReading: null,
      recommendedReadingSelectionReason: nullReason,
      runnerUpRecommendation: null,
      teachingCandidatesConsidered: considered,
      teachingCandidatesRejected: rejected,
      whyItWon: "",
      alternativesLost: [],
      nullConsidered: true,
      nullReason
    });
  }

  const recommendation = recommendationFor(best);
  const whyItWon = `${best.survivor.candidate.title} became Recommended Reading because its fetched article body ${best.reason} — the strongest thesis-connected teaching artifact after Stage 2.`;

  // Written up now, at negligible cost (no extra fetch — the body is already
  // in memory), so that when the issue already shows the winner, digestService.ts
  // can promote the next one without re-running Stage 2 (PR-30).
  const [runnerUpRecommendation = null, ...laterRecommendations] = judged.slice(1).map(recommendationFor);

  return baseLearningDebug({
    recommendation,
    recommendedReading: recommendation,
    recommendedReadingSelectionReason: whyItWon,
    runnerUpRecommendation,
    laterRecommendations,
    teachingCandidatesConsidered: considered,
    teachingCandidatesRejected: rejected,
    whyItWon,
    alternativesLost: judged.slice(1, 6).map((item) => ({
      title: item.survivor.candidate.title,
      url: item.survivor.candidate.url,
      source: item.survivor.candidate.source,
      sourceCategory: item.survivor.candidate.sourceCategory,
      score: item.score,
      reason: `Stage 2 (body): ${item.reason}`
    })),
    nullConsidered: true,
    nullReason: "Null was considered because Recommended Reading should disappear rather than fall back to evidence, docs, or changelogs."
  });
}

function formatFor(candidate: CandidateResource): string {
  const text = textForCandidate(candidate);
  if (candidate.sourceCategory === "Talk" || text.includes("youtube") || text.includes("conference") || text.includes("session")) {
    return "Talk";
  }
  if (candidate.sourceCategory === "Research") return "Research";
  if (text.includes("docs") || text.includes("documentation")) return "Docs";
  if (text.includes("course") || text.includes("frontend masters")) return "Course";
  if (text.includes("essay") || candidate.sourceCategory === "Practical") return "Essay";
  return "Article";
}

function estimateMinutes(candidate: CandidateResource, format: string): number {
  if (format === "Talk") return 20;
  if (format === "Course") return 20;
  const textLength = `${candidate.snippet} ${candidate.cleanSummary} ${candidate.rawText}`.split(/\s+/).filter(Boolean).length;
  return Math.max(6, Math.min(20, Math.ceil(textLength / 140) + 5));
}

// Phrases that would fit any article, so they give no reason to read this one.
// The first four are from the openers this module used to put before a sentence
// lifted from the page.
const stockPhrases = [
  "worth your time",
  "not just the claim",
  "not just the concept",
  "see it differently",
  "find value",
  "valuable insight",
  "must-read",
  "must read"
];
const copiedRunWords = 8;
const minNoteWords = 6;

const wordsOf = (text: string) =>
  cleanText(text).toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}]+(?:'\p{L}+)?/gu) ?? [];

// Why a reader-facing note cannot be printed, or null when it can. The note is
// model text about a third-party page, so nothing is patched: it passes as
// written or the article is not recommended.
export function readingNoteProblem(note: string, pageText: string, names: readonly string[] = []): string | null {
  const words = wordsOf(note);
  if (words.length === 0) return "is missing";
  if (words.length < minNoteWords) return "is too short to say anything";
  if (machineryTermsIn(note).length > 0) return "uses internal vocabulary";
  if (foreignWordsIn(note, names).length > 0) return "is not in English";
  if (/https?:|www\./i.test(note)) return "contains a link";
  const lower = note.toLowerCase();
  if (stockPhrases.some((phrase) => lower.includes(phrase))) return "is a stock phrase";
  const page = ` ${wordsOf(pageText).join(" ")} `;
  for (let start = 0; start + copiedRunWords <= words.length; start += 1) {
    if (page.includes(` ${words.slice(start, start + copiedRunWords).join(" ")} `)) return "is copied from the page";
  }
  return null;
}

function recommendationFor({ survivor: { candidate }, score, whyRead, readerGain }: Stage2Judged): LearningRecommendation {
  const format = formatFor(candidate);
  return {
    title: candidate.title,
    url: candidate.url,
    author: candidate.source,
    source: candidate.source,
    format,
    estimatedMinutes: estimateMinutes(candidate, format),
    readerGain,
    whyRecommended: whyRead,
    confidence: Math.max(0.5, Math.min(0.95, Math.round((score / 100) * 100) / 100))
  };
}

export async function selectLearningRecommendation(
  input: LearningRecommendationInput,
  options: LearningRecommendationOptions = {}
): Promise<LearningRecommendationDebug> {
  if (!input.editorialBrief.thesis && !input.thesis?.claim) {
    return baseLearningDebug({
      recommendation: null,
      whyItWon: "",
      alternativesLost: [],
      nullConsidered: true,
      nullReason: "Learning Recommendation returned null because no editorial thesis was available to teach."
    });
  }

  const roleBasedRecommendation = await selectRoleBasedRecommendation(input, options);
  if (roleBasedRecommendation) return roleBasedRecommendation;

  if (input.qualifiedResources.length === 0) return emptyLearningRecommendation();
  return baseLearningDebug({ nullReason: "Recommended Reading needs editorial roles and an article body; without them it is omitted." });
}
