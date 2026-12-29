import assert from "node:assert/strict";
import { collectCandidatesWithDiagnostics } from "./collectCandidates.js";
import { withEditorialSections } from "./editorial.js";
import { buildPlainText, buildPreheader } from "./emailText.js";
import { buildSubject } from "./digestService.js";
import { renderEmail, formatDisplayDate, COLOR_ACCENT_TEXT } from "./emailTemplate.js";

const releaseHtml = `
<h2>What's Changed</h2>
<ul>
  <li><a data-hovercard-type="pull_request" href="https://github.com/storybookjs/storybook/pull/123">#123</a> Add Storybook AI docs for MCP component testing.</li>
  <li>Dependency bump by @dependabot in pull request metadata.</li>
  <li>Fix unrelated build scripts.</li>
</ul>
`;

globalThis.fetch = async (input: string | URL | Request) => {
  const sourceUrl = String(input);
  const body = `<?xml version="1.0"?>
<feed>
  <entry>
    <title>v10.5.0-alpha.7</title>
    <link rel="alternate" href="${sourceUrl}/release/v10.5.0-alpha.7" />
    <updated>${new Date(Date.now() - 864e5).toISOString()}</updated>
    <content type="html"><![CDATA[${releaseHtml}]]></content>
  </entry>
</feed>`;

  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/atom+xml" }
  });
};

const { candidates } = await collectCandidatesWithDiagnostics();
const storybookRelease = candidates.find((candidate) => candidate.source === "Storybook Releases");

assert.ok(storybookRelease, "Expected Storybook release candidate.");
assert.equal(storybookRelease.title, "Storybook release: v10.5.0-alpha.7");
assert.ok(storybookRelease.cleanSummary.length <= 280, "Expected clean summary to be limited to 280 chars.");
assert.match(storybookRelease.cleanSummary, /Storybook AI docs for MCP component testing/i);
assert.doesNotMatch(storybookRelease.cleanSummary, /<h2|<ul|<li|data-hovercard|pull request metadata/i);

const html = renderEmail(withEditorialSections({
  date: "2026-06-25",
  trend_summary: "Testing release sanitization.",
  resources: [
    {
      title: storybookRelease.title,
      url: storybookRelease.url,
      source: storybookRelease.source,
      type: "Article",
      published_date: storybookRelease.published_date,
      summary: releaseHtml,
      cleanSummary: storybookRelease.cleanSummary,
      why_it_matters_to_our_team:
        "This deliberately long explanation should be cleaned and shortened because the email card should stay readable for Design System teams reviewing release notes.",
      directDesignSystemEvidence: storybookRelease.directDesignSystemEvidence
    }
  ]
}));

assert.match(html, /Storybook release: v10\.5\.0-alpha\.7/);
assert.doesNotMatch(html, /why this is evidence|expected impact on our workflow|who should read it|curation mode|supporting resources/i, "Reader-facing labels must use plain language.");
assert.match(html, /Storybook AI docs for MCP component testing/i);
assert.doesNotMatch(html, /&lt;h2|&lt;ul|&lt;li|data-hovercard|pull request metadata/i);
assert.ok(
  html.indexOf("The Signal") < html.indexOf("Editor&#039;s Pick") &&
    html.indexOf("Editor&#039;s Pick") < html.indexOf("Supporting Signals") &&
    html.indexOf("Supporting Signals") < html.indexOf("Also worth reading") &&
    html.indexOf("Also worth reading") < html.indexOf("Suggested Experiment") &&
    html.indexOf("Suggested Experiment") < html.indexOf("Questions for our Team") &&
    html.indexOf("Questions for our Team") < html.indexOf("Next Week Watchlist"),
  "Expected v4 editorial sections to render in the requested order."
);

const htmlWithLearningRecommendation = renderEmail({
  ...withEditorialSections({
    date: "2026-06-25",
    trend_summary: "Testing learning recommendation.",
    resources: []
  }),
  learningRecommendation: {
    title: "How AI-ready component docs change Design System work",
    url: "https://medium.com/design-systems/ai-ready-component-docs-design-system-work",
    author: "Medium Design Systems",
    source: "Medium Design Systems",
    format: "Essay",
    estimatedMinutes: 12,
    readerGain: "A clearer mental model for how the shift changes Design System practice.",
    whyRecommended: "It teaches the thesis instead of merely proving that it is true.",
    confidence: 0.86
  }
});

assert.ok(
  htmlWithLearningRecommendation.indexOf("Editor&#039;s Pick") <
    htmlWithLearningRecommendation.indexOf("If you read one thing this week") &&
    htmlWithLearningRecommendation.indexOf("If you read one thing this week") <
      htmlWithLearningRecommendation.indexOf("Supporting Signals"),
  "Expected Learning Recommendation to render after Editor's Pick and before Supporting Signals."
);
assert.match(htmlWithLearningRecommendation, /Why this is worth your time/i);
assert.match(htmlWithLearningRecommendation, /Reader takeaway/i);

const htmlWithoutOptionalSections = renderEmail({
  date: "2026-06-25",
  trend_summary: "Testing optional editorial sections.",
  theSignal: "Brief only.",
  executiveBrief: "Brief only.",
  editorsPick: null,
  supportingSignals: [],
  thisWeeksSignals: [],
  suggestedExperiment: "",
  teamDiscussionQuestions: [],
  nextWeekWatchlist: [],
  resources: []
});

assert.doesNotMatch(htmlWithoutOptionalSections, /Editor&#039;s Pick|If you read one thing this week|Suggested Experiment|Questions for our Team|Next Week Watchlist/);

console.log("Email sanitization test passed.");

globalThis.fetch = async (input: string | URL | Request) => {
  const sourceUrl = String(input);
  const body = `<?xml version="1.0"?>
<feed>
  <entry>
    <title>v10.5.0-alpha.8</title>
    <link rel="alternate" href="${sourceUrl}/release/v10.5.0-alpha.8" />
    <updated>${new Date(Date.now() - 864e5).toISOString()}</updated>
    <content type="html"><![CDATA[
      <h2>What's Changed</h2>
      <ul>
        <li>Dependency bump by @dependabot.</li>
        <li>Fix unrelated build scripts.</li>
      </ul>
    ]]></content>
  </entry>
</feed>`;

  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/atom+xml" }
  });
};

const irrelevantResult = await collectCandidatesWithDiagnostics();
const irrelevantStorybookRelease = irrelevantResult.candidates.find(
  (candidate) => candidate.source === "Storybook Releases"
);

assert.equal(
  irrelevantStorybookRelease,
  undefined,
  "Expected irrelevant GitHub release to be rejected before candidate selection."
);

console.log("Irrelevant GitHub release rejection test passed.");

// PR-71: card dates are readable, and bad dates are omitted, never "Invalid Date".
assert.equal(formatDisplayDate("Tue, 22 Dec 2026 11:57:04 GMT"), "22 Dec 2026");
assert.equal(formatDisplayDate("2026-12-22T23:59:59Z"), "22 Dec 2026");
assert.equal(formatDisplayDate(""), "");
assert.equal(formatDisplayDate(undefined), "");
assert.equal(formatDisplayDate("not a date"), "");
// PR-133: the issue date reads the same way, in the HTML and in the text part.
for (const [date, expected] of [["2026-12-28", "28 Dec 2026"], ["Undated issue", "Undated issue"]]) {
  const dated = withEditorialSections({ date, trend_summary: "Testing the header date.", resources: [] });
  for (const output of [renderEmail(dated), buildPlainText(dated)]) {
    assert.ok(output.includes(expected), expected);
    assert.ok(expected === date || !output.includes(date), "no raw ISO date");
  }
}
// PR-138: the mail subject carries the date as the header prints it.
for (const [date, expected] of [["2026-12-28", "DS × AI Curator — 28 Dec 2026"], ["Undated issue", "DS × AI Curator — Undated issue"]]) {
  assert.equal(buildSubject(date), expected);
  assert.ok(renderEmail(withEditorialSections({ date, trend_summary: "Subject.", resources: [] })).includes(expected.split(" — ")[1]), "header and subject agree");
}
console.log("Date formatting checks passed.");

// PR-72: accent used for text on white must meet WCAG AA (4.5:1) and links must not rely on colour alone.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastOnWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}
assert.ok(contrastOnWhite(COLOR_ACCENT_TEXT) >= 4.5, `Text accent contrast ${contrastOnWhite(COLOR_ACCENT_TEXT).toFixed(2)}:1 is below 4.5:1.`);
assert.ok(contrastOnWhite("#F27F33") < 4.5, "Sanity: decorative accent is expected to fail as text.");
assert.doesNotMatch(htmlWithLearningRecommendation.replace(/background-color:#F27F33/g, "").replace(/<span style="color:#F27F33;">—<\/span>/g, ""), /color:#F27F33/i, "Orange #F27F33 must not be used as a text colour (decorative dash bullets excepted).");
assert.doesNotMatch(html, /<a (?![^>]*display:block)[^>]*text-decoration:none/i, "Text links must be underlined (the block-level button is exempt).");
console.log("Accessibility checks passed.");

// PR-73: hidden preheader and plain-text alternative.
const preDigest = withEditorialSections({
  date: "28 December 2026",
  trend_summary: "Teams are moving token review into the pipeline.",
  resources: [],
  theSignal:
    "Design systems teams are turning token governance into an automated review step, and AI assistants are now part of that loop rather than a side experiment."
} as never);
const pre = buildPreheader(preDigest);
assert.ok(pre.length >= 90 && pre.length <= 110, `Preheader length ${pre.length} outside 90-110.`);
assert.ok(renderEmail(preDigest).includes(`display:none;max-height:0;overflow:hidden;mso-hide:all`), "Preheader div must be hidden.");
assert.ok(renderEmail(preDigest).includes(pre), "Preheader text must be in the HTML.");
assert.equal(buildPreheader({ theSignal: "", executiveBrief: "", supportingSignals: [], thisWeeksSignals: [] }), "");
const plain = buildPlainText(preDigest);
assert.match(plain, /THE SIGNAL\n/);
assert.doesNotMatch(plain, /<[a-z]|&[a-z]+;|Invalid Date|undefined/i, "Plain text must be clean.");
console.log("Preheader and plain-text checks passed.");

// PR-168: "Best for" names one audience in plain words, or the line is left out.
// The first value was published on 2026-12-29.
const pickFor = (who_should_read?: string) => {
  const pick = { title: "Contracts", url: "https://example.com/contracts", source: "Example", type: "Article", summary: "Figma components and Storybook docs for agents.", who_should_read };
  const digest = withEditorialSections({ date: "2026-12-29", trend_summary: "", editorsPick: pick, resources: [] });
  return [renderEmail(digest), buildPlainText(digest)];
};
for (const joined of ["Designer / DesignOps", "Designer/Frontend DS Engineer", "Designer, DesignOps", "Designer | AI Engineer", "Designer and DesignOps", "Internal QA Agent", undefined]) {
  for (const output of pickFor(joined)) {
    assert.match(output, /Reading time/, "the other lines stay");
    assert.doesNotMatch(output, /Best for|DesignOps|DS Engineer/, String(joined));
  }
}
for (const [value, shown] of [["Designer", "Designers"], ["Frontend DS Engineer", "Engineers who build the design system"], ["Designers who maintain tokens", "Designers who maintain tokens"]]) {
  const [email, text] = pickFor(value);
  assert.ok(email.includes("Best for:</span>") && email.includes(`>${shown}</span>`), value);
  assert.ok(text.includes(`Best for: ${shown}\n`), value);
}
console.log("Audience line checks passed.");

// PR-169: the footer links are real (PR-165), and no placeholder comes back.
const footer = renderEmail(preDigest).split("Built for better system thinking")[1];
for (const [label, href] of [["LinkedIn", "https://www.linkedin.com/in/carlesllavina/"], ["Portfolio", "https://carlesllavina.com/"]]) {
  assert.match(footer, new RegExp(`<a href="${href.replace(/[.]/g, "\\.")}"[^>]*>${label}</a>`), `${label} must link to ${href}`);
}
for (const email of [html, renderEmail(preDigest)]) assert.doesNotMatch(email, /href="#[^"]*placeholder/i);
console.log("Footer link checks passed.");
