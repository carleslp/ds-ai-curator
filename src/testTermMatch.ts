import assert from "node:assert/strict";
import { countMatchingTerms, hasAllTerms, matchesTerm } from "./termMatch.js";

const lookalikes: Array<[text: string, term: string]> = [
  ["Raising capital in a rapid market", "api"],
  ["A chemical reagent supplier", "agent"],
  ["The agency model", "agent"],
  ["Object storage and leverage on average", "rag"],
  ["Order fulfillment at scale", "llm"],
  ["The latest news", "new"],
  ["The market reacts", "react"],
  ["Available by email", "ai"],
  ["https://builder.ai/blog", "ai"],
  ["Room 1015", "101"],
  ["A preview of what is next", "review"]
];
for (const [text, term] of lookalikes) {
  assert.equal(matchesTerm(text, term), false, `"${term}" must not match "${text}"`);
}

const matches: Array<[text: string, term: string]> = [
  ["Public APIs", "api"],
  ["AI agents at work", "agent"],
  ["Agentic design systems", "agent"],
  ["Orchestrating subagents", "agent"],
  ["ChatGPT for component docs", "gpt"],
  ["LLMs in practice", "llm"],
  ["Design to code", "design-to-code"],
  ["design\u2011to\u2011code", "design to code"],
  ["design-to-code", "design to code"],
  ["design/code", "design code"],
  ["https://example.com/blog/design-system-mcp", "design system"],
  ["MCP: a primer", " mcp "],
  ["Figma/MCP server", " mcp "],
  ["AI-powered review", " ai "],
  ["(AI)", " ai "],
  ["Two component libraries", "component library"],
  ["Figma2Code", "figma"],
  ["Storybook\u2019s roadmap", "storybook"],
  ["Here\u2019s how", "here's how"],
  ["https://github.com/topics/design-tokens", "/topics/"],
  ["Storybook release: v10", "release:"],
  ["Design Systems 101", "101"]
];
for (const [text, term] of matches) {
  assert.equal(matchesTerm(text, term), true, `"${term}" must match "${text}"`);
}

assert.equal(countMatchingTerms("a design-to-code flow", ["design-to-code", "design to code"]), 1, "Spelling variants count once.");
assert.equal(hasAllTerms("storage for figma", ["figma", "rag"]), false);

console.log("Term match test passed.");
