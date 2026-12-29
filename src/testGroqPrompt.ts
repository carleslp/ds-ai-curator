import assert from "node:assert/strict";
import type { CandidateResource } from "./collectCandidates.js";
import { buildPrompt, rankAndSummarizeWithGemini, rankAndSummarizeWithGroq } from "./rankAndSummarize.js";
import { resetGroqLimiter } from "./groqLimiter.js";
import { defaultGroqTpm, groqRankingMargin, groqTpm } from "./groqConfig.js";

// PR-144: the Groq ranking request is shrunk, deterministically and in a fixed
// order, until its estimate fits under GROQ_TPM minus GROQ_RANKING_MARGIN (PR-146:
// the answer's reserve paces the window, it is not taken off the prompt budget);
// if it cannot fit it is not sent. Gemini is never trimmed.
const warnings: string[] = [];
const logged = (): string[] => warnings.slice();
console.warn = (...args: unknown[]) => void warnings.push(args.join(" "));
process.env.GROQ_API_KEY = "gsk_test-prompt-key";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GROQ_MAX_WAIT_MS = "1";
process.env.GROQ_TPM = "9000";
process.env.GROQ_COMPLETION_RESERVE = "1000";
const MARGIN = 500; // GROQ_RANKING_MARGIN default
const BUDGET = 9000 - MARGIN;
const estimate = (chars: number) => Math.ceil(chars / 3.8);

const longText = (label: string, chars: number) => `${label} `.repeat(Math.ceil(chars / (label.length + 1))).slice(0, chars);
const candidate = (n: number, over: Partial<CandidateResource> & { sourceExcerpts?: string[] } = {}): CandidateResource & { sourceExcerpts?: string[] } => ({
  title: `Candidate ${n} on design system agents`,
  url: `https://example.com/article-${n}`,
  source: `Source ${n}`,
  published_date: "2026-12-20",
  snippet: longText(`snippet${n}`, 900),
  cleanSummary: longText(`summary${n}`, 900),
  rawText: longText(`raw${n}`, 1800),
  sourceTier: 1,
  sourceScore: 5,
  relevanceScore: 5,
  recencyScore: 5,
  technicalDepthScore: 5,
  practicalityScore: 5,
  noveltyScore: 5,
  worthYourTimeScore: 5,
  readerValue: 5,
  learningValue: 5,
  sourceCategory: "Official",
  rankingExplanation: "x",
  directDesignSystemEvidence: "design system and AI agents",
  ...over
});
const withExcerpts = (n: number) => candidate(n, { sourceExcerpts: [longText(`excerpt${n}`, 1500)] });
const lean = (n: number) => candidate(n, { snippet: longText(`snippet${n}`, 100), cleanSummary: longText(`summary${n}`, 100), rawText: longText(`raw${n}`, 100), sourceExcerpts: [longText(`excerpt${n}`, 1500)] });

type Sent = { prompt: string; system: string };
let sent: Sent[] = [];
const reply = (prompt: string) => {
  const list: { title: string; source: string; url: string }[] = JSON.parse(prompt.slice(prompt.lastIndexOf("Candidates:\n") + 12));
  return JSON.stringify({
    date: "2026-12-28",
    trend_summary: "Contracts replace prose.",
    theSignal: "Component contracts now decide whether agents reuse a system.",
    supportingSignals: ["Variant rules moved into metadata.", "Token names carry intent.", "Accessibility gaps surface late."],
    nextWeekWatchlist: ["Watch whether tools expose deprecation notes.", "Track if token linting spreads."],
    needsMoreSources: false,
    resources: list.slice(0, 1).map(({ title, source, url }) => ({
      title, source, url, type: "Article", published_date: "2026-12-20",
      summary: "Team replaced prose guidance with testable contracts.",
      design_system_angle: "Design system documentation consumed by AI agents.",
      why_it_matters_to_our_team: "Moves variant choice out of reviewer heads.",
      why_selected: "Clear practice.", expected_impact_on_workflow: "Reviewers check contracts first.",
      who_should_read: "Designer", estimated_reading_time: "6 min", ignore_risk: "Agents keep guessing.",
      impact_score: 4, affected_workflow_areas: ["Figma"], directDesignSystemEvidence: "design system and AI agents",
      relevance_score: 5, worth_your_time_score: 5
    }))
  });
};
globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
  const url = String(input);
  if (url.includes("generativelanguage")) {
    geminiPrompts.push(JSON.parse(String(init?.body)).contents[0].parts[0].text);
    return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: reply(geminiPrompts.at(-1)!) }] } }] }));
  }
  const body = JSON.parse(String(init?.body));
  const system = body.messages[0].content as string;
  const prompt = body.messages[1].content as string;
  sent.push({ prompt, system });
  return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: reply(prompt) } }] }));
}) as typeof fetch;
const geminiPrompts: string[] = [];

const candidatesIn = (prompt: string): { title: string; sourceExcerpts?: string[]; rawText?: string }[] =>
  JSON.parse(prompt.slice(prompt.lastIndexOf("Candidates:\n") + 12));
const sentEstimate = ({ prompt, system }: Sent) => estimate(prompt.length + system.length);
async function groq(candidates: CandidateResource[], articleRead?: ReadonlySet<string>) {
  resetGroqLimiter();
  sent = [];
  warnings.length = 0;
  const notes: string[] = [];
  const result = await rankAndSummarizeWithGroq(candidates, articleRead, undefined, (note) => notes.push(note));
  return { result, notes };
}

// Fits already: nothing is touched, nothing is noted, the prompt is the usual one.
const small = [1, 2].map((n) => candidate(n, { snippet: "short", cleanSummary: "short", rawText: "short" }));
{
  const { notes } = await groq(small);
  assert.equal(sent[0].prompt, buildPrompt(small));
  assert.deepEqual(notes, []);
  assert.deepEqual(warnings, []);
}

// (1) Excerpts of the lowest-ranked resources go first, from the bottom up.
// Dropping just enough of them is the whole trim.
const six = [1, 2, 3, 4, 5, 6].map(lean);
const fullEstimate = estimate(buildPrompt(six).length) + 800;
assert.ok(fullEstimate > BUDGET, `fixture is over budget (${fullEstimate})`);
{
  const { notes } = await groq(six);
  const seen = candidatesIn(sent[0].prompt);
  assert.equal(seen.length, 6, "every candidate still goes");
  assert.ok(sentEstimate(sent[0]) <= BUDGET, `fits after the trim, est ${sentEstimate(sent[0])}`);
  const withKept = seen.map(({ sourceExcerpts }) => Boolean(sourceExcerpts));
  const firstDropped = withKept.indexOf(false);
  assert.ok(firstDropped > 0, "the lead keeps its excerpts");
  assert.ok(withKept.slice(firstDropped).every((kept) => !kept), "excerpts left only for a prefix: lowest-ranked go first");
  assert.ok(seen.every(({ rawText }, index) => rawText === six[index].rawText), "text not shortened while excerpts were enough");
  assert.equal(notes.length, 1);
  assert.match(notes[0], /dropped the excerpts of \d+ lowest-ranked/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /dropped the excerpts/);
}

// (2) Then teasers and summaries are cut to 240 characters.
const eight = [1, 2, 3, 4].map((n) => candidate(n, { sourceExcerpts: undefined }));
{
  const sizeWithoutExcerpts = estimate(buildPrompt(eight).length) + 800;
  assert.ok(sizeWithoutExcerpts > BUDGET, `fixture is over budget without excerpts (${sizeWithoutExcerpts})`);
  const { notes } = await groq(eight);
  const seen = candidatesIn(sent[0].prompt) as unknown as { snippet: string; cleanSummary: string; rawText: string; title: string }[];
  assert.ok(sentEstimate(sent[0]) <= BUDGET);
  const shortened = seen.filter(({ snippet, cleanSummary, rawText }) => [snippet, cleanSummary, rawText].every((text) => text.length <= 240));
  assert.ok(shortened.length > 0 && seen.every(({ snippet }) => snippet.length <= 900));
  assert.match(notes.join("|"), /shortened the summaries of \d+ lowest-ranked resources to 240 characters/);
  assert.ok(!/passed \d+ of/.test(notes.join("|")), "no candidate was removed");
}

// (3) Then candidates leave from the bottom of the ranking. The lead stays,
// the order is the one it came in, and the note says how many went.
const many = Array.from({ length: 40 }, (_, index) => withExcerpts(index + 1));
{
  const { notes } = await groq(many);
  const seen = candidatesIn(sent[0].prompt);
  assert.ok(sentEstimate(sent[0]) <= BUDGET);
  assert.ok(seen.length >= 1 && seen.length < 40);
  assert.deepEqual(seen.map(({ title }) => title), many.slice(0, seen.length).map(({ title }) => title), "a prefix of the list, same order");
  assert.equal(seen[0].title, many[0].title);
  assert.match(notes.join("|"), new RegExp(`passed ${seen.length} of 40 candidates`));
  assert.match(notes.join("|"), /dropped the excerpts.*shortened the summaries.*passed/s, "steps in order");
  assert.ok(logged().some((line) => line.includes(`passed ${seen.length} of 40`)));
}

// PR-166: the article the issue features is not the one that leaves.
{
  resetGroqLimiter();
  sent = [];
  await rankAndSummarizeWithGroq(many, undefined, undefined, undefined, many[30].url);
  const seen = candidatesIn(sent[0].prompt);
  assert.ok(seen.length < 40 && sentEstimate(sent[0]) <= BUDGET);
  assert.equal(seen[0].title, many[0].title);
  assert.equal(seen.at(-1)?.title, many[30].title);
  assert.ok(sent[0].prompt.includes(`This issue features ${JSON.stringify(many[30].title)}`));
}

// PR-147: a lead that cannot fit the budget even alone. Up to 1.25 x GROQ_TPM it
// is still sent, with a note (Groq decides; a real 413 is an ordinary recorded
// failure); beyond that it is refused before sending, with the existing error.
{
  const lead = [candidate(1, { rawText: "x".repeat(200), snippet: "s", cleanSummary: "s" })];
  process.env.GROQ_TPM = "1000000";
  const { notes: none } = await groq(lead);
  assert.deepEqual(none, []);
  const E = sentEstimate(sent[0]);

  process.env.GROQ_TPM = String(Math.floor(E / 1.1)); // estimate is ~1.1 x GROQ_TPM
  const tpm = Number(process.env.GROQ_TPM);
  assert.ok(E > tpm - 500 && E <= tpm * 1.25, "fixture sits above the budget, within 1.25 x");
  const { notes: soft } = await groq(lead);
  assert.equal(sent.length, 1, "sent anyway");
  assert.equal(candidatesIn(sent[0].prompt).length, 1);
  assert.equal(soft.length, 1);
  assert.ok(soft[0].includes(`sent above the estimated budget (${E} est vs ${tpm - 500}); Groq decides`), soft[0]);

  process.env.GROQ_TPM = String(Math.floor(E / 1.4)); // 1.4 x: refused
  resetGroqLimiter();
  sent = [];
  await assert.rejects(
    () => rankAndSummarizeWithGroq(lead, undefined),
    /prompt too large for Groq free tier \(\d+ est tokens\)/
  );
  assert.equal(sent.length, 0, "not sent");
  process.env.GROQ_TPM = "9000";
}

// PR-146: the defaults. GROQ_TPM 7500 and a 500 margin make a 7000 budget; the
// answer's reserve is no longer taken off it. The fixed rubric and schema are
// ~6200 est tokens (chars / 3.8), so Groq ranking must run with several
// candidates, not be cut down to one and then refused.
{
  delete process.env.GROQ_TPM;
  delete process.env.GROQ_COMPLETION_RESERVE;
  delete process.env.GROQ_RANKING_MARGIN;
  assert.equal(defaultGroqTpm, 7500);
  assert.equal(groqTpm(), 7500);
  assert.equal(groqRankingMargin(), 500);
  process.env.GROQ_RANKING_MARGIN = "1200";
  assert.equal(groqRankingMargin(), 1200, "GROQ_RANKING_MARGIN overrides");
  process.env.GROQ_RANKING_MARGIN = "nope";
  assert.equal(groqRankingMargin(), 500, "a bad value falls back");
  delete process.env.GROQ_RANKING_MARGIN;
  const six2 = [1, 2, 3, 4, 5, 6].map(lean);
  // With the rule about the featured article, as in production (PR-166).
  await rankAndSummarizeWithGroq(six2, undefined, undefined, undefined, six2[0].url);
  assert.ok(candidatesIn(sent.at(-1)!.prompt).length >= 3);
  const { notes } = await groq(six2);
  const seen = candidatesIn(sent[0].prompt);
  const fixed = sentEstimate(sent[0]) - estimate(JSON.stringify(seen, null, 2).length);
  assert.ok(fixed > 5800 && fixed < 6600, `fixture's fixed part is realistic (~6200), got ${fixed}`);
  // 6171 fixed + ~250 a lean candidate: the 7000 budget holds the lead and a few
  // more. Before PR-146 the budget (4500) was under the fixed part: one, then refused.
  assert.ok(seen.length >= 3, `Groq ranking runs with several candidates at the defaults, got ${seen.length}`);
  assert.equal(seen[0].title, six2[0].title, "the lead stays");
  assert.ok(sentEstimate(sent[0]) <= 7000, `within 7500 - 500, est ${sentEstimate(sent[0])}`);
  assert.match(notes.join("|"), new RegExp(`passed ${seen.length} of 6 candidates`));
  process.env.GROQ_TPM = "9000";
  process.env.GROQ_COMPLETION_RESERVE = "1000";
}

// Gemini is untouched: the full prompt, excerpts, text and every candidate.
{
  await rankAndSummarizeWithGemini(many);
  assert.equal(geminiPrompts.length, 1);
  assert.equal(geminiPrompts[0], buildPrompt(many));
  assert.equal(candidatesIn(geminiPrompts[0]).length, 40);
}

console.log("testGroqPrompt: all assertions passed");
