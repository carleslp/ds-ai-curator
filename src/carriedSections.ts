import { guessedPublisher, splitSentences, maxSignalSentences, printedNames, validateSectionContracts, type SectionContractResult } from "./editorialContracts.js";
import type { Digest } from "./emailTemplate.js";
import { foreignWordsIn } from "./englishText.js";
import { curatedSources } from "./sources.js";
import type { PickAnchorDebug } from "./pickAnchor.js";
import type { WeekRepeatDebug } from "./weekSignalOverlap.js";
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
  // The Signal and Supporting Signals only: text removed because it cites an
  // article the issue does not show, with the name it cites. Part of `removed`.
  untraceable?: { text: string; cites: string }[];
  // The Signal only, when the issue has an Editor's Pick (PR-166).
  pickAnchor?: PickAnchorDebug;
  // The Signal only, when The Week is known (PR-170): what it shares with The Week.
  repeatsTheWeek?: WeekRepeatDebug;
  // Supporting Signals only: set when the issue shows too few articles for them.
  tooFewArticles?: { shown: number; needed: number };
  // The Watchlist only: items that guess what a publisher will publish next, with
  // its name. Part of `removed`.
  publisherGuesses?: { text: string; publisher: string }[];
};

type Named = { title: string; source: string };

export type CarriedSections = {
  theSignal: string;
  supportingSignals: string[];
  nextWeekWatchlist: string[];
  debug: Record<CarriedSectionName, CarriedSectionDebug>;
};

function passes(result: SectionContractResult): boolean {
  return result.machineryLeakPass && result.englishPass && result.ownershipPresencePass;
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

  const publisherGuesses = digest.nextWeekWatchlist.flatMap((text) => {
    const publisher = guessedPublisher(text);
    return publisher ? [{ text, publisher }] : [];
  });

  return {
    theSignal: signal.join(" "),
    supportingSignals: supporting,
    nextWeekWatchlist: watchlist,
    debug: {
      theSignal: debugFor(original.theSignal, sentences, signal),
      supportingSignals: debugFor(original.supportingSignals, digest.supportingSignals, supporting),
      watchlist: {
        ...debugFor(original.watchlist, digest.nextWeekWatchlist, watchlist),
        ...(publisherGuesses.length > 0 ? { publisherGuesses } : {})
      }
    }
  };
}

export type TheWeekDebug = Pick<CarriedSectionDebug, "status" | "originalText" | "removed" | "pickAnchor"> & { foreignWords: string[] };

// The Week goes to the reader from every provider and has one contract: it is in
// English. As with the Signal, it is cut before the first sentence that fails.
export function prepareTheWeek(digest: Digest): { text: string; debug: TheWeekDebug } {
  const originalText = digest.trend_summary;
  const names = printedNames(digest);
  const foreignWords = foreignWordsIn(originalText, names);
  if (foreignWords.length === 0) return { text: originalText, debug: { status: "carried", originalText, removed: [], foreignWords } };

  const sentences = splitSentences(cleanText(originalText));
  const first = sentences.findIndex((sentence) => foreignWordsIn(sentence, names).length > 0);
  const kept = sentences.slice(0, first);
  return {
    text: kept.join(" "),
    debug: { status: kept.length > 0 ? "repaired" : "omitted", originalText, removed: sentences.slice(first), foreignWords }
  };
}

const comparable = (value: string) => ` ${cleanText(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pieceWords = "article|post|blog post|piece|essay|report|paper|study|newsletter|issue|episode|talk|guide|changelog|announcement|release notes";
const citingVerbs = "warns|argues|says|reports|notes|shows|writes|explains|describes|claims|suggests|finds|documents|outlines|recommends|cautions";

// Source names such as Cursor, Sidebar and Figma are also products or ordinary
// words, so a name on its own is not a citation. Case matters for the same
// reason: "a sidebar article" is not the newsletter.
export function citesSource(text: string, source: string): boolean {
  const name = `(?<![\\p{L}\\p{N}])${escaped(source)}(?![\\p{L}\\p{N}])`;
  return [
    `${name}(?:['’]s)?\\s+(?:\\p{L}+\\s+)?(?:${pieceWords})\\b`,
    `${name}\\s+(?:${citingVerbs})\\b`,
    `\\b(?:[Aa]ccording to|[Vv]ia|(?:${pieceWords})\\s+(?:from|by|in|on|at))\\s+(?:the\\s+|The\\s+)?${name}`
  ].some((pattern) => new RegExp(pattern, "u").test(text));
}

// The article or source a signal cites although the reader cannot see it.
function hiddenCitation(signal: string, displayed: readonly Named[], hidden: readonly Named[]): string | undefined {
  const shownTitles = displayed.map(({ title }) => comparable(title));
  const text = comparable(signal);
  const quoted = [...signal.matchAll(new RegExp(`\\b(?:${pieceWords}|titled|called)\\s+["“]([^"”]+)["”]`, "gi"))].map((match) => match[1]);

  const title =
    hidden.find((item) => {
      const name = comparable(item.title);
      // A title of one or two words is too likely to be plain language.
      return name.trim().split(" ").length >= 3 && text.includes(name) && !shownTitles.some((shown) => shown.includes(name));
    })?.title ?? quoted.find((name) => !shownTitles.some((shown) => shown.includes(comparable(name))));
  if (title) return title;

  // Displayed names come out first, so "GitHub Blog" cannot match a hidden "GitHub".
  const shownNames = displayed.flatMap((item) => [cleanText(item.title), item.source]).sort((a, b) => b.length - a.length);
  const rest = shownNames.filter(Boolean).reduce((value, name) => value.split(name).join(" | "), cleanText(signal));
  const sources = new Set([...hidden, ...curatedSources.map(({ name }) => ({ source: name }))].map(({ source }) => source));
  return [...sources].find((source) => source && !displayed.some((item) => item.source === source) && citesSource(rest, source));
}

// The Signal is cut before the first sentence that cites a hidden article: as in
// prepareCarriedSections(), no sentence is published without the ones before it.
function dropUntraceableSignal(carried: CarriedSections, displayed: readonly Named[], hidden: readonly Named[]): CarriedSections {
  const sentences = splitSentences(carried.theSignal);
  const cited = sentences.map((text) => hiddenCitation(text, displayed, hidden));
  const first = cited.findIndex(Boolean);
  if (first < 0) return carried;

  const before = carried.debug.theSignal;
  return {
    ...carried,
    theSignal: sentences.slice(0, first).join(" "),
    debug: {
      ...carried.debug,
      theSignal: {
        ...before,
        status: first === 0 ? "omitted" : "repaired",
        removed: [...before.removed, ...sentences.slice(first)],
        untraceable: [{ text: sentences[first], cites: cited[first]! }]
      }
    }
  };
}

// Whether taking `dropped` out leaves the Signal nothing to stand on: its first
// sentence cites one of them, so dropUntraceableSignals() would remove it whole.
export function signalNeeds(theSignal: string, kept: readonly Named[], dropped: readonly Named[]): boolean {
  const [first] = splitSentences(cleanText(theSignal));
  return Boolean(first && hiddenCitation(first, kept, dropped) && !hiddenCitation(first, [...kept, ...dropped], []));
}

// The Signal and each supporting signal are claims about articles, so those
// articles have to be in the issue. What shows is known only once the issue is
// assembled, which is why this runs after prepareCarriedSections(). Removal
// only, as there.
export function dropUntraceableSignals(original: CarriedSections, displayed: readonly Named[], hidden: readonly Named[]): CarriedSections {
  const carried = dropUntraceableSignal(original, displayed, hidden);
  const untraceable = carried.supportingSignals.flatMap((text) => {
    const cites = hiddenCitation(text, displayed, hidden);
    return cites ? [{ text, cites }] : [];
  });
  if (untraceable.length === 0) return carried;

  const supportingSignals = carried.supportingSignals.filter((text) => !untraceable.some((item) => item.text === text));
  const before = carried.debug.supportingSignals;
  return {
    ...carried,
    supportingSignals,
    debug: {
      ...carried.debug,
      supportingSignals: {
        ...before,
        status: supportingSignals.length === 0 ? "omitted" : "repaired",
        removed: [...before.removed, ...untraceable.map(({ text }) => text)],
        untraceable
      }
    }
  };
}

export const minArticlesForSupportingSignals = 2;

// With one article on show, supporting signals can only repeat it. They are
// omitted, and what the model wrote stays in the debug output.
export function omitSignalsWithoutSupport(carried: CarriedSections, shown: number): CarriedSections {
  if (shown >= minArticlesForSupportingSignals || carried.supportingSignals.length === 0) return carried;
  const before = carried.debug.supportingSignals;
  return {
    ...carried,
    supportingSignals: [],
    debug: {
      ...carried.debug,
      supportingSignals: {
        ...before,
        status: "omitted",
        removed: [...before.removed, ...carried.supportingSignals],
        tooFewArticles: { shown, needed: minArticlesForSupportingSignals }
      }
    }
  };
}
