import { timingSafeEqual } from "node:crypto";

export type AuthResult =
  | { ok: true }
  | { ok: false; status: 401 | 503; body: { error: string } };

type EnvLike = Record<string, string | undefined>;
type HeaderValue = string | string[] | undefined;

export const DIGEST_KEY_HEADER = "x-digest-key";

function isProduction(env: EnvLike): boolean {
  return Boolean(env.VERCEL) || env.NODE_ENV === "production";
}

// Length-safe, timing-safe string comparison: hashing is unnecessary because
// we compare equal-length buffers only and reject on length mismatch without
// calling timingSafeEqual (which throws on unequal lengths).
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function checkDigestAuth(
  headerValue: HeaderValue,
  env: EnvLike = process.env
): AuthResult {
  const expected = env.DIGEST_API_KEY;

  if (!expected) {
    if (isProduction(env)) {
      return { ok: false, status: 503, body: { error: "DIGEST_API_KEY not configured" } };
    }
    return { ok: true };
  }

  const provided = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof provided !== "string" || !safeEqual(provided, expected)) {
    return { ok: false, status: 401, body: { error: "Unauthorized" } };
  }

  return { ok: true };
}
