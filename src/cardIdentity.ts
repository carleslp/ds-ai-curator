import { citesSource } from "./carriedSections.js";
import type { CandidateResource } from "./collectCandidates.js";
import { curatedSources } from "./sources.js";
import { cleanText } from "./textUtils.js";

// Whether a card the model wrote is about one article: the one its URL names.

const words = (value: string) => cleanText(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// "A title | Site name" and "A title" are the same title.
const withoutSuffix = (title: string) => cleanText(title).replace(/\s+[|–—-]\s+[^|–—]+$/, "");

export function sameName(left: string, right: string): boolean {
  return words(left) === words(right);
}

export function titleBelongsTo(title: string, own: CandidateResource, others: readonly CandidateResource[]): boolean {
  if (sameName(title, own.title)) return true;
  if (others.some((other) => sameName(title, other.title))) return false;
  return sameName(withoutSuffix(title), withoutSuffix(own.title));
}

// "By Jane Doe" at the start of the text or after a separator, or closing a title.
const byline = /(?:^|[.|·–—]\s*)(?:(?:[Ww]ritten |[Pp]osted |[Ww]ords )?[Bb]y|BY)\s+(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+){1,2})(?=\s*(?:[.,|·•–—]|$|on\b))/gu;
const titleByline = /\bby\s+(\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+){1,2})$/u;
// "Built by Design Systems" names no one.
const notAPerson = /\b(design|systems?|tokens?|components?|agents?|ai|figma|storybook|react|github|google|the|our|your)\b/i;

function authorsOf({ title, snippet, rawText }: CandidateResource): string[] {
  const found = [snippet, rawText].flatMap((text) => [...cleanText(text).matchAll(byline)].map((match) => match[1]));
  const inTitle = cleanText(title).match(titleByline)?.[1];
  return [...found, ...(inTitle ? [inTitle] : [])].filter((name) => !notAPerson.test(name));
}

function mentions(text: string, name: string): boolean {
  return ` ${words(text)} `.includes(` ${words(name)} `);
}

function namesOf(candidate: CandidateResource, text: string): string[] {
  const { source, url } = candidate;
  // Vendors are also products (Claude Code, GitHub Copilot), and one word can be
  // plain language (Sidebar), so those count only when cited as a source.
  const isVendor = (curatedSources.find(({ name }) => name === source)?.category ?? "Official") === "Official";
  const onSight = !isVendor && words(source).includes(" ");
  const firstWord = source.split(" ")[0];
  const isSiteName = !isVendor && new URL(url).hostname.split(".").at(-2) === firstWord.toLowerCase();
  return [
    ...(onSight ? mentions(text, source) : citesSource(text, source)) ? [source] : [],
    ...(isSiteName && citesSource(text, firstWord) ? [firstWord] : []),
    ...authorsOf(candidate).filter((name) => mentions(text, name))
  ];
}

// The publisher or author of another article that `text` names, although nothing
// the model was given about this article does.
export function foreignName(text: string, own: CandidateResource, others: readonly CandidateResource[]): string | undefined {
  const { sourceExcerpts = [] } = own as { sourceExcerpts?: string[] };
  const ownText = [own.title, own.source, own.snippet, own.cleanSummary, own.rawText, ...sourceExcerpts].join(" | ");
  return others.flatMap((other) => namesOf(other, text)).find((name) => !mentions(ownText, name));
}
