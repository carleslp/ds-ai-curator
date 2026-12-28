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
