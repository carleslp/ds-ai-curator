import { cleanText } from "./textUtils.js";

const scoredBodyLength = 500;

// Feeds put a whole article in rawText, so long items matched more keywords than
// short ones about the same thing. Gates read only the opening; rawText itself is
// left intact for the writer.
export function scoredRawText(rawText: string): string {
  const text = cleanText(rawText);
  if (text.length <= scoredBodyLength) return text;
  const cut = text.lastIndexOf(" ", scoredBodyLength);
  return text.slice(0, cut > 0 ? cut : scoredBodyLength);
}
