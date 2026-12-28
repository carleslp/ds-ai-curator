import assert from "node:assert/strict";
import { checkDigestAuth } from "./auth.js";

const KEY = "s3cret-key-value";

// Key configured: correct / wrong / missing / wrong length / array header.
assert.deepEqual(checkDigestAuth(KEY, { DIGEST_API_KEY: KEY }), { ok: true });
assert.deepEqual(checkDigestAuth([KEY], { DIGEST_API_KEY: KEY }), { ok: true });
for (const bad of [undefined, "", "wrong", "s3cret-key-valuX", `${KEY}extra`, KEY.slice(0, -1)]) {
  const result = checkDigestAuth(bad, { DIGEST_API_KEY: KEY });
  assert.equal(result.ok, false, `header ${JSON.stringify(bad)} must be rejected`);
  if (!result.ok) {
    assert.equal(result.status, 401);
  }
}

// Key configured: enforced in every environment, including production/Vercel.
assert.equal(checkDigestAuth("nope", { DIGEST_API_KEY: KEY, NODE_ENV: "production" }).ok, false);
assert.equal(checkDigestAuth("nope", { DIGEST_API_KEY: KEY, VERCEL: "1" }).ok, false);
assert.equal(checkDigestAuth(KEY, { DIGEST_API_KEY: KEY, VERCEL: "1" }).ok, true);

// Key unset: fail closed in production / Vercel.
for (const env of [{ NODE_ENV: "production" }, { VERCEL: "1" }, { VERCEL: "1", NODE_ENV: "development" }]) {
  const result = checkDigestAuth(undefined, env);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 503);
    assert.deepEqual(result.body, { error: "DIGEST_API_KEY not configured" });
  }
}

// Key unset: allowed locally.
assert.deepEqual(checkDigestAuth(undefined, {}), { ok: true });
assert.deepEqual(checkDigestAuth(undefined, { NODE_ENV: "development" }), { ok: true });

console.log("testAuth: all assertions passed");
