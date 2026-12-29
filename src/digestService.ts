import {
  collectCandidatesWithDiagnostics,
  isRecentEnough,
  type CandidateResource,
  type DroppedCandidate,
  type PipelineCounts,
  type SourceResult
} from "./collectCandidates.js";
import {
  scoreEditorialCandidate,
  scoreEditorialCandidates,
  type EditorialScore,
  type EditorialScoredCandidate
} from "./editorialEngine.js";
import { withEditorialSections } from "./editorial.js";
import {
  buildEditorialContexts,
  createEditorialContextDebug,
  type EditorialContextDebug
} from "./editorialContexts.js";
import {
  buildEditorialBrief,
  emptyEditorialBrief,
  type EditorialBrief
} from "./editorialBrief.js";
import { dropUntraceableSignals, omitSignalsWithoutSupport, prepareCarriedSections, prepareTheWeek, type CarriedSections } from "./carriedSections.js";
import { dropSignalRepeatingWeek } from "./weekSignalOverlap.js";
import { keepSignalToPick, keepWeekToPick, type IssueArticle, type PickAnchorDebug } from "./pickAnchor.js";
import { validateSectionContracts, type SectionContractsDebug } from "./editorialContracts.js";
import {
  applyEditorialWritingLayer,
  emptyEditorialWritingLayerDebug,
  type EditorialWritingLayerDebug
} from "./editorialWritingLayer.js";
import {
  selectEditorialCandidates,
  type EditorialSelectionDecision,
  type EditorialSelectionResult,
  type TopicGroup
} from "./editorialSelection.js";
import {
  qualifyEditorialCandidates,
  type EditorialQualification
} from "./editorialQualification.js";
import {
  assignEditorialRoles,
  type EditorialRoleDebug
} from "./editorialRoles.js";
import { selectEditorialThesis } from "./editorialThesis.js";
import { guardEmptySelection } from "./emptySelectionGuard.js";
import type { Digest, Resource } from "./emailTemplate.js";
import {
  aiEvidenceForText,
  designSystemEvidenceForText,
  maturityLevelForText
} from "./filterCandidates.js";
import {
  rankAndSummarizeWithGemini,
  rankAndSummarizeWithOpenAI,
  type ProviderName,
  rankAndSummarizeWithGroq,
  type ResourceDrop,
  type ResourceFieldRepair,
  type SchemaValidationFailureDetail
} from "./rankAndSummarize.js";
import {
  emptyNarrativeExtraction,
  extractNarrativeFrame,
  type NarrativeExtraction
} from "./narrativeExtraction.js";
import {
  defaultArticleBodyFetcher,
  emptyLearningRecommendation,
  selectLearningRecommendation,
  type LearningRecommendation,
  type LearningRecommendationDebug
} from "./learningRecommendation.js";
import { groqApiKey } from "./groqConfig.js";
import { applyJudgeVerdicts, articleEvidenceUrls, judgeCandidates, judgeModeFromEnv, teachingEvidenceUrls, toJudgeItem, verifiedExcerpts, type JudgeDebug } from "./relevanceJudge.js";
import { emptyBodyFetchTelemetry, loadShortlistBodies, type BodyFetchTelemetry } from "./shortlistBodies.js";
import { formatDisplayDate, truncateText } from "./textUtils.js";
import {
  createLedgerPreview,
  readThesisLedger,
  appendThesisLedgerEntry,
  resolveThesisContinuity,
  type ThesisLedgerPreview,
  type ThesisLedgerEntry
} from "./thesisLedger.js";
import type {
  CandidateSignal,
  EvidenceReasoningDebug,
  EditorialDeliberationDecision,
  EvidenceGroup,
  EvidencePromotionRejection,
  EvidenceSetSummary,
  HiddenEvidenceReason,
  RejectedSignal,
  SignalEvidence,
  EditorialThesisResult
} from "./editorialThesis.js";
import {
  classifyCandidatesTopics,
  classifyCandidateTopics,
  type AiTopic,
  type DesignSystemTopic,
  type TopicClassification,
  type WorkflowTopic
} from "./topicClassifier.js";

type DigestMode =
  | "liveOpenAI"
  | "liveGemini"
  | "liveGroq"
  | "candidateFallback"
  | "candidateFallbackEmptySelection"
  | "cachedDigest"
  | "emergencyFallback";

type SynthesisMode = "live" | "providerFallback" | "candidateFallback";

type ProviderAttempt = {
  provider: ProviderName;
  status: "success" | "failed";
  error?: string;
  // Additive (PR-143): what the attempt waited for or had trimmed, when anything.
  note?: string;
};

type ProviderFailure = {
  provider: ProviderName;
  error: string;
  // Populated only for a RankedDigestSchema validation failure (PR-24): which
  // field, the actual raw text that violated it, its length, and which
  // resource/source it came from — the evidence a bare Zod error message
  // doesn't carry. Absent for non-schema failures (network errors, missing
  // API keys, etc.).
  schemaValidationDetail?: SchemaValidationFailureDetail[];
};

type CandidatePreview = {
  title: string;
  url: string;
  source: string;
  published_date: string;
  sourceScore: number;
  readerValue: number;
  learningValue: number;
  sourceCategory: CandidateResource["sourceCategory"];
  rankingExplanation: string;
  directDesignSystemEvidence: string;
  editorialScore: EditorialScore;
  selectionReason: string;
  rejectionReason: string;
  topicGroup: TopicGroup;
  selectedBecause: string;
  skippedBecause: string;
  editorialMissionMatch: boolean;
  missionReason: string;
  editorialValueMatch: boolean;
  editorialValueReason: string;
  actionabilityScore: number;
  mondayMorningChange: string;
  editorialTitle: string;
  aiTopics: AiTopic[];
  designSystemTopics: DesignSystemTopic[];
  workflowTopics: WorkflowTopic[];
};

type SelectedPreview = {
  title: string;
  url: string;
  source: string;
  aiEvidence: string;
  designSystemEvidence: string;
  maturityLevel: "advanced" | "intermediate" | "basic";
  editorialScore?: EditorialScore;
  selectionReason?: string;
  rejectionReason?: string;
  topicGroup?: TopicGroup;
  selectedBecause?: string;
  skippedBecause?: string;
  editorialMissionMatch?: boolean;
  missionReason?: string;
  editorialValueMatch?: boolean;
  editorialValueReason?: string;
  actionabilityScore?: number;
  readerValue?: number;
  learningValue?: number;
  sourceCategory?: CandidateResource["sourceCategory"];
  rankingExplanation?: string;
  mondayMorningChange?: string;
  editorialTitle?: string;
  aiTopics: AiTopic[];
  designSystemTopics: DesignSystemTopic[];
  workflowTopics: WorkflowTopic[];
  relevance_score: number;
  worth_your_time_score: number;
  directDesignSystemEvidence: string;
};

export type DailyDigestResult = {
  digest: Digest;
  mode: DigestMode;
  hasOpenAIKey: boolean;
  hasGeminiKey: boolean;
  usableProviderCount: number;
  providerWarning: string;
  providerAttempts: ProviderAttempt[];
  providerUsed: ProviderName | null;
  providerFailures: ProviderFailure[];
  synthesisMode: SynthesisMode;
  degraded: boolean;
  degradedReason: string;
  // PR-163: optional sections (supportingSignals, watchlist) omitted on purpose.
  // `degraded` still counts them; the 503 gate does not. degradedOnlyOptionalSections
  // is true when they are the only reason `degraded` is true.
  optionalSectionsOmitted: string[];
  degradedOnlyOptionalSections: boolean;
  fallbackSectionsApplied: string[];
  // PR-25: resources repaired/dropped individually so one field's schema
  // violation on one resource doesn't take the other resources down with it.
  // Empty on every run that didn't need this — non-empty is itself the
  // visible signal that a run shipped with partial, not fully-live, content.
  resourceRepairs: ResourceFieldRepair[];
  resourceDrops: ResourceDrop[];
  // Article bodies fetched for the shortlist. Debug-only.
  bodyFetch: BodyFetchTelemetry;
  // Relevance judge verdicts and health. Debug-only.
  judge: JudgeDebug;
  // Items sent to the model that it left out of its answer. They stay out of the
  // issue. Items dropped for a schema violation are in resourceDrops instead.
  omittedByModel: { title: string; url: string }[];
  thesisEngineEnabled: boolean;
  thesisLedgerEnabled: boolean;
  // Additive (PR-149): true only when this generation appended to the ledger.
  ledgerPersisted: boolean;
  thesisLedgerEntryCount: number;
  thesisLedgerPreview: ThesisLedgerPreview;
  leadSignal: CandidateSignal | null;
  candidateSignals: CandidateSignal[];
  rejectedSignals: RejectedSignal[];
  signalFormationReasons: string[];
  evidenceSetSummary: EvidenceSetSummary;
  evidenceFormationReasons: string[];
  degenerateEvidenceSet: boolean;
  evidencePromotionInputCount: number;
  promotedEvidenceCount: number;
  evidenceGroups: EvidenceGroup[];
  editorialDeliberation: EditorialDeliberationDecision;
  leadSignalSelectionReason: string;
  runnerUpEvidenceGroups: EvidenceGroup[];
  evidencePromotionRejections: EvidencePromotionRejection[];
  representativeLeadEvidence: SignalEvidence | null;
  representativeSupportingEvidence: SignalEvidence[];
  representativeSelectionReasons: string[];
  hiddenEvidenceCount: number;
  hiddenEvidenceReasons: HiddenEvidenceReason[];
  renderedResourceCount: number;
  renderedResourceTitles: string[];
  evidenceReasoning: EvidenceReasoningDebug;
  narrativeExtraction: NarrativeExtraction;
  editorialBrief: EditorialBrief;
  learningRecommendation: LearningRecommendationDebug;
  editorialContexts: EditorialContextDebug["editorialContexts"];
  contextBoundaryViolations: string[];
  sectionContracts: SectionContractsDebug["sectionContracts"];
  redundancyMatrix: SectionContractsDebug["redundancyMatrix"];
  tensionHonesty: SectionContractsDebug["tensionHonesty"];
  sectionContractViolations: string[];
  sectionContractWarnings: string[];
  redundancyEnforcementLog: string[];
  editorialWritingLayer: EditorialWritingLayerDebug["editorialWritingLayer"];
  resourceCardIntegrity: EditorialWritingLayerDebug["resourceCardIntegrity"];
  supportingResourceRanking: EditorialThesisResult["supportingResourceRanking"];
  candidateCount: number;
  filteredCandidateCount: number;
  selectedResourceCount: number;
  fallbackReason?: string;
  sourceResults: SourceResult[];
  droppedArtifacts: DroppedCandidate[];
  pipelineCounts: PipelineCounts;
  rejectedCandidates: EditorialSelectionDecision[];
  candidatesPreview: CandidatePreview[];
  selectedPreview: SelectedPreview[];
  editorialScores: EditorialScoredCandidate[];
  topicClassifications: TopicClassification[];
  editorialQualification: EditorialQualification[];
  editorialRoles: EditorialRoleDebug;
  editorialSelection: EditorialSelectionDecision[];
};

let cachedDigest: Digest | undefined;
const recentSelectedUrls = new Map<string, number>();
const historyWindowMs = 30 * 24 * 60 * 60 * 1000;

function thesisEngineEnabledFromEnv(): boolean {
  return process.env.THESIS_ENGINE === "true";
}

// Stage 2 of Recommended Reading fetches article bodies over the network. This
// is on by default; set RECOMMENDED_READING_FETCH_BODIES=false to gate the live
// network (e.g. offline runs) — the slot is then omitted rather than guessed
// from snippets, which Stage 2 deliberately refuses to do.
function recommendedReadingBodyFetchDisabled(): boolean {
  return process.env.RECOMMENDED_READING_FETCH_BODIES === "false";
}

function emptySupportingResourceRanking(): EditorialThesisResult["supportingResourceRanking"] {
  return {
    candidatesConsidered: 0,
    selected: [],
    rejected: []
  };
}

function emptyEditorialDeliberation(): EditorialDeliberationDecision {
  return {
    detectedStories: [],
    mergedClusters: [],
    dominantStory: null,
    secondaryStories: [],
    reasoning: ["Editorial Deliberation did not run because no Theme Discovery clusters were available."]
  };
}

function emptyEvidenceReasoning(): EvidenceReasoningDebug {
  return {
    entries: [],
    keptCount: 0,
    discardedCount: 0,
    reasoning: ["Evidence Reasoning did not run because no Lead Signal evidence was available."]
  };
}

function emptyLedgerPreview(): ThesisLedgerPreview {
  return {
    totalEntries: 0,
    latestPublishedAt: null,
    latestClaimAsPublished: null,
    latestThemeAnchor: null,
    latestOutcome: null
  };
}

function emptyEvidenceSetSummary(): EvidenceSetSummary {
  return {
    evidenceCount: 0,
    supportingEvidenceCount: 0,
    contradictingEvidenceCount: 0,
    leadEvidenceTitle: "",
    independenceMarkers: []
  };
}

function emptyEditorialRoles(): EditorialRoleDebug {
  return {
    roleAssignments: [],
    summary: {
      evaluatedCount: 0,
      qualifiedCount: 0,
      rejectedCount: 0,
      roleCounts: {
        Evidence: 0,
        Teaching: 0,
        Practice: 0,
        Counterpoint: 0,
        Watchlist: 0,
        Ignore: 0,
        Reference: 0
      },
      readerFacingCount: 0,
      notes: ["Editorial Roles did not run because no candidates were available."]
    }
  };
}

function todayIsoDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

// The date reads as it does in the header (PR-138). A date formatDisplayDate()
// cannot read is printed as it is, as in the header.
export function buildSubject(date: string): string {
  return `DS × AI Curator — ${formatDisplayDate(date) || date}`;
}

export function createEmergencyFallbackDigest(): Digest {
  return withEditorialSections({
    date: todayIsoDate(),
    trend_summary: "No source returned a strong enough signal for design-system teams this week, so this issue is intentionally short.",
    resources: []
  });
}

export function createEmptySelectionDigest(): Digest {
  return withEditorialSections({
    date: todayIsoDate(),
    trend_summary: "No strong resources today. Curated sources were checked, but none passed the mature Design System AI editorial gate.",
    resources: []
  });
}

function normalizeUrl(url: string): string {
  return url.replace(/[#?].*$/, "").replace(/\/$/, "");
}

function normalizeTitleForDedupe(value: string): string {
  return value.toLowerCase().replace(/\bv?\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?\b/g, "version").replace(/[^a-z0-9]+/g, " ").trim();
}

function sourceFamilyForResource(resource: { url: string; source: string }): string {
  try {
    return new URL(resource.url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return resource.source.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  }
}

function repoKeyForResource(resource: { url: string; source: string }): string {
  try {
    const url = new URL(resource.url);
    const parts = url.pathname.split("/").filter(Boolean);
    if (url.hostname.includes("github.com") && parts.length >= 2) {
      return `${url.hostname}/${parts[0]}/${parts[1]}`.toLowerCase();
    }
  } catch {
    // Fall through to source family when the URL is malformed.
  }

  return sourceFamilyForResource(resource);
}

function isSameArticle(left: Pick<Resource, "url" | "title">, right: Pick<Resource, "url" | "title">): boolean {
  return (
    normalizeUrl(left.url) === normalizeUrl(right.url) ||
    normalizeTitleForDedupe(left.title) === normalizeTitleForDedupe(right.title)
  );
}

function isDuplicateOfEditorsPick(resource: Resource, editorsPick: Resource | null): boolean {
  if (!editorsPick) return false;

  return (
    isSameArticle(resource, editorsPick) ||
    sourceFamilyForResource(resource) === sourceFamilyForResource(editorsPick) ||
    repoKeyForResource(resource) === repoKeyForResource(editorsPick)
  );
}

// Recommended Reading (Teaching role) and Editor's Pick (any non-Evidence
// role) are two independently-gated selections with no shared exclusion —
// a single Teaching-classified artifact can legitimately win both slots.
// That's not a misclassification, so qualifiesAsEditorsPick() and the
// Teaching gate stay untouched; this is the cross-pipeline check neither
// selection knows to make on its own (PR-29).
function isLearningRecommendationDuplicateOfEditorsPick(
  recommendation: LearningRecommendation,
  editorsPick: Resource | null
): boolean {
  if (!editorsPick) return false;

  return (
    normalizeUrl(recommendation.url) === normalizeUrl(editorsPick.url) ||
    normalizeTitleForDedupe(recommendation.title) === normalizeTitleForDedupe(editorsPick.title) ||
    sourceFamilyForResource(recommendation) === sourceFamilyForResource(editorsPick) ||
    repoKeyForResource(recommendation) === repoKeyForResource(editorsPick)
  );
}

// Editor's Pick is finalized well after selectLearningRecommendation() has
// already run and picked its candidate (see the pipeline call order below),
// so the only reliable place to catch a collision is here, once both are
// known. Reassigning the shared learningRecommendation debug object (rather
// than filtering only inside applyLearningRecommendation) keeps the debug
// output and the rendered email in agreement — both derive from the same
// post-dedupe value.
//
// On collision, prefer promoting runnerUpRecommendation (the second-ranked
// Stage 2 candidate, already written up in learningRecommendation.ts at
// negligible cost — no re-fetch needed) over omitting the section outright.
// Omission remains the fallback when every other candidate collides as well
// (PR-30). An article already shown as a card collides too: recommending it
// again would only repeat it (PR-154).
function dedupeLearningRecommendation(
  learningRecommendation: LearningRecommendationDebug,
  editorsPick: Resource | null,
  cards: readonly Resource[]
): LearningRecommendationDebug {
  const recommendation = learningRecommendation.recommendedReading;
  const collisionOf = (item: LearningRecommendation) =>
    isLearningRecommendationDuplicateOfEditorsPick(item, editorsPick)
      ? "this issue's Editor's Pick"
      : cards.some((card) => isSameArticle(card, item))
        ? "one of this issue's cards"
        : "";
  const collision = recommendation && collisionOf(recommendation);
  if (!recommendation || !collision) return learningRecommendation;

  const { runnerUpRecommendation, laterRecommendations } = learningRecommendation;
  const next = [runnerUpRecommendation, ...laterRecommendations].find((item) => item && !collisionOf(item));
  if (next) {
    const promotedReason = `Promoted next-best Teaching candidate ("${next.title}") after the top pick ("${recommendation.title}") collided with ${collision}.`;
    return {
      ...learningRecommendation,
      recommendation: next,
      recommendedReading: next,
      recommendedReadingSelectionReason: promotedReason
    };
  }

  const nullReason = `Omitted: "${recommendation.title}" duplicates ${collision} — a single artifact does not fill both slots.`;
  return {
    ...learningRecommendation,
    recommendation: null,
    recommendedReading: null,
    recommendedReadingSelectionReason: nullReason,
    nullConsidered: true,
    nullReason
  };
}

function pruneRecentHistory(): void {
  const cutoff = Date.now() - historyWindowMs;
  for (const [url, timestamp] of recentSelectedUrls.entries()) {
    if (timestamp < cutoff) {
      recentSelectedUrls.delete(url);
    }
  }
}

function filterRecentCandidates(candidates: CandidateResource[]): CandidateResource[] {
  pruneRecentHistory();
  const freshCandidates = candidates.filter((candidate) => !recentSelectedUrls.has(normalizeUrl(candidate.url)));
  return freshCandidates.length >= 3 ? freshCandidates : candidates;
}

function rememberDigest(digest: Digest): void {
  pruneRecentHistory();
  const now = Date.now();
  if (digest.editorsPick) {
    recentSelectedUrls.set(normalizeUrl(digest.editorsPick.url), now);
  }
  for (const resource of digest.resources) {
    recentSelectedUrls.set(normalizeUrl(resource.url), now);
  }
}

// The judge can reject an item that an earlier run shipped and cached.
function citesAnyUrl(digest: Digest, urls: Set<string>): boolean {
  return [...digest.resources, digest.editorsPick].some((resource) => resource && urls.has(normalizeUrl(resource.url)));
}

function hasRenderableDigestContent(digest: Digest): boolean {
  return digest.resources.length > 0 || Boolean(digest.editorsPick);
}

function editorialContextDebugFor(
  digest: Digest,
  leadSignal: CandidateSignal | null,
  representativeLeadEvidence: SignalEvidence | null,
  representativeSupportingEvidence: SignalEvidence[]
): EditorialContextDebug {
  return createEditorialContextDebug(
    buildEditorialContexts({
      leadSignal,
      representativeLeadEvidence,
      representativeSupportingEvidence,
      editorsPick: digest.editorsPick,
      resources: digest.resources
    })
  );
}

function sectionContractDebugFor(digest: Digest, leadSignal: CandidateSignal | null): SectionContractsDebug {
  return validateSectionContracts(digest, leadSignal);
}

function candidateToResource(candidate: CandidateResource): Resource {
  const cleanSummary = truncateText(candidate.cleanSummary || candidate.snippet, 280);

  return {
    title: candidate.title,
    original_title: candidate.title,
    url: candidate.url,
    source: candidate.source,
    type: "Article",
    published_date: candidate.published_date,
    summary: cleanSummary || `${candidate.title} from ${candidate.source}.`,
    cleanSummary,
    design_system_angle:
      "Connects Design System, UI engineering, tooling, or research signals to the Figma-to-Storybook workflow.",
    why_it_matters_to_our_team: truncateText(
      "Worth reviewing because it connects to components, tokens, documentation, QA, governance, or AI-assisted delivery for an enterprise Design System team.",
      220
    ),
    directDesignSystemEvidence: candidate.directDesignSystemEvidence,
    is_real_source: true,
    relevance_score: candidate.relevanceScore,
    worth_your_time_score: candidate.worthYourTimeScore,
    isDeterministicFallback: true
  };
}

function applySelectionMetadataToResource(resource: Resource, decision?: EditorialSelectionDecision): Resource {
  if (!decision) return resource;

  return {
    ...resource,
    original_title: resource.original_title ?? decision.title,
    editorialTitle: decision.editorialTitle,
    actionabilityScore: decision.actionabilityScore,
    affected_workflow_areas: Array.from(
      new Set([...decision.designSystemTopics, ...decision.workflowTopics].filter(Boolean))
    ).slice(0, 5),
    impact_score: Math.max(
      1,
      Math.min(5, Math.round((decision.actionabilityScore + decision.designSystemTopics.length + decision.workflowTopics.length) / 3))
    )
  };
}

function buildCandidateFallbackDigest(selectionResult: EditorialSelectionResult): Digest {
  const decisionMap = decisionsByUrl(selectionResult.selectedDecisions);
  const resources = selectionResult.selectedCandidates.map((candidate) =>
    applySelectionMetadataToResource(candidateToResource(candidate), decisionMap.get(normalizeUrl(candidate.url)))
  );
  // undefined (not null) so the deterministic fallback keeps auto-selecting a
  // pick; null is reserved for the deliberate "omit Editor's Pick" decision.
  const editorsPick = selectionResult.editorsPickCandidate
    ? resources.find((resource) => normalizeUrl(resource.url) === normalizeUrl(selectionResult.editorsPickCandidate?.url ?? "")) ?? undefined
    : undefined;

  return withEditorialSections({
    date: todayIsoDate(),
    trend_summary:
      resources.length > 0
        ? buildCurationDiagnosis(selectionResult.selectedDecisions)
        : "No mature Design System AI signal produced a concrete Monday-afternoon workflow change today.",
    editorsPick,
    resources
  });
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const details: string[] = [error.message];
    const maybeApiError = error as Error & {
      status?: number;
      code?: string;
      type?: string;
      requestID?: string;
    };

    if (maybeApiError.status) details.push(`status=${maybeApiError.status}`);
    if (maybeApiError.code) details.push(`code=${maybeApiError.code}`);
    if (maybeApiError.type) details.push(`type=${maybeApiError.type}`);
    if (maybeApiError.requestID) details.push(`requestID=${maybeApiError.requestID}`);

    return details.join(" | ");
  }

  return String(error);
}

// parseRankedDigest (rankAndSummarize.ts) attaches schemaValidationDetail to
// the error it throws on a schema validation failure, the same
// attach-to-error pattern used for providerAttempts/providerFailures above.
// Spread the result directly into a ProviderFailure literal so a non-schema
// failure (network error, missing key) doesn't get an undefined key.
function schemaValidationDetailFrom(error: unknown): { schemaValidationDetail?: SchemaValidationFailureDetail[] } {
  const detail = (error as { schemaValidationDetail?: SchemaValidationFailureDetail[] } | null)?.schemaValidationDetail;
  return detail ? { schemaValidationDetail: detail } : {};
}

function decisionsByUrl(decisions: EditorialSelectionDecision[]): Map<string, EditorialSelectionDecision> {
  return new Map(decisions.map((decision) => [normalizeUrl(decision.url), decision]));
}

function buildCurationDiagnosis(decisions: EditorialSelectionDecision[]): string {
  const text = decisions.map((decision) => `${decision.editorialTitle} ${decision.editorialValueReason}`).join(" ").toLowerCase();

  if (text.includes("component metadata") || text.includes("agent")) {
    return "This week's signals point toward AI becoming better at consuming Design Systems than generating them.";
  }

  if (text.includes("documentation") || text.includes("machine-readable")) {
    return "Documentation quality is emerging as the limiting factor for reliable AI-assisted Design System workflows.";
  }

  if (text.includes("figma") || text.includes("design-to-code")) {
    return "The bottleneck is moving from UI generation to structured Figma and component metadata.";
  }

  if (text.includes("qa") || text.includes("accessibility")) {
    return "The useful AI signal is shifting toward review, accessibility, and QA workflows that Design System teams can operationalize.";
  }

  return "The strongest signal this week is practical workflow change, not feature novelty.";
}

function previewCandidates(candidates: CandidateResource[], decisions: EditorialSelectionDecision[] = []): CandidatePreview[] {
  const decisionMap = decisionsByUrl(decisions);
  return candidates.slice(0, 10).map((candidate) => {
    const topics = classifyCandidateTopics(candidate);
    const decision = decisionMap.get(normalizeUrl(candidate.url));

    return {
      title: candidate.title,
      url: candidate.url,
      source: candidate.source,
      published_date: candidate.published_date,
      sourceScore: candidate.sourceScore,
      readerValue: decision?.readerValue ?? candidate.readerValue,
      learningValue: decision?.learningValue ?? candidate.learningValue,
      sourceCategory: decision?.sourceCategory ?? candidate.sourceCategory,
      rankingExplanation: decision?.rankingExplanation ?? candidate.rankingExplanation,
      directDesignSystemEvidence: candidate.directDesignSystemEvidence,
      editorialScore: decision?.editorialScore ?? scoreEditorialCandidate(candidate, candidates),
      selectionReason: decision?.selectionReason ?? "",
      rejectionReason: decision?.rejectionReason ?? "",
      topicGroup: decision?.topicGroup ?? "Other",
      selectedBecause: decision?.selectedBecause ?? "",
      skippedBecause: decision?.skippedBecause ?? "",
      editorialMissionMatch: decision?.editorialMissionMatch ?? false,
      missionReason: decision?.missionReason ?? "No editorial selection decision was available for this preview.",
      editorialValueMatch: decision?.editorialValueMatch ?? false,
      editorialValueReason: decision?.editorialValueReason ?? "",
      actionabilityScore: decision?.actionabilityScore ?? 0,
      mondayMorningChange: decision?.mondayMorningChange ?? "",
      editorialTitle: decision?.editorialTitle ?? candidate.title,
      aiTopics: topics.aiTopics,
      designSystemTopics: topics.designSystemTopics,
      workflowTopics: topics.workflowTopics
    };
  });
}

function previewResources(resources: Resource[], decisions: EditorialSelectionDecision[] = []): SelectedPreview[] {
  const decisionMap = decisionsByUrl(decisions);
  return resources.map((resource) => {
    const text = `${resource.title} ${resource.source} ${resource.summary} ${resource.cleanSummary ?? ""} ${
      resource.directDesignSystemEvidence ?? ""
    }`;
    const decision = decisionMap.get(normalizeUrl(resource.url));

    return {
      title: resource.title,
      url: resource.url,
      source: resource.source,
      aiEvidence: aiEvidenceForText(text),
      designSystemEvidence: designSystemEvidenceForText(text),
      maturityLevel: maturityLevelForText(text),
      editorialScore: decision?.editorialScore,
      selectionReason: decision?.selectionReason,
      rejectionReason: decision?.rejectionReason,
      topicGroup: decision?.topicGroup,
      selectedBecause: decision?.selectedBecause,
      skippedBecause: decision?.skippedBecause,
      editorialMissionMatch: decision?.editorialMissionMatch,
      missionReason: decision?.missionReason,
      editorialValueMatch: decision?.editorialValueMatch,
      editorialValueReason: decision?.editorialValueReason,
      actionabilityScore: decision?.actionabilityScore,
      readerValue: decision?.readerValue,
      learningValue: decision?.learningValue,
      sourceCategory: decision?.sourceCategory,
      rankingExplanation: decision?.rankingExplanation,
      mondayMorningChange: decision?.mondayMorningChange,
      editorialTitle: decision?.editorialTitle,
      aiTopics: classifyTopicsFromResource(resource).aiTopics,
      designSystemTopics: classifyTopicsFromResource(resource).designSystemTopics,
      workflowTopics: classifyTopicsFromResource(resource).workflowTopics,
      relevance_score: resource.relevance_score ?? 0,
      worth_your_time_score: resource.worth_your_time_score ?? 0,
      directDesignSystemEvidence: resource.directDesignSystemEvidence ?? ""
    };
  });
}

function applyWorkflowImpactEditorsPick(digest: Digest, selectionResult: EditorialSelectionResult): Digest {
  const pickUrl = selectionResult.editorsPickCandidate ? normalizeUrl(selectionResult.editorsPickCandidate.url) : "";
  if (!pickUrl) return digest;

  const decisionMap = decisionsByUrl(selectionResult.selectedDecisions);
  const resources = digest.resources.map((resource) =>
    applySelectionMetadataToResource(resource, decisionMap.get(normalizeUrl(resource.url)))
  );
  const editorsPick = resources.find((resource) => normalizeUrl(resource.url) === pickUrl) ?? digest.editorsPick;
  return {
    ...digest,
    resources,
    editorsPick
  };
}

function isReleaseNoteResource(resource: Resource): boolean {
  const haystack = `${resource.url} ${resource.title} ${resource.source} ${resource.summary ?? ""} ${resource.cleanSummary ?? ""}`.toLowerCase();
  return (
    /\/releases?(\/|$)|\/releases\/tag|\/tags?\//.test(haystack) ||
    haystack.includes("releases.atom") ||
    haystack.includes("release notes") ||
    haystack.includes("changelog")
  );
}

// The lead is the thesis, not the artifact. An artifact may occupy Editor's Pick
// only if it reads as a lead reading: never a release note, never something
// whose editorial role is pure Evidence, and never one that produces no
// Monday-morning change. Anything else is proof and belongs in Supporting
// Signals instead.
function qualifiesAsEditorsPick(
  resource: Resource,
  decisionMap: Map<string, EditorialSelectionDecision>,
  editorialRoles: EditorialRoleDebug
): boolean {
  if (isReleaseNoteResource(resource)) return false;

  const url = normalizeUrl(resource.url);
  const role = editorialRoles.roleAssignments.find((assignment) => normalizeUrl(assignment.url) === url);
  if (role?.primaryRole === "Evidence") return false;

  const decision = decisionMap.get(url);
  if (decision?.mondayMorningChange === "nothing" && !decision.articleEvidence) return false;

  return true;
}

// The article that applyRepresentativeRenderingAssembly() will feature if the
// model publishes it, so that the prompt can name it (PR-166). The assembly has
// the last word: it sees the model's text, and an article can be left out.
function plannedEditorsPickUrl(
  selectionResult: EditorialSelectionResult,
  leadEvidence: SignalEvidence | null,
  otherEvidence: SignalEvidence[],
  editorialRoles: EditorialRoleDebug
): string | undefined {
  if (!leadEvidence) return selectionResult.editorsPickCandidate?.url;
  const decisionMap = decisionsByUrl(selectionResult.selectedDecisions);
  return [leadEvidence, ...otherEvidence]
    .map(({ resourceRef }) => selectionResult.selectedCandidates.find(({ url }) => normalizeUrl(url) === normalizeUrl(resourceRef.url)))
    .find((candidate) => candidate && qualifiesAsEditorsPick(candidateToResource(candidate), decisionMap, editorialRoles))?.url;
}

// The Pick and the other articles the model was given, with what their cards say.
function issueArticles(
  editorsPick: Resource | null,
  selectionResult: EditorialSelectionResult,
  cards: readonly Resource[]
): { pick: IssueArticle; others: IssueArticle[] } | null {
  if (!editorsPick) return null;
  const articles = selectionResult.selectedCandidates.map((candidate) => ({
    ...candidate,
    claim: cards.find(({ url }) => normalizeUrl(url) === normalizeUrl(candidate.url))?.summary
  }));
  const pick = articles.find(({ url }) => normalizeUrl(url) === normalizeUrl(editorsPick.url));
  return pick ? { pick, others: articles.filter((article) => article !== pick) } : null;
}

function applyRepresentativeRenderingAssembly(
  digest: Digest,
  selectionResult: EditorialSelectionResult,
  plannedLeadEvidence: SignalEvidence | null,
  plannedSupportingEvidence: SignalEvidence[],
  leadSignal: CandidateSignal | null,
  plannedNarrative: NarrativeExtraction,
  plannedBrief: EditorialBrief,
  editorialRoles: EditorialRoleDebug,
  // On a live run the model decides what ships: an item it left out is not
  // rebuilt with stock text. Without a model answer, cards are built here.
  isLiveRun: boolean,
  carriedAsWritten?: CarriedSections,
  learningRecommendation?: LearningRecommendationDebug
): { digest: Digest } & EditorialWritingLayerDebug {
  if (!plannedLeadEvidence) {
    // THESIS_ENGINE off: the pick was chosen from digest.resources and is still
    // in it, so the email would show that article twice (PR-68). Only the
    // article itself goes; others from the same source stay.
    const { editorsPick } = digest;
    return {
      digest: editorsPick
        ? { ...digest, resources: digest.resources.filter((resource) => !isSameArticle(resource, editorsPick)) }
        : digest,
      ...emptyEditorialWritingLayerDebug()
    };
  }

  const decisionMap = decisionsByUrl(selectionResult.selectedDecisions);
  const resourceByUrl = new Map(digest.resources.map((resource) => [normalizeUrl(resource.url), resource]));
  const candidateByUrl = new Map(selectionResult.selectedCandidates.map((candidate) => [normalizeUrl(candidate.url), candidate]));

  function resourceForEvidence(evidence: SignalEvidence): Resource | null {
    const url = normalizeUrl(evidence.resourceRef.url);
    const existing = resourceByUrl.get(url);
    if (existing) {
      return applySelectionMetadataToResource(existing, decisionMap.get(url));
    }

    const candidate = isLiveRun ? undefined : candidateByUrl.get(url);
    if (candidate) {
      return applySelectionMetadataToResource(candidateToResource(candidate), decisionMap.get(url));
    }

    return null;
  }

  // An omitted item must not lend its claims to another item's card either, so
  // its evidence is left out of everything below.
  const isPublished = (evidence: SignalEvidence) => resourceForEvidence(evidence) !== null;
  const representativeLeadEvidence = isPublished(plannedLeadEvidence) ? plannedLeadEvidence : null;
  const representativeSupportingEvidence = plannedSupportingEvidence.filter(isPublished);

  const leadCandidate = (representativeLeadEvidence && resourceForEvidence(representativeLeadEvidence)) ?? digest.editorsPick;
  // The lead first, then the other articles in order, all held to the same
  // check. Omit (null) when nothing qualifies as a lead reading — the section
  // disappears rather than featuring a release note or a pure proof artifact.
  const editorsPick =
    [leadCandidate, ...representativeSupportingEvidence.map(resourceForEvidence)].find(
      (resource) => resource && qualifiesAsEditorsPick(resource, decisionMap, editorialRoles)
    ) ?? null;
  const leadQualifies = Boolean(leadCandidate) && editorsPick === leadCandidate;

  // The lead's title, source and claim are written into the Pick's card. When
  // the Pick is another item, it keeps its own.
  const cardLead = leadQualifies || !editorsPick ? representativeLeadEvidence : null;
  const narrativeExtraction = cardLead ? plannedNarrative : { ...plannedNarrative, leadProof: "" };
  const editorialBrief = cardLead ? plannedBrief : { ...plannedBrief, leadEvidence: "" };

  const supportingResources: Resource[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const seenSourceFamilies = new Set<string>();
  const seenRepos = new Set<string>();

  const pushSupporting = (resource: Resource): void => {
    const urlKey = normalizeUrl(resource.url);
    const titleKey = normalizeTitleForDedupe(resource.title);
    const sourceFamilyKey = sourceFamilyForResource(resource);
    const repoKey = repoKeyForResource(resource);

    if (
      seenUrls.has(urlKey) ||
      seenTitles.has(titleKey) ||
      seenSourceFamilies.has(sourceFamilyKey) ||
      seenRepos.has(repoKey)
    ) {
      return;
    }

    supportingResources.push(resource);
    seenUrls.add(urlKey);
    seenTitles.add(titleKey);
    seenSourceFamilies.add(sourceFamilyKey);
    seenRepos.add(repoKey);
  };

  // A demoted lead artifact leads Supporting Signals as the proof it always was.
  if (!leadQualifies && leadCandidate) {
    pushSupporting(leadCandidate);
  }

  for (const evidence of representativeSupportingEvidence) {
    const resource = resourceForEvidence(evidence);
    if (!resource || isDuplicateOfEditorsPick(resource, editorsPick)) {
      continue;
    }
    pushSupporting(resource);
  }

  const recommendation =
    learningRecommendation && dedupeLearningRecommendation(learningRecommendation, editorsPick, supportingResources).recommendedReading;
  const displayed = [...(editorsPick ? [editorsPick] : []), ...supportingResources, ...(recommendation ? [recommendation] : [])];
  const traceable =
    carriedAsWritten &&
    omitSignalsWithoutSupport(
      dropUntraceableSignals(
        carriedAsWritten,
        displayed,
        selectionResult.selectedCandidates.filter(({ url }) => !displayed.some((item) => normalizeUrl(item.url) === normalizeUrl(url)))
      ),
      displayed.length
    );
  const articles = issueArticles(editorsPick, selectionResult, digest.resources);
  const onPick = traceable && articles ? keepSignalToPick(traceable, articles.pick, articles.others) : traceable;
  // The Week came first and keepWeekToPick() only shortens it, so this is the
  // widest text The Signal can repeat (PR-170).
  const carried = onPick && dropSignalRepeatingWeek(onPick, digest.trend_summary);

  const contexts = buildEditorialContexts({
    leadSignal,
    representativeLeadEvidence: cardLead,
    representativeSupportingEvidence,
    editorsPick,
    resources: supportingResources
  });

  const assembledDigest = withEditorialSections(
    {
      date: digest.date,
      trend_summary: digest.trend_summary,
      editorsPick,
      resources: supportingResources,
      // Without these, withEditorialSections() writes the three sections from
      // templates (PR-41). Empty values are deliberate omissions.
      ...(carried
        ? {
            theSignal: carried.theSignal,
            supportingSignals: carried.supportingSignals,
            nextWeekWatchlist: carried.nextWeekWatchlist
          }
        : {}),
      ...(leadSignal !== null ? { leadSignal } : {})
    },
    contexts,
    narrativeExtraction,
    editorialBrief
  );

  return applyEditorialWritingLayer(assembledDigest, contexts, leadSignal, carried);
}

function applyLeadSignal(digest: Digest, leadSignal: CandidateSignal | null): Digest {
  if (!leadSignal) {
    return digest;
  }

  return {
    ...digest,
    leadSignal
  };
}

function applyLearningRecommendation(digest: Digest, learningRecommendation: LearningRecommendationDebug): Digest {
  return {
    ...digest,
    learningRecommendation: learningRecommendation.recommendedReading
  };
}

function stripLeadSignal(digest: Digest): Digest {
  const { leadSignal: _leadSignal, ...digestWithoutLeadSignal } = digest;
  return digestWithoutLeadSignal;
}

function digestForCurrentThesisFlag(digest: Digest, thesisEngineEnabled: boolean): Digest {
  return thesisEngineEnabled ? digest : stripLeadSignal(digest);
}

function classifyTopicsFromResource(resource: Resource): Pick<TopicClassification, "aiTopics" | "designSystemTopics" | "workflowTopics"> {
  return classifyCandidateTopics({
    title: resource.title,
    url: resource.url,
    source: resource.source,
    published_date: resource.published_date ?? resource.date ?? "",
    snippet: resource.cleanSummary ?? resource.summary,
    cleanSummary: resource.cleanSummary ?? resource.summary,
    rawText: `${resource.summary} ${resource.design_system_angle ?? ""} ${resource.directDesignSystemEvidence ?? ""}`,
    sourceTier: 2,
    sourceScore: 3,
    relevanceScore: resource.relevance_score ?? 3,
    recencyScore: 3,
    technicalDepthScore: 3,
    practicalityScore: 3,
    noveltyScore: 3,
    worthYourTimeScore: resource.worth_your_time_score ?? 3,
    readerValue: 0,
    learningValue: 0,
    sourceCategory: "Official",
    rankingExplanation: "",
    directDesignSystemEvidence: resource.directDesignSystemEvidence ?? ""
  });
}

async function rankWithAvailableProvider(filteredCandidates: CandidateResource[], articleRead: ReadonlySet<string>, pickUrl?: string): Promise<{
  digest: Digest;
  provider: ProviderName;
  providerAttempts: ProviderAttempt[];
  providerFailures: ProviderFailure[];
  synthesisMode: SynthesisMode;
  resourceRepairs: ResourceFieldRepair[];
  resourceDrops: ResourceDrop[];
}> {
  const hasOpenAI = Boolean(process.env.OPENAI_API_KEY);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const providerAttempts: ProviderAttempt[] = [];
  const providerFailures: ProviderFailure[] = [];

  if (!hasOpenAI && !hasGemini) {
    const error = new Error("No LLM provider key configured. Set OPENAI_API_KEY or GEMINI_API_KEY.") as Error & {
      providerAttempts?: ProviderAttempt[];
      providerFailures?: ProviderFailure[];
    };
    error.providerAttempts = providerAttempts;
    error.providerFailures = providerFailures;
    throw error;
  }

  // Try OpenAI first, but a provider-level failure (quota/429, outage, timeout)
  // must fall through to Gemini rather than collapsing the whole run to the
  // deterministic template fallback. Only when every configured provider fails
  // do we let the error propagate to the candidateFallback catch.
  let lastError: unknown;

  if (hasOpenAI) {
    try {
      console.log("LLM ranking provider: OpenAI.");
      const result = await rankAndSummarizeWithOpenAI(filteredCandidates, articleRead, pickUrl);
      providerAttempts.push({ provider: "openAI", status: "success" });
      return {
        digest: result.digest,
        provider: "openAI",
        providerAttempts,
        providerFailures,
        synthesisMode: providerFailures.length > 0 ? "providerFallback" : "live",
        resourceRepairs: result.resourceRepairs,
        resourceDrops: result.resourceDrops
      };
    } catch (error) {
      lastError = error;
      const message = getErrorMessage(error);
      console.error(`OpenAI ranking failed: ${message}`);
      providerAttempts.push({ provider: "openAI", status: "failed", error: message });
      providerFailures.push({ provider: "openAI", error: message, ...schemaValidationDetailFrom(error) });
      if (hasGemini) {
        console.log("Falling back to next live provider: Gemini.");
      }
    }
  }

  if (hasGemini) {
    try {
      console.log("LLM ranking provider: Gemini.");
      const result = await rankAndSummarizeWithGemini(filteredCandidates, articleRead, pickUrl);
      providerAttempts.push({ provider: "gemini", status: "success" });
      return {
        digest: result.digest,
        provider: "gemini",
        providerAttempts,
        providerFailures,
        synthesisMode: providerFailures.length > 0 ? "providerFallback" : "live",
        resourceRepairs: result.resourceRepairs,
        resourceDrops: result.resourceDrops
      };
    } catch (error) {
      lastError = error;
      const message = getErrorMessage(error);
      console.error(`Gemini ranking failed: ${message}`);
      providerAttempts.push({ provider: "gemini", status: "failed", error: message });
      providerFailures.push({ provider: "gemini", error: message, ...schemaValidationDetailFrom(error) });
    }
  }

  // Groq is a failover only: reached solely because every primary provider
  // configured above has failed (the no-primary case threw earlier).
  if (groqApiKey()) {
    const groqNotes: string[] = [];
    try {
      console.log("Falling back to failover provider: Groq.");
      const result = await rankAndSummarizeWithGroq(
        filteredCandidates,
        articleRead,
        (error) => providerAttempts.push({ provider: "groq", status: "failed", error }),
        (note) => groqNotes.push(note),
        pickUrl
      );
      providerAttempts.push({
        provider: "groq",
        status: "success",
        ...(groqNotes.length > 0 ? { note: groqNotes.join("; ") } : {})
      });
      return {
        digest: result.digest,
        provider: "groq",
        providerAttempts,
        providerFailures,
        synthesisMode: "providerFallback",
        resourceRepairs: result.resourceRepairs,
        resourceDrops: result.resourceDrops
      };
    } catch (error) {
      lastError = error;
      const message = getErrorMessage(error);
      console.error(`Groq ranking failed: ${message}`);
      providerAttempts.push({
        provider: "groq",
        status: "failed",
        error: message,
        ...(groqNotes.length > 0 ? { note: groqNotes.join("; ") } : {})
      });
      providerFailures.push({ provider: "groq", error: message, ...schemaValidationDetailFrom(error) });
    }
  }

  const providerError = new Error(
    `All configured LLM providers failed. Last error: ${getErrorMessage(lastError)}`
  ) as Error & {
    providerAttempts?: ProviderAttempt[];
    providerFailures?: ProviderFailure[];
  };
  providerError.providerAttempts = providerAttempts;
  providerError.providerFailures = providerFailures;
  throw providerError;
}

export type GetDailyDigestOptions = {
  // PR-149: false makes the generation read-only. It still reads the ledger and
  // the recent-selection history, but writes neither of them nor the digest cache.
  persist?: boolean;
};

export async function getDailyDigest(options: GetDailyDigestOptions = {}): Promise<DailyDigestResult> {
  const persist = options.persist !== false;
  let ledgerPersisted = false;
  const hasOpenAIKey = Boolean(process.env.OPENAI_API_KEY);
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);
  const usableProviderCount = [hasOpenAIKey, hasGeminiKey].filter(Boolean).length;
  const providerWarning = usableProviderCount === 0 ? "No live synthesis provider available." : "";
  const thesisEngineEnabled = thesisEngineEnabledFromEnv();
  const thesisLedgerEnabled = thesisEngineEnabled;
  const thesisLedgerPreview = thesisLedgerEnabled ? await createLedgerPreview() : emptyLedgerPreview();
  const thesisLedgerEntryCount = thesisLedgerPreview.totalEntries;
  let candidates: CandidateResource[] = [];
  let candidatePool: CandidateResource[] = [];
  let recentCandidatePool: CandidateResource[] = [];
  let editorialQualification: EditorialQualification[] = [];
  let editorialRoles: EditorialRoleDebug = emptyEditorialRoles();
  let selectionResult: EditorialSelectionResult = selectEditorialCandidates([]);
  let sourceResults: SourceResult[] = [];
  let droppedArtifacts: DroppedCandidate[] = [];
  let pipelineCounts: PipelineCounts = { rawCount: 0, dedupedCount: 0, plausibleCount: 0, englishAndRecentCount: 0, finalCount: 0 };
  let rejectedCandidates: EditorialSelectionDecision[] = [];
  let leadSignal: CandidateSignal | null = null;
  let candidateSignals: CandidateSignal[] = [];
  let rejectedSignals: RejectedSignal[] = [];
  let signalFormationReasons: string[] = [];
  let evidenceSetSummary: EvidenceSetSummary = emptyEvidenceSetSummary();
  let evidenceFormationReasons: string[] = [];
  let degenerateEvidenceSet = false;
  let evidencePromotionInputCount = 0;
  let promotedEvidenceCount = 0;
  let evidenceGroups: EvidenceGroup[] = [];
  let editorialDeliberation: EditorialDeliberationDecision = emptyEditorialDeliberation();
  let leadSignalSelectionReason = "";
  let runnerUpEvidenceGroups: EvidenceGroup[] = [];
  let evidencePromotionRejections: EvidencePromotionRejection[] = [];
  let representativeLeadEvidence: SignalEvidence | null = null;
  let representativeSupportingEvidence: SignalEvidence[] = [];
  let otherStoryEvidence: SignalEvidence[] = [];
  let representativeSelectionReasons: string[] = [];
  let hiddenEvidenceCount = 0;
  let hiddenEvidenceReasons: HiddenEvidenceReason[] = [];
  let renderedResourceCount = 0;
  let renderedResourceTitles: string[] = [];
  let evidenceReasoning: EvidenceReasoningDebug = emptyEvidenceReasoning();
  let narrativeExtraction: NarrativeExtraction = emptyNarrativeExtraction();
  let editorialBrief: EditorialBrief = emptyEditorialBrief();
  let learningRecommendation: LearningRecommendationDebug = emptyLearningRecommendation();
  let supportingResourceRanking = emptySupportingResourceRanking();
  let providerAttempts: ProviderAttempt[] = [];
  let providerFailures: ProviderFailure[] = [];
  let providerUsed: ProviderName | null = null;
  let synthesisMode: SynthesisMode = usableProviderCount > 0 ? "live" : "candidateFallback";
  let resourceRepairs: ResourceFieldRepair[] = [];
  let resourceDrops: ResourceDrop[] = [];
  let bodyFetch: BodyFetchTelemetry = emptyBodyFetchTelemetry();
  const judgeMode = judgeModeFromEnv();
  let judge: JudgeDebug = { mode: judgeMode, status: "off", removedUrls: [], verdicts: [], telemetry: null };
  let omittedByModel: DailyDigestResult["omittedByModel"] = [];
  // Items the judge removed. No later path may bring one back.
  let judgeRemoved = new Set<string>();
  // Items the judge kept after reading the article. Empty unless it is enforced.
  let articleEvidence = new Set<string>();
  // The article text the judge was given, by URL. Empty unless it is enforced.
  let articleBodies = new Map<string, string>();
  const synthesisDebug = (
    degraded: boolean,
    degradedReason = "",
    fallbackSectionsApplied: string[] = [],
    optionalSectionsOmitted: string[] = [],
    degradedOnlyOptionalSections = false
  ): Pick<
    DailyDigestResult,
    | "usableProviderCount"
    | "providerWarning"
    | "providerAttempts"
    | "providerUsed"
    | "providerFailures"
    | "synthesisMode"
    | "degraded"
    | "degradedReason"
    | "optionalSectionsOmitted"
    | "degradedOnlyOptionalSections"
    | "fallbackSectionsApplied"
    | "resourceRepairs"
    | "resourceDrops"
    | "bodyFetch"
    | "judge"
    | "omittedByModel"
  > => ({
    usableProviderCount,
    providerWarning,
    providerAttempts,
    providerUsed,
    providerFailures,
    synthesisMode,
    degraded,
    degradedReason,
    optionalSectionsOmitted,
    degradedOnlyOptionalSections,
    fallbackSectionsApplied,
    resourceRepairs,
    resourceDrops,
    bodyFetch,
    judge,
    omittedByModel
  });

  console.log(`Provider config: OPENAI_API_KEY exists? ${hasOpenAIKey}`);
  console.log(`Provider config: GEMINI_API_KEY exists? ${hasGeminiKey}`);
  console.log(`Provider config: usable provider count ${usableProviderCount}.`);
  if (providerWarning) {
    console.warn(providerWarning);
  }
  console.log(`Provider config: THESIS_ENGINE enabled? ${thesisEngineEnabled}`);

  try {
    console.log("Step 1: Candidate collection started.");
    const collectionResult = await collectCandidatesWithDiagnostics();
    candidates = collectionResult.candidates;
    sourceResults = collectionResult.sourceResults;
    droppedArtifacts = collectionResult.droppedArtifacts;
    pipelineCounts = collectionResult.pipelineCounts;
    console.log(`Step 2: Candidate collection completed (${candidates.length} candidates).`);

    recentCandidatePool = filterRecentCandidates(candidates);
    console.log(`Step 3: Candidate normalization/recent-history pass completed (${recentCandidatePool.length} candidates).`);
    const qualificationResult = qualifyEditorialCandidates(recentCandidatePool);
    candidatePool = qualificationResult.qualifiedCandidates;
    editorialQualification = qualificationResult.editorialQualification;
    console.log(
      `Step 3b: Editorial Qualification completed (${candidatePool.length} qualified, ${qualificationResult.rejectedCandidates.length} rejected).`
    );
    if (judgeMode !== "off") {
      const shortlisted = await loadShortlistBodies(candidatePool);
      bodyFetch = shortlisted.telemetry;
      console.log(`Step 3c: Article bodies fetched (${bodyFetch.ok}/${bodyFetch.attempted}, ${bodyFetch.durationMs} ms).`);
      // Collection lets dateless items through its age window. Those whose page
      // states a date face it here, before the judge and every later path.
      const dated = new Map(shortlisted.shortlist.map(({ candidate }) => [candidate.url, candidate]));
      const isStale = ({ url }: CandidateResource) => dated.has(url) && !isRecentEnough(dated.get(url)!, true);
      const stale = candidatePool.filter(isStale);
      const datedFromPageCount = candidatePool.filter(({ url, published_date }) => dated.get(url)!.published_date !== published_date).length;
      recentCandidatePool = recentCandidatePool.filter((candidate) => !isStale(candidate)).map((candidate) => dated.get(candidate.url) ?? candidate);
      candidatePool = candidatePool.filter((candidate) => !isStale(candidate)).map((candidate) => dated.get(candidate.url)!);
      pipelineCounts = { ...pipelineCounts, datedFromPageCount, staleDroppedCount: (pipelineCounts.staleDroppedCount ?? 0) + stale.length };
      if (stale.length > 0) {
        console.log(`Too old by the date on their page, dropped: ${stale.map(({ title, url }) => `${title} (${dated.get(url)!.published_date})`).join("; ")}`);
      }
      const fresh = shortlisted.shortlist.filter(({ candidate }) => !isStale(candidate));
      const judgeItems = fresh.map(toJudgeItem);
      const { verdicts, telemetry } = await judgeCandidates(judgeItems);
      if (judgeMode === "enforce") {
        const kept = applyJudgeVerdicts(candidatePool, verdicts);
        const removed = candidatePool.filter((candidate) => !kept.includes(candidate));
        judgeRemoved = new Set(removed.map(({ url }) => normalizeUrl(url)));
        candidatePool = kept;
        articleEvidence = articleEvidenceUrls(verdicts);
        articleBodies = new Map(judgeItems.flatMap(({ url, body, bodyIsArticle }) => (body && bodyIsArticle ? [[url, body] as const] : [])));
      }
      judge = { mode: judgeMode, status: telemetry.status, removedUrls: [...judgeRemoved], verdicts, telemetry };
      console.log(
        `Step 3d: Relevance judge (${judgeMode}) ${telemetry.status}: ${telemetry.kept} keep, ${telemetry.borderline} borderline, ` +
          `${telemetry.rejected} reject, ${telemetry.itemsUnjudged} unjudged; ${judgeRemoved.size} removed.`
      );
    }
    console.log("Step 4: Topic classification and editorial scoring started.");
    if (thesisEngineEnabled) {
      const thesisResult = selectEditorialThesis(candidatePool, articleEvidence);
      selectionResult = thesisResult.selectionResult;
      leadSignal = thesisResult.leadSignal;
      candidateSignals = thesisResult.candidateSignals;
      rejectedSignals = thesisResult.rejectedSignals;
      signalFormationReasons = thesisResult.signalFormationReasons;
      evidenceSetSummary = thesisResult.evidenceSetSummary;
      evidenceFormationReasons = thesisResult.evidenceFormationReasons;
      degenerateEvidenceSet = thesisResult.degenerateEvidenceSet;
      evidencePromotionInputCount = thesisResult.evidencePromotionInputCount;
      promotedEvidenceCount = thesisResult.promotedEvidenceCount;
      evidenceGroups = thesisResult.evidenceGroups;
      editorialDeliberation = thesisResult.editorialDeliberation;
      leadSignalSelectionReason = thesisResult.leadSignalSelectionReason;
      runnerUpEvidenceGroups = thesisResult.runnerUpEvidenceGroups;
      evidencePromotionRejections = thesisResult.evidencePromotionRejections;
      representativeLeadEvidence = thesisResult.representativeLeadEvidence;
      representativeSupportingEvidence = thesisResult.representativeSupportingEvidence;
      otherStoryEvidence = thesisResult.otherStoryEvidence;
      representativeSelectionReasons = thesisResult.representativeSelectionReasons;
      hiddenEvidenceCount = thesisResult.hiddenEvidenceCount;
      hiddenEvidenceReasons = thesisResult.hiddenEvidenceReasons;
      renderedResourceCount = thesisResult.renderedResourceCount;
      renderedResourceTitles = thesisResult.renderedResourceTitles;
      evidenceReasoning = thesisResult.evidenceReasoning;
      supportingResourceRanking = thesisResult.supportingResourceRanking;
      narrativeExtraction = extractNarrativeFrame({
        leadSignal,
        editorialDeliberation,
        evidenceReasoning,
        representativeLeadEvidence,
        representativeSupportingEvidence
      });
      editorialBrief = buildEditorialBrief({
        narrativeFrame: narrativeExtraction,
        evidenceReasoning,
        representativeLeadEvidence,
        representativeSupportingEvidence
      });
    } else {
      selectionResult = selectEditorialCandidates(candidatePool, articleEvidence);
    }
    const guarded = guardEmptySelection(selectionResult, candidatePool, judge.verdicts, judgeMode === "enforce");
    selectionResult = guarded.selection;
    if (guarded.debug) {
      const { verifiedKeeps, pickUrl, applied } = guarded.debug;
      judge = { ...judge, emptySelection: guarded.debug };
      console.error(
        `[selection] EMPTY, but the relevance judge kept ${verifiedKeeps.length} item(s): ${verifiedKeeps.map(({ title }) => title).join("; ")}. ` +
          (applied
            ? `Continuing with ${pickUrl} as the only item.`
            : pickUrl
              ? `${pickUrl} would be used with RELEVANCE_JUDGE=enforce.`
              : "None passes the mission and publication checks, so the issue stays empty.")
      );
    }
    rejectedCandidates = selectionResult.rejectedDecisions;
    editorialRoles = assignEditorialRoles({
      candidates: recentCandidatePool,
      editorialQualification,
      editorialSelection: selectionResult.decisions,
      topicClassifications: classifyCandidatesTopics(recentCandidatePool)
    });
    learningRecommendation = await selectLearningRecommendation(
      {
        editorialBrief,
        thesis: leadSignal,
        evidence: leadSignal?.evidence ?? [],
        qualifiedResources: selectionResult.qualifiedCandidates,
        editorialQualification,
        allResources: recentCandidatePool.filter(({ url }) => !judgeRemoved.has(normalizeUrl(url))),
        selectionDecisions: selectionResult.decisions,
        editorialRoles,
        // Every item has a verdict, even if some lack a second vote ("partial").
        ...(judgeMode === "enforce" && judge.telemetry?.itemsUnjudged === 0 && judge.status !== "skipped" ? { verifiedUrls: teachingEvidenceUrls(judge.verdicts) } : {}),
        // The judge's notes change the issue, so shadow mode does not use them.
        ...(judgeMode === "enforce" ? { readingNotes: new Map(judge.verdicts.map((verdict) => [verdict.url, verdict])) } : {})
      },
      {
        // A second request can fail where the first did not, and Medium refuses
        // every one, so the text the judge read is used when there is one.
        fetchArticleBody: async (url) =>
          articleBodies.get(url) ?? (recommendedReadingBodyFetchDisabled() ? null : defaultArticleBodyFetcher(url))
      }
    );
    console.log(
      `Step 5: Editorial selection completed (${selectionResult.selectedCandidates.length} selected, ${selectionResult.qualifyingCandidateCount} qualified).`
    );

    if (candidates.length === 0) {
      throw new Error("No candidates collected from configured sources.");
    }

    if (selectionResult.selectedCandidates.length === 0) {
      console.error("No candidates survived editorial selection; returning a clean empty-selection digest.");
      const fallbackDigest = applyLearningRecommendation(
        applyLeadSignal(buildCandidateFallbackDigest(selectionResult), leadSignal),
        learningRecommendation
      );
      if (persist && fallbackDigest.resources.length > 0) {
        rememberDigest(fallbackDigest);
      }
      synthesisMode = "candidateFallback";
      return {
        digest: fallbackDigest,
        mode: "candidateFallbackEmptySelection",
        hasOpenAIKey,
        hasGeminiKey,
        ...synthesisDebug(true, "No candidates survived editorial selection; deterministic fallback digest was used.", [
          "candidateFallbackDigest",
          "emptySelection"
        ]),
        thesisEngineEnabled,
        thesisLedgerEnabled,
        ledgerPersisted,
        thesisLedgerEntryCount,
        thesisLedgerPreview,
        leadSignal,
        candidateSignals,
        rejectedSignals,
        signalFormationReasons,
        evidenceSetSummary,
        evidenceFormationReasons,
        degenerateEvidenceSet,
        evidencePromotionInputCount,
        promotedEvidenceCount,
        evidenceGroups,
        editorialDeliberation,
        leadSignalSelectionReason,
        runnerUpEvidenceGroups,
        evidencePromotionRejections,
        representativeLeadEvidence,
        representativeSupportingEvidence,
        representativeSelectionReasons,
        hiddenEvidenceCount,
        hiddenEvidenceReasons,
        renderedResourceCount,
        renderedResourceTitles,
        evidenceReasoning,
        narrativeExtraction,
        editorialBrief,
        learningRecommendation,
        ...editorialContextDebugFor(fallbackDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
        ...sectionContractDebugFor(fallbackDigest, leadSignal),
        ...emptyEditorialWritingLayerDebug(),
        supportingResourceRanking,
        candidateCount: candidates.length,
        filteredCandidateCount: selectionResult.qualifyingCandidateCount,
        selectedResourceCount: fallbackDigest.resources.length,
        fallbackReason: "No candidates survived editorial selection.",
        sourceResults,
        droppedArtifacts,
        pipelineCounts,
        rejectedCandidates,
        candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
        selectedPreview: previewResources(fallbackDigest.resources, selectionResult.decisions),
        editorialScores: scoreEditorialCandidates(candidates),
        topicClassifications: classifyCandidatesTopics(candidates),
        editorialQualification,
        editorialRoles,
        editorialSelection: selectionResult.decisions
      };
    }

    try {
      console.log("Step 6: LLM ranking/summarization started.");
      // On copies for the prompt only: nothing that scores or renders reads them.
      const rankingInput = selectionResult.selectedCandidates.map((candidate) => {
        const sourceExcerpts = articleEvidence.has(candidate.url) ? verifiedExcerpts(judge.verdicts, candidate.url) : [];
        return sourceExcerpts.length > 0 ? { ...candidate, sourceExcerpts } : candidate;
      });
      const ranked = await rankWithAvailableProvider(
        rankingInput,
        articleEvidence,
        plannedEditorsPickUrl(selectionResult, representativeLeadEvidence, [...representativeSupportingEvidence, ...otherStoryEvidence], editorialRoles)
      );
      providerAttempts = ranked.providerAttempts;
      providerFailures = ranked.providerFailures;
      providerUsed = ranked.provider;
      synthesisMode = ranked.synthesisMode;
      resourceRepairs = ranked.resourceRepairs;
      resourceDrops = ranked.resourceDrops;
      const englishWeek = prepareTheWeek(ranked.digest);
      const rankedDigest = { ...ranked.digest, trend_summary: englishWeek.text };
      const answeredUrls = new Set(
        [...ranked.digest.resources, ...resourceDrops].map(({ url }) => (url ? normalizeUrl(url) : ""))
      );
      omittedByModel = selectionResult.selectedCandidates
        .filter(({ url }) => !answeredUrls.has(normalizeUrl(url)))
        .map(({ title, url }) => ({ title, url }));
      if (omittedByModel.length > 0) {
        console.warn(`Left out by the model, not re-added: ${omittedByModel.map(({ title }) => title).join("; ")}`);
      }
      // Without article evidence these items would have ended in the empty issue
      // and its 503. If the model publishes none of them, that still holds.
      if (ranked.digest.resources.length === 0 && selectionResult.selectedDecisions.some(({ articleEvidence }) => articleEvidence)) {
        throw new Error("The ranking model published none of the selected items.");
      }
      const editorialAssembly = applyRepresentativeRenderingAssembly(
        applyWorkflowImpactEditorsPick(withEditorialSections(rankedDigest), selectionResult),
        selectionResult,
        representativeLeadEvidence,
        // Only here: without a model answer nothing has checked that articles
        // from other stories connect, so the fallback issue leaves them out.
        [...representativeSupportingEvidence, ...otherStoryEvidence],
        leadSignal,
        narrativeExtraction,
        editorialBrief,
        editorialRoles,
        true,
        ranked.provider === "gemini" ? prepareCarriedSections(ranked.digest) : undefined,
        learningRecommendation
      );
      const articles = issueArticles(editorialAssembly.digest.editorsPick, selectionResult, ranked.digest.resources);
      const theWeek = articles ? keepWeekToPick(englishWeek, articles.pick, articles.others) : englishWeek;
      learningRecommendation = dedupeLearningRecommendation(learningRecommendation, editorialAssembly.digest.editorsPick, editorialAssembly.digest.resources);
      const editorialDigest = applyLearningRecommendation(
        applyLeadSignal({ ...editorialAssembly.digest, trend_summary: theWeek.text }, leadSignal),
        learningRecommendation
      );
      console.log(`Step 7: LLM ranking/summarization completed (${editorialDigest.resources.length} selected).`);

      if (persist) {
        cachedDigest = editorialDigest;
        rememberDigest(editorialDigest);
        console.log("Step 8: Digest cached.");
      } else {
        console.log("Step 8: dry run, digest not cached and recent history not updated.");
      }

      // Step 8b: Persist this issue's thesis to the ledger (P3). This is the
      // write that was specified but never wired — the reason the ledger stayed
      // empty and issues never developed across weeks. Best-effort: a ledger
      // failure must never break the published digest. Before appending, we run
      // two-lens continuity retrieval (thesis identity + evidence overlap) so the
      // entry records how it connects to prior theses and whether it merely
      // repeats one. NOTE: on serverless (Vercel) the ledger store is in-memory
      // and resets on cold start — see THESIS_LEDGER_PATH / durable-store note.
      let liveLedgerPreview = thesisLedgerPreview;
      if (thesisLedgerEnabled && leadSignal) {
        try {
          const priorEntries = await readThesisLedger();
          const evidenceRefs = leadSignal.evidence
            .map((item) => item.resourceRef.url)
            .filter((url): url is string => typeof url === "string" && url.length > 0);
          const themeAnchor = editorialDeliberation.dominantStory?.themeAnchor ?? null;
          const continuity = resolveThesisContinuity(
            { themeAnchor, claimAsPublished: leadSignal.claim, evidenceRefs },
            priorEntries
          );
          const ledgerEntry: ThesisLedgerEntry = {
            id: `thesis-${new Date().toISOString()}-${Math.random().toString(36).slice(2, 8)}`,
            themeAnchor,
            claimAsPublished: leadSignal.claim,
            confidenceAtPublication: Number.isFinite(leadSignal.confidence) ? leadSignal.confidence : null,
            confidenceDrivers: leadSignal.whyNow ? [leadSignal.whyNow] : [],
            convictionAtPublication: Number.isFinite(leadSignal.editorialConviction) ? leadSignal.editorialConviction : null,
            convictionDrivers: [],
            catalyst: null,
            counterOpposingClaim: null,
            opportunityMove: leadSignal.opportunity || null,
            outcome: "open",
            publishedAt: new Date().toISOString(),
            evidenceRefs,
            canonicalKey: continuity.canonicalKey,
            continuesThesisId: continuity.continuesThesisId,
            relatedThesisIds: continuity.relatedThesisIds,
            alreadyCitedEvidenceRefs: continuity.alreadyCitedEvidenceRefs,
            isLikelyRepeat: continuity.isLikelyRepeat
          };
          if (persist) {
            await appendThesisLedgerEntry(ledgerEntry);
            ledgerPersisted = true;
          }
          liveLedgerPreview = await createLedgerPreview();
          console.log(`Step 8b: Thesis Ledger ${persist ? "appended" : "read only (dry run)"} (${priorEntries.length} -> ${liveLedgerPreview.totalEntries}). ${continuity.reason}`);
          if (continuity.isLikelyRepeat) {
            console.warn("Thesis Ledger: this issue repeats a prior thesis on overlapping evidence — continuity/dedup should intervene before publishing.");
          }
        } catch (ledgerError) {
          console.error(`Thesis Ledger append skipped (non-fatal): ${getErrorMessage(ledgerError)}`);
        }
      }

      // A per-resource repair/drop (PR-25) means this run shipped with some
      // deterministic-fallback content mixed into otherwise-live output —
      // real, but not fully live. degraded/degradedReason must say so rather
      // than reporting a clean success indistinguishable from a run where
      // every resource validated on the first try.
      const hadPartialRepair = resourceRepairs.length > 0 || resourceDrops.length > 0;
      const partialRepairReason = hadPartialRepair
        ? `${resourceRepairs.length} resource(s) had a field that broke the schema, did not match its article, was not in English or claimed tools the reader may not have repaired individually; ${resourceDrops.length} resource(s) dropped. See resourceRepairs/resourceDrops.`
        : "";

      // A model-written section with nothing publishable left is missing from
      // the issue (PR-41). That is not a clean run either.
      const offPick = (anchor?: PickAnchorDebug) =>
        anchor && !anchor.anchored ? [`is about ${anchor.otherArticles.map((title) => `"${title}"`).join(", ")}, not the Editor's Pick "${anchor.pick}"`] : [];
      const carriedDebug = Object.entries(editorialAssembly.editorialWritingLayer.carriedSections ?? {});
      for (const [section, { status, originalCheck, removed, untraceable = [], tooFewArticles, pickAnchor, repeatsTheWeek }] of carriedDebug) {
        if (status === "carried") continue;
        const failedChecks = originalCheck.ownershipChecks.filter((check) => !check.pass).map((check) => check.label);
        console.warn(
          `Carried section '${section}' ${status}: ${[...originalCheck.offendingTerms, ...originalCheck.foreignWords.map((word) => `"${word}" is not English`), ...failedChecks, ...untraceable.map(({ cites }) => `cites "${cites}", which the issue does not show`), ...(tooFewArticles ? [`the issue shows ${tooFewArticles.shown} article(s), ${tooFewArticles.needed} needed`] : []), ...offPick(pickAnchor), ...(repeatsTheWeek?.repeats ? [`repeats The Week (${repeatsTheWeek.sharedRunWords} shared words in a row, similarity ${repeatsTheWeek.similarity})`] : [])].join("; ")}. ` +
            `Removed: ${JSON.stringify(removed)}`
        );
      }
      if (theWeek.debug.status !== "carried") {
        console.warn(`The Week ${theWeek.debug.status}: ${[...theWeek.debug.foreignWords.map((word) => `"${word}" is not English`), ...offPick(theWeek.debug.pickAnchor)].join("; ")}. Removed: ${JSON.stringify(theWeek.debug.removed)}`);
      }
      const omittedSections = [
        ...(theWeek.debug.status === "omitted" ? ["theWeek"] : []),
        ...carriedDebug.filter(([, { status }]) => status === "omitted").map(([section]) => section)
      ];
      const omittedReason =
        omittedSections.length > 0
          ? `Section(s) omitted because the model's text failed the section contracts, cited articles the issue does not show, was not about the Editor's Pick, repeated The Week, or had too few articles behind it: ${omittedSections.join(", ")}. See editorialWritingLayer.carriedSections and theWeek.`
          : "";
      // PR-163: an optional section left out on purpose does not make the issue
      // unsendable after a failover. Anything else that set `degraded` does.
      const optionalSectionNames = ["supportingSignals", "watchlist"];
      const optionalSectionsOmitted = omittedSections.filter((section) => optionalSectionNames.includes(section));
      const degradedOnlyOptionalSections =
        !hadPartialRepair && optionalSectionsOmitted.length > 0 && optionalSectionsOmitted.length === omittedSections.length;
      // Sections the writing layer replaced with a template on this live run.
      // supportingResources is left out: its "repair" is the same clean-up
      // every card gets, not a substitution. So is an omitted Editor's Pick.
      const templatedSections = editorialAssembly.editorialWritingLayer.templatedSections.filter(
        (section) => section !== "supportingResources" && !(section === "editorsPick" && !editorialAssembly.digest.editorsPick)
      );

      return {
        digest: editorialDigest,
        mode: ranked.provider === "openAI" ? "liveOpenAI" : ranked.provider === "groq" ? "liveGroq" : "liveGemini",
        hasOpenAIKey,
        hasGeminiKey,
        ...synthesisDebug(
          hadPartialRepair || omittedSections.length > 0,
          [partialRepairReason, omittedReason].filter(Boolean).join(" "),
          templatedSections,
          optionalSectionsOmitted,
          degradedOnlyOptionalSections
        ),
        thesisEngineEnabled,
        thesisLedgerEnabled,
        ledgerPersisted,
        thesisLedgerEntryCount: liveLedgerPreview.totalEntries,
        thesisLedgerPreview: liveLedgerPreview,
        leadSignal,
        candidateSignals,
        rejectedSignals,
        signalFormationReasons,
        evidenceSetSummary,
        evidenceFormationReasons,
        degenerateEvidenceSet,
        evidencePromotionInputCount,
        promotedEvidenceCount,
        evidenceGroups,
        editorialDeliberation,
        leadSignalSelectionReason,
        runnerUpEvidenceGroups,
        evidencePromotionRejections,
        representativeLeadEvidence,
        representativeSupportingEvidence,
        representativeSelectionReasons,
        hiddenEvidenceCount,
        hiddenEvidenceReasons,
        renderedResourceCount: editorialDigest.resources.length,
        renderedResourceTitles: editorialDigest.resources.map((resource) => resource.title),
        evidenceReasoning,
        narrativeExtraction,
        editorialBrief,
        learningRecommendation,
        ...editorialContextDebugFor(editorialDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
        ...sectionContractDebugFor(editorialDigest, leadSignal),
        editorialWritingLayer: { ...editorialAssembly.editorialWritingLayer, theWeek: theWeek.debug },
        resourceCardIntegrity: editorialAssembly.resourceCardIntegrity,
        supportingResourceRanking,
        candidateCount: candidates.length,
        filteredCandidateCount: selectionResult.qualifyingCandidateCount,
        selectedResourceCount: editorialDigest.resources.length,
        sourceResults,
        droppedArtifacts,
        pipelineCounts,
        rejectedCandidates,
        candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
        selectedPreview: previewResources(editorialDigest.resources, selectionResult.decisions),
        editorialScores: scoreEditorialCandidates(candidates),
        topicClassifications: classifyCandidatesTopics(candidates),
        editorialQualification,
        editorialRoles,
        editorialSelection: selectionResult.decisions
      };
    } catch (error) {
      const fallbackReason = getErrorMessage(error);
      console.error(`LLM ranking failed: ${fallbackReason}`);
      const providerError = error as {
        providerAttempts?: ProviderAttempt[];
        providerFailures?: ProviderFailure[];
      };
      providerAttempts = providerError.providerAttempts ?? providerAttempts;
      providerFailures = providerError.providerFailures ?? providerFailures;
      providerUsed = null;
      synthesisMode = "candidateFallback";

      const fallbackAssembly = applyRepresentativeRenderingAssembly(
        buildCandidateFallbackDigest(selectionResult),
        selectionResult,
        representativeLeadEvidence,
        representativeSupportingEvidence,
        leadSignal,
        narrativeExtraction,
        editorialBrief,
        editorialRoles,
        false
      );
      learningRecommendation = dedupeLearningRecommendation(learningRecommendation, fallbackAssembly.digest.editorsPick, fallbackAssembly.digest.resources);
      const fallbackDigest = applyLearningRecommendation(applyLeadSignal(fallbackAssembly.digest, leadSignal), learningRecommendation);
      console.log(`Daily digest mode: candidateFallback (${fallbackDigest.resources.length} resources).`);

      if (hasRenderableDigestContent(fallbackDigest)) {
        if (persist) rememberDigest(fallbackDigest);
        return {
          digest: fallbackDigest,
          mode: "candidateFallback",
          hasOpenAIKey,
          hasGeminiKey,
          ...synthesisDebug(true, fallbackReason, ["candidateFallbackDigest", "representativeRenderingAssembly"]),
          thesisEngineEnabled,
          thesisLedgerEnabled,
          ledgerPersisted,
          thesisLedgerEntryCount,
          thesisLedgerPreview,
          leadSignal,
          candidateSignals,
          rejectedSignals,
          signalFormationReasons,
          evidenceSetSummary,
          evidenceFormationReasons,
          degenerateEvidenceSet,
          evidencePromotionInputCount,
          promotedEvidenceCount,
          evidenceGroups,
          editorialDeliberation,
          leadSignalSelectionReason,
          runnerUpEvidenceGroups,
          evidencePromotionRejections,
          representativeLeadEvidence,
          representativeSupportingEvidence,
          representativeSelectionReasons,
          hiddenEvidenceCount,
          hiddenEvidenceReasons,
          renderedResourceCount: fallbackDigest.resources.length,
          renderedResourceTitles: fallbackDigest.resources.map((resource) => resource.title),
          evidenceReasoning,
          narrativeExtraction,
          editorialBrief,
          learningRecommendation,
          ...editorialContextDebugFor(fallbackDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
          ...sectionContractDebugFor(fallbackDigest, leadSignal),
          editorialWritingLayer: fallbackAssembly.editorialWritingLayer,
          resourceCardIntegrity: fallbackAssembly.resourceCardIntegrity,
          supportingResourceRanking,
          candidateCount: candidates.length,
          filteredCandidateCount: selectionResult.qualifyingCandidateCount,
          selectedResourceCount: fallbackDigest.resources.length,
          fallbackReason,
          sourceResults,
          droppedArtifacts,
          pipelineCounts,
          rejectedCandidates,
          candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
          selectedPreview: previewResources(fallbackDigest.resources, selectionResult.decisions),
          editorialScores: scoreEditorialCandidates(candidates),
          topicClassifications: classifyCandidatesTopics(candidates),
          editorialQualification,
          editorialRoles,
          editorialSelection: selectionResult.decisions
        };
      }

      if (candidatePool.length > 0) {
        const emptyDigest = applyLearningRecommendation(createEmptySelectionDigest(), learningRecommendation);
        console.error("Daily digest mode: candidateFallbackEmptySelection.");
        return {
          digest: emptyDigest,
          mode: "candidateFallbackEmptySelection",
          hasOpenAIKey,
          hasGeminiKey,
          ...synthesisDebug(true, fallbackReason, ["emptySelectionDigest"]),
          thesisEngineEnabled,
          thesisLedgerEnabled,
          ledgerPersisted,
          thesisLedgerEntryCount,
          thesisLedgerPreview,
          leadSignal,
          candidateSignals,
          rejectedSignals,
          signalFormationReasons,
          evidenceSetSummary,
          evidenceFormationReasons,
          degenerateEvidenceSet,
          evidencePromotionInputCount,
          promotedEvidenceCount,
          evidenceGroups,
          editorialDeliberation,
          leadSignalSelectionReason,
          runnerUpEvidenceGroups,
          evidencePromotionRejections,
          representativeLeadEvidence,
          representativeSupportingEvidence,
          representativeSelectionReasons,
          hiddenEvidenceCount,
          hiddenEvidenceReasons,
          renderedResourceCount,
          renderedResourceTitles,
          evidenceReasoning,
          narrativeExtraction,
          editorialBrief,
          learningRecommendation,
          ...editorialContextDebugFor(emptyDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
          ...sectionContractDebugFor(emptyDigest, leadSignal),
          ...emptyEditorialWritingLayerDebug(),
          supportingResourceRanking,
          candidateCount: candidates.length,
          filteredCandidateCount: selectionResult.qualifyingCandidateCount,
          selectedResourceCount: 0,
          fallbackReason,
          sourceResults,
          droppedArtifacts,
          pipelineCounts,
          rejectedCandidates,
          candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
          selectedPreview: [],
          editorialScores: scoreEditorialCandidates(candidates),
          topicClassifications: classifyCandidatesTopics(candidates),
          editorialQualification,
          editorialRoles,
          editorialSelection: selectionResult.decisions
        };
      }

      if (cachedDigest && !citesAnyUrl(cachedDigest, judgeRemoved)) {
        console.error("Daily digest mode: cachedDigest.");
        const cachedDigestForResponse = applyLearningRecommendation(
          digestForCurrentThesisFlag(cachedDigest, thesisEngineEnabled),
          learningRecommendation
        );
        return {
          digest: cachedDigestForResponse,
          mode: "cachedDigest",
          hasOpenAIKey,
          hasGeminiKey,
          ...synthesisDebug(true, fallbackReason, ["cachedDigest"]),
          thesisEngineEnabled,
          thesisLedgerEnabled,
          ledgerPersisted,
          thesisLedgerEntryCount,
          thesisLedgerPreview,
          leadSignal,
          candidateSignals,
          rejectedSignals,
          signalFormationReasons,
          evidenceSetSummary,
          evidenceFormationReasons,
          degenerateEvidenceSet,
          evidencePromotionInputCount,
          promotedEvidenceCount,
          evidenceGroups,
          editorialDeliberation,
          leadSignalSelectionReason,
          runnerUpEvidenceGroups,
          evidencePromotionRejections,
          representativeLeadEvidence,
          representativeSupportingEvidence,
          representativeSelectionReasons,
          hiddenEvidenceCount,
          hiddenEvidenceReasons,
          renderedResourceCount,
          renderedResourceTitles,
          evidenceReasoning,
          narrativeExtraction,
          editorialBrief,
          learningRecommendation,
          ...editorialContextDebugFor(cachedDigestForResponse, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
          ...sectionContractDebugFor(cachedDigestForResponse, leadSignal),
          ...emptyEditorialWritingLayerDebug(),
          supportingResourceRanking,
          candidateCount: candidates.length,
          filteredCandidateCount: selectionResult.qualifyingCandidateCount,
          selectedResourceCount: cachedDigestForResponse.resources.length,
          fallbackReason,
          sourceResults,
          droppedArtifacts,
          pipelineCounts,
          rejectedCandidates,
          candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
          selectedPreview: previewResources(cachedDigestForResponse.resources, selectionResult.decisions),
          editorialScores: scoreEditorialCandidates(candidates),
          topicClassifications: classifyCandidatesTopics(candidates),
          editorialQualification,
          editorialRoles,
          editorialSelection: selectionResult.decisions
        };
      }

      const emergencyFallbackDigest = applyLearningRecommendation(createEmergencyFallbackDigest(), learningRecommendation);
      return {
        digest: emergencyFallbackDigest,
        mode: "emergencyFallback",
        hasOpenAIKey,
        hasGeminiKey,
        ...synthesisDebug(true, fallbackReason, ["emergencyFallbackDigest"]),
        thesisEngineEnabled,
        thesisLedgerEnabled,
        ledgerPersisted,
        thesisLedgerEntryCount,
        thesisLedgerPreview,
        leadSignal,
        candidateSignals,
        rejectedSignals,
        signalFormationReasons,
        evidenceSetSummary,
        evidenceFormationReasons,
        degenerateEvidenceSet,
        evidencePromotionInputCount,
        promotedEvidenceCount,
        evidenceGroups,
        editorialDeliberation,
        leadSignalSelectionReason,
        runnerUpEvidenceGroups,
        evidencePromotionRejections,
        representativeLeadEvidence,
        representativeSupportingEvidence,
        representativeSelectionReasons,
        hiddenEvidenceCount,
        hiddenEvidenceReasons,
        renderedResourceCount,
        renderedResourceTitles,
        evidenceReasoning,
        narrativeExtraction,
        editorialBrief,
        learningRecommendation,
        ...editorialContextDebugFor(emergencyFallbackDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
        ...sectionContractDebugFor(emergencyFallbackDigest, leadSignal),
        ...emptyEditorialWritingLayerDebug(),
        supportingResourceRanking,
        candidateCount: candidates.length,
        filteredCandidateCount: selectionResult.qualifyingCandidateCount,
        selectedResourceCount: 0,
        fallbackReason,
        sourceResults,
        droppedArtifacts,
        pipelineCounts,
        rejectedCandidates,
        candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
        selectedPreview: [],
        editorialScores: scoreEditorialCandidates(candidates),
        topicClassifications: classifyCandidatesTopics(candidates),
        editorialQualification,
        editorialRoles,
        editorialSelection: selectionResult.decisions
      };
    }
  } catch (error) {
    const fallbackReason = getErrorMessage(error);
    console.error(`Candidate pipeline failed: ${fallbackReason}`);
    synthesisMode = "candidateFallback";

    if (candidatePool.length > 0) {
      const emptyDigest = applyLearningRecommendation(createEmptySelectionDigest(), learningRecommendation);
      console.error("Daily digest mode: candidateFallbackEmptySelection.");
      return {
        digest: emptyDigest,
        mode: "candidateFallbackEmptySelection",
        hasOpenAIKey,
        hasGeminiKey,
        ...synthesisDebug(true, fallbackReason, ["emptySelectionDigest"]),
        thesisEngineEnabled,
        thesisLedgerEnabled,
        ledgerPersisted,
        thesisLedgerEntryCount,
        thesisLedgerPreview,
        leadSignal,
        candidateSignals,
        rejectedSignals,
        signalFormationReasons,
        evidenceSetSummary,
        evidenceFormationReasons,
        degenerateEvidenceSet,
        evidencePromotionInputCount,
        promotedEvidenceCount,
        evidenceGroups,
        editorialDeliberation,
        leadSignalSelectionReason,
        runnerUpEvidenceGroups,
        evidencePromotionRejections,
        representativeLeadEvidence,
        representativeSupportingEvidence,
        representativeSelectionReasons,
        hiddenEvidenceCount,
        hiddenEvidenceReasons,
        renderedResourceCount,
        renderedResourceTitles,
        evidenceReasoning,
        narrativeExtraction,
        editorialBrief,
        learningRecommendation,
        ...editorialContextDebugFor(emptyDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
        ...sectionContractDebugFor(emptyDigest, leadSignal),
        ...emptyEditorialWritingLayerDebug(),
        supportingResourceRanking,
        candidateCount: candidates.length,
        filteredCandidateCount: selectionResult.qualifyingCandidateCount,
        selectedResourceCount: 0,
        fallbackReason,
        sourceResults,
        droppedArtifacts,
        pipelineCounts,
        rejectedCandidates,
        candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
        selectedPreview: [],
        editorialScores: scoreEditorialCandidates(candidates),
        topicClassifications: classifyCandidatesTopics(candidates),
        editorialQualification,
        editorialRoles,
        editorialSelection: selectionResult.decisions
      };
    }

    if (cachedDigest && !citesAnyUrl(cachedDigest, judgeRemoved)) {
      console.error("Daily digest mode: cachedDigest.");
      const cachedDigestForResponse = applyLearningRecommendation(
        digestForCurrentThesisFlag(cachedDigest, thesisEngineEnabled),
        learningRecommendation
      );
      return {
        digest: cachedDigestForResponse,
        mode: "cachedDigest",
        hasOpenAIKey,
        hasGeminiKey,
        ...synthesisDebug(true, fallbackReason, ["cachedDigest"]),
        thesisEngineEnabled,
        thesisLedgerEnabled,
        ledgerPersisted,
        thesisLedgerEntryCount,
        thesisLedgerPreview,
        leadSignal,
        candidateSignals,
        rejectedSignals,
        signalFormationReasons,
        evidenceSetSummary,
        evidenceFormationReasons,
        degenerateEvidenceSet,
        evidencePromotionInputCount,
        promotedEvidenceCount,
        evidenceGroups,
        editorialDeliberation,
        leadSignalSelectionReason,
        runnerUpEvidenceGroups,
        evidencePromotionRejections,
        representativeLeadEvidence,
        representativeSupportingEvidence,
        representativeSelectionReasons,
        hiddenEvidenceCount,
        hiddenEvidenceReasons,
        renderedResourceCount,
        renderedResourceTitles,
        evidenceReasoning,
        narrativeExtraction,
        editorialBrief,
        learningRecommendation,
        ...editorialContextDebugFor(cachedDigestForResponse, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
        ...sectionContractDebugFor(cachedDigestForResponse, leadSignal),
        ...emptyEditorialWritingLayerDebug(),
        supportingResourceRanking,
        candidateCount: candidates.length,
        filteredCandidateCount: selectionResult.qualifyingCandidateCount,
        selectedResourceCount: cachedDigestForResponse.resources.length,
        fallbackReason,
        sourceResults,
        droppedArtifacts,
        pipelineCounts,
        rejectedCandidates,
        candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
        selectedPreview: previewResources(cachedDigestForResponse.resources, selectionResult.decisions),
        editorialScores: scoreEditorialCandidates(candidates),
        topicClassifications: classifyCandidatesTopics(candidates),
        editorialQualification,
        editorialRoles,
        editorialSelection: selectionResult.decisions
      };
    }

    console.error("Daily digest mode: emergencyFallback.");
    const emergencyFallbackDigest = applyLearningRecommendation(createEmergencyFallbackDigest(), learningRecommendation);
    return {
      digest: emergencyFallbackDigest,
      mode: "emergencyFallback",
      hasOpenAIKey,
      hasGeminiKey,
      ...synthesisDebug(true, fallbackReason, ["emergencyFallbackDigest"]),
      thesisEngineEnabled,
      thesisLedgerEnabled,
      ledgerPersisted,
      thesisLedgerEntryCount,
      thesisLedgerPreview,
      leadSignal,
      candidateSignals,
      rejectedSignals,
      signalFormationReasons,
      evidenceSetSummary,
      evidenceFormationReasons,
      degenerateEvidenceSet,
      evidencePromotionInputCount,
      promotedEvidenceCount,
      evidenceGroups,
      editorialDeliberation,
      leadSignalSelectionReason,
      runnerUpEvidenceGroups,
      evidencePromotionRejections,
      representativeLeadEvidence,
      representativeSupportingEvidence,
      representativeSelectionReasons,
      hiddenEvidenceCount,
      hiddenEvidenceReasons,
      renderedResourceCount,
      renderedResourceTitles,
      evidenceReasoning,
      narrativeExtraction,
      editorialBrief,
      learningRecommendation,
      ...editorialContextDebugFor(emergencyFallbackDigest, leadSignal, representativeLeadEvidence, representativeSupportingEvidence),
      ...sectionContractDebugFor(emergencyFallbackDigest, leadSignal),
      ...emptyEditorialWritingLayerDebug(),
      supportingResourceRanking,
      candidateCount: candidates.length,
      filteredCandidateCount: selectionResult.qualifyingCandidateCount,
      selectedResourceCount: 0,
      fallbackReason,
      sourceResults,
      droppedArtifacts,
      pipelineCounts,
      rejectedCandidates,
      candidatesPreview: previewCandidates(candidatePool, selectionResult.decisions),
      selectedPreview: [],
      editorialScores: scoreEditorialCandidates(candidates),
      topicClassifications: classifyCandidatesTopics(candidates),
      editorialQualification,
      editorialRoles,
      editorialSelection: selectionResult.decisions
    };
  }
}
