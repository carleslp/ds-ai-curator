import assert from "node:assert/strict";
import { getDailyDigest } from "./digestService.js";
import { renderEmail } from "./emailTemplate.js";

// PR-68: one article must not be both Editor's Pick and a supporting resource.
// Runs the real pipeline with only the network mocked (feeds and Gemini).
const articles = [
  ["design-systems-collective", "MCP servers for component metadata", "https://medium.com/design-systems-collective/a1", "AI agents read design system component metadata through MCP; workflow and implementation notes."],
  ["design-systems-collective", "Storybook docs AI agents can query", "https://medium.com/design-systems-collective/a2", "Design system documentation in Storybook made machine-readable for AI agents; workflow implementation."],
  ["uxdesign.cc", "Accessibility checks for MCP generated screens", "https://uxdesign.cc/b2", "Accessibility of AI design system output using MCP metadata; workflow checklist."],
  ["bradfrost", "Token semantics agents can follow over MCP", "https://bradfrost.com/blog/post/c3", "Semantic tokens in a design system exposed to AI via MCP metadata; workflow implementation."]
];

process.env.VERCEL = "1"; // in-memory thesis ledger
process.env.GEMINI_API_KEY = "test-key";
process.env.RECOMMENDED_READING_FETCH_BODIES = "false";
delete process.env.OPENAI_API_KEY;

let geminiUp = true;

globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    if (!geminiUp) return new Response("bad request", { status: 400 });
    const prompt: string = JSON.parse(String(init?.body)).contents[0].parts[0].text;
    const candidates: Array<{ title: string; source: string; url: string }> = JSON.parse(
      prompt.slice(prompt.lastIndexOf("Candidates:\n") + "Candidates:\n".length)
    );
    const text = JSON.stringify({
      date: "2026-12-28",
      trend_summary: "Contracts replace prose.",
      theSignal: "Component contracts now decide whether agents reuse a system. Teams that write them down review less.",
      supportingSignals: ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."],
      nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
      needsMoreSources: false,
      resources: candidates.map(({ title, source, url: link }, index) => ({
        title, source, url: link,
        type: "Article",
        published_date: "2026-12-20",
        summary: `Team ${index} replaced prose guidance with testable contracts.`,
        design_system_angle: "Design system documentation consumed by AI agents.",
        why_it_matters_to_our_team: `Moves variant choice ${index} out of reviewer heads.`,
        why_selected: "Clear practice.",
        expected_impact_on_workflow: "Reviewers check contracts first.",
        who_should_read: "Designer",
        estimated_reading_time: "6 min",
        ignore_risk: `Agents keep guessing ${index}.`,
        impact_score: 4,
        affected_workflow_areas: ["Figma"],
        directDesignSystemEvidence: "design system and AI agents",
        relevance_score: 5,
        worth_your_time_score: 5
      }))
    });
    return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }] }));
  }
  const items = articles
    .filter(([feed]) => url.includes(feed) && url.includes("feed"))
    .map(([, title, link, description]) =>
      `<item><title>${title}</title><link>${link}</link><pubDate>${new Date(Date.now() - 5 * 864e5).toUTCString()}</pubDate><description>${description}</description></item>`
    );
  return items.length > 0 ? new Response(`<rss>${items.join("")}</rss>`) : new Response("", { status: 404 });
}) as typeof fetch;

async function run(thesisEngine: string, mode: string) {
  process.env.THESIS_ENGINE = thesisEngine;
  const result = await getDailyDigest();
  const { digest } = result;
  assert.equal(result.mode, mode);
  const pick = digest.editorsPick;
  assert.ok(pick, "Fixture should produce an Editor's Pick.");
  const label = `THESIS_ENGINE=${thesisEngine}, ${mode}`;
  assert.ok(digest.resources.length > 0, `${label}: fixture should leave supporting resources.`);
  assert.ok(!digest.resources.some(({ url }) => url === pick.url), `${label}: Editor's Pick is repeated in digest.resources.`);
  const html = renderEmail(digest);
  const resourcesHtml = html.slice(html.indexOf("supporting resources"));
  assert.ok(resourcesHtml.length < html.length, `${label}: email should have a supporting resources section.`);
  assert.ok(!resourcesHtml.includes(`href="${pick.url}"`), `${label}: Editor's Pick is repeated in the email's supporting resources.`);
  return result;
}

const live = await run("false", "liveGemini");
assert.equal(live.synthesisMode, "live");
assert.equal(live.providerUsed, "gemini");
// Another article from the pick's own source is not a duplicate.
const pickHost = new URL(live.digest.editorsPick!.url).hostname;
assert.ok(live.digest.resources.some(({ url }) => new URL(url).hostname === pickHost), "A different article from the pick's source should stay.");

await run("true", "liveGemini");

geminiUp = false;
await run("false", "candidateFallback");

console.log("Editor's Pick dedupe test passed.");
