import assert from "node:assert/strict";
import { dailyDigestStatusCode, isAllowDegraded } from "./digestResponse.js";

assert.equal(dailyDigestStatusCode({ degraded: false }, false), 200);
assert.equal(dailyDigestStatusCode({ degraded: false }, true), 200);
assert.equal(dailyDigestStatusCode({ degraded: true }, false), 503);
assert.equal(dailyDigestStatusCode({ degraded: true }, true), 200);

assert.equal(isAllowDegraded("1"), true);
assert.equal(isAllowDegraded(["1"]), true);
for (const v of [undefined, null, "", "0", "true", "yes", ["0", "1"]]) {
  assert.equal(isAllowDegraded(v as string | null | undefined), false, `value ${JSON.stringify(v)}`);
}

console.log("testDegradedGate: all assertions passed");
