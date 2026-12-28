// Groq is an optional failover provider, never the primary. It is inert unless
// GROQ_API_KEY is set, and even then it is only tried after every primary
// provider that is configured has failed (see rankWithAvailableProvider).
export const groqEndpoint = "https://api.groq.com/openai/v1/chat/completions";
export const defaultGroqModel = "llama-3.3-70b-versatile";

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
