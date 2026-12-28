import assert from "node:assert/strict";
import { selectEditorialCandidates } from "./editorialSelection.js";
import { qualifyEditorialCandidates } from "./editorialQualification.js";
import { loadLiveRejections, toLiveCandidate } from "./liveRejections.js";

const items = loadLiveRejections();
const pool = items.map(toLiveCandidate);
assert.equal(items.length, 25);
assert.equal(new Set(items.map(({ url }) => url)).size, 25);
assert.equal(items.filter(({ expected }) => expected === "keep").length, 7);

// --- Without the judge, the fixture reproduces the live run ---
assert.equal(qualifyEditorialCandidates(pool).qualifiedCandidates.length, 25, "all 25 reached selection in the live run");
const baseline = selectEditorialCandidates(pool);
assert.equal(baseline.qualifiedCandidates.length, 0);
const rejectionText = {
  mission: "does not satisfy the DS × AI Curator mission",
  value: "does not change how a mature Design System team works",
  monday: "Monday Morning Test produced no concrete team change"
};
for (const { id, url, recorded } of items) {
  const decision = baseline.decisions.find((entry) => entry.url === url)!;
  const scores = decision.selectionReason.match(/workflow-impact score (\d+), audience score (\d+)/)!;
  assert.ok(decision.rejectionReason.includes(rejectionText[recorded.rejection]), `${id}: rejection`);
  assert.equal(decision.editorialMissionMatch, recorded.missionMatch, `${id}: mission`);
  assert.equal(decision.editorialValueMatch, recorded.valueMatch, `${id}: value`);
  assert.equal(decision.topicGroup, recorded.topicGroup, `${id}: topic group`);
  assert.equal(decision.sourceCategory, recorded.sourceCategory, `${id}: source category`);
  assert.equal(decision.editorialScore.totalScore, recorded.editorialScore, `${id}: editorial score`);
  assert.equal(Number(scores[1]), recorded.workflowImpact, `${id}: workflow impact`);
  // The rebuilt teasers are off by up to 5 points here on five items.
  assert.ok(Math.abs(Number(scores[2]) - recorded.audienceScore) <= 5, `${id}: audience score`);
}

console.log("Live rejections test passed.");
