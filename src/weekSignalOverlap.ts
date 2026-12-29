import type { CarriedSections } from "./carriedSections.js";
import { splitSentences } from "./editorialContracts.js";
import { cleanText } from "./textUtils.js";

// The Week says what happened across the sources. The Signal says the one thing
// a mature design system team should take from it. The live issue of 2026-12-29
// ran the same sentence in both (PR-170).

// A run this long is a copied clause, not two people naming the same article.
// "Brad Frost describes running twenty plus business websites" is already 8.
export const minSharedRunWords = 8;

// Jaccard similarity of the words of four letters or more. In testWeekSignalOverlap
// the live pair measures 0.70 and two legitimate Signals on the same articles
// 0.05 and 0.08. 0.6 sits close to the live pair and far from the legitimate
// ones, so the Signal is left out for similarity alone only when it is The Week
// said again in other order; a copied clause is caught by the run check.
export const maxWeekSignalSimilarity = 0.6;

export type WeekRepeatDebug = {
  // The longest run of words the Signal shares with The Week, from the Signal. Empty below the minimum.
  sharedRun: string;
  sharedRunWords: number;
  similarity: number;
  repeats: boolean;
};

const wordsOf = (value: string) => cleanText(value).toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? [];
const gram = (words: readonly string[], at: number, size: number) => words.slice(at, at + size).join(" ");

// Which words of `signal` sit inside a run of at least `size` words that The Week also has.
function repeatedWords(week: readonly string[], signal: readonly string[], size: number): boolean[] {
  const marked = signal.map(() => false);
  const grams = new Set<string>();
  for (let i = 0; i + size <= week.length; i += 1) grams.add(gram(week, i, size));
  for (let i = 0; i + size <= signal.length; i += 1) {
    if (grams.has(gram(signal, i, size))) marked.fill(true, i, i + size);
  }
  return marked;
}

function longestRun(marked: readonly boolean[], signal: readonly string[]): string {
  let best = "";
  let start = -1;
  for (let i = 0; i <= marked.length; i += 1) {
    if (marked[i]) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      const run = signal.slice(start, i).join(" ");
      if (run.length > best.length) best = run;
      start = -1;
    }
  }
  return best;
}

function similarity(week: readonly string[], signal: readonly string[]): number {
  const left = new Set(week.filter((word) => word.length >= 4));
  const right = new Set(signal.filter((word) => word.length >= 4));
  const union = new Set([...left, ...right]).size;
  if (union === 0) return 0;
  return [...left].filter((word) => right.has(word)).length / union;
}

export function checkWeekRepeat(week: string, signal: string): WeekRepeatDebug {
  const weekWords = wordsOf(week);
  const signalWords = wordsOf(signal);
  const sharedRun = longestRun(repeatedWords(weekWords, signalWords, minSharedRunWords), signalWords);
  const score = similarity(weekWords, signalWords);
  return {
    sharedRun,
    sharedRunWords: sharedRun ? sharedRun.split(" ").length : 0,
    similarity: Math.round(score * 100) / 100,
    repeats: sharedRun !== "" || score > maxWeekSignalSimilarity
  };
}

// The Signal comes after The Week, so it is the one that gives way. It is cut
// before the first sentence that has a run of The Week in it, as in
// keepSignalToPick(): no sentence is published without the ones before it.
// Nothing is written in its place. When the two are one text said twice, the
// whole Signal is left out. Removal only, the same path as the other checks.
export function dropSignalRepeatingWeek(carried: CarriedSections, week: string): CarriedSections {
  if (!carried.theSignal || !cleanText(week)) return carried;
  const debug = checkWeekRepeat(week, carried.theSignal);
  const before = carried.debug.theSignal;
  if (!debug.repeats) return { ...carried, debug: { ...carried.debug, theSignal: { ...before, repeatsTheWeek: debug } } };

  const sentences = splitSentences(cleanText(carried.theSignal));
  const marked = repeatedWords(wordsOf(week), wordsOf(carried.theSignal), minSharedRunWords);
  let at = 0;
  let first = sentences.length;
  for (const [index, sentence] of sentences.entries()) {
    const count = wordsOf(sentence).length;
    if (marked.slice(at, at + count).some(Boolean)) {
      first = index;
      break;
    }
    at += count;
  }
  // Too alike as a whole with no copied run: no sentence is worth keeping. What
  // is left after a cut has to be unlike The Week too.
  const kept = debug.sharedRun === "" ? [] : sentences.slice(0, first);
  const text = similarity(wordsOf(week), wordsOf(kept.join(" "))) > maxWeekSignalSimilarity ? "" : kept.join(" ");
  const removed = text === "" ? sentences : sentences.slice(kept.length);
  return {
    ...carried,
    theSignal: text,
    debug: {
      ...carried.debug,
      theSignal: {
        ...before,
        status: text ? "repaired" : "omitted",
        removed: [...before.removed, ...removed],
        repeatsTheWeek: debug
      }
    }
  };
}
