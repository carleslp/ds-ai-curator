import assert from "node:assert/strict";
import {
  capText,
  decodeEntities,
  extractArticleText,
  fetchArticleBody,
  fetchBodiesForShortlist,
  MAX_BODY_CHARS,
  MAX_READ_BYTES,
  USER_AGENT
} from "./articleBody.js";

// Offline fixtures only: every page below is a synthetic string.
const BANK = [
  "Design system teams are wiring language models into token audits and finding that review time drops sharply.",
  "The component library now documents every variant with a short rationale that engineers can read in place.",
  "A migration of forty buttons to the new token set took one afternoon once the mapping table was agreed.",
  "Accessibility checks run on every pull request and the report lands next to the Storybook preview.",
  "Naming conventions matter more than tooling because both Figma and code have to agree on the same words.",
  "Release notes explain what changed for designers first and for developers second.",
  "The team keeps a short list of deprecated patterns so reviewers can point to one source of truth.",
  "Adoption grew once the office hours moved from slides to live component reviews."
];
function para(seed: number, sentences = 3): string {
  return Array.from({ length: sentences }, (_, i) => BANK[(seed + i * 3) % BANK.length]).join(" ") + ` (note ${seed}).`;
}
function paras(count: number, tag = "p", offset = 0): string {
  return Array.from({ length: count }, (_, i) => `<${tag}>${para(i + offset)}</${tag}>`).join("\n");
}
function page(body: string, head = ""): string {
  return `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;
}
function leaks(text: string, ...needles: string[]): void {
  for (const n of needles) assert.ok(!text.toLowerCase().includes(n.toLowerCase()), `Text should not contain "${n}": ${text.slice(0, 200)}`);
}

// 1. Messy WordPress page: nav, widgets, share bar, related posts, comments, cookie banner, caption.
{
  const html = page(
    `<div id="cookie-law-info-bar">We use cookies to improve your experience. Accept all cookies and continue browsing.</div>
     <header class="site-header"><nav class="main-navigation"><ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li></ul></nav></header>
     <div id="primary"><article id="post-9" class="post-9 post type-post status-publish">
       <header class="entry-header"><h1 class="entry-title">Tokens that travel: a field note</h1><span class="byline">by Ada</span></header>
       <div class="entry-content">
         <p>${para(1)} It&#8217;s the &amp; sign &mdash; and the&nbsp;nbsp.</p>
         <figure><img src="a.png"><figcaption>Photo caption that must not appear in the text.</figcaption></figure>
         <script>var tracking = "SCRIPT_LEAK";</script><style>.x{color:red} /* STYLE_LEAK */</style>
         ${paras(5, "p", 2)}
         <div class="sharedaddy sd-sharing-enabled"><h3>Share this:</h3><a>Twitter</a><a>Facebook</a></div>
         <div id="jp-relatedposts" class="jp-relatedposts"><h3>Related</h3><p>Another unrelated headline about something else entirely, long enough to count as prose here.</p></div>
       </div>
       <footer class="entry-meta">Posted in Uncategorized. Tagged tokens.</footer>
     </article></div>
     <aside id="secondary" class="widget-area"><div class="widget"><p>Sidebar blurb that is long enough to be mistaken for prose by a naive extractor, really.</p></div></aside>
     <div id="comments" class="comments-area"><ol><li><article class="comment"><p>First! Great post, thanks for writing this up in such detail for everyone.</p></article></li></ol></div>
     <footer id="colophon">Copyright 2026 Some Blog. Proudly powered by WordPress.</footer>`,
    `<title>Tokens that travel | Some Blog</title><meta property="og:title" content="Tokens that travel: a field note">`
  );
  const r = extractArticleText(html, "https://blog.example/2026/tokens");
  assert.equal(r.method, "article");
  assert.equal(r.title, "Tokens that travel: a field note");
  assert.ok(r.text.includes("It’s the & sign — and the nbsp."), "Entities decode and nbsp collapses.");
  assert.ok(r.text.includes("\n\n"), "Paragraph breaks are kept.");
  assert.ok(r.text.split("\n\n").length >= 6);
  leaks(r.text, "SCRIPT_LEAK", "STYLE_LEAK", "Photo caption", "cookies", "Share this", "Another unrelated", "Sidebar blurb", "First! Great", "Proudly powered", "Posted in", "Facebook");
  assert.ok(!r.text.startsWith("Tokens that travel: a field note"), "Leading title paragraph is not repeated.");
  assert.equal(r.truncated, false);
}

// 2. Medium-like: deep wrapper divs, sections, figure captions, "more from" block, no <main>.
{
  const html = page(
    `<div id="root"><div class="a"><div class="b"><nav><a href="/">Home</a><a href="/me">Sign in</a></nav>
     <article><div><div><section><div><h1>Why tokens beat styles</h1></div>
       ${paras(3, "p", 0).replace(/<p>/g, '<p class="pw-post-body-paragraph">')}
       <figure><div><img src="x"></div><figcaption>Chart caption leak.</figcaption></figure>
     </section><section>${paras(3, "p", 5)}</section></div></div></article>
     <div class="more-from"><h2>More from Ada</h2><ul><li><a href="/1">Story one title</a></li><li><a href="/2">Story two title</a></li></ul></div>
     <footer><a href="/help">Help</a><a href="/about">About</a></footer></div></div></div>`,
    `<title>Why tokens beat styles | by Ada | Medium</title>`
  );
  const r = extractArticleText(html, "https://medium.example/@ada/why-tokens");
  assert.equal(r.method, "article");
  assert.ok(r.text.split("\n\n").length >= 6, "Both sections are kept.");
  leaks(r.text, "Chart caption", "Story one", "More from", "Sign in");
}

// 3. Substack-like: no <article>/<main>, body in div.available-content, widgets in between.
{
  const html = page(
    `<div class="post-header"><h1 class="post-title">Notes on component APIs</h1></div>
     <div class="available-content"><div class="body markup">
       ${paras(4)}
       <div class="subscription-widget-wrap"><div class="subscribe-widget"><p>Subscribe now to get new posts delivered straight to your inbox every week.</p></div></div>
       ${paras(3, "p", 4)}
       <div class="post-ufi"><div class="share-widget">Share this post with a friend today</div></div>
     </div></div>
     <div class="footer-wrap">Substack is the home for great writing</div>`,
    `<meta property="og:title" content="Notes on component APIs">`
  );
  const r = extractArticleText(html, "https://ada.substack.example/p/component-apis");
  assert.equal(r.method, "p-cluster");
  leaks(r.text, "Subscribe now", "Share this post", "home for great writing");
  assert.ok(r.text.split("\n\n").length >= 7);
}

// 4. GitHub release page.
{
  const html = page(
    `<nav><a href="/">Code</a><a href="/issues">Issues</a></nav>
     <div class="application-main"><main><div class="repository-content"><h1>Release v2.1.0 · acme/ui</h1>
       <div class="Box"><div data-test-selector="body-content" class="markdown-body my-3">
         <h2>What's Changed</h2><ul><li>Add <code>Button</code> loading state by @ada in #101</li><li>Fix focus ring contrast in dark theme by @bo in #104</li></ul>
         <p><strong>Full Changelog</strong>: <a href="/compare">v2.0.0...v2.1.0</a></p></div></div>
       <div class="Box"><a href="/archive.zip">Source code (zip)</a><a href="/archive.tgz">Source code (tar.gz)</a></div></div></main></div>`,
    `<title>Release v2.1.0 · acme/ui · GitHub</title>`
  );
  const r = extractArticleText(html, "https://github.com/acme/ui/releases/tag/v2.1.0");
  assert.equal(r.method, "github-release");
  assert.ok(r.text.includes("- Add Button loading state by @ada in #101"));
  assert.ok(r.text.includes("- Fix focus ring contrast"));
  leaks(r.text, "Source code", "Issues");
}

// 5. arXiv abstract page.
{
  const html = page(
    `<div id="content"><h1 class="title mathjax"><span class="descriptor">Title:</span>Design Tokens as Retrieval Keys</h1>
     <div class="authors"><span class="descriptor">Authors:</span><a>Ada Lovelace</a></div>
     <blockquote class="abstract mathjax"><span class="descriptor">Abstract:</span> We study whether design tokens can serve as retrieval keys for language-model assistants and find that naming structure explains most of the variance in answer quality.</blockquote>
     <div class="submission-history">[Submitted on 1 Dec 2026]</div></div>`,
    `<title>[2612.00001] Design Tokens as Retrieval Keys</title>`
  );
  const r = extractArticleText(html, "https://arxiv.org/abs/2612.00001");
  assert.equal(r.method, "arxiv-abstract");
  assert.equal(r.title, "Design Tokens as Retrieval Keys");
  assert.ok(r.text.startsWith("We study whether"));
  leaks(r.text, "Submitted on", "Abstract:");
}

// 6. JSON-LD only: empty shell body, full text in articleBody.
{
  const body = Array.from({ length: 6 }, (_, i) => para(i)).join("\n");
  const ld = JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "X" }, { "@type": "NewsArticle", headline: "LD headline", articleBody: body }] });
  const html = page(`<div id="app"></div>`, `<title>x</title><script type="application/ld+json">${ld}</script>`);
  const r = extractArticleText(html, "https://news.example/a");
  assert.equal(r.method, "json-ld");
  assert.equal(r.title, "LD headline");
  assert.ok(r.text.split("\n\n").length === 6, "Newlines in articleBody become paragraph breaks.");
}

// 7. Paywall: teaser plus subscribe banner.
{
  const html = page(
    `<article><h1>Inside the token war</h1><p>${para(2, 2)}</p><div class="paywall-banner"><p>Subscribe to continue reading this article. Already a subscriber? Sign in.</p></div></article>`
  );
  const r = extractArticleText(html, "https://paper.example/a");
  assert.equal(r.method, "blocked");
  assert.equal(r.text, "");
  assert.equal(r.blockedReason, "paywall");
}

// 8. JS-required shell.
{
  const html = page(`<div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript>`, `<title>App</title><meta property="og:description" content="A client rendered app shell with a description that would otherwise be used as a fallback text.">`);
  const r = extractArticleText(html, "https://spa.example/");
  assert.equal(r.method, "blocked");
  assert.equal(r.blockedReason, "js-required");
  assert.equal(r.text, "");
}

// 9. Nav-heavy page: <main> is mostly marketing divs and link farms, so <p> clustering wins.
{
  const promo = Array.from({ length: 12 }, (_, i) => `<div class="tile">Plan ${i}: unlimited seats, priority support, and enterprise controls for every single team in your org.</div>`).join("");
  const links = Array.from({ length: 40 }, (_, i) => `<div class="xk"><a href="/p/${i}">Product page number ${i}</a></div>`).join("");
  const html = page(
    `<main>${links}${promo}<div class="story"><h2>Real story</h2>${paras(4)}</div>${promo}</main>`,
    `<title>Docs</title>`
  );
  const r = extractArticleText(html, "https://docs.example/story");
  assert.equal(r.method, "p-cluster");
  leaks(r.text, "unlimited seats", "Product page number");
  assert.ok(r.text.includes("note 0"));
}

// 10. <main> and [role=main] without <article>.
{
  const r1 = extractArticleText(page(`<nav><a>x</a></nav><main>${paras(4)}</main><footer>f</footer>`), "https://a.example/");
  assert.equal(r1.method, "main");
  const r2 = extractArticleText(page(`<div role="navigation"><p>${para(77)}</p></div><div role="main">${paras(4)}</div>`), "https://a.example/");
  assert.equal(r2.method, "role-main");
  leaks(r2.text, "(note 77)");
}

// 11. Cloudflare interstitial and 403 page.
{
  const cf = page(`<h1>Checking your browser before accessing example.com.</h1><p>Enable JavaScript and cookies to continue</p><div id="challenge-form"></div>`, `<title>Just a moment...</title>`);
  assert.equal(extractArticleText(cf, "https://x.example/").method, "blocked");
  const f403 = page(`<h1>403 Forbidden</h1><p>nginx</p>`, `<title>403 Forbidden</title>`);
  const r = extractArticleText(f403, "https://x.example/");
  assert.equal(r.method, "blocked");
  assert.equal(r.text, "");
  const human = page(`<div class="g-recaptcha"></div><p>Please verify you are human to continue.</p>`, `<title>Check</title>`);
  assert.equal(extractArticleText(human, "https://x.example/").method, "blocked");
}

// 12. og:description fallback when there is no body.
{
  const html = page(`<div><p>Hi</p></div>`, `<title>t</title><meta property="og:description" content="A concise description of the page that is long enough to be useful as a stand-in summary.">`);
  const r = extractArticleText(html, "https://x.example/");
  assert.equal(r.method, "og-description");
  assert.ok(r.text.startsWith("A concise description"));
}

// 13. Long legitimate article that merely mentions JavaScript or subscribing is not blocked.
{
  const html = page(`<article><h1>Debugging</h1><p>If a widget fails, enable JavaScript in your browser, or subscribe to continue the series later.</p>${paras(6)}</article>`);
  const r = extractArticleText(html, "https://x.example/");
  assert.equal(r.method, "article");
}

// 14. Truncation at a sentence boundary, and capText edge cases.
{
  const html = page(`<article>${paras(40)}</article>`);
  const r = extractArticleText(html, "https://x.example/");
  assert.equal(r.truncated, true);
  assert.ok(r.text.length <= MAX_BODY_CHARS && r.text.length > MAX_BODY_CHARS * 0.5);
  assert.ok(/[.!?)]$/.test(r.text), `Ends on a sentence: ${r.text.slice(-40)}`);
  const noStops = capText("word ".repeat(2000));
  assert.ok(noStops.truncated && noStops.text.endsWith("…") && noStops.text.length <= MAX_BODY_CHARS + 1);
  assert.deepEqual(capText("Short."), { text: "Short.", truncated: false });
}

// 15. Broken HTML never throws; entities decode.
{
  const messy = `<div><p>Unclosed paragraph ${para(1)}<p>Second <b>bold <i>italic</div></span></p><li>stray item that is long enough to be counted as text content here<li>another stray`;
  const r = extractArticleText(messy, "not a url");
  assert.ok(r.text.includes("Unclosed paragraph") && r.text.includes("Second bold italic"));
  assert.equal(extractArticleText("", "https://x.example/").method, "none");
  assert.equal(extractArticleText("<<<>>>&&&", "").method, "none");
  assert.equal(decodeEntities("&lt;b&gt; &#x41;&#66; &bogus; &#0;"), "<b> AB &bogus; &#0;");
}

// 16. Text-in-divs page (no <p>) is recovered by the lenient pass.
{
  const html = page(`<div class="content"><div>${para(1, 4)}</div><div>${para(2, 4)}</div></div>`);
  const r = extractArticleText(html, "https://x.example/");
  assert.equal(r.method, "p-cluster");
  assert.ok(r.text.includes("note 2"));
}


// ---------------------------------------------------------------------------
// Fetcher (PR-84): all network is a stub.
// ---------------------------------------------------------------------------
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const htmlHeaders = { "content-type": "text/html; charset=utf-8" };
const article = (n: number) => page(`<article><h1>T</h1>${paras(4, "p", n)}</article>`);
type Stub = (url: string, init?: RequestInit) => Promise<Response>;
const asFetch = (fn: Stub) => fn as unknown as typeof fetch;

async function main(): Promise<void> {
  // Happy path: UA header, GET, manual redirect mode.
  {
    let seen: { url: string; init?: RequestInit } | undefined;
    const r = await fetchArticleBody("https://a.example/x", {
      fetchImpl: asFetch(async (url, init) => ((seen = { url, init }), new Response(article(1), { headers: htmlHeaders })))
    });
    assert.ok(r.ok && r.method === "article" && r.finalUrl === "https://a.example/x" && r.status === 200);
    assert.equal((seen?.init?.headers as Record<string, string>)["User-Agent"], USER_AGENT);
    assert.equal(USER_AGENT, "DS-AI-Curator/1.0");
    assert.equal(seen?.init?.method, "GET");
  }

  // Redirect chain is followed, relative Location resolved, finalUrl reported.
  {
    const calls: string[] = [];
    const r = await fetchArticleBody("http://a.example/old", {
      fetchImpl: asFetch(async (url) => {
        calls.push(url);
        if (url.endsWith("/old")) return new Response(null, { status: 301, headers: { location: "https://a.example/mid" } });
        if (url.endsWith("/mid")) return new Response(null, { status: 302, headers: { location: "/new" } });
        return new Response(article(2), { headers: htmlHeaders });
      })
    });
    assert.ok(r.ok && r.finalUrl === "https://a.example/new" && r.url === "http://a.example/old");
    assert.equal(calls.length, 3);
    const loop = await fetchArticleBody("https://a.example/loop", {
      fetchImpl: asFetch(async () => new Response(null, { status: 302, headers: { location: "/loop" } }))
    });
    assert.deepEqual(loop, { ok: false, url: "https://a.example/loop", reason: "too-many-redirects" });
    const toLocal = await fetchArticleBody("https://a.example/r", {
      fetchImpl: asFetch(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }))
    });
    assert.ok(!toLocal.ok && toLocal.reason === "blocked-host");
  }

  // PDF is skipped without reading; other content types and HTTP errors are failures.
  {
    const pdf = await fetchArticleBody("https://a.example/p.pdf", {
      fetchImpl: asFetch(async () => new Response("%PDF-1.7 ...", { headers: { "content-type": "application/pdf" } }))
    });
    assert.ok(pdf.ok && pdf.method === "pdf-skipped" && pdf.text === "");
    const json = await fetchArticleBody("https://a.example/j", {
      fetchImpl: asFetch(async () => new Response("{}", { headers: { "content-type": "application/json" } }))
    });
    assert.ok(!json.ok && json.reason === "content-type:application/json");
    const nf = await fetchArticleBody("https://a.example/404", { fetchImpl: asFetch(async () => new Response("no", { status: 404, headers: htmlHeaders })) });
    assert.ok(!nf.ok && nf.reason === "http-404" && nf.status === 404);
    const xhtml = await fetchArticleBody("https://a.example/x", {
      fetchImpl: asFetch(async () => new Response(article(3), { headers: { "content-type": "application/xhtml+xml" } }))
    });
    assert.ok(xhtml.ok && xhtml.method === "article");
  }

  // Blocked pages come back ok with method 'blocked' and empty text.
  {
    const r = await fetchArticleBody("https://a.example/cf", {
      fetchImpl: asFetch(async () => new Response(page("<h1>Checking your browser</h1>", "<title>Just a moment...</title>"), { headers: htmlHeaders }))
    });
    assert.ok(r.ok && r.method === "blocked" && r.text === "");
  }

  // Oversized page: only MAX_READ_BYTES are pulled, extraction still works on the head of the page.
  {
    let pulled = 0;
    const encoder = new TextEncoder();
    const head = encoder.encode(`<html><head><title>Big</title></head><body><article>${paras(5)}</article><div>`);
    const filler = encoder.encode("<p>filler filler filler</p>".repeat(4000));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = pulled === 0 ? head : filler;
        pulled += chunk.length;
        controller.enqueue(chunk);
        if (pulled > 5_000_000) controller.close();
      }
    });
    const r = await fetchArticleBody("https://a.example/big", { fetchImpl: asFetch(async () => new Response(stream, { headers: htmlHeaders })) });
    assert.ok(r.ok && r.bodyCapped && r.method === "article");
    assert.ok(pulled < MAX_READ_BYTES + 400_000, `Stopped reading near the cap (pulled ${pulled}).`);
  }

  // Charset: latin1 declared in the header decodes correctly.
  {
    const bytes = Buffer.from(page(`<article>${paras(4)}<p>Caf\xe9 culture in design teams is a thing worth writing about at length.</p></article>`, ""), "latin1");
    const r = await fetchArticleBody("https://a.example/l1", {
      fetchImpl: asFetch(async () => new Response(bytes, { headers: { "content-type": "text/html; charset=iso-8859-1" } }))
    });
    assert.ok(r.ok && r.text.includes("Café culture"));
  }

  // Never throws: sync throw, rejection, hang, bad URL, bad scheme.
  {
    const thrown = await fetchArticleBody("https://a.example/t", { fetchImpl: asFetch(() => { throw new Error("boom"); }) });
    assert.ok(!thrown.ok && thrown.reason === "network:boom");
    const rejected = await fetchArticleBody("https://a.example/t", { fetchImpl: asFetch(async () => Promise.reject(new TypeError("fetch failed"))) });
    assert.ok(!rejected.ok && rejected.reason.startsWith("network:"));
    const started = Date.now();
    const hung = await fetchArticleBody("https://a.example/hang", { timeoutMs: 60, fetchImpl: asFetch(() => new Promise<Response>(() => undefined)) });
    assert.ok(!hung.ok && hung.reason === "timeout" && Date.now() - started < 500);
    const bad = await fetchArticleBody("not a url", { fetchImpl: asFetch(async () => new Response("x")) });
    assert.ok(!bad.ok && bad.reason === "invalid-url");
    const ftp = await fetchArticleBody("ftp://a.example/x", { fetchImpl: asFetch(async () => new Response("x")) });
    assert.ok(!ftp.ok && ftp.reason === "unsupported-protocol");
  }

  // Shortlist: order, dedupe, concurrency and per-host caps.
  {
    let inFlight = 0;
    let maxInFlight = 0;
    const perHost = new Map<string, number>();
    let maxPerHost = 0;
    const stub = asFetch(async (url) => {
      const host = new URL(url).hostname;
      inFlight++;
      perHost.set(host, (perHost.get(host) ?? 0) + 1);
      maxInFlight = Math.max(maxInFlight, inFlight);
      maxPerHost = Math.max(maxPerHost, perHost.get(host) as number);
      await sleep(25 + (url.length % 3) * 10);
      inFlight--;
      perHost.set(host, (perHost.get(host) as number) - 1);
      return new Response(article(url.length), { headers: htmlHeaders });
    });
    const urls = [
      ...Array.from({ length: 6 }, (_, i) => `https://same.example/${i}`),
      ...Array.from({ length: 6 }, (_, i) => `https://h${i}.example/p`),
      "https://same.example/0"
    ];
    const out = await fetchBodiesForShortlist(urls, { fetchImpl: stub });
    assert.equal(out.size, 12, "Duplicate URL collapses.");
    assert.deepEqual([...out.keys()], [...new Set(urls)], "Map keeps input order.");
    assert.ok([...out.values()].every((r) => r.ok));
    assert.ok(maxInFlight <= 4 && maxInFlight >= 3, `global cap respected (${maxInFlight})`);
    assert.ok(maxPerHost <= 2, `per-host cap respected (${maxPerHost})`);
  }

  // Budget: slow stub, 2 workers. First wave fits; later items report 'budget'.
  {
    const slow = asFetch(async (url, init) => {
      await sleep(150);
      if (init?.signal?.aborted) throw new Error("aborted");
      return new Response(article(url.length), { headers: htmlHeaders });
    });
    const urls = Array.from({ length: 6 }, (_, i) => `https://s${i}.example/a`);
    const started = Date.now();
    const out = await fetchBodiesForShortlist(urls, { concurrency: 2, totalBudgetMs: 200, fetchImpl: slow });
    const elapsed = Date.now() - started;
    const list = [...out.values()];
    assert.deepEqual([...out.keys()], urls);
    assert.ok(list[0].ok && list[1].ok, "First wave finishes inside the budget.");
    for (const r of list.slice(2)) assert.ok(!r.ok && r.reason === "budget", `later items report budget: ${JSON.stringify(r)}`);
    assert.ok(elapsed < 450, `Budget bounds total time (${elapsed}ms).`);
    const none = await fetchBodiesForShortlist(urls, { totalBudgetMs: 1, concurrency: 1, fetchImpl: asFetch(async () => (await sleep(30), new Response(article(1), { headers: htmlHeaders }))) });
    assert.ok([...none.values()].slice(1).every((r) => !r.ok && r.reason === "budget"));
    assert.equal((await fetchBodiesForShortlist([])).size, 0);
  }

  // PR-118: the publication date a page states about itself.
  {
    const dateOf = (body: string, head = "") => extractArticleText(page(body, head), "https://a.example/post").publishedDate;
    const prose = `<h1>Tokens that travel</h1>${paras(4)}`;
    const post = `<article>${prose}</article>`;
    const ld = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
    const time = (datetime: string, attrs = "") => `<time datetime="${datetime}" ${attrs}>x</time>`;
    const meta = (key: string, value: string) => `<meta property="${key}" content="${value}">`;

    assert.equal(dateOf(post, meta("article:published_time", "2026-03-06T23:30:00-08:00")), "2026-03-06", "the day as the site wrote it");
    assert.equal(dateOf(post, meta("og:published_time", "2026-03-06")), "2026-03-06");
    assert.equal(dateOf(post, `<meta itemprop="datePublished" content="2026-03-06">`), "2026-03-06");
    assert.equal(dateOf(post, meta("article:modified_time", "2026-12-20")), undefined, "an update is not a publication");
    assert.equal(dateOf(post, ld({ "@graph": [{ "@type": "WebPage", datePublished: "2020-01-01" }, { "@type": "BlogPosting", datePublished: "2026-03-06T10:00:00Z" }] })), "2026-03-06");
    assert.equal(dateOf(`<article>${time("2026-03-06T10:00:00Z")}${prose}</article>`), "2026-03-06");
    assert.equal(dateOf(`<article>${time("2026-03-06", 'itemprop="datePublished"')}${time("2026-12-20")}${prose}</article>`), "2026-03-06");
    // Dates of other articles, or several dates, do not date this one.
    assert.equal(dateOf(`${post}<aside>${time("2020-01-01")}</aside><article><h3>Related</h3>${time("2020-02-02")}</article>`), undefined);
    assert.equal(dateOf(`<article>${time("2026-03-06")}${time("2026-12-20")}${prose}</article>`), undefined);
    // Not a day, or a placeholder.
    for (const bad of ["2026-03", "PT5M", "1970-01-01", "2026-02-31", "soon", ""]) {
      assert.equal(dateOf(post, meta("article:published_time", bad)), undefined, bad);
    }
    assert.equal(dateOf(post), undefined);
  }

  console.log("Article body extractor and fetcher test passed.");
}

await main();
