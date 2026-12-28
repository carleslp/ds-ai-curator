import { firstMatchingTerm, hasAnyTerm, matchesTerm } from "./termMatch.js";

// Terms that prove Design System relevance on their own.
//
// Words such as tokens, accessibility, governance, documentation, react, api,
// schema or agent are deliberately absent: they are common outside Design
// Systems, so they count only when one of these is also present.
export const designSystemAnchors = [
  "design system",
  "component library",
  "pattern library",
  "ui library",
  "ui kit",
  "design token",
  "color token",
  "colour token",
  "component token",
  "semantic token",
  "style dictionary",
  "tokens studio",
  "dtcg",
  "storybook",
  "code connect",
  "figma2code",
  "figma",
  "design-to-code",
  "mockups to code",
  "ui code generation",
  "component generation",
  "component api",
  "component metadata",
  "component manifest",
  "ui component",
  "design qa",
  "visual regression"
];

// "tokens" as LLM usage or credentials, not as design decisions. The lookbehind
// keeps "design token usage" and similar intact.
const otherTokenKinds =
  "llm|context|input|output|prompt|completion|reasoning|cached|auth|authentication|access|api|jwt|bearer|refresh|session|security";
const nonDesignTokens = new RegExp(
  `\\b(?:${otherTokenKinds})[\\s-]+tokens?\\b|\\b(?:million|billion|\\d+[km]?)[\\s-]+tokens?\\b(?=[\\s-]+(?:context|window|limit))|` +
    `(?<!\\b(?:design|color|colour|component|semantic)[\\s-])\\btokens?[\\s-]+(?:windows?|limits?|budgets?|usage|costs?|pricing|per[\\s-]+second)\\b`,
  "gi"
);

export function withoutNonDesignTokens(text: string): string {
  return text.replace(nonDesignTokens, " ");
}

// Teams usually write just "tokens"; styling vocabulary shows which kind.
const stylingContext = ["css variable", "custom property", "theming", "typography", "multi-brand", "dark mode"];

export function designSystemAnchorIn(text: string): string {
  const cleaned = withoutNonDesignTokens(text);
  const anchor = firstMatchingTerm(cleaned, designSystemAnchors);
  if (anchor) return anchor;
  return matchesTerm(cleaned, "token") && hasAnyTerm(cleaned, stylingContext) ? "design token" : "";
}

export function hasDesignSystemAnchor(text: string): boolean {
  return designSystemAnchorIn(text) !== "";
}

// Stricter: "Figma" alone also appears in company news and in an unrelated
// music-retrieval paper, so it cannot overrule a veto.
export function hasExplicitDesignSystemAnchor(text: string): boolean {
  return hasDesignSystemAnchor(text.replace(/\bfigma\b/gi, " "));
}
