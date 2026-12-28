// Proves Groq failover on a real run. From the repo root:
//   npm run build && GEMINI_API_KEY=... GROQ_API_KEY=... node scripts/force_failover.mjs
// Gemini is made to fail before any request is sent (FORCE_GEMINI_FAIL=1), so
// the ranking step and the relevance judge both have to go to Groq. Everything
// else is real: feeds, article pages, Groq. Nothing is sent by email.
// Refuses to run with NODE_ENV=production unless ALLOW_FORCE_GEMINI_FAIL=1.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const secrets = [process.env.GROQ_API_KEY, process.env.GEMINI_API_KEY, process.env.OPENAI_API_KEY].filter(Boolean);
const clean = (text) => secrets.reduce((out, key) => out.split(key).join("[REDACTED]"), String(text));

if (!process.env.GROQ_API_KEY || !process.env.GEMINI_API_KEY) {
  console.error("Set GEMINI_API_KEY and GROQ_API_KEY first. Gemini must be configured so that its failure can be forced; Groq is only ever a failover.");
  process.exit(2);
}
if (process.env.NODE_ENV === "production" && process.env.ALLOW_FORCE_GEMINI_FAIL !== "1") {
  console.error("Refusing to force a Gemini failure with NODE_ENV=production. Set ALLOW_FORCE_GEMINI_FAIL=1 if you really mean it.");
  process.exit(2);
}
if (process.env.OPENAI_API_KEY) {
  console.error("Note: OPENAI_API_KEY is set, so OpenAI is tried before Gemini and will answer. Unset it to see Groq take over.");
}
process.env.FORCE_GEMINI_FAIL = "1";
process.env.VERCEL ??= "1"; // keeps the thesis ledger in memory: this run writes no file

const { getDailyDigest } = await import(pathToFileURL(resolve("dist/src/digestService.js")).href).catch(() => {
  console.error("dist/ not found. Run `npm run build` first.");
  process.exit(2);
});
const result = await getDailyDigest();
const telemetry = result.judge?.telemetry ?? null;
const report = {
  providerUsed: result.providerUsed,
  synthesisMode: result.synthesisMode,
  degraded: result.degraded,
  degradedReason: result.degradedReason,
  providerAttempts: result.providerAttempts,
  providerFailures: result.providerFailures.map(({ provider, error }) => ({ provider, error })),
  judge: telemetry && {
    status: telemetry.status,
    chunkProviders: telemetry.chunkProviders,
    groqModel: telemetry.groqModel,
    quotesVerified: telemetry.quotesVerified,
    quotesFailed: telemetry.quotesFailed,
    failureReason: telemetry.failureReason
  }
};
console.log(clean(JSON.stringify(report, null, 2)));

const rankingOk = result.providerUsed === "groq" && result.providerAttempts[0]?.provider === "gemini" && result.providerAttempts[0]?.status === "failed";
const judgeOk = !telemetry || telemetry.chunkProviders?.every((provider) => provider === "groq");
console.log(`\nRanking failover: ${rankingOk ? "PROVEN on this run" : "NOT proven (see providerAttempts above)"}`);
console.log(`Judge failover:   ${judgeOk ? "PROVEN on this run" : "NOT proven (see judge.chunkProviders above)"}`);
console.log("Groq output quality stays UNPROVEN until quotesFailed is 0 or explained and the issue reads correctly. See docs/OPS_NOTES.md.");
process.exit(rankingOk && judgeOk ? 0 : 1);
