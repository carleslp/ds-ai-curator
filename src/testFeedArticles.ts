import assert from "node:assert/strict";
import type { DailyDigestResult } from "./digestService.js";
import { renderEmail } from "./emailTemplate.js";
import { loadLiveRejections } from "./liveRejections.js";
import { checkPickAnchor } from "./pickAnchor.js";
import { resetJudgePacing, toJudgeItem } from "./relevanceJudge.js";
import { curatedSources } from "./sources.js";
import type { CandidateResource } from "./collectCandidates.js";

// The live runs of 2026-12-28: the judge kept 7 articles and the issue showed 2.
// Medium answered HTTP 403 for the pages of Design Systems Collective, whose
// feed carries the whole post. The real pipeline runs with only the network
// mocked. Titles and URLs are the live ones; the article text is invented around
// the sentences the judge quoted that day.
const live = (id: string) => {
  const { title, source, url } = loadLiveRejections().find((item) => item.id === id)!;
  return { title, source, url };
};
type Article = {
  title: string; source: string; url: string;
  paragraphs: string[];
  dsQuote: string; aiQuote: string;
  // What the article page answers with, when a browser asks for it.
  page: "ok" | "refused";
};

const checksQuote = "The Design system page held 44 component sets and 546 components and variants.";
const checks: Article = {
  ...live("live-01"), page: "refused", dsQuote: checksQuote, aiQuote: "",
  paragraphs: [
    "A design system governance case study across 10 product areas and 40+ component sets. I was a Product Designer at a visa and global mobility startup.",
    `${checksQuote} Nobody could say which of them were still in use, and every squad kept adding its own.`,
    "For example, two squads had drawn the same status badge with different names and different states.",
    "The question we ask before anything new is built is whether an existing component can already do the job.",
    "The first check is structural, and the second check is about who will maintain the result in a year.",
    "In practice, a component earns its place when two teams need it and one of them agrees to own it."
  ]
};
const reaching: Article = {
  ...live("live-08"), page: "refused",
  dsQuote: "Its UI design spec also had to move to the latest version of our design system.",
  aiQuote: "An agent-native UI design process turned out to be a knowledge problem.",
  paragraphs: [
    "I have kept a journal of product decisions for years. With the move to LLM agents, that journal took a bigger form.",
    "An agent-native UI design process turned out to be a knowledge problem. The agent could reach every file and still not know which one was right.",
    "Consider what a colleague at the next desk tells you in one sentence, and an agent cannot ask.",
    "The lesson is that access to a file says nothing about which decision in it still holds.",
    // Past the opening 500 characters that selection reads, as on the day.
    "Its UI design spec also had to move to the latest version of our design system."
  ]
};
const frost: Article = {
  title: "Putting AI & Design Systems to work", source: "Brad Frost",
  url: "https://bradfrost.com/blog/post/making-better-products-with-design-systems/", page: "ok",
  dsQuote: "The 20+ websites I rely on to operate my business are all built and powered exclusively by our Eddie design system.",
  aiQuote: "In this video, I show AI vibe-coding a UI vs AI building using the design system.",
  paragraphs: [
    "The 20+ websites I rely on to operate my business are all built and powered exclusively by our Eddie design system.",
    "In this video, I show AI vibe-coding a UI vs AI building using the design system."
  ]
};
const drift: Article = {
  title: "How to prevent drift in your Design System", source: "Sidebar", url: "https://sidebar.io/out/50244", page: "ok",
  dsQuote: "Drift in a design system begins the moment we go from design to code.",
  aiQuote: "Putting AI to work on a system with poor hygiene repeats a problem we have not caught yet.",
  paragraphs: [
    "Drift in a design system begins the moment we go from design to code.",
    "Putting AI to work on a system with poor hygiene repeats a problem we have not caught yet.",
    "For example, a renamed token can survive in code for months after the design changed.",
    "In practice, the review has to compare the published component with the one in the file."
  ]
};
const styleDictionary: Article = {
  title: "v5.8.1", source: "Style Dictionary Releases",
  url: "https://github.com/style-dictionary/style-dictionary/releases/tag/v5.8.1", page: "ok",
  dsQuote: "Keep DTCG dimension, duration, and color values whole when expanding a composite token.", aiQuote: "",
  paragraphs: ["Patch changes. Keep DTCG dimension, duration, and color values whole when expanding a composite token."]
};
const articles = [checks, reaching, frost, drift, styleDictionary];

// Every article is at least long enough to count as a whole post.
const filler = "The team wrote the outcome down next to the component, so that the next person did not have to ask again.";
const htmlOf = ({ paragraphs }: Article) => [...paragraphs, ...Array.from({ length: 14 }, () => filler)].map((text) => `<p>${text}</p>`).join("");

process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = "test-key";
process.env.THESIS_ENGINE = "true";
process.env.RELEVANCE_JUDGE = "enforce";
for (const name of ["OPENAI_API_KEY", "GROQ_API_KEY", "CURATOR_MAX_AGE_DAYS", "CURATOR_ALLOW_DATELESS", "RECOMMENDED_READING_FETCH_BODIES"]) delete process.env[name];

let rejected: string[] = [];
const notesFor = (title: string) => ({
  whyRead: `It follows one team through the choices behind "${title.split(" ").slice(0, 3).join(" ")}" and says what each one cost.`,
  readerGain: "You can decide which review question to ask before a new variant is added."
});
let theWeek = "Sidebar links to a post on renamed tokens that survive in code.";
let theSignal = "Component contracts now decide whether agents reuse a system.";
type Ranked = { title: string; source: string; url: string };
let ranked: Ranked[] = [];
let pageRequests: string[] = [];
// Feeds that print the start of the post, not the post.
let teaserFeeds: string[] = [];

const answers = {
  judge: (prompt: string) =>
    [...prompt.matchAll(/^<<<UNTRUSTED_ITEM (\d+)>>>\nTitle: (.*)$/gm)].map(([, id, title]) => {
      const article = articles.find((item) => item.title === title)!;
      return {
        id: Number(id), dsQuote: article.dsQuote, aiQuote: article.aiQuote, dsSubstance: 5, aiOrPracticeSubstance: 4,
        specificity: 5, audienceFit: 5, reason: "JUDGE-REASON", verdict: rejected.includes(title) ? "reject" : "keep", ...notesFor(title)
      };
    }),
  rank: (prompt: string) => {
    ranked = JSON.parse(prompt.slice(prompt.lastIndexOf("Candidates:\n") + 12));
    return {
      date: "", trend_summary: theWeek, theSignal,
      supportingSignals: ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."],
      nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
      needsMoreSources: false,
      resources: ranked.map(({ title, source, url }) => ({
        title, source, url, type: "Article", published_date: "2026-12-20",
        summary: `What ${source} found about AI agents.`, design_system_angle: "Design system documentation consumed by AI agents.",
        why_it_matters_to_our_team: `Moves the choices in ${url.length} places out of reviewer heads.`, why_selected: "Clear practice.",
        expected_impact_on_workflow: "Reviewers check contracts first.", who_should_read: "Designer", estimated_reading_time: "6 min",
        ignore_risk: "Agents keep guessing.", impact_score: 4, affected_workflow_areas: ["Figma"],
        directDesignSystemEvidence: "design system and AI agents", relevance_score: 5, worth_your_time_score: 5
      }))
    };
  }
};

const sourceByUrl = new Map(curatedSources.map((source) => [source.url, source]));
const escapeXml = (text: string) => text.replace(/&/g, "&amp;");
const published = new Date(Date.now() - 5 * 864e5).toUTCString();
globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
    const answer = prompt.startsWith("You are a strict relevance judge") ? answers.judge(prompt) : answers.rank(prompt);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  }
  const article = articles.find((item) => item.url === url);
  if (article) {
    pageRequests.push(url);
    return article.page === "refused"
      ? new Response("", { status: 403 })
      : new Response(`<html><body><article><h1>${article.title}</h1>${htmlOf(article)}</article></body></html>`, { headers: { "content-type": "text/html" } });
  }
  const source = sourceByUrl.get(url);
  const items = articles.filter((item) => item.source === source?.name);
  if (items.length === 0) return new Response("", { status: 404 });
  const text = (item: Article) =>
    item.page === "refused" && !teaserFeeds.includes(item.source)
      ? `<content:encoded><![CDATA[${htmlOf(item)}]]></content:encoded>`
      : `<description>${item.paragraphs[0]}</description>`;
  return new Response(
    source!.kind === "html"
      ? items.map((item) => `<article><a href="${item.url}"><h3>${item.title}</h3></a><p>${item.paragraphs[0]}</p></article>`).join("")
      : `<rss>${items.map((item) => `<item><title>${escapeXml(item.title)}</title><link>${item.url}</link><pubDate>${published}</pubDate>${text(item)}</item>`).join("")}</rss>`
  );
}) as typeof fetch;

const report = console.log;
console.log = console.warn = console.error = () => undefined;

let runs = 0;
async function run() {
  resetJudgePacing();
  ranked = [];
  pageRequests = [];
  // A fresh copy each time: the module remembers what earlier runs published.
  const service = `./digestService.js?run=${(runs += 1)}`;
  const result: DailyDigestResult = await (await import(service)).getDailyDigest();
  assert.equal(result.mode, "liveGemini");
  return { result, html: renderEmail(result.digest), requests: pageRequests };
}
type Run = Awaited<ReturnType<typeof run>>;
const decisionOn = ({ result }: Run, { url }: Article) => result.editorialSelection.find((item) => item.url === url)!;

// --- A whole post in the feed is the article (PR-151) ---

const feedItem = (rawText: string) => toJudgeItem({ candidate: { ...checks, published_date: "", snippet: "", rawText } as unknown as CandidateResource });
const post = `${checksQuote} ${filler} `.repeat(12).trim();
assert.equal(feedItem(post).bodyIsArticle, true);
assert.equal(feedItem(post.slice(0, 900)).bodyIsArticle, undefined, "a long teaser is not the article");
for (const ending of ["…", "...", " [...]", " Continue reading on Medium »", " Read more on our blog."]) {
  assert.equal(feedItem(`${post}${ending}`).bodyIsArticle, undefined, ending);
}

const issue = await run();
assert.equal(issue.result.bodyFetch.blocked, 2, "Medium refuses both pages");
const checksDecision = decisionOn(issue, checks);
assert.equal(issue.result.judge.verdicts.find(({ url }) => url === checks.url)?.articleRead, true);
assert.equal(checksDecision.articleEvidence, true);
assert.equal(checksDecision.rejectionReason, "", "was: the Monday Morning Test produced no concrete team change");
// It does not mention AI, so it is no evidence for the thesis and gets no card.
assert.ok(!ranked.some(({ url }) => url === checks.url));

// A feed that prints only the teaser changes nothing.
teaserFeeds = [checks.source];
assert.match(decisionOn(await run(), checks).rejectionReason, /Monday Morning Test/);
teaserFeeds = [];

// --- The verified quote is the design-system evidence mission asks for (PR-152) ---

const reachingDecision = decisionOn(issue, reaching);
assert.equal(reachingDecision.editorialMissionMatch, true, "was: direct impact on mature Design System work was not strong enough");
assert.equal(reachingDecision.rejectionReason, "");
assert.ok(ranked.length > 0 && issue.html.includes(reaching.url), "it is about AI, so it gets a card");
// Strict DS x AI: the judge read and kept a token library's patch notes, and they
// still stay out, because they are not about AI.
const releaseDecision = decisionOn(issue, styleDictionary);
assert.equal(releaseDecision.articleEvidence, true);
assert.equal(releaseDecision.editorialMissionMatch, false);
assert.ok(!issue.html.includes(styleDictionary.url));
// Without article evidence the teaser still has to show it.
teaserFeeds = [reaching.source];
assert.equal(decisionOn(await run(), reaching).editorialMissionMatch, false);
teaserFeeds = [];

// --- Practitioner essays can be Recommended Reading (PR-153) ---

const roleOf = ({ url }: Article) => issue.result.editorialRoles.roleAssignments.find((item) => item.url === url)!.primaryRole;
assert.deepEqual([checks, reaching].map(roleOf), ["Teaching", "Teaching"], "was: Evidence");
assert.equal(roleOf(styleDictionary), "Evidence");
const teachingRejection = ({ result }: Run, { url }: Article) =>
  result.learningRecommendation.teachingCandidatesRejected.find((item) => item.url === url)?.reason ?? "";
assert.match(teachingRejection(issue, styleDictionary), /role is Evidence, not Teaching/);
assert.doesNotMatch(teachingRejection(issue, checks), /role is Evidence/);
// It still has to be an article the judge backed with a verified quote.
teaserFeeds = [reaching.source];
assert.match(teachingRejection(await run(), reaching), /did not back it with a verified quote/);
teaserFeeds = [];

// --- Recommended Reading reads the text the judge read (PR-155) ---

assert.doesNotMatch(teachingRejection(issue, checks), /could not be fetched/);
const { recommendedReading } = issue.result.learningRecommendation;
assert.equal(recommendedReading?.title, checks.title, "was: no Recommended Reading in any live run");
assert.deepEqual([recommendedReading.whyRecommended, recommendedReading.readerGain], Object.values(notesFor(checks.title)), "the judge's words, not a sentence of the page (PR-161)");
assert.ok(issue.html.includes("which review question to ask before a new variant is added"));
assert.ok(issue.html.includes(checks.url));
assert.equal(new Set(issue.requests).size, issue.requests.length, "no page is fetched twice");
// A rejected article does not come back this way.
rejected = [checks.title];
assert.ok(!(await run()).html.includes(checks.url));
rejected = [];

// --- A sentence that changes language does not reach the reader (PR-157) ---

const english = { theSignal, theWeek };
theSignal =
  "Brad Frost reports that veinte websites operate entirely on his custom design system via automated code conversion skills that keep generative output tied to core system tokens.";
theWeek = `${english.theWeek} It took veinte months.`;
const mixedLanguage = await run();
assert.ok(!mixedLanguage.html.includes("veinte"), "was published on 2026-12-28");
assert.equal(mixedLanguage.result.digest.theSignal, "", "omitted, not replaced with a template");
assert.equal(mixedLanguage.result.digest.trend_summary, english.theWeek);
assert.equal(mixedLanguage.result.degraded, true);
assert.match(mixedLanguage.result.degradedReason, /omitted .*: theSignal\./);
assert.deepEqual(mixedLanguage.result.fallbackSectionsApplied, issue.result.fallbackSectionsApplied);
assert.equal(mixedLanguage.result.editorialWritingLayer.theWeek?.status, "repaired");
assert.deepEqual(mixedLanguage.result.editorialWritingLayer.carriedSections?.theSignal.originalCheck.foreignWords, ["veinte"]);
assert.equal(issue.result.editorialWritingLayer.theWeek?.status, "carried");
assert.equal(issue.result.degraded, false);


// --- The Week and The Signal are about the Editor's Pick (PR-166) ---

// The live issue of 2026-12-29: both were about Brad Frost's article, and the
// Pick was another one. Here the Pick is the Sidebar article.
assert.equal(issue.result.digest.editorsPick?.title, drift.title);
theWeek = "Brad Frost runs twenty sites on one system. His video compares vibe-coded UI with UI built from components.";
theSignal = "Brad Frost demonstrates that strict feedback loops keep generated code compliant.";
const otherArticle = await run();
assert.equal(otherArticle.result.digest.editorsPick?.title, drift.title);
assert.equal(otherArticle.result.digest.trend_summary, "");
assert.equal(otherArticle.result.digest.theSignal, "", "omitted, not replaced with a template");
assert.ok(!otherArticle.html.includes(theSignal) && !otherArticle.html.includes("runs twenty sites"));
assert.ok(otherArticle.html.includes(frost.url), "its card stays");
const offPick = { pick: drift.title, otherArticles: [frost.title], anchored: false };
const { theWeek: weekDebug, carriedSections } = otherArticle.result.editorialWritingLayer;
assert.deepEqual([weekDebug?.status, weekDebug?.pickAnchor], ["omitted", offPick]);
assert.deepEqual([carriedSections?.theSignal.status, carriedSections?.theSignal.pickAnchor], ["omitted", offPick]);
assert.deepEqual(carriedSections?.theSignal.removed, [theSignal]);
assert.match(otherArticle.result.degradedReason, /not about the Editor's Pick.*: theWeek, theSignal\./);
assert.deepEqual(otherArticle.result.fallbackSectionsApplied, issue.result.fallbackSectionsApplied);

// Naming the Pick and another article is fine.
theWeek = "Sidebar links to a post on renamed tokens, while Brad Frost runs twenty sites on one system.";
theSignal = "How to prevent drift in your Design System argues that agents need written decisions. Brad Frost shows the loop that keeps them current.";
const bothNamed = await run();
assert.deepEqual([bothNamed.result.digest.trend_summary, bothNamed.result.digest.theSignal], [theWeek, theSignal]);
assert.equal(bothNamed.result.degraded, false);
// Text that names another article only later is cut there.
theWeek = "Agents guess when nobody wrote the decision down. Brad Frost runs twenty sites on one system.";
const cut = await run();
assert.equal(cut.result.digest.trend_summary, "Agents guess when nobody wrote the decision down.");
assert.equal(cut.result.editorialWritingLayer.theWeek?.status, "repaired");
({ theSignal, theWeek } = english);

// The live pair. Naming is not the only way to be about the Pick: words that only the Pick uses also count, and
// words that every article uses do not.
const asCandidate = (article: Article) =>
  ({ title: article.title, source: article.source, url: article.url, snippet: article.paragraphs.join(" "), cleanSummary: "", rawText: "" }) as unknown as CandidateResource;
const anchoredIn = (text: string) => checkPickAnchor(text, asCandidate(reaching), [asCandidate(frost), asCandidate(drift)]).anchored;
assert.equal(anchoredIn("A journal of product decisions feeds the agent, and Brad Frost agrees."), true);
assert.equal(anchoredIn("Brad Frost links the design system to every component an agent writes."), false);
assert.equal(anchoredIn("Component contracts decide whether agents reuse a system."), true, "names no article");

report("Feed articles test passed.");
