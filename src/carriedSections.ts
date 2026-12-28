import { splitSentences, maxSignalSentences, validateSectionContracts, type SectionContractResult } from "./editorialContracts.js";
import type { Digest } from "./emailTemplate.js";
import { cleanText } from "./textUtils.js";

// The model-written sections that go to the reader on a live run (PR-41).
export type CarriedSectionName = "theSignal" | "supportingSignals" | "watchlist";

export type CarriedSectionDebug = {
  // carried: published as written. repaired: the failing sentences or items
  // were removed, the rest is as written. omitted: nothing publishable was
  // left, so the section is absent from the issue. Never a template.
  status: "carried" | "repaired" | "omitted";
  originalText: string;
  // Contract verdict on originalText.
  originalCheck: SectionContractResult;
  removed: string[];
};

export type CarriedSections = {
  theSignal: string;
  supportingSignals: string[];
  nextWeekWatchlist: string[];
  debug: Record<CarriedSectionName, CarriedSectionDebug>;
};

function passes(result: SectionContractResult): boolean {
  return result.machineryLeakPass && result.ownershipPresencePass;
}

function debugFor(originalCheck: SectionContractResult, original: string[], kept: string[]): CarriedSectionDebug {
  return {
    status: kept.length === 0 ? "omitted" : kept.length === original.length ? "carried" : "repaired",
    originalText: original.join(" "),
    originalCheck,
    removed: original.filter((part) => !kept.includes(part))
  };
}

// Holds the model's three sections to the section contracts before they enter
// the digest. The only repair is removal: swapping words can change what a
// sentence claims, and a template would pass off stock copy as judgement.
export function prepareCarriedSections(digest: Digest): CarriedSections {
  const check = (overrides: Partial<Digest>) => validateSectionContracts({ ...digest, ...overrides }, null).sectionContracts;
  const original = check({});

  // Keep whole sentences from the start only. A later sentence may lean on the
  // one before it, so it is not published without it.
  const sentences = splitSentences(cleanText(digest.theSignal));
  let signal = passes(original.theSignal) ? sentences : [];
  for (let count = Math.min(maxSignalSentences, sentences.length); signal.length === 0 && count > 0; count -= 1) {
    const leading = sentences.slice(0, count);
    if (passes(check({ theSignal: leading.join(" ") }).theSignal)) signal = leading;
  }

  const supporting = digest.supportingSignals.filter((item) => cleanText(item) && passes(check({ supportingSignals: [item] }).supportingSignals));

  // The item is doubled so that only its own wording is judged here, not the
  // two-item minimum, which is applied to the surviving list below.
  const upcoming = digest.nextWeekWatchlist.filter((item) => passes(check({ nextWeekWatchlist: [item, item] }).watchlist));
  const watchlist = passes(check({ nextWeekWatchlist: upcoming }).watchlist) ? upcoming : [];

  return {
    theSignal: signal.join(" "),
    supportingSignals: supporting,
    nextWeekWatchlist: watchlist,
    debug: {
      theSignal: debugFor(original.theSignal, sentences, signal),
      supportingSignals: debugFor(original.supportingSignals, digest.supportingSignals, supporting),
      watchlist: debugFor(original.watchlist, digest.nextWeekWatchlist, watchlist)
    }
  };
}
