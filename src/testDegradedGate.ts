import assert from "node:assert/strict";
import { dailyDigestStatusCode, isAllowDegraded } from "./digestResponse.js";

assert.equal(dailyDigestStatusCode({ degraded: false, synthesisMode: "live" }, false), 200);
assert.equal(dailyDigestStatusCode({ degraded: true, synthesisMode: "live" }, false), 200); // partial repair / omitted section
assert.equal(dailyDigestStatusCode({ degraded: true, synthesisMode: "providerFallback" }, false), 503);
assert.equal(dailyDigestStatusCode({ degraded: true, synthesisMode: "candidateFallback" }, false), 503);
assert.equal(dailyDigestStatusCode({ degraded: true, synthesisMode: "candidateFallback" }, true), 200);

// PR-163: optional-section omission alone never blocks, even after a failover.
const onlyOptional = { degraded: true, degradedOnlyOptionalSections: true };
assert.equal(dailyDigestStatusCode({ ...onlyOptional, synthesisMode: "providerFallback" }, false), 200);
// Any other reason still blocks: required section, repair, empty selection, fallback.
assert.equal(dailyDigestStatusCode({ degraded: true, degradedOnlyOptionalSections: false, synthesisMode: "providerFallback" }, false), 503);
assert.equal(dailyDigestStatusCode({ degraded: true, degradedOnlyOptionalSections: false, synthesisMode: "candidateFallback" }, false), 503);
assert.equal(dailyDigestStatusCode({ degraded: true, synthesisMode: "providerFallback" }, false), 503, "flag absent = blocks");

assert.equal(isAllowDegraded("1"), true);
assert.equal(isAllowDegraded(["1"]), true);
for (const v of [undefined, null, "", "0", "true", "yes", ["0", "1"]]) {
  assert.equal(isAllowDegraded(v as string | null | undefined), false, `value ${JSON.stringify(v)}`);
}

console.log("testDegradedGate: all assertions passed");
