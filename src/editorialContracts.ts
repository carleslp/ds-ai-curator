import type { Digest, Resource } from "./emailTemplate.js";
import { curatedSources } from "./sources.js";
import type { CandidateSignal } from "./editorialThesis.js";
import { foreignWordsIn } from "./englishText.js";

export type SectionName =
  | "theSignal"
  | "editorsPick"
  | "supportingSignals"
  | "suggestedExperiment"
  | "questionsForOurTeam"
  | "watchlist"
  | "supportingResources";

export type OwnershipCheck = {
  label: string;
  pass: boolean;
};

export type SectionContractResult = {
  machineryLeakPass: boolean;
  offendingTerms: string[];
  // Reader copy is in English (PR-157). Titles and sources are not checked.
  englishPass: boolean;
  foreignWords: string[];
  ownershipPresencePass: boolean;
  ownershipChecks: OwnershipCheck[];
  evaluatedText: string;
  notes: string[];
};

export type RedundancyMatrixEntry = {
  pair: string;
  score: number;
  warning: boolean;
  // score >= redundancyRegenerationThreshold. Distinct from `warning` (the
  // older, softer 0.42 threshold, left untouched) — PR-23 adds this as the
  // threshold that actually triggers a fallback swap, not just a log line.
  enforced: boolean;
  // The section to regenerate when `enforced` is true — the lower-priority
  // side of the pair, the one that should defer to the other rather than
  // restate it. Null means this pair is flagged (via `warning`/`enforced`)
  // but PR-23 deliberately does not wire it to any corrective action yet.
  regenerateSection: SectionName | null;
};

export type TensionHonestyResult = {
  hadContradictingEvidence: boolean;
  surfacedTension: boolean;
  conformant: boolean;
};

export type SectionContractsDebug = {
  sectionContracts: Record<SectionName, SectionContractResult>;
  redundancyMatrix: RedundancyMatrixEntry[];
  tensionHonesty: TensionHonestyResult;
  sectionContractViolations: string[];
  sectionContractWarnings: string[];
  // PR-23, measurement only: every pair at or above redundancyRegenerationThreshold,
  // same shape as sectionContractWarnings. Not wired to any corrective action yet —
  // this is purely for observing how often/how hard the 0.5 line gets crossed across
  // real runs before regeneration/fallback gets turned on.
  redundancyEnforcementLog: string[];
};

// Exported so the generation prompt states the same list this file enforces.
export const bannedTerms: readonly string[] = [
  "selected",
  "candidate",
  "evidence",
  "evidence item",
  "lead evidence",
  "supporting evidence",
  "resource",
  "ranked",
  "ranking",
  "rating",
  "rated",
  "score",
  "scored",
  "editorial read",
  "editorial score",
  "workflow-impact",
  "workflow score",
  "quality-adjusted",
  "quality-adjusted score",
  "cluster",
  "pipeline",
  "formation",
  "grounded in",
  "M0",
  "M1",
  "M2",
  "M2.5",
  "M2.6",
  "M2.7",
  "thesis path",
  "debug",
  "prompt",
  "LLM reasoning",
  "selection reason",
  "rejection reason",
  "source marker",
  "independence marker",
  "relevance_score",
  "worth_your_time",
  "actionability",
  // Recommended Reading selection-mechanism vocabulary. These leaked into the
  // reader-facing teaching justification because template copy bypassed this
  // validator. Adding them here lets the same check cover template-generated
  // copy (see machineryTermsIn), not just LLM output.
  "thesis-term match",
  "teaching cue",
  "qualified set",
  "editorial qualification",
  "teaching fit",
  "connected to the thesis",
  "connected to the evidence set",
  "primaryrole",
  "qualified by",
  "strongest teaching artifact",
  // collectCandidates.ts's evidenceSentence() shape: "${label}: ${terms}
  // evidence in title/snippet. ${sourceText}". whyItMatters() used to embed
  // resource.directDesignSystemEvidence directly into reader copy (PR-16),
  // e.g. "Direct Design System anchor: design system signal in title/snippet."
  // "evidence" alone is already banned above, but that only catches the
  // pre-publicationSafeText version — publicationSafeText launders the word
  // "evidence" to "signal" before this check ever runs, so the surrounding
  // machinery ("anchor:", "in title/snippet") needs its own entries.
  "anchor:",
  "in title/snippet",
  "evidence in title/snippet"
];

// Limits the ownership checks below enforce, exported for the same reason.
export const maxSignalSentences = 2;
export const futureLookingWords: readonly string[] = [
  "watch",
  "look",
  "track",
  "whether",
  "when",
  "if",
  "until",
  "ships",
  "adopts",
  "moves",
  "starts",
  "emerges",
  "confirms",
  "complicates",
  "breaks"
];
// Style rules for model-written copy. Kept apart from bannedTerms because a hit
// is not a leak and must never fail a section. Exported so the generation
// prompt states the same words.
export const unsupportedIntensifiers: readonly string[] = [
  "instantly",
  "always",
  "never",
  "inevitably",
  "completely",
  "entirely",
  "effortlessly",
  "seamlessly",
  "revolutionize",
  "revolutionizes",
  "revolutionized",
  "revolutionizing",
  "revolutionary"
];
export const spelledOutAi = "artificial intelligence";

// PR-137: an issue must never present one article as a trend. These phrases
// state a general shift, or say a source proves something. With fewer than
// trendMinimumArticles distinct articles shown, The Week and The Signal must
// say what the article reports or argues instead. Warning only, and exported
// so the generation prompt states the same phrases.
export const trendMinimumArticles = 3;
export const singleArticleTrendPhrases: readonly string[] = [
  "increasingly",
  "now operate",
  "teams are moving",
  "urgent shift",
  "is becoming the norm",
  "demonstrates that"
];
const futureLookingPattern = new RegExp(`\\b(${futureLookingWords.join("|")})\\b`, "i");

const stopWords = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "into",
  "where",
  "what",
  "when",
  "which",
  "will",
  "would",
  "should",
  "could",
  "our",
  "their",
  "about",
  "because",
  "before",
  "after",
  "than",
  "then",
  "today",
  "week"
]);

// Abbreviations whose trailing period is not a sentence boundary. Kept short
// and lower-cased; matching is case-insensitive.
const nonTerminalAbbreviations = [
  "e.g",
  "i.e",
  "vs",
  "etc",
  "approx",
  "no",
  "fig",
  "inc",
  "ltd",
  "corp",
  "dr",
  "mr",
  "mrs",
  "ms",
  "prof",
  "ph.d",
  "u.s",
  "u.k",
  "a.i"
];

// Counts sentences without treating decimal numbers or common abbreviations as
// terminators. The naive `split(/[.!?]+/)` counted "Cursor 2.5" and "e.g." as
// extra sentences, which made every Signal that named a versioned tool/model
// (i.e. nearly every real week) exceed the two-sentence ownership check and get
// silently replaced by the deterministic template. We mask those interior dots
// before splitting so the count reflects actual sentences.
function sentenceCount(value: string): number {
  // Drop the interior dots in decimals and abbreviations so they cannot
  // terminate a sentence, then count what remains.
  let masked = value.replace(/(\d)\.(?=\d)/g, "$1");
  for (const abbreviation of nonTerminalAbbreviations) {
    const pattern = new RegExp(`\\b${abbreviation.replace(/\./g, "\\.")}\\.`, "gi");
    masked = masked.replace(pattern, (match) => match.replace(/\./g, ""));
  }
  return masked.split(/[.!?]+/).map((part) => part.trim()).filter(Boolean).length;
}

// Splits prose into whole sentences, using the same abbreviation list as
// sentenceCount so "e.g. Figma" is not cut in two.
export function splitSentences(value: string): string[] {
  const sentences: string[] = [];
  let joinNext = false;
  for (const part of value.split(/(?<=[.!?]["”’)]?)\s+/).filter(Boolean)) {
    if (joinNext) sentences[sentences.length - 1] += ` ${part}`;
    else sentences.push(part);
    joinNext = nonTerminalAbbreviations.some((abbreviation) => new RegExp(`\\b${abbreviation.replace(/\./g, "\\.")}\\.$`, "i").test(part));
  }
  return sentences;
}

function uniqueTerms(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[^a-z0-9\s-]+/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 3 && !stopWords.has(word))
  );
}

// Above this, two sections read as near-duplicates rather than merely
// related — a live run measured "The Signal ↔ Suggested Experiment" at 0.86,
// both repeating the same clause almost verbatim (PR-23). 0.5 sits above the
// softer overlaps also seen on live runs (e.g. "Watchlist ↔ The Signal" at
// ~0.48, which stays a warning-only signal per PR-23 — not folded into this
// threshold) while comfortably catching the 0.86-class case this fix targets.
const redundancyRegenerationThreshold = 0.5;

function overlapScore(a: string, b: string): number {
  const left = uniqueTerms(a);
  const right = uniqueTerms(b);
  if (left.size === 0 || right.size === 0) return 0;

  let shared = 0;
  for (const term of left) {
    if (right.has(term)) shared += 1;
  }

  return Math.round((shared / Math.min(left.size, right.size)) * 100) / 100;
}

function offendingTermsFor(value: string): string[] {
  const text = value.toLowerCase();
  return bannedTerms.filter((term) => {
    const normalized = term.toLowerCase();
    if (/^[a-z0-9_]+$/.test(normalized)) {
      return new RegExp(`\\b${normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(value);
    }

    return text.includes(normalized);
  });
}

// Named surfaces from the affected_workflow_areas enum. Used only to detect
// enum-derived prose — reader copy that lists three or more of these as a
// comma-joined run reads like a machine dumped the enum, not like an editor
// wrote a sentence.
const workflowEnumNames = [
  "figma",
  "storybook",
  "react native",
  "react",
  "azure devops",
  "governance",
  "documentation",
  "accessibility",
  "metadata",
  "internal design system agent",
  "internal qa agent",
  "internal design system",
  "internal qa"
];

// Detects an enumeration of workflow-area names (three or more items separated
// by commas / "and"). Keyed off the known enum vocabulary so ordinary lists
// like "designers, engineers, and agents" never trip it.
export function enumDerivedProse(value: string): boolean {
  const parts = value
    .toLowerCase()
    .split(/,|\band\b/)
    .map((part) => part.trim())
    .filter(Boolean);
  let areaParts = 0;
  for (const part of parts) {
    if (workflowEnumNames.some((name) => part === name || part.endsWith(` ${name}`) || part.endsWith(name))) {
      areaParts += 1;
    }
  }
  return areaParts >= 3;
}

// Public checker so the render path can hold template-generated reader copy to
// the same machinery-vocabulary standard the section validator applies to LLM
// output. Also flags enum-derived prose. Returns the offending terms present in
// `value` (empty when clean). Deliberately not used by the section-contract
// validator, so LLM section prose is unaffected.
export function machineryTermsIn(value: string): string[] {
  const terms = offendingTermsFor(value);
  if (enumDerivedProse(value)) {
    terms.push("enum-derived workflow list");
  }
  return terms;
}

function resourceContractText(resource: Resource): string {
  return [
    resource.editorialTitle,
    resource.cleanSummary,
    resource.summary,
    resource.why_selected,
    resource.expected_impact_on_workflow,
    resource.why_it_matters_to_our_team,
    resource.ignore_risk
  ]
    .filter(Boolean)
    .join(" ");
}

function sectionResult(text: string, ownershipChecks: OwnershipCheck[], notes: string[], names: readonly string[]): SectionContractResult {
  const offendingTerms = offendingTermsFor(text);
  const foreignWords = foreignWordsIn(text, names);
  return {
    machineryLeakPass: offendingTerms.length === 0,
    offendingTerms,
    englishPass: foreignWords.length === 0,
    foreignWords,
    ownershipPresencePass: ownershipChecks.every((check) => check.pass),
    ownershipChecks,
    evaluatedText: text,
    notes
  };
}

function editorsPickText(resource: Resource | null): string {
  if (!resource) return "";
  return `${resource.cleanSummary ?? ""} ${resource.summary} ${resource.why_selected ?? ""} ${resource.expected_impact_on_workflow ?? ""}`;
}

function questionsText(questions: string[]): string {
  return questions.join(" ");
}

function watchlistText(watchlist: string[]): string {
  return watchlist.join(" ");
}

// Sources that publish articles, talks or links. What they will run next is not
// something a reader can check. "Official" sources are left out: their names are
// also the names of tools, which do ship things.
const publisherNames = curatedSources
  .filter(({ category }) => category === "Practical" || category === "Talk" || category === "Community")
  .map(({ name }) => name);
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// One-word names are also ordinary words: "whether the Sidebar ships a collapsed
// state" is about a component, "whether the Sidebar newsletter ..." is not.
const publisherPattern = publisherNames
  .map((name) => (name.includes(" ") ? escapeRegExp(name) : `(?<!\\b[Tt]he )${escapeRegExp(name)}|(?<=\\b[Tt]he )${escapeRegExp(name)}(?= (?:newsletter|blog|team|editors)\\b)`))
  .join("|");
const publisherGuessPattern = new RegExp(
  `\\b(?:[Ww]hether|[Ww]hen|[Ii]f|[Oo]nce|[Uu]ntil|[Ff]or)\\s+(?:[Tt]he\\s+)?(?:(?:${publisherPattern})\\s+(?:or|and)\\s+)?(${publisherPattern})` +
    "(?:\\s+(?:newsletter|blog|team|editors))?(?:\\s+(?:will|may|might|can|to|also|next|soon|again|ever|actually|finally|\\w+ly)){0,2}" +
    "\\s+(?:publish|post|feature|release|ship|share|run|write|cover|announce|add|issue|launch|update|follow)(?:s|es|ing)?\\b(.*)$",
  "su"
);
// A version, a dated or named event, or a standard: something that either
// happens or does not.
const concreteThing =
  /\bv?\d+\.\d+|\bv\d+\b|\b20\d\d\b|\b(?:W3C|WCAG|DTCG|WAI-ARIA|ARIA|RFC ?\d+|ISO ?\d+)\b|\b[A-Z]\w*(?: [A-Z]\w*)* (?:Conf|Conference|Summit|Awards)\b/;

// The publisher whose next article a watchlist item guesses at, if any.
export function guessedPublisher(item: string): string | undefined {
  const [, publisher, rest] = item.match(publisherGuessPattern) ?? [];
  return publisher && !concreteThing.test(rest) ? publisher : undefined;
}

// Tools and set-ups the briefing cannot know the reader has (PR-167). Narrow on
// purpose: "our" (or "my"), words from the first list only, then a word from the
// second. "Our design system", "our tokens" and "our documentation" are what
// every reader works on, so they stay. So does "our components to agents".
const setupWords =
  "internal|own|existing|current|new|custom|shared|enterprise|active|automated|design|system|systems|DS|frontend|front-end|code|coding|review|QA|AI|" +
  "accessibility|documentation|testing|product|production|component|React|Native|Figma|MCP|CI|team['’]s|teams['’]";
const readerTools =
  "agents?|copilots?|assistants?|bots?|storybooks?|figma (?:library|libraries|files?)|repositor(?:y|ies)|repos?|monorepos?|codebases?|" +
  "linters?|plugins?|tooling|toolchain|MCP servers?|AI tools?";
const readerToolingPatterns = [
  new RegExp(`\\b(?:our|my)\\s+(?:(?:${setupWords})\\s+){0,4}(?:${readerTools})\\b`, "gi"),
  // "across all active product repositories": a count of something unseen.
  /\b(?:across|in|throughout) (?:all|every|each) (?:(?:of )?our )?(?:(?:active|existing|current|internal|product|production|enterprise)\s+)+(?:repositor(?:y|ies)|repos?|codebases?)\b/gi
];

// What `value` presupposes about the reader's tools. A question may ask about
// them ("What would our agent need?"): it claims nothing.
export function readerToolingClaims(value: string): string[] {
  return splitSentences(value)
    .filter((sentence) => !/\?["”’)]?$/.test(sentence.trim()))
    .flatMap((sentence) => readerToolingPatterns.flatMap((pattern) => sentence.match(pattern) ?? []));
}
const noToolingClaim = (value: string): OwnershipCheck => ({
  label: "Claims no tools the reader may not have",
  pass: readerToolingClaims(value).length === 0
});

function isFutureLooking(value: string): boolean {
  return futureLookingPattern.test(value);
}

function supportingSignalsSurfaceTension(signals: string[]): boolean {
  return /\b(tension|counter|however|but|complicate|complicates|although|despite|unless|risk|breaks)\b/i.test(signals.join(" "));
}

// "accessibility and accessibility logic", "tokens tokens". Fixed idioms such as
// "more and more" are not mistakes.
const repeatedWordPattern = /(?<![\w-])([a-z][a-z-]{3,}),?\s+(?:(?:and|or|the|and the|or the)\s+)?\1(?![\w-])/gi;
const repeatedWordIdioms = new Set(["again", "more", "less", "over"]);

// Style slips worth seeing in debug output (PR-75). Warning only: a hit never
// fails a section and never changes its text. Exact titles are ignored because
// they must be copied as published.
export function styleWarningsFor(value: string, titles: readonly string[] = []): string[] {
  const text = titles.filter(Boolean).reduce((rest, title) => rest.split(title).join(" | "), value);
  const warnings: string[] = [];

  for (const match of text.matchAll(repeatedWordPattern)) {
    const word = match[1].toLowerCase();
    if (!stopWords.has(word) && !repeatedWordIdioms.has(word)) warnings.push(`repeats "${word}" ("${match[0]}")`);
  }
  for (const word of unsupportedIntensifiers) {
    if (new RegExp(`\\b${word}\\b`, "i").test(text)) warnings.push(`uses the intensifier "${word}"`);
  }
  if (new RegExp(`\\b${spelledOutAi.replace(" ", "\\s+")}\\b`, "i").test(text)) warnings.push(`spells out "${spelledOutAi}"`);

  return [...new Set(warnings)];
}

// How many different articles the issue shows: the Pick and the cards, by URL.
export function shownArticleCount(digest: Digest): number {
  return new Set([digest.editorsPick, ...digest.resources].flatMap((resource) => (resource ? [resource.url.trim().toLowerCase()] : []))).size;
}

export function singleArticleTrendWarnings(value: string, shown: number): string[] {
  if (shown >= trendMinimumArticles) return [];
  return singleArticleTrendPhrases
    .filter((phrase) => new RegExp(`(?<![\\w-])${phrase.replace(/ /g, "\\s+")}(?![\\w-])`, "i").test(value))
    .map((phrase) => `states a trend ("${phrase}") from ${shown} article${shown === 1 ? "" : "s"}`);
}

// Titles and sources, which the issue prints as published.
export function printedNames(digest: Digest): string[] {
  return [digest.editorsPick, ...digest.resources].flatMap((resource) =>
    resource ? [resource.title, resource.editorialTitle ?? "", resource.source] : []
  );
}

export function validateSectionContracts(digest: Digest, leadSignal: CandidateSignal | null): SectionContractsDebug {
  const hadContradictingEvidence = Boolean(leadSignal?.evidence.some((item) => item.stance === "contradicts"));
  const surfacedTension = supportingSignalsSurfaceTension(digest.supportingSignals);
  const tensionHonesty = {
    hadContradictingEvidence,
    surfacedTension,
    conformant: hadContradictingEvidence ? surfacedTension : !surfacedTension
  };
  const supportingResourceText = digest.resources.map(resourceContractText).join(" ");
  const names = printedNames(digest);

  const sectionContracts: Record<SectionName, SectionContractResult> = {
    theSignal: sectionResult(
      digest.theSignal,
      [
        { label: "At most two sentences (a thesis, not an article-by-article recap)", pass: sentenceCount(digest.theSignal) <= maxSignalSentences },
        { label: "No raw URL in the prose", pass: !/https?:\/\//i.test(digest.theSignal) }
      ],
      ["Answers what is newly true this week.", "Makes one claim, anchored in something named from this week's reading."],
      names
    ),
    editorsPick: sectionResult(
      editorsPickText(digest.editorsPick),
      [{ label: "Names a concrete artifact (title and source)", pass: Boolean(digest.editorsPick?.title && digest.editorsPick?.source) }],
      ["Explains the concrete artifact without describing selection mechanics."],
      names
    ),
    supportingSignals: sectionResult(
      digest.supportingSignals.join(" "),
      [{ label: "Between one and three observations", pass: digest.supportingSignals.length >= 1 && digest.supportingSignals.length <= 3 }],
      ["Shows what strengthens or complicates the claim."],
      names
    ),
    suggestedExperiment: sectionResult(
      digest.suggestedExperiment,
      [
        { label: "States a reason ('because')", pass: /\bbecause\b/i.test(digest.suggestedExperiment) },
        { label: "Gives one concrete starting action ('start with')", pass: /\bstart with\b/i.test(digest.suggestedExperiment) },
        noToolingClaim(digest.suggestedExperiment)
      ],
      ["Owns localized stakes and exactly one practical action."],
      names
    ),
    questionsForOurTeam: sectionResult(
      questionsText(digest.teamDiscussionQuestions),
      [
        { label: "Two or three questions", pass: digest.teamDiscussionQuestions.length >= 2 && digest.teamDiscussionQuestions.length <= 3 },
        { label: "Every item ends with a question mark", pass: digest.teamDiscussionQuestions.every((question) => question.trim().endsWith("?")) },
        noToolingClaim(questionsText(digest.teamDiscussionQuestions))
      ],
      ["Keeps unresolved team debate separate from action."],
      names
    ),
    watchlist: sectionResult(
      watchlistText(digest.nextWeekWatchlist),
      [
        { label: "Two or three items", pass: digest.nextWeekWatchlist.length >= 2 && digest.nextWeekWatchlist.length <= 3 },
        { label: "Every item is future-looking", pass: digest.nextWeekWatchlist.every(isFutureLooking) },
        { label: "No item guesses what a publisher will publish", pass: !digest.nextWeekWatchlist.some(guessedPublisher) }
      ],
      ["Names future triggers that could confirm, complicate, or break the thesis."],
      names
    ),
    supportingResources: sectionResult(
      supportingResourceText,
      [{ label: "Card copy present for machinery scan", pass: true }],
      ["Checks generated card copy for machinery vocabulary."],
      names
    )
  };

  const redundancyMatrix: RedundancyMatrixEntry[] = [
    // regenerateSection is the lower-priority side of the pair — the one that
    // should defer to (not restate) the other when they read as near-duplicates.
    { pair: "The Signal ↔ Editor's Pick", left: digest.theSignal, right: editorsPickText(digest.editorsPick), regenerateSection: "editorsPick" as const },
    { pair: "The Signal ↔ Suggested Experiment", left: digest.theSignal, right: digest.suggestedExperiment, regenerateSection: "suggestedExperiment" as const },
    {
      pair: "Editor's Pick ↔ Suggested Experiment",
      left: editorsPickText(digest.editorsPick),
      right: digest.suggestedExperiment,
      regenerateSection: "suggestedExperiment" as const
    },
    {
      pair: "Suggested Experiment ↔ Questions",
      left: digest.suggestedExperiment,
      right: questionsText(digest.teamDiscussionQuestions),
      regenerateSection: "questionsForOurTeam" as const
    },
    // Added PR-28: Editor's Pick and the team-questions' third item both
    // legitimately read from the same shared upstream field
    // (brief.consequences.immediate / narrative.implicationForDesignSystemTeams,
    // editorial.ts) — confirmed live: the identical sentence
    // ("Mature teams need system rules that can block weak AI-assisted
    // changes before review turns into cleanup.") appeared verbatim in both
    // expected_impact_on_workflow and teamDiscussionQuestions[2] on the same
    // response. That's the exact failure mode this matrix exists to catch;
    // this pair went unchecked only because Editor's Pick had never
    // surfaced in a reviewed email before. regenerateSection favors
    // Questions for the same reason "Suggested Experiment ↔ Questions"
    // already does — Questions exists to probe the thesis, not restate it.
    {
      pair: "Editor's Pick ↔ Questions",
      left: editorsPickText(digest.editorsPick),
      right: questionsText(digest.teamDiscussionQuestions),
      regenerateSection: "questionsForOurTeam" as const
    },
    // Flagged via `warning` (0.42+) same as every other pair, but PR-23
    // deliberately leaves regenerateSection null here: its typical overlap
    // (~0.48 on the run that motivated this fix) is meaningfully softer than
    // the 0.86 case PR-23 targets, and folding it in — or lowering the
    // threshold to catch it — is a separate calibration question for after
    // the 0.5-threshold fix has been observed across a few runs.
    { pair: "Watchlist ↔ The Signal", left: watchlistText(digest.nextWeekWatchlist), right: digest.theSignal, regenerateSection: null },
    // Added PR-28 (audit finding): Suggested Experiment and the watchlist's
    // narrative-branch item both embed narrative.newReality directly
    // (buildEditorialBrief's `experiment` field and buildNextWeekWatchlist's
    // narrative branch, editorial.ts/editorialBrief.ts) — the exact same root
    // cause already covered for "The Signal ↔ Suggested Experiment" (0.86)
    // and "Watchlist ↔ The Signal" (0.48, warning-only): all three sections
    // draw on the same fixed newReality sentence. Measured 0.64 on two live
    // runs — already above the enforcement threshold — so this gets the same
    // enforced treatment as the other newReality-sharing pair rather than
    // being left as a warning, unlike Watchlist ↔ The Signal's softer 0.48.
    {
      pair: "Suggested Experiment ↔ Watchlist",
      left: digest.suggestedExperiment,
      right: watchlistText(digest.nextWeekWatchlist),
      regenerateSection: "watchlist" as const
    },
    // Added PR-28 (audit finding): The Signal and the team-questions' first
    // item both contrast narrative.oldAssumption/newReality directly
    // (buildSignal's brief/narrative branches and buildTeamQuestions' first
    // item, editorial.ts). Measured 0.48 on two live runs — the same level as
    // "Watchlist ↔ The Signal", which PR-23 already decided to leave
    // warning-only pending observation across more runs. Following that same
    // precedent here rather than making an independent call on an
    // equally-soft overlap: regenerateSection is null, flagged via `warning`
    // but not `enforced`.
    {
      pair: "The Signal ↔ Questions",
      left: digest.theSignal,
      right: questionsText(digest.teamDiscussionQuestions),
      regenerateSection: null
    }
  ].map(({ pair, left, right, regenerateSection }) => {
    const score = overlapScore(left, right);
    return {
      pair,
      score,
      warning: score >= 0.42,
      enforced: score >= redundancyRegenerationThreshold,
      regenerateSection
    };
  });

  const sectionContractViolations = Object.entries(sectionContracts).flatMap(([sectionName, result]) => {
    const messages: string[] = [];
    if (!result.machineryLeakPass) {
      messages.push(`${sectionName} contains machinery vocabulary: ${result.offendingTerms.join(", ")}.`);
    }
    if (!result.englishPass) {
      messages.push(`${sectionName} contains words that are not English: ${result.foreignWords.join(", ")}.`);
    }
    if (!result.ownershipPresencePass) {
      const failed = result.ownershipChecks.filter((check) => !check.pass).map((check) => check.label);
      messages.push(`${sectionName} does not satisfy ownership presence checks: ${failed.join("; ")}.`);
    }
    return messages;
  });

  // The Week is trend_summary. It has no other contract.
  const weekForeignWords = foreignWordsIn(digest.trend_summary ?? "", names);
  if (weekForeignWords.length > 0) {
    sectionContractViolations.push(`theWeek contains words that are not English: ${weekForeignWords.join(", ")}.`);
  }

  const sectionContractWarnings = redundancyMatrix
    .filter((entry) => entry.warning)
    .map((entry) => `${entry.pair} overlap is ${entry.score}.`);

  // PR-39: a recorded warning, not a violation. surfacedTension is a keyword
  // match ("but", "risk", "unless", ...), too weak a signal to act on, and any
  // violation left after per-section repair makes applyEditorialWritingLayer()
  // replace ALL seven sections with templates. The mismatch stays visible here
  // and in `tensionHonesty`.
  if (!tensionHonesty.conformant) {
    sectionContractWarnings.push(
      tensionHonesty.hadContradictingEvidence
        ? "Supporting Signals should surface a real counter-current because contradicting material exists."
        : "Supporting Signals appears to invent tension even though no contradicting material exists."
    );
  }

  const titles = [digest.editorsPick, ...digest.resources].flatMap((resource) => (resource ? [resource.title, resource.editorialTitle ?? ""] : []));
  for (const [sectionName, { evaluatedText }] of Object.entries(sectionContracts)) {
    sectionContractWarnings.push(...styleWarningsFor(evaluatedText, titles).map((warning) => `${sectionName} ${warning}.`));
  }

  // PR-137: a warning, never a violation and never a drop. The Week is trend_summary.
  const shown = shownArticleCount(digest);
  for (const [label, text] of [["theWeek", digest.trend_summary], ["theSignal", digest.theSignal]] as const) {
    sectionContractWarnings.push(...singleArticleTrendWarnings(text ?? "", shown).map((warning) => `${label} ${warning}.`));
  }

  // PR-23, measurement only — see the comment on redundancyEnforcementLog.
  const redundancyEnforcementLog = redundancyMatrix
    .filter((entry) => entry.enforced)
    .map((entry) => `${entry.pair} overlap is ${entry.score}.`);

  return {
    sectionContracts,
    redundancyMatrix,
    tensionHonesty,
    sectionContractViolations,
    sectionContractWarnings,
    redundancyEnforcementLog
  };
}
