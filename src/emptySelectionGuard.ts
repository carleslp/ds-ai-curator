import type { CandidateResource } from "./collectCandidates.js";
import { selectEditorialCandidates, type EditorialSelectionDecision, type EditorialSelectionResult } from "./editorialSelection.js";
import { aiEvidenceForText, designSystemEvidenceForText, maturityLevelForText } from "./filterCandidates.js";
import type { JudgeVerdict } from "./relevanceJudge.js";

// Debug-only. Present when selection returned nothing although the judge had
// kept something, which means the gates and the judge disagree about the week.
export type EmptySelectionDebug = {
  verifiedKeeps: { title: string; url: string }[];
  // The keep that may go out as Editor's Pick, or null.
  pickUrl: string | null;
  // False in shadow mode: the pick is reported, not used.
  applied: boolean;
  refusals: { title: string; url: string; reason: string }[];
};

const total = (v: JudgeVerdict) => v.dsSubstance + v.aiOrPracticeSubstance + v.specificity + v.audienceFit;

// What the ranking step demands of every item (assertSelectedFromCandidates).
// Checked first, because an item that fails it cannot be published anyway. The
// source name is left out: "Design Systems Collective" is not evidence.
function contractRefusal({ title, snippet }: CandidateResource): string {
  const text = `${title} ${snippet}`;
  if (!aiEvidenceForText(text)) return "The title and teaser show no AI evidence, which every published item needs.";
  if (!designSystemEvidenceForText(text)) return "The title and teaser show no Design System evidence.";
  return maturityLevelForText(text) === "basic" ? "Reads as beginner content." : "";
}

// The strongest verified keep that passes every check except the teaser-keyword
// ones. Unlike normal article evidence, a verified quote from the teaser or feed
// is enough here. Returns the selection unchanged when nothing qualifies.
export function guardEmptySelection(
  selection: EditorialSelectionResult,
  pool: readonly CandidateResource[],
  verdicts: readonly JudgeVerdict[],
  apply: boolean
): { selection: EditorialSelectionResult; debug?: EmptySelectionDebug } {
  if (selection.selectedCandidates.length > 0) return { selection };

  const keeps = pool
    .flatMap((candidate) => {
      const own = verdicts.filter(({ url }) => url === candidate.url);
      const verified = own.length > 0 && own.every((v) => v.verdict === "keep" && v.dsQuoteVerified);
      return verified ? [{ candidate, score: total(own[0]) }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ candidate }) => candidate);
  if (keeps.length === 0) return { selection };

  const refusals: EmptySelectionDebug["refusals"] = [];
  let pick: { candidate: CandidateResource; decision: EditorialSelectionDecision } | undefined;
  for (const candidate of keeps) {
    const alone = selectEditorialCandidates([candidate], new Set([candidate.url]));
    const decision = alone.selectedDecisions[0];
    const reason = decision ? contractRefusal(candidate) : alone.rejectedDecisions[0].rejectionReason;
    if (!reason) {
      pick = { candidate, decision };
      break;
    }
    refusals.push({ title: candidate.title, url: candidate.url, reason });
  }

  const debug: EmptySelectionDebug = {
    verifiedKeeps: keeps.map(({ title, url }) => ({ title, url })),
    pickUrl: pick?.candidate.url ?? null,
    applied: apply && Boolean(pick),
    refusals
  };
  if (!pick || !apply) return { selection, debug };

  const { candidate, decision } = pick;
  const others = <T extends { url: string }>(list: T[]) => list.filter(({ url }) => url !== candidate.url);
  const rejectedDecisions = others(selection.rejectedDecisions);
  const qualifiedCandidates = [...others(selection.qualifiedCandidates), candidate];
  return {
    debug,
    selection: {
      selectedCandidates: [candidate],
      qualifiedCandidates,
      selectedDecisions: [decision],
      rejectedDecisions,
      decisions: [decision, ...rejectedDecisions],
      qualifyingCandidateCount: qualifiedCandidates.length,
      editorsPickCandidate: candidate
    }
  };
}
