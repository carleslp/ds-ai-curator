import { foreignName, namesArticle, namesPick } from "./cardIdentity.js";
import type { CarriedSections, TheWeekDebug } from "./carriedSections.js";
import type { CandidateResource } from "./collectCandidates.js";
import { splitSentences } from "./editorialContracts.js";
import { cleanText } from "./textUtils.js";

// The Week and The Signal open the issue, so they have to be about the article
// the issue recommends (PR-166). The live issue of 2026-12-29 opened with one
// article and picked another.

// An article as the model was given it, and what its card says.
export type IssueArticle = CandidateResource & { claim?: string };

export type PickAnchorDebug = {
  // Title of the Editor's Pick.
  pick: string;
  // Titles of the other articles the model's text names.
  otherArticles: string[];
  // False when the text names other articles and nothing in it comes from the Pick.
  anchored: boolean;
};

const minSharedWords = 3;
const longWords = (value: string) => new Set(cleanText(value).toLowerCase().match(/\p{L}{5,}/gu) ?? []);
const textOf = ({ title, source, snippet, cleanSummary, claim }: IssueArticle) => [title, source, snippet, cleanSummary, claim ?? ""].join(" ");

// Words of the Pick that no other article uses. "Design", "system" and "agent"
// are in every article, so sharing those says nothing.
function repeatsClaim(text: string, pick: IssueArticle, others: readonly IssueArticle[]): boolean {
  const elsewhere = longWords(others.map((other) => `${textOf(other)} ${other.rawText}`).join(" "));
  const own = [...longWords(textOf(pick))].filter((word) => !elsewhere.has(word));
  const used = longWords(text);
  return own.filter((word) => used.has(word)).length >= minSharedWords;
}

export function checkPickAnchor(text: string, pick: IssueArticle, others: readonly IssueArticle[]): PickAnchorDebug {
  const otherArticles = others.filter((other) => namesArticle(text, other, pick) || foreignName(text, pick, [other])).map(({ title }) => title);
  return {
    pick: pick.title,
    otherArticles,
    anchored: otherArticles.length === 0 || namesPick(text, pick) || repeatsClaim(text, pick, others)
  };
}

// Text that is only about other articles is cut before the first sentence that
// names one. Removal only, as in prepareCarriedSections().
function keepToPick(text: string, pick: IssueArticle, others: readonly IssueArticle[]): { text: string; removed: string[]; debug: PickAnchorDebug } {
  const debug = checkPickAnchor(text, pick, others);
  if (debug.anchored) return { text, removed: [], debug };
  const sentences = splitSentences(cleanText(text));
  const first = Math.max(0, sentences.findIndex((sentence) => checkPickAnchor(sentence, pick, others).otherArticles.length > 0));
  return { text: sentences.slice(0, first).join(" "), removed: sentences.slice(first), debug };
}

export function keepSignalToPick(carried: CarriedSections, pick: IssueArticle, others: readonly IssueArticle[]): CarriedSections {
  if (!carried.theSignal) return carried;
  const { text, removed, debug } = keepToPick(carried.theSignal, pick, others);
  const before = carried.debug.theSignal;
  return {
    ...carried,
    theSignal: text,
    debug: {
      ...carried.debug,
      theSignal: {
        ...before,
        ...(removed.length > 0 ? { status: text ? ("repaired" as const) : ("omitted" as const), removed: [...before.removed, ...removed] } : {}),
        pickAnchor: debug
      }
    }
  };
}

export function keepWeekToPick(
  week: { text: string; debug: TheWeekDebug },
  pick: IssueArticle,
  others: readonly IssueArticle[]
): { text: string; debug: TheWeekDebug } {
  if (!week.text) return week;
  const { text, removed, debug } = keepToPick(week.text, pick, others);
  return {
    text,
    debug: {
      ...week.debug,
      ...(removed.length > 0 ? { status: text ? ("repaired" as const) : ("omitted" as const), removed: [...removed, ...week.debug.removed] } : {}),
      pickAnchor: debug
    }
  };
}
