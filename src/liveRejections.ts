// The live run of 2026-12-28, in which editorial selection rejected all 25
// candidates. See _meta in the fixture for what is recorded and what is rebuilt.
import { readFileSync } from "node:fs";
import { scoreCandidate, type CandidateResource, type SourceCategory } from "./collectCandidates.js";
import type { TopicGroup } from "./editorialSelection.js";
import type { JudgeVerdictLabel } from "./relevanceJudge.js";
import { curatedSources } from "./sources.js";

export type LiveItem = {
  id: string;
  title: string;
  source: string;
  url: string;
  urlKnown: boolean;
  snippet: string;
  expected: "keep" | "reject";
  ambiguous: boolean;
  why: string;
  recorded: {
    missionMatch: boolean;
    valueMatch: boolean;
    topicGroup: TopicGroup;
    editorialScore: number;
    workflowImpact: number;
    audienceScore: number;
    sourceCategory: SourceCategory;
    rejection: "mission" | "value" | "monday";
  };
  recordedVerdict: {
    verdict: JudgeVerdictLabel;
    dsSubstance: number;
    aiOrPracticeSubstance: number;
    specificity: number;
    audienceFit: number;
    dsQuote: string;
    aiQuote: string;
    dsQuoteVerified: boolean;
    aiQuoteVerified: boolean;
    reason: string;
  } | null;
};

export function loadLiveRejections(): LiveItem[] {
  // tsx runs from src/, compiled code from dist/src/.
  const path = import.meta.url.includes("/dist/") ? "../../src/fixtures/liveRejections.json" : "./fixtures/liveRejections.json";
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")).items;
}

export function toLiveCandidate(item: LiveItem): CandidateResource {
  const source = curatedSources.find(({ name }) => name === item.source);
  if (!source) throw new Error(`Unknown source "${item.source}"`);
  return scoreCandidate({
    title: item.title,
    url: item.url,
    source: item.source,
    published_date: "",
    snippet: item.snippet,
    cleanSummary: item.snippet,
    rawText: item.snippet,
    sourceTier: source.tier,
    sourceScore: source.sourceScore
  });
}
