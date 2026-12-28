import { curatedSources, type CuratedSource } from "./sources.js";
import { cleanText, decodeHtmlEntities, stripHtmlTags, summarizeReleaseText, truncateText } from "./textUtils.js";
import { hasDesignSystemAnchor } from "./designSystemAnchors.js";
import { scoredRawText } from "./scoringText.js";
import { countMatchingTerms, hasAllTerms, hasAnyTerm } from "./termMatch.js";

export type SourceCategory = "Official" | "Practical" | "Talk" | "Community" | "Research" | "Social";

export type CandidateResource = {
  title: string;
  url: string;
  source: string;
  published_date: string;
  snippet: string;
  cleanSummary: string;
  rawText: string;
  sourceTier: 1 | 2 | 3;
  sourceScore: number;
  relevanceScore: number;
  recencyScore: number;
  technicalDepthScore: number;
  practicalityScore: number;
  noveltyScore: number;
  worthYourTimeScore: number;
  readerValue: number;
  learningValue: number;
  sourceCategory: SourceCategory;
  rankingExplanation: string;
  directDesignSystemEvidence: string;
};

export type SourceResult = {
  source: string;
  success: boolean;
  // Raw item count straight from the parser (unchanged meaning).
  candidatesFound: number;
  error: string | null;
  // Per-source health. rawItems === candidatesFound; validItems are the items
  // surviving the scraping-artifact filter (deduped by URL within the source);
  // datedItems are the valid ones with a trustworthy, parseable date. `success`
  // means validItems > 0, and for feeds datedItems > 0 as well.
  rawItems: number;
  validItems: number;
  datedItems: number;
  reason: string;
};

export type DroppedCandidate = {
  title: string;
  url: string;
  source: string;
  reason: string;
};

// Full audit trail for the collection pipeline: raw parsed items across all
// sources, before any filtering, down to the final capped candidate pool.
export type PipelineCounts = {
  rawCount: number;
  dedupedCount: number;
  plausibleCount: number;
  englishAndRecentCount: number;
  finalCount: number;
  // Plausible items whose date is blank, unparseable or more than a day in the
  // future. They are treated as dateless; whether they pass is a flag.
  datelessCount?: number;
  datelessDroppedCount?: number;
  // Dated items older than the age window (CURATOR_MAX_AGE_DAYS), including the
  // ones whose date was found only on the article page.
  staleDroppedCount?: number;
  // Dateless items that got their date from the article page.
  datedFromPageCount?: number;
  // Ranked candidates removed by the per-source-family cap, before the global cap.
  familyCappedCount?: number;
};

export type CandidateCollectionResult = {
  candidates: CandidateResource[];
  sourceResults: SourceResult[];
  droppedArtifacts: DroppedCandidate[];
  pipelineCounts: PipelineCounts;
};

export type UnscoredCandidateResource = Omit<
  CandidateResource,
  | "relevanceScore"
  | "recencyScore"
  | "technicalDepthScore"
  | "practicalityScore"
  | "noveltyScore"
  | "worthYourTimeScore"
  | "readerValue"
  | "learningValue"
  | "sourceCategory"
  | "rankingExplanation"
  | "directDesignSystemEvidence"
>;

const maxCandidates = 30;
// One prolific source (or one family of near-identical sources, such as the
// fourteen arXiv queries) must not fill the shortlist on its own.
export const maxCandidatesPerSourceFamily = 4;
const requestTimeoutMs = 8000;

function stripTags(value: string): string {
  return stripHtmlTags(decodeHtmlEntities(value)).replace(/\s+/g, " ").trim();
}

function decodeEntities(value: string): string {
  return decodeHtmlEntities(value).trim();
}

function normalizeTitle(value: string): string {
  return decodeEntities(stripTags(value)).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function clampScore(value: number): number {
  return Math.max(1, Math.min(5, Math.round(value)));
}

function textForScoring(candidate: Pick<CandidateResource, "title" | "source" | "snippet" | "rawText">): string {
  return ` ${candidate.title} ${candidate.source} ${candidate.snippet} ${scoredRawText(candidate.rawText)} `.toLowerCase();
}

function clampAudienceValue(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function evidenceSentence(candidate: UnscoredCandidateResource, label: string, matchedTerms: string[]): string {
  const sourceText = compactText(`${candidate.title}. ${candidate.snippet || candidate.rawText}`.slice(0, 260));
  return `${label}: ${matchedTerms.join(" + ")} evidence in title/snippet. ${sourceText}`;
}

function directDesignSystemEvidenceFor(candidate: UnscoredCandidateResource): string {
  const combined = ` ${candidate.title} ${candidate.snippet} ${scoredRawText(candidate.rawText)} `.toLowerCase();
  const title = candidate.title.toLowerCase();
  const evidenceRules: Array<{ label: string; terms: string[] }> = [
    { label: "Direct Design System anchor", terms: ["design system"] },
    { label: "Direct Design System anchor", terms: ["design systems"] },
    { label: "Component library anchor", terms: ["component library"] },
    { label: "Component library anchor", terms: ["component libraries"] },
    { label: "Design tokens anchor", terms: ["design tokens"] },
    { label: "Storybook workflow anchor", terms: ["storybook"] },
    { label: "Figma component anchor", terms: ["figma", "component"] },
    { label: "Figma library anchor", terms: ["figma", "library"] },
    { label: "Design-to-code anchor", terms: ["design-to-code"] },
    { label: "Design-to-code anchor", terms: ["design to code"] },
    { label: "Design System Agent anchor", terms: ["design system agent"] },
    { label: "QA Design System Agent anchor", terms: ["qa design system agent"] },
    { label: "MCP and Figma anchor", terms: ["mcp", "figma"] },
    { label: "MCP and Figma anchor", terms: ["model context protocol", "figma"] },
    { label: "MCP and Storybook anchor", terms: ["mcp", "storybook"] },
    { label: "MCP and Storybook anchor", terms: ["model context protocol", "storybook"] },
    { label: "AI and Design System anchor", terms: ["ai", "design system"] },
    { label: "AI and Design System anchor", terms: ["artificial intelligence", "design system"] },
    { label: "AI and component library anchor", terms: ["ai", "component library"] },
    { label: "AI and design tokens anchor", terms: ["ai", "design tokens"] }
  ];

  if (title.includes("fine-grained music retrieval")) {
    return "";
  }

  const match = evidenceRules.find((rule) => hasAllTerms(combined, rule.terms));
  if (!match) {
    return "";
  }

  return evidenceSentence(candidate, match.label, match.terms);
}

function sourceCategoryFor(candidate: UnscoredCandidateResource): SourceCategory {
  const source = candidate.source.toLowerCase();
  const url = candidate.url.toLowerCase();
  const title = candidate.title.toLowerCase();
  const combined = `${source} ${url} ${title}`;

  // Host names must match whole: "x.com" is also the end of sparkbox.com.
  if (/(?:^|[\s/.])(?:(?:instagram|twitter|x)\.com|threads\.(?:net|com)|bsky\.\w+)\b|\bbluesky\b/.test(`${source} ${url}`)) {
    return "Social";
  }

  if (source.includes("arxiv") || url.includes("arxiv.org") || source.includes("acm") || source.includes("research")) {
    return "Research";
  }

  if (
    combined.includes("youtube") ||
    hasAnyTerm(combined, ["conference", "config", "react conf", "session", "syntax"]) ||
    combined.includes("podcast") ||
    combined.includes("frontend masters") ||
    combined.includes("latent space") ||
    combined.includes("google i/o") ||
    combined.includes("microsoft build") ||
    combined.includes("github universe") ||
    combined.includes("css day") ||
    combined.includes("design systems london") ||
    combined.includes("into design systems")
  ) {
    return "Talk";
  }

  if (
    combined.includes("github.com/search") ||
    combined.includes("discussions") ||
    combined.includes("reddit") ||
    combined.includes("linkedin") ||
    combined.includes("dev.to") ||
    combined.includes("hashnode") ||
    combined.includes("designer blog")
  ) {
    return "Community";
  }

  if (
    combined.includes("medium") ||
    combined.includes("smashing") ||
    combined.includes("ux collective") ||
    combined.includes("designops") ||
    combined.includes("sidebar") ||
    combined.includes("figmalion") ||
    combined.includes("femke") ||
    combined.includes("tldr design") ||
    combined.includes("lenny") ||
    combined.includes("nielsen norman") ||
    combined.includes("css-tricks") ||
    combined.includes("chrome developers") ||
    combined.includes("react blog") ||
    combined.includes("toools") ||
    combined.includes("product disrupt") ||
    combined.includes("evil martians")
  ) {
    return "Practical";
  }

  return "Official";
}

function baseAudienceValues(category: SourceCategory): { readerValue: number; learningValue: number } {
  switch (category) {
    case "Official":
      return { readerValue: 62, learningValue: 58 };
    case "Practical":
      return { readerValue: 88, learningValue: 90 };
    case "Talk":
      return { readerValue: 78, learningValue: 88 };
    case "Community":
      return { readerValue: 58, learningValue: 55 };
    case "Research":
      return { readerValue: 34, learningValue: 38 };
    case "Social":
      return { readerValue: 28, learningValue: 24 };
  }
}

function audienceValuesFor(candidate: UnscoredCandidateResource, category: SourceCategory): { readerValue: number; learningValue: number; reasons: string[] } {
  const text = textForScoring(candidate);
  const base = baseAudienceValues(category);
  let readerValue = base.readerValue;
  let learningValue = base.learningValue;
  const reasons = [`${category} source profile`];

  const teachingSignals = ["guide", "tutorial", "walkthrough", "playbook", "checklist", "how to", "example", "examples", "pattern", "case study"];
  const practicalSignals = ["workflow", "implementation", "migration", "integration", "docs", "documentation", "component", "figma", "storybook", "accessibility", "tokens"];
  const denseSignals = ["paper", "benchmark", "abstract", "dataset", "survey", "release notes", "changelog", "alpha", "beta"];
  const designerSignals = ["designer", "designers", "product design", "ux", "figma", "design system", "design systems", "tokens", "components"];

  const teachingMatches = countMatchingTerms(text, teachingSignals);
  const practicalMatches = countMatchingTerms(text, practicalSignals);
  const designerMatches = countMatchingTerms(text, designerSignals);
  const denseMatches = countMatchingTerms(text, denseSignals);

  if (teachingMatches > 0) {
    readerValue += Math.min(14, teachingMatches * 4);
    learningValue += Math.min(18, teachingMatches * 5);
    reasons.push("teaching cues");
  }

  if (practicalMatches > 0) {
    readerValue += Math.min(10, practicalMatches * 2);
    learningValue += Math.min(12, practicalMatches * 3);
    reasons.push("practical workflow cues");
  }

  if (designerMatches > 0) {
    readerValue += Math.min(10, designerMatches * 2);
    reasons.push("designer-facing language");
  }

  if (denseMatches > 0) {
    readerValue -= Math.min(18, denseMatches * 4);
    learningValue -= Math.min(14, denseMatches * 3);
    reasons.push("dense or announcement-style format");
  }

  return {
    readerValue: clampAudienceValue(readerValue),
    learningValue: clampAudienceValue(learningValue),
    reasons
  };
}

function rankingExplanationFor(
  category: SourceCategory,
  readerValue: number,
  learningValue: number,
  worthYourTimeScore: number,
  reasons: string[]
): string {
  return `${category} source. Reader value ${readerValue}/100 and learning value ${learningValue}/100 from ${reasons.join(", ")}; evidence quality remains represented by worthYourTimeScore ${worthYourTimeScore}/5.`;
}

const msPerDay = 1000 * 60 * 60 * 24;
const datelessRecencyScore = 2;

// A date we can trust to place the item in time. Blank, unparseable and
// future-dated (more than one day ahead, allowing for timezone skew) values
// are all "dateless": we do not know when the item was published.
export function trustedPublishedTime(publishedDate: string, now = Date.now()): number | undefined {
  if (!publishedDate) {
    return undefined;
  }

  const published = Date.parse(publishedDate);
  if (Number.isNaN(published) || published - now > msPerDay) {
    return undefined;
  }

  return published;
}

export function calculateRecencyScore(publishedDate: string): number {
  const published = trustedPublishedTime(publishedDate);
  if (published === undefined) {
    return datelessRecencyScore;
  }

  const daysOld = (Date.now() - published) / msPerDay;
  if (daysOld <= 30) return 5;
  if (daysOld <= 90) return 4;
  if (daysOld <= 365) return 3;
  if (daysOld <= 730) return 2;
  return 1;
}

// Unknown age: ranked level with items that are three to six months old.
const datelessShortlistWeight = 12;

function shortlistRecencyWeight(publishedDate: string): number {
  const published = trustedPublishedTime(publishedDate);
  if (published === undefined) return datelessShortlistWeight;

  const daysOld = (Date.now() - published) / msPerDay;
  if (daysOld <= 7) return 40;
  if (daysOld <= 30) return 32;
  if (daysOld <= 90) return 20;
  if (daysOld <= 180) return 12;
  if (daysOld <= 365) return 6;
  return 0;
}

// Decides which items fill the shortlist. Being on topic counts once, however
// many listed words the text repeats: the 1-5 scores grow with keyword density,
// so sorting on them let long old guides crowd out this week's items. Those
// scores are still reported and used downstream.
export function shortlistScore(
  candidate: Pick<CandidateResource, "relevanceScore" | "published_date" | "sourceScore">
): number {
  const onTopic = candidate.relevanceScore > 2 ? 50 : 0;
  return onTopic + shortlistRecencyWeight(candidate.published_date) + candidate.sourceScore * 4;
}

export function scoreCandidate(candidate: UnscoredCandidateResource): CandidateResource {
  const text = textForScoring(candidate);
  const directDsSignals = [
    "design system",
    "design systems",
    "component library",
    "design tokens",
    "storybook",
    "figma",
    "design-to-code",
    "accessibility",
    "governance",
    "design qa",
    "visual regression",
    "model context protocol",
    " mcp "
  ];
  const actionSignals = [
    "release",
    "changelog",
    "documentation",
    "docs",
    "guide",
    "workflow",
    "integration",
    "testing",
    "qa",
    "automation",
    "migration",
    "api",
    "tokens",
    "agent"
  ];
  const technicalSignals = [
    "api",
    "github",
    "storybook",
    "react",
    "react native",
    "code",
    "component",
    "tokens",
    "mcp",
    "schema",
    "metadata",
    "testing",
    "architecture"
  ];
  const noveltySignals = [
    "new",
    "introducing",
    "launch",
    "release",
    "beta",
    "mcp",
    "agent",
    "ai",
    "automation",
    "generation",
    "design-to-code"
  ];

  // accessibility, governance and MCP add relevance only next to an anchor.
  const relevanceScore = hasDesignSystemAnchor(text)
    ? clampScore(2 + Math.min(3, Math.max(1, countMatchingTerms(text, directDsSignals))))
    : 2;
  const technicalDepthScore = clampScore(2 + Math.min(3, countMatchingTerms(text, technicalSignals)));
  const practicalityScore = clampScore(2 + Math.min(3, countMatchingTerms(text, actionSignals)));
  const noveltyScore = clampScore(2 + Math.min(3, countMatchingTerms(text, noveltySignals)));
  const recencyScore = calculateRecencyScore(candidate.published_date);
  const directDesignSystemEvidence = directDesignSystemEvidenceFor(candidate);
  const sourceCategory = sourceCategoryFor(candidate);
  const audienceValues = audienceValuesFor(candidate, sourceCategory);
  const worthYourTimeScore = clampScore(
    relevanceScore * 0.35 +
      practicalityScore * 0.25 +
      candidate.sourceScore * 0.2 +
      technicalDepthScore * 0.1 +
      noveltyScore * 0.1
  );

  return {
    ...candidate,
    relevanceScore,
    recencyScore,
    technicalDepthScore,
    practicalityScore,
    noveltyScore,
    worthYourTimeScore,
    readerValue: audienceValues.readerValue,
    learningValue: audienceValues.learningValue,
    sourceCategory,
    rankingExplanation: rankingExplanationFor(
      sourceCategory,
      audienceValues.readerValue,
      audienceValues.learningValue,
      worthYourTimeScore,
      audienceValues.reasons
    ),
    directDesignSystemEvidence
  };
}

function absoluteUrl(href: string, baseUrl: string): string | undefined {
  try {
    return new URL(decodeEntities(href), baseUrl).toString();
  } catch {
    return undefined;
  }
}

async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
        "User-Agent": "DS-AI-Curator/1.0"
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

function textBetween(xml: string, tag: string): string | undefined {
  const escapedTag = tag.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escapedTag}[^>]*>([\\s\\S]*?)<\\/${escapedTag}>`, "i"));
  return match ? cleanText(match[1]) : undefined;
}

function rawTextBetween(xml: string, tag: string): string | undefined {
  const escapedTag = tag.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
  const match = xml.match(new RegExp(`<${escapedTag}[^>]*>([\\s\\S]*?)<\\/${escapedTag}>`, "i"));
  return match ? decodeEntities(match[1]) : undefined;
}

function feedLink(block: string, sourceUrl: string): string | undefined {
  const rssLink = textBetween(block, "link");
  if (rssLink?.startsWith("http")) {
    return rssLink;
  }

  const alternateLink =
    block.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i)?.[1] ??
    block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i)?.[1];

  if (alternateLink) {
    return absoluteUrl(alternateLink, sourceUrl);
  }

  const hrefLink = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i)?.[1];
  return hrefLink ? absoluteUrl(hrefLink, sourceUrl) : undefined;
}

// Scraped cards carry no date, but many blogs put it in the URL
// (/changelog/2026-03-06-title/, /2026/03/06/title). Only a full, real date
// counts: a year and month alone would invent the day.
export function dateFromUrl(url: string): string {
  const [, year, , month, day] = url.match(/\/(20\d\d)([-/])(\d\d)\2(\d\d)(?=[-/?#]|$)/) ?? [];
  if (!year) return "";
  const iso = `${year}-${month}-${day}`;
  const time = Date.parse(iso);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(iso) ? iso : "";
}

export function parseFeedItems(xml: string, source: CuratedSource): UnscoredCandidateResource[] {
  const blocks = [
    ...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi),
    ...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)
  ].map((match) => match[0]);

  return blocks
    .map((block): UnscoredCandidateResource | undefined => {
      const title = textBetween(block, "title");
      const url = feedLink(block, source.url);
      const publishedDate =
        textBetween(block, "pubDate") ??
        textBetween(block, "published") ??
        textBetween(block, "dc:date") ??
        textBetween(block, "updated");
      const rawSnippet =
        rawTextBetween(block, "description") ??
        rawTextBetween(block, "summary") ??
        rawTextBetween(block, "content:encoded") ??
        rawTextBetween(block, "content") ??
        "";

      if (!title || !url) {
        return undefined;
      }

      const isStorybookRelease = source.name === "Storybook Releases";
      const cleanSummary = isStorybookRelease ? summarizeReleaseText(rawSnippet) : truncateText(rawSnippet, 280);
      const displayTitle = isStorybookRelease ? `Storybook release: ${title}` : title;

      if (isStorybookRelease && !cleanSummary) {
        return undefined;
      }

      return {
        title: displayTitle,
        url,
        source: source.name,
        published_date: publishedDate ?? dateFromUrl(url),
        snippet: cleanSummary,
        cleanSummary,
        rawText: cleanText(rawSnippet),
        sourceTier: source.tier,
        sourceScore: source.sourceScore
      };
    })
    .filter((candidate): candidate is UnscoredCandidateResource => Boolean(candidate));
}

// stripHtmlTags turns every block-level closing tag into a literal ". ", so
// feeding a whole card (heading + date + summary + "Read more") through it
// produces a period-riddled run-on string instead of a headline. Prefer the
// card's own heading element as the title when one exists; fall back to the
// whole block only when the card has no heading to extract. h4-h6 included
// deliberately: some sites (e.g. anthropic.com) style their card headline as
// an <h4>, not <h1>-<h3> — still a semantic headline, not body text.
export function titleFromCardHtml(cardHtml: string): string {
  const headingMatch = cardHtml.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
  if (headingMatch) {
    const headingTitle = decodeEntities(stripTags(headingMatch[1]));
    if (headingTitle) {
      return headingTitle;
    }
  }

  return decodeEntities(stripTags(cardHtml));
}

// Text that belongs to a link's own card, never to the page. Looks inside the
// anchor first, then inside the nearest enclosing <article>/<li> — but only
// when that element is a card for this one link (a single distinct href), so
// a list wrapper full of other links cannot lend its paragraph to this one.
function firstParagraph(html: string, title: string): string {
  for (const match of html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const text = stripTags(match[1]);
    if (text && text !== title) {
      return text;
    }
  }
  return "";
}

function enclosingCardHtml(html: string, linkStart: number, linkEnd: number): string {
  let best = "";
  let bestOpen = -1;
  for (const tag of ["article", "li"]) {
    const open = html.slice(0, linkStart).toLowerCase().lastIndexOf(`<${tag}`);
    if (open < 0 || open < bestOpen) continue;
    const closeTag = `</${tag}>`;
    const closedBefore = html.slice(open, linkStart).toLowerCase().includes(closeTag);
    const close = html.toLowerCase().indexOf(closeTag, linkEnd);
    if (closedBefore || close < 0) continue;
    bestOpen = open;
    best = html.slice(open, close + closeTag.length);
  }
  if (!best) return "";
  const hrefs = new Set([...best.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)].map((m) => m[1]));
  return hrefs.size <= 1 ? best : "";
}

// [start, end) character ranges of every <tag>...</tag> element, nesting-aware.
function elementRanges(html: string, tag: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const stack: number[] = [];
  for (const match of html.matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi"))) {
    const index = match.index ?? 0;
    if (match[1]) {
      const start = stack.pop();
      if (start !== undefined) ranges.push([start, index + match[0].length]);
    } else if (!match[0].endsWith("/>")) {
      stack.push(index);
    }
  }
  return ranges;
}

function within(index: number, ranges: Array<[number, number]>): boolean {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function pageKey(url: string): string {
  return url.replace(/#.*$/, "").replace(/\/$/, "");
}

export function parseHtmlItems(html: string, source: CuratedSource): UnscoredCandidateResource[] {
  const links = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];

  // Site chrome is excluded by structure. <header>/<footer> inside an <article>
  // are that article's own byline/headline block, so only chrome-level ones
  // (outside any article) are excluded; <nav> and <aside> always are.
  const articleRanges = elementRanges(html, "article");
  const chromeRanges = [
    ...elementRanges(html, "nav"),
    ...elementRanges(html, "aside"),
    ...[...elementRanges(html, "header"), ...elementRanges(html, "footer")].filter(
      ([start]) => !within(start, articleRanges)
    )
  ];
  const mainRanges = [...elementRanges(html, "main"), ...articleRanges];
  const pageUrlKey = pageKey(source.url);
  const seenUrls = new Set<string>();

  return links
    .map((match): UnscoredCandidateResource | undefined => {
      const attrs = match[1];
      const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
      if (!href || href.trim().startsWith("#")) {
        return undefined;
      }

      const linkIndex = match.index ?? 0;
      if (within(linkIndex, chromeRanges)) {
        return undefined;
      }
      if (mainRanges.length > 0 && !within(linkIndex, mainRanges)) {
        return undefined;
      }

      const url = absoluteUrl(href, source.url);
      if (url) {
        const parsed = new URL(url);
        const isWebUrl = parsed.protocol === "http:" || parsed.protocol === "https:";
        const isSiteRoot = parsed.pathname === "/" && !parsed.search;
        if (!isWebUrl || isSiteRoot || pageKey(url) === pageUrlKey) {
          return undefined;
        }
      }
      const ariaLabel = decodeEntities(attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] ?? "");
      let title = titleFromCardHtml(match[2]);
      if (title.length < 12 && ariaLabel.length >= 12) {
        title = ariaLabel;
      }

      if (!url || !title || title.length < 12) {
        return undefined;
      }

      const urlKey = pageKey(url);
      if (seenUrls.has(urlKey)) {
        return undefined;
      }
      seenUrls.add(urlKey);

      const linkStart = linkIndex;
      const card = enclosingCardHtml(html, linkStart, linkStart + match[0].length);
      const snippet = truncateText(firstParagraph(match[2], title) || firstParagraph(card, title), 280);

      return {
        title,
        url,
        source: source.name,
        published_date: dateFromUrl(url),
        snippet,
        cleanSummary: snippet,
        rawText: snippet ? `${title} ${snippet}` : title,
        sourceTier: source.tier,
        sourceScore: source.sourceScore
      };
    })
    .filter((candidate): candidate is UnscoredCandidateResource => Boolean(candidate));
}

function parseSourceItems(body: string, source: CuratedSource): UnscoredCandidateResource[] {
  if (source.kind === "rss" || source.kind === "arxiv") {
    return parseFeedItems(body, source);
  }

  return parseHtmlItems(body, source);
}

// Documentation/nav pages get scraped as if every hyperlink were an article
// (see parseHtmlItems). This rejects the resulting fragments structurally —
// stray breadcrumb punctuation, paragraph-length "titles", and bare
// site-chrome labels — instead of by topic keyword, so real short article
// titles ("Design Tokens", "Accessibility Automation") are unaffected.
const minPlausibleTitleLength = 6;
const maxPlausibleTitleLength = 180;
const navChromeLabels = new Set([
  "docs",
  "documentation",
  "design systems",
  "design system",
  "enterprise",
  "overview",
  "guides",
  "tutorials",
  "resources",
  "community",
  "support",
  "pricing",
  "about",
  "contact",
  "home",
  "blog",
  "search",
  "menu",
  "navigation",
  "get started",
  "sign in",
  "sign up",
  "api",
  "reference",
  "examples",
  "faq",
  "help",
  // Button and link labels.
  "session details",
  "event details",
  "view details",
  "more details",
  "details",
  "more info",
  "more information",
  "read more",
  "read article",
  "read the article",
  "continue reading",
  "learn more",
  "find out more",
  "see more",
  "show more",
  "load more",
  "see all",
  "view all",
  "view more",
  "click here",
  "watch now",
  "watch video",
  "subscribe",
  "subscribe now",
  "log in",
  "login",
  "register",
  "register now",
  "buy now",
  "buy tickets",
  "get tickets",
  "get your ticket",
  "get your ticket now",
  "add to cart",
  "checkout",
  "agenda",
  "schedule",
  "speakers",
  "sessions",
  "contact us",
  "about us"
]);

function normalizeForChromeCheck(title: string): string {
  // "Read more →" and "Learn more." are the same labels.
  return title.toLowerCase().replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

export function scrapingArtifactReason(title: string): string {
  const trimmed = title.trim();

  if (trimmed.replace(/[^a-z0-9]/gi, "").length === 0) {
    return "Title has no alphanumeric content.";
  }

  if (/\.\s+\./.test(trimmed)) {
    return "Title contains stray fragment punctuation (looks like a scraped nav/breadcrumb fragment).";
  }

  if (trimmed.length < minPlausibleTitleLength) {
    return `Title is shorter than ${minPlausibleTitleLength} characters after trimming.`;
  }

  if (trimmed.length > maxPlausibleTitleLength) {
    return `Title is longer than ${maxPlausibleTitleLength} characters; reads like scraped body text, not a headline.`;
  }

  if (navChromeLabels.has(normalizeForChromeCheck(trimmed))) {
    return "Title exactly matches a known navigation/section label, not a distinct article title.";
  }

  return "";
}

// Whole path segments of pages that sell, list or announce something.
const transactionPage = /\/(checkout|cart|buy|log-?in|sign-?in|sign-?up)(\/|$)/;
const nonArticlePage = /\/(products?|pricing|tickets?|events?|sessions?|agenda|schedule|speakers?)(\/|$)/;
// Under one of these the same word is a topic: /blog/product/how-we-ship.
const articleSection = /\/(blog|articles?|posts?|news|stories|changelog|newsletter)\//;
// A listing ends at the tag, or at a page number. /category/design/a-post does not.
const listingPage = /\/(tags?|category|categories)(\/[^/]+)?(\/page\/\d+)?$/;

// Pages that are never an article, judged by the URL alone.
export function nonArticleUrlReason(url: string): string {
  let host: string;
  let path: string;
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname.toLowerCase().replace(/\/+$/, "");
  } catch {
    return "";
  }

  const transaction = path.match(transactionPage);
  if (transaction) return `URL is a "${transaction[1]}" page, not an article.`;

  const page = path.match(nonArticlePage);
  const inArticleSection = host.startsWith("blog.") || articleSection.test(path.slice(0, (page?.index ?? 0) + 1));
  if (page && !inArticleSection) return `URL is a "${page[1]}" page, not an article.`;

  // GitHub release notes live at /releases/tag/v1.2.3.
  const listing = path.match(listingPage);
  if (listing && !path.includes("/releases/tag/")) return `URL is a "${listing[1]}" listing, not an article.`;

  return "";
}

function artifactReason({ title, url }: Pick<CandidateResource, "title" | "url">): string {
  return scrapingArtifactReason(title) || nonArticleUrlReason(url);
}

function isProbablyEnglish(candidate: Pick<CandidateResource, "title" | "snippet">): boolean {
  const text = `${candidate.title} ${candidate.snippet}`;
  const asciiChars = text.replace(/[^\x00-\x7F]/g, "").length;
  return text.length === 0 || asciiChars / text.length > 0.85;
}

// Dateless items (every scraped HTML card, plus feed entries with blank,
// garbled or future dates) pass only when allowDateless is on. The default is
// on, so HTML-only sources keep contributing; set CURATOR_ALLOW_DATELESS=false
// to require a trustworthy date from every item.
export function datelessAllowedByDefault(): boolean {
  return process.env.CURATOR_ALLOW_DATELESS?.trim().toLowerCase() !== "false";
}

export const defaultMaxAgeDays = 60;

// The oldest a dated item may be. Recommended Reading draws on the same pool,
// so the window applies to it too.
export function maxAgeDaysFromEnv(): number {
  const days = Number(process.env.CURATOR_MAX_AGE_DAYS);
  return Number.isFinite(days) && days > 0 ? days : defaultMaxAgeDays;
}

export function isRecentEnough(
  candidate: Pick<CandidateResource, "published_date">,
  allowDateless: boolean = datelessAllowedByDefault(),
  maxAgeDays: number = maxAgeDaysFromEnv()
): boolean {
  const published = trustedPublishedTime(candidate.published_date);
  if (published === undefined) {
    return allowDateless;
  }

  return (Date.now() - published) / msPerDay <= maxAgeDays;
}

// Sources that are really one publisher queried several ways share a family.
// Everything else is its own family. (sources.ts has no family field; this
// keys on the naming convention the list already uses.)
export function sourceFamily(sourceName: string): string {
  const name = sourceName.trim().toLowerCase();
  if (name.startsWith("arxiv")) return "arxiv";
  if (name.startsWith("medium")) return "medium";
  return name;
}

export function capPerSourceFamily<T extends Pick<CandidateResource, "source">>(
  ranked: T[],
  perFamily: number = maxCandidatesPerSourceFamily
): T[] {
  const counts = new Map<string, number>();
  return ranked.filter((candidate) => {
    const family = sourceFamily(candidate.source);
    const used = counts.get(family) ?? 0;
    if (used >= perFamily) {
      return false;
    }
    counts.set(family, used + 1);
    return true;
  });
}

function dedupeCandidates<T extends Pick<CandidateResource, "url" | "title">>(candidates: T[]): T[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const deduped: T[] = [];

  for (const candidate of candidates) {
    const urlKey = candidate.url.replace(/[#?].*$/, "").replace(/\/$/, "");
    const titleKey = normalizeTitle(candidate.title);
    const similarTitleKey = titleKey.split(" ").slice(0, 8).join(" ");

    if (seenUrls.has(urlKey) || seenTitles.has(similarTitleKey)) {
      continue;
    }

    seenUrls.add(urlKey);
    seenTitles.add(similarTitleKey);
    deduped.push(candidate);
  }

  return deduped;
}

export function finalizeCandidates(
  candidates: UnscoredCandidateResource[],
  options: { allowDateless?: boolean } = {}
): {
  candidates: CandidateResource[];
  droppedArtifacts: DroppedCandidate[];
  pipelineCounts: PipelineCounts;
} {
  const rawCount = candidates.length;
  const deduped = dedupeCandidates(candidates);

  const droppedArtifacts: DroppedCandidate[] = [];
  const plausibleCandidates = deduped.filter((candidate) => {
    const reason = artifactReason(candidate);
    if (!reason) {
      return true;
    }

    droppedArtifacts.push({ title: candidate.title, url: candidate.url, source: candidate.source, reason });
    return false;
  });

  const allowDateless = options.allowDateless ?? datelessAllowedByDefault();
  const english = plausibleCandidates.filter(isProbablyEnglish);
  const datelessCount = english.filter((candidate) => trustedPublishedTime(candidate.published_date) === undefined).length;
  const staleDroppedCount = english.filter((candidate) => !isRecentEnough(candidate, true)).length;
  const englishAndRecent = english.filter((candidate) => isRecentEnough(candidate, allowDateless));

  const ranked = englishAndRecent
    .map(scoreCandidate)
    .sort(
      (a, b) =>
        shortlistScore(b) - shortlistScore(a) ||
        // Keyword-based scores only separate items of equal topic, age and source.
        b.worthYourTimeScore - a.worthYourTimeScore ||
        a.sourceTier - b.sourceTier ||
        b.readerValue + b.learningValue - (a.readerValue + a.learningValue)
    );
  const familyCapped = capPerSourceFamily(ranked);
  const finalized = familyCapped.slice(0, maxCandidates);

  return {
    candidates: finalized,
    droppedArtifacts,
    pipelineCounts: {
      rawCount,
      dedupedCount: deduped.length,
      plausibleCount: plausibleCandidates.length,
      englishAndRecentCount: englishAndRecent.length,
      finalCount: finalized.length,
      datelessCount,
      datelessDroppedCount: allowDateless ? 0 : datelessCount,
      staleDroppedCount,
      familyCappedCount: ranked.length - familyCapped.length
    }
  };
}

export function summarizeSourceResult(
  source: Pick<CuratedSource, "name" | "kind">,
  items: Array<Pick<CandidateResource, "title" | "url" | "published_date">>
): SourceResult {
  const rawItems = items.length;
  const seen = new Set<string>();
  const valid = items.filter((item) => {
    const key = item.url.replace(/[#?].*$/, "").replace(/\/$/, "");
    if (artifactReason(item) || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  const validItems = valid.length;
  const datedItems = valid.filter((item) => trustedPublishedTime(item.published_date) !== undefined).length;
  const isFeed = source.kind === "rss" || source.kind === "arxiv";

  let reason = "ok";
  if (rawItems === 0) {
    reason = "0 items extracted (page returned successfully but no parseable candidates were found)";
  } else if (validItems === 0) {
    reason = `${rawItems} raw item(s) extracted but none survived the scraping-artifact filter`;
  } else if (isFeed && datedItems === 0) {
    reason = `feed returned ${validItems} valid item(s) but none had a parseable date`;
  }

  const success = reason === "ok";
  return {
    source: source.name,
    success,
    candidatesFound: rawItems,
    error: success ? null : reason,
    rawItems,
    validItems,
    datedItems,
    reason
  };
}

export async function collectCandidatesWithDiagnostics(): Promise<CandidateCollectionResult> {
  const settled = await Promise.allSettled(
    curatedSources.map(async (source) => {
      const body = await fetchText(source.url);
      const sourceCandidates = parseSourceItems(body, source);
      return { source, candidates: sourceCandidates };
    })
  );

  const sourceResults: SourceResult[] = [];
  const candidates = settled.flatMap((result, index): UnscoredCandidateResource[] => {
    const source = curatedSources[index];

    if (result.status === "fulfilled") {
      const summary = summarizeSourceResult(source, result.value.candidates);

      if (summary.success) {
        console.log(
          `Candidate source fetched: ${source.name} (${summary.rawItems} raw, ${summary.validItems} valid, ${summary.datedItems} dated).`
        );
      } else {
        console.warn(`Candidate source not healthy: ${source.name} - ${summary.reason}`);
      }

      sourceResults.push(summary);
      return result.value.candidates;
    }

    const error = result.reason instanceof Error ? result.reason.message : String(result.reason);
    console.error(`Candidate source failed: ${source.name} - ${error}`);
    sourceResults.push({
      source: source.name,
      success: false,
      candidatesFound: 0,
      error,
      rawItems: 0,
      validItems: 0,
      datedItems: 0,
      reason: `fetch failed: ${error}`
    });
    return [];
  });

  const { candidates: finalCandidates, droppedArtifacts, pipelineCounts } = finalizeCandidates(candidates);

  console.log(
    `Collection pipeline: ${pipelineCounts.rawCount} raw -> ${pipelineCounts.dedupedCount} deduped -> ` +
      `${pipelineCounts.plausibleCount} plausible (${droppedArtifacts.length} scraping artifact(s) dropped) -> ` +
      `${pipelineCounts.englishAndRecentCount} English/recent -> ${pipelineCounts.finalCount} final (capped at ${maxCandidates}). ` +
      `Dateless items: ${pipelineCounts.datelessCount ?? 0} (${pipelineCounts.datelessDroppedCount ?? 0} dropped). ` +
      `Older than ${maxAgeDaysFromEnv()} days: ${pipelineCounts.staleDroppedCount ?? 0} dropped.`
  );

  if (droppedArtifacts.length > 0) {
    console.log(`Dropped ${droppedArtifacts.length} scraping artifact(s) before candidate scoring:`);
    for (const dropped of droppedArtifacts) {
      console.log(`  - "${dropped.title}" (${dropped.source}): ${dropped.reason}`);
    }
  }

  return {
    candidates: finalCandidates,
    sourceResults,
    droppedArtifacts,
    pipelineCounts
  };
}

export async function collectCandidates(): Promise<CandidateResource[]> {
  const { candidates } = await collectCandidatesWithDiagnostics();
  return candidates;
}
