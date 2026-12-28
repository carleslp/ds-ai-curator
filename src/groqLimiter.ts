import { groqMaxWaitMs, groqTpm } from "./groqConfig.js";

// PR-143: a process-local tokens-per-minute limiter for Groq. Every Groq request
// goes through it one at a time (so parallel judge chunks cannot burst) and
// waits until the rolling 60 s window has room under GROQ_TPM. A wait that
// would pass GROQ_MAX_WAIT_MS fails the request instead; nothing is sent.
// It paces requests; it never changes what is sent.

const WINDOW_MS = 60_000;
// PR-146: 3.8 (was 3.5). Real requests sit near 8000 tokens where 3.5 said ~9000.
const CHARS_PER_TOKEN = 3.8;

type Entry = { at: number; tokens: number };
let entries: Entry[] = [];
let tail: Promise<void> = Promise.resolve();

// A limiter failure is thrown as this so callers can tell it from a network error.
export class GroqLimiterError extends Error {}

export function resetGroqLimiter(): void {
  entries = [];
  tail = Promise.resolve();
}

// Slightly conservative on purpose: English runs near 4 characters a token, JSON
// and code less. A 413 note ("Limit N, Requested M") in providerAttempts lets the
// owner recalibrate it.
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// Groq sends Retry-After in seconds, and x-ratelimit-reset-tokens as a duration
// such as "1.2s", "430ms" or "1m30.5s". Retry-After wins when both are there.
export function retryAfterMs(headers: Headers): number | undefined {
  const retryAfter = headers.get("retry-after")?.trim();
  if (retryAfter && /^\d+(\.\d+)?$/.test(retryAfter)) return Math.round(Number(retryAfter) * 1000);
  const reset = headers.get("x-ratelimit-reset-tokens")?.trim();
  if (!reset) return undefined;
  if (/^\d+(\.\d+)?$/.test(reset)) return Math.round(Number(reset) * 1000);
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
  let total = 0;
  let matched = "";
  for (const [part, amount, name] of reset.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) {
    total += Number(amount) * unit[name as keyof typeof unit];
    matched += part;
  }
  return matched === reset && matched !== "" ? Math.round(total) : undefined;
}

// Counts tokens against the window without waiting (a retry spends them again).
export function recordGroqUsage(tokens: number): void {
  entries.push({ at: Date.now(), tokens });
}

async function waitForRoom(tokens: number, signal?: AbortSignal): Promise<number> {
  const tpm = groqTpm();
  const cap = groqMaxWaitMs();
  // GROQ_TPM sits under the real cap with a margin and the estimate is
  // conservative, so a request over GROQ_TPM may still be accepted. It goes out
  // alone, once the window is empty; Groq has the last word (HTTP 413).
  const need = Math.min(tokens, tpm);
  let waited = 0;
  for (;;) {
    const now = Date.now();
    entries = entries.filter(({ at }) => now - at < WINDOW_MS);
    const used = entries.reduce((sum, { tokens: spent }) => sum + spent, 0);
    if (used + need <= tpm) {
      entries.push({ at: now, tokens });
      return waited;
    }
    // Entries are in time order: wait for enough of the oldest to leave the window.
    let freed = 0;
    let wait = WINDOW_MS;
    for (const entry of entries) {
      freed += entry.tokens;
      if (used - freed + need <= tpm) {
        wait = Math.max(entry.at + WINDOW_MS - now, 1);
        break;
      }
    }
    if (waited + wait > cap) {
      throw new GroqLimiterError(
        `Groq token budget: room under GROQ_TPM ${tpm} is ${formatSeconds(waited + wait)} away, more than GROQ_MAX_WAIT_MS ${cap}ms; not sent (${tokens} est tokens).`
      );
    }
    await sleep(wait, signal);
    waited += wait;
  }
}

// Runs `work` when it is this request's turn and the window has room for
// `tokens`. `waitedMs` is how long the window made it wait.
export function runThroughGroqLimiter<T>(
  tokens: number,
  signal: AbortSignal | undefined,
  work: (waitedMs: number) => Promise<T>
): Promise<T> {
  const previous = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => (release = resolve));
  return (async () => {
    try {
      await previous;
      signal?.throwIfAborted();
      return await work(await waitForRoom(tokens, signal));
    } finally {
      release();
    }
  })();
}
