// Groq is an optional failover provider, never the primary. It is inert unless
// GROQ_API_KEY is set, and even then it is only tried after every primary
// provider that is configured has failed (see rankWithAvailableProvider).
export const groqEndpoint = "https://api.groq.com/openai/v1/chat/completions";
// Groq retires models: llama-3.3-70b-versatile stopped answering on 2026-08-16.
// See console.groq.com/docs/models. GROQ_MODEL overrides this.
export const defaultGroqModel = "openai/gpt-oss-120b";

export function groqApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const key = env.GROQ_API_KEY?.trim();
  return key ? key : undefined;
}

export function groqModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.GROQ_MODEL?.trim() || defaultGroqModel;
}

// PR-117: lets the owner prove failover in a terminal. FORCE_GEMINI_FAIL=1 makes
// every Gemini call fail before any request is sent. It is ignored when
// NODE_ENV is "production" unless ALLOW_FORCE_GEMINI_FAIL=1 is also set, so a
// stray variable cannot take Gemini out of a deployed run.
export function forceGeminiFail(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.FORCE_GEMINI_FAIL === "1" && (env.NODE_ENV !== "production" || env.ALLOW_FORCE_GEMINI_FAIL === "1");
}

export const forcedGeminiFailureMessage = "Gemini failure forced by FORCE_GEMINI_FAIL (failover test).";

// PR-143: the free tier's tokens-per-minute cap is 8000 for openai/gpt-oss-120b
// (on_demand, verified live 2026-12-28). The default leaves a margin under it.
export const defaultGroqTpm = 6500;
export const defaultGroqMaxWaitMs = 30000;
// What a request is assumed to take out of the minute for its answer, on top of
// its prompt. Estimation only: it is not sent as max_tokens.
export const defaultGroqCompletionReserve = 1000;

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function groqTpm(env: NodeJS.ProcessEnv = process.env): number {
  return positiveNumber(env.GROQ_TPM, defaultGroqTpm);
}

export function groqMaxWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  return positiveNumber(env.GROQ_MAX_WAIT_MS, defaultGroqMaxWaitMs);
}

export function groqCompletionReserve(env: NodeJS.ProcessEnv = process.env): number {
  return positiveNumber(env.GROQ_COMPLETION_RESERVE, defaultGroqCompletionReserve);
}
