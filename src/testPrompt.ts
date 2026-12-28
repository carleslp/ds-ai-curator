import assert from "node:assert/strict";
import { bannedTerms, futureLookingWords, maxSignalSentences } from "./editorialContracts.js";
import { buildPrompt } from "./rankAndSummarize.js";

// PR-40: the model must be told what the section contracts reject. The prompt
// has to carry every banned term and limit in one rules block, not merely
// mention some of the words elsewhere.
const prompt = buildPrompt([]);
const start = prompt.indexOf("Publication checks");
assert.ok(start >= 0, "Prompt should contain the publication checks block.");
const block = prompt.slice(start, prompt.indexOf("\nPrioritize:", start));

assert.ok(bannedTerms.length > 0);
for (const term of bannedTerms) {
  assert.ok(block.includes(`"${term}"`), `Prompt should ban "${term}".`);
}
for (const word of futureLookingWords) {
  assert.ok(block.includes(word), `Prompt should offer the future-looking word "${word}".`);
}
assert.equal(maxSignalSentences, 2);
assert.ok(block.includes(`theSignal: at most ${maxSignalSentences} sentences`), "Prompt should state the Signal sentence limit.");
assert.ok(!/undefined|\[object/.test(block));

console.log(`Prompt test passed (${bannedTerms.length} banned terms present).`);
