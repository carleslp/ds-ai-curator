import assert from "node:assert/strict";
import { nonArticleUrlReason, calculateRecencyScore, capPerSourceFamily, sourceFamily, finalizeCandidates, isRecentEnough, parseFeedItems, summarizeSourceResult, parseHtmlItems, scrapingArtifactReason, titleFromCardHtml, dateFromUrl } from "./collectCandidates.js";

const htmlSource = { name: "Example Blog", url: "https://blog.example.com/", kind: "html", tier: "tier1", sourceScore: 4 } as never;

// PR-10: reject scraping artifacts (nav/breadcrumb fragments from HTML doc
// pages) before they become candidates, using structural signals rather than
// a topic keyword blocklist.

// Real examples from a live run — all scraped from Storybook Documentation /
// Figma AI (kind: "html") via parseHtmlItems, which treats every <a> tag on
// a docs page as if it were an article.
const droppedExamples = [
  "Visual Test. .",
  "Enterprise. .",
  ". . Docs. . . Storybook can analyze your components to automatically create documentation alongside your stories. This automatic documentation makes it easier for you to create UI library usage guidelines, design system sites, and more..",
  "Design systems"
];

for (const title of droppedExamples) {
  const reason = scrapingArtifactReason(title);
  assert.ok(reason.length > 0, `Expected "${title}" to be dropped as a scraping artifact, but it was accepted.`);
}

// Borderline cases: legitimate short real article titles must survive.
// "Design Tokens" is nearly identical in shape/length to the rejected bare
// "Design systems" fragment above — the discriminator is that it isn't a
// site-chrome label, not its length.
const retainedExamples = ["Design Tokens", "Accessibility Automation", "Figma Code Connect"];

for (const title of retainedExamples) {
  const reason = scrapingArtifactReason(title);
  assert.equal(reason, "", `Expected "${title}" to be retained as a plausible article title, but it was dropped: ${reason}`);
}

// A bare bona fide sentence-ending title should not be penalized just for
// having a period.
assert.equal(
  scrapingArtifactReason("Why Design Systems Need AI-Ready Documentation."),
  "",
  "A single trailing period on an otherwise normal title should not trigger the stray-punctuation check."
);

// PR-11: extract the real headline from HTML cards instead of feeding the
// whole card through stripHtmlTags. Fixtures below reproduce the actual
// markup shapes found live on react.dev, anthropic.com, vercel.com, and
// crewai.com (verified 2026-07-14).

// react.dev/blog: <h2> headline, sibling date + <p> summary + "Read more".
const reactCard =
  '<div class="justify-between"><div class="flex flex-row"><h2 class="font-semibold">React Compiler v1.0</h2></div>' +
  '<div><div class="flex flex-row">October 7, 2025</div><span><p>We’re releasing the compiler’s first stable release today.</p></span>' +
  '<div class="text-link">Read more</div></div></div>';
assert.equal(
  titleFromCardHtml(reactCard),
  "React Compiler v1.0",
  "Should extract the <h2> headline instead of the whole card."
);

// anthropic.com/news: headline is an <h4>, not <h1>-<h3>.
const anthropicCard =
  '<div class="meta"><span class="caption bold">Product</span><time class="date">Jun 30, 2026</time></div>' +
  '<h4 class="headline-6">Introducing Claude Sonnet 5</h4>' +
  '<p class="body-3">Sonnet 5 delivers frontier performance across coding, agents, and professional work at scale.</p>';
assert.equal(
  titleFromCardHtml(anthropicCard),
  "Introducing Claude Sonnet 5",
  "Should extract the <h4> headline — not every site uses <h1>-<h3> for card titles."
);

// vercel.com/blog: category label + <h3> headline + summary, all as siblings.
const vercelCard =
  '<div>30 June General</div><h3>Run any Dockerfile on Vercel</h3>' +
  '<p>Vercel now runs any HTTP server straight from a Dockerfile.</p>';
assert.equal(
  titleFromCardHtml(vercelCard),
  "Run any Dockerfile on Vercel",
  "Should extract the <h3> headline instead of the category label + summary run-on."
);

// crewai.com/blog: byline/date prefix before the headline, no wrapping div.
const crewaiCard = "Crew AI Enterprise . <h2>Stop giving your agents database credentials</h2> . João (Joe) Moura | June 22, 2026.";
assert.equal(
  titleFromCardHtml(crewaiCard),
  "Stop giving your agents database credentials",
  "Should extract the heading even when byline text sits outside it in the same card."
);

// Regression: a card with NO heading element must parse EXACTLY as before —
// falls through to the original whole-block stripTags behavior unchanged.
// Real fixture from react.dev/blog: a version-number link with no wrapping
// tags at all, just an SSR comment placeholder between the text nodes.
const noHeadingCard = "v<!-- -->19.2";
assert.equal(
  titleFromCardHtml(noHeadingCard),
  "v 19.2",
  "A card with no heading element should be unaffected by PR-11 and parse exactly as before."
);

// dc:date feeds (e.g. Sparkbox) must yield a dated item, not a blank date.
const dcFeed = `<rss><channel><item><title>Design tokens in practice</title><link>https://example.com/a</link><dc:date>2026-12-15T09:00:00+00:00</dc:date><description>Body</description></item></channel></rss>`;
const dcItems = parseFeedItems(dcFeed, { name: "T", url: "https://example.com/feed", kind: "rss", tier: "tier1", sourceScore: 5 } as never);
assert.equal(dcItems.length, 1);
assert.equal(dcItems[0].published_date, "2026-12-15T09:00:00+00:00");

// PR-47: HTML items must not inherit the page <title> as snippet/summary/rawText.
// The page title says "Design Systems and AI" for every link on the page, which
// made nav links look on-topic. Only text from the link/card itself may be used.
const pr47Html = `<html><head><title>Design Systems and AI Weekly</title></head><body><main>
<ul class="menu"><li><a href="/pricing-and-plans">Pricing and plans overview</a></li></ul>
<article class="card"><h2><a href="/posts/token-pipelines">Token pipelines in practice</a></h2>
<p>How we sync tokens from Figma into code every night.</p><a href="/posts/token-pipelines">Read more</a></article>
<a href="/posts/bare-link" aria-label="Bare link with an aria label">x</a>
<a href="/posts/plain-card">A plain card link with no summary</a>
</main></body></html>`;
const pr47Items = parseHtmlItems(pr47Html, htmlSource);
assert.ok(pr47Items.length >= 3, "Expected the card items to be extracted.");
for (const item of pr47Items) {
  for (const field of [item.snippet, item.cleanSummary, item.rawText]) {
    assert.ok(!/Design Systems and AI Weekly/i.test(field), `Item "${item.title}" inherited the page title: "${field}"`);
  }
}
const pricing = pr47Items.find((item) => item.url.endsWith("/pricing-and-plans"))!;
assert.equal(pricing.snippet, "", "A bare nav-style link has no card text, so its snippet must be empty.");
assert.equal(pricing.rawText, pricing.title, "rawText for a bare link is just its own title.");
const tokens = pr47Items.find((item) => item.url.endsWith("/token-pipelines"))!;
assert.equal(tokens.snippet, "How we sync tokens from Figma into code every night.", "Snippet should come from the paragraph inside the same article card.");
assert.ok(tokens.rawText.includes("Token pipelines in practice") && tokens.rawText.includes("sync tokens"));
const aria = pr47Items.find((item) => item.url.endsWith("/bare-link"));
assert.equal(aria?.title, "Bare link with an aria label", "aria-label is preferred when the anchor text is too short to be a title.");

// PR-49: structural chrome filtering for HTML pages.
const pr49Html = `<html><head><title>Example Blog</title></head><body>
<header><a href="/archive-of-everything">Archive of everything</a><nav><a href="/about-the-authors">About the authors page</a></nav></header>
<aside><a href="/sidebar-promo-link">Sidebar promotional link</a></aside>
<main>
<a href="#comments-section-anchor">Jump to the comments section</a>
<a href="mailto:editor@example.com">Email the editor for details</a>
<a href="javascript:void(0)">Open the subscribe dialog now</a>
<a href="tel:+34123456789">Call the studio on the phone</a>
<a href="https://blog.example.com/">Back to the home page of the blog</a>
<a href="https://blog.example.com/index.html#top">This very page, again</a>
<article><header><h2><a href="/posts/one">First article about design tokens</a></h2></header><p>Summary one.</p></article>
<article><h2><a href="https://other.example.org/deep/two?ref=blog">Second article from another host</a></h2><p>Summary two.</p></article>
<article><h2><a href="/posts/one">First article about design tokens</a></h2></article>
<a href="/posts/one#again">First article about design tokens, repeated</a>
</main>
<footer><a href="/privacy-policy-page">Privacy policy and cookies</a></footer>
</body></html>`;
const pr49Items = parseHtmlItems(pr49Html, { name: "Example Blog", url: "https://blog.example.com/index.html", kind: "html", tier: "tier1", sourceScore: 4 } as never);
assert.deepEqual(
  pr49Items.map((item) => item.url),
  ["https://blog.example.com/posts/one", "https://other.example.org/deep/two?ref=blog"],
  "Only the two distinct article links inside <main>/<article> should survive (chrome, non-http, fragment, self and root links dropped; repeats deduped)."
);

// No <main>/<article>: still skip nav/header/footer/aside, keep the rest.
const pr49Plain = `<body><nav><a href="/docs/getting-started-guide">Getting started guide</a></nav>
<div><a href="/docs/theming-reference">Theming reference for tokens</a></div>
<div><a href="/docs/theming-reference/">Theming reference for tokens</a></div>
<footer><a href="/legal/terms-of-service">Terms of service</a></footer></body>`;
assert.deepEqual(
  parseHtmlItems(pr49Plain, htmlSource).map((item) => item.url),
  ["https://blog.example.com/docs/theming-reference"],
  "Without <main>/<article> every non-chrome anchor is eligible; trailing-slash duplicates collapse."
);

// PR-51: dateless / unparseable / future-dated items are not "recent".
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
assert.equal(isRecentEnough({ published_date: daysFromNow(-10) }, false), true, "A recent date passes whatever the flag.");
assert.equal(isRecentEnough({ published_date: daysFromNow(-800) }, true), false, "An old date fails whatever the flag.");
for (const [label, value] of [["blank", ""], ["unparseable", "last Tuesday-ish"], ["future", daysFromNow(40)]] as const) {
  assert.equal(isRecentEnough({ published_date: value }, false), false, `${label} must not be treated as recent when dateless is disallowed.`);
  assert.equal(isRecentEnough({ published_date: value }, true), true, `${label} passes as dateless when the flag allows it.`);
  assert.equal(calculateRecencyScore(value), 2, `${label} must get the dateless recency score 2, not a freshness bonus.`);
}
assert.equal(calculateRecencyScore(daysFromNow(0.5)), 5, "A date within one day ahead (timezone skew) is still trusted.");
assert.equal(calculateRecencyScore(daysFromNow(-5)), 5);

const mk = (n: number, published_date: string, source = "Src") =>
  ({ title: `Design systems article number ${n} on tokens`, url: `https://x.example.com/${source}/${n}`, source, published_date, snippet: "", cleanSummary: "", rawText: "", sourceTier: 1, sourceScore: 4 }) as never;
const mixed = [mk(1, daysFromNow(-3)), mk(2, ""), mk(3, "garbage"), mk(4, daysFromNow(90))];
const allowed = finalizeCandidates(mixed, { allowDateless: true });
assert.equal(allowed.candidates.length, 4, "Dateless items pass through when allowed.");
assert.equal(allowed.pipelineCounts.datelessCount, 3, "Dateless items are counted (blank + unparseable + future).");
assert.equal(allowed.pipelineCounts.datelessDroppedCount, 0);
assert.deepEqual(
  allowed.candidates.filter((c) => c.recencyScore === 2).length,
  3,
  "All three dateless items are scored recency 2."
);
const strict = finalizeCandidates(mixed, { allowDateless: false });
assert.equal(strict.candidates.length, 1, "Only the genuinely dated item survives in strict mode.");
assert.equal(strict.pipelineCounts.datelessDroppedCount, 3);
assert.equal(finalizeCandidates(mixed).candidates.length, 4, "Default (no flag, no env) lets dateless items through.");

// PR-106: a weekly issue takes dated items from the last 60 days, or
// CURATOR_MAX_AGE_DAYS. What is dropped for age is counted.
const aged = [mk(1, daysFromNow(-59)), mk(2, daysFromNow(-61)), mk(3, daysFromNow(-297)), mk(4, "")];
const numbers = (items: typeof aged) => finalizeCandidates(items).candidates.map(({ url }) => Number(url.split("/").pop())).sort();
assert.deepEqual(numbers(aged), [1, 4], "61 and 297 days is too old; a dateless item is judged by the dateless rule only.");
const agedCounts = finalizeCandidates(aged, { allowDateless: false }).pipelineCounts;
assert.deepEqual([agedCounts.staleDroppedCount, agedCounts.datelessDroppedCount, agedCounts.englishAndRecentCount], [2, 1, 1]);
for (const [value, expected] of [["365", [1, 2, 3, 4]], ["30", [4]], ["", [1, 4]], ["0", [1, 4]], ["-5", [1, 4]], ["two weeks", [1, 4]]] as const) {
  process.env.CURATOR_MAX_AGE_DAYS = value;
  assert.deepEqual(numbers(aged), expected, `CURATOR_MAX_AGE_DAYS="${value}"`);
}
delete process.env.CURATOR_MAX_AGE_DAYS;

// PR-107: the nine-month-old lead of the 2026-12-28 run. GitHub's changelog is
// scraped as HTML, so the item had no date and no age window could drop it,
// although its URL states the date.
for (const [url, date] of [
  ["https://github.blog/changelog/2026-03-06-figma-mcp-server-can-now-generate-design-layers-from-vs-code/", "2026-03-06"],
  ["https://example.com/2026/11/05/tokens", "2026-11-05"],
  ["https://example.com/2026-11-05", "2026-11-05"],
  ["https://example.com/2026/11/tokens", ""],
  ["https://example.com/2026-02-30-tokens", ""],
  ["https://example.com/2026-13-01-tokens", ""],
  ["https://example.com/2026-11/05-tokens", ""],
  ["https://example.com/v12026-11-05/tokens", ""],
  ["https://example.com/2026-11-051/tokens", ""]
] as const) {
  assert.equal(dateFromUrl(url), date, url);
}
const changelogPage = `<main>
<a href="/changelog/2026-03-06-figma-mcp-server-can-now-generate-design-layers-from-vs-code/">Figma MCP server can now generate design layers from VS Code</a>
<a href="/changelog/${daysFromNow(-6).slice(0, 10)}-code-connect/">Code Connect files are checked in pull requests</a>
<a href="/changelog/an-undated-entry/">An undated entry about design tokens</a>
</main>`;
const changelogItems = parseHtmlItems(changelogPage, { name: "GitHub Blog", url: "https://github.blog/changelog/", kind: "html", tier: 2, sourceScore: 4, category: "Official" });
assert.deepEqual(changelogItems.map(({ published_date }) => published_date), ["2026-03-06", daysFromNow(-6).slice(0, 10), ""]);
const changelogOut = finalizeCandidates(changelogItems);
assert.deepEqual(changelogOut.candidates.map(({ title }) => title.split(" ")[0]).sort(), ["An", "Code"]);
assert.equal(changelogOut.pipelineCounts.staleDroppedCount, 1);
assert.equal(changelogOut.pipelineCounts.datelessCount, 1);

// PR-48: per-source success counts VALID items, not raw links.
const feedSrc = { name: "F", kind: "rss" } as never;
const htmlSrc = { name: "H", kind: "html" } as never;
const item = (title: string, url: string, published_date = "") => ({ title, url, published_date });

const navOnly = summarizeSourceResult(htmlSrc, [item("Docs", "https://h.example.com/a"), item("Design systems", "https://h.example.com/b"), item("Visual Test. .", "https://h.example.com/c")]);
assert.equal(navOnly.success, false, "A page whose only items are scraping artifacts is not a success.");
assert.equal(navOnly.rawItems, 3);
assert.equal(navOnly.candidatesFound, 3, "candidatesFound keeps its raw meaning.");
assert.equal(navOnly.validItems, 0);
assert.match(navOnly.reason, /none survived the scraping-artifact filter/);
assert.equal(navOnly.error, navOnly.reason, "error is still populated on failure.");

const htmlOk = summarizeSourceResult(htmlSrc, [item("A real article about tokens", "https://h.example.com/a"), item("A real article about tokens", "https://h.example.com/a/"), item("Docs", "https://h.example.com/d")]);
assert.deepEqual([htmlOk.success, htmlOk.rawItems, htmlOk.validItems, htmlOk.datedItems, htmlOk.reason, htmlOk.error], [true, 3, 1, 0, "ok", null], "HTML success needs only valid items; duplicates and artifacts are not counted.");

const undatedFeed = summarizeSourceResult(feedSrc, [item("A real article about tokens", "https://f.example.com/a", ""), item("Another real article here", "https://f.example.com/b", "not a date")]);
assert.equal(undatedFeed.success, false, "A feed with no parseable dates is not healthy.");
assert.equal(undatedFeed.validItems, 2);
assert.equal(undatedFeed.datedItems, 0);
assert.match(undatedFeed.reason, /none had a parseable date/);

const datedFeed = summarizeSourceResult(feedSrc, [item("A real article about tokens", "https://f.example.com/a", "2026-12-01T00:00:00Z"), item("Another real article here", "https://f.example.com/b", "")]);
assert.deepEqual([datedFeed.success, datedFeed.validItems, datedFeed.datedItems], [true, 2, 1]);

const empty = summarizeSourceResult(feedSrc, []);
assert.equal(empty.success, false);
assert.equal(empty.rawItems, 0);
assert.match(empty.reason, /0 items extracted/);

// PR-52: per-source-family cap (4) applied before the global cap of 30.
const big = Array.from({ length: 20 }, (_, i) => mk(100 + i, daysFromNow(-1), "Big Blog"));
const others = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"].flatMap((name, k) => [mk(200 + k * 2, daysFromNow(-2), name), mk(201 + k * 2, daysFromNow(-3), name)]);
const capped = finalizeCandidates([...big, ...others], { allowDateless: true });
const perSource = new Map<string, number>();
for (const c of capped.candidates) perSource.set(c.source, (perSource.get(c.source) ?? 0) + 1);
assert.equal(perSource.get("Big Blog"), 4, "A source with 20 items contributes at most 4.");
for (const name of ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]) {
  assert.equal(perSource.get(name), 2, `${name} keeps both of its items.`);
}
assert.equal(capped.candidates.length, 16);
assert.equal(capped.pipelineCounts.familyCappedCount, 16, "Sixteen surplus items from the prolific source are recorded as capped.");

// The cap runs before the global cap: 10 sources x 4 items = 40 -> 30 final, none above 4 each.
const wide = Array.from({ length: 10 }, (_, k) => Array.from({ length: 6 }, (_, i) => mk(300 + k * 10 + i, daysFromNow(-1), `Wide ${k}`))).flat();
const wideOut = finalizeCandidates(wide, { allowDateless: true });
assert.equal(wideOut.candidates.length, 30);
assert.ok(new Set(wideOut.candidates.map((c) => c.source)).size >= 8, "The global cap of 30 is filled across many sources, not by the first few.");

// Families: the arXiv query sources and the Medium tag feeds are one family each.
assert.equal(sourceFamily("arXiv Figma"), sourceFamily("arXiv MCP"));
assert.equal(sourceFamily("Medium Figma"), sourceFamily("Medium Design Tokens"));
assert.notEqual(sourceFamily("Vercel"), sourceFamily("Vercel AI SDK"));
const arxiv = [1, 2, 3].flatMap((q) => [1, 2, 3, 4, 5].map((n) => ({ source: `arXiv q${q}`, n })));
assert.equal(capPerSourceFamily(arxiv).length, 4, "Fourteen arXiv queries share one allowance of 4.");

// PR-129: the 2026-12-28 issue recommended a conference agenda page titled
// "Session details", and a checkout page got as far as the judge.
const eventPage = `<main>
<div><a href="/agenda/ai-and-the-art-of-being-particular-openai">Session details</a></div>
<div><a href="https://intodesignsystems.lemonsqueezy.com/checkout/buy/0a1b">Get the conference recordings</a></div>
<div><a href="/writing/agents-need-contracts">Agents need component contracts</a></div>
</main>`;
const eventItems = parseHtmlItems(eventPage, { name: "Into Design Systems", url: "https://intodesignsystems.com/", kind: "html", tier: 2, sourceScore: 4 } as never);
assert.equal(eventItems.length, 3);
const eventOut = finalizeCandidates(eventItems, { allowDateless: true });
assert.deepEqual(eventOut.candidates.map(({ title }) => title), ["Agents need component contracts"]);
assert.deepEqual(eventOut.droppedArtifacts.map(({ title }) => title), ["Session details", "Get the conference recordings"]);
assert.match(eventOut.droppedArtifacts[1].reason, /"checkout" page/);
assert.equal(summarizeSourceResult(htmlSrc, eventItems).validItems, 1, "source health counts them the same way");

for (const title of ["Session details", "SESSION DETAILS", "Read more →", "Home", "Menu", "Learn more", "Sign up", "Subscribe"]) {
  assert.notEqual(scrapingArtifactReason(title), "", title);
}
for (const title of ["Session details that changed our design system", "Learn more by deleting components", "Subscribe to your own design tokens"]) {
  assert.equal(scrapingArtifactReason(title), "", title);
}
for (const path of ["agenda/a-talk", "schedule", "speakers/jo", "sessions/a-talk", "session/12", "events/config-2027", "tickets", "cart", "product/kit", "products/kit", "pricing/", "login?next=/a", "tag/figma", "category/design/page/4", "blog/category/ux"]) {
  assert.notEqual(nonArticleUrlReason(`https://example.com/${path}`), "", path);
}
for (const url of [
  "https://github.com/storybookjs/storybook/releases/tag/v11.1.0",
  "https://cursor.com/changelog/pricing",
  "https://example.com/blog/product/how-we-ship",
  "https://blog.example.com/products/a-year-of-tokens",
  "https://example.com/category/design/why-tokens-drift",
  "https://example.com/writing/the-agenda-for-design-systems",
  "https://bradfrost.com/blog/post/making-better-products-with-design-systems/"
]) {
  assert.equal(nonArticleUrlReason(url), "", url);
}

console.log("Collect candidates test passed.");
