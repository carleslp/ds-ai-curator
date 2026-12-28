// Reader copy is English. A live Signal read "Brad Frost reports that veinte
// websites operate ...": the model changed language for one word.
//
// This is a short list of frequent Spanish, Catalan, French and German words, not
// a language detector. A word is listed only when it is not an English word, not
// part of a phrase used in English and not a usual name. Left out for that reason:
//   y, con, para, sin, sobre, sus, dos, tres, quince (Spanish)
//   et, est, des, pour, sans, mais, plus, aux, deux, trois, onze, neuf (French)
//   sense, trenta (Catalan), die, der, war, hat, elf (German)
//   cinco, siete, ocho, diez, doce, del, de, la, el, le, en, no, me, son
// Text in one of these languages nearly always has a listed word too.

// Matched in lower case only: "Los Angeles", "Las Vegas" and "MIT" are names.
export const foreignFunctionWords: readonly string[] = [
  // Spanish
  "los", "las", "una", "unos", "unas", "que", "por", "porque", "pero", "desde", "hasta", "cuando", "donde", "como",
  "muy", "más", "también", "según", "está", "están", "este", "esta", "nuestro", "nuestra",
  // Catalan
  "amb", "dels", "aquest", "aquesta", "perquè", "també", "però", "més", "són", "què",
  // French
  "une", "les", "avec", "dans", "vous", "sont", "cette", "leur", "selon", "très", "être",
  // German
  "und", "mit", "das", "nicht", "eine", "einen", "einem", "einer", "für", "auch", "oder", "sind", "wird", "werden", "wurde", "durch", "sich"
];

// Matched in any case, because a number can open a sentence.
export const foreignNumberWords: readonly string[] = [
  // Spanish
  "cuatro", "nueve", "trece", "catorce", "veinte", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa",
  // Catalan
  "dues", "vuit", "vint", "quaranta", "cinquanta",
  // French
  "quatre", "cinq", "huit", "douze", "treize", "quatorze", "vingt", "trente", "quarante", "cinquante", "soixante",
  // German
  "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "zwölf", "zwanzig", "dreißig", "vierzig", "fünfzig", "hundert"
];

const wholeWord = (words: readonly string[], flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_-])(?:${words.join("|")})(?![\\p{L}\\p{N}\\p{M}_-])`, flags);
const patterns = [wholeWord(foreignFunctionWords, "gu"), wholeWord(foreignNumberWords, "giu")];

// `names` are titles and sources, which are printed as published.
export function foreignWordsIn(value: string, names: readonly string[] = []): string[] {
  const text = names
    .map((name) => name.trim().normalize("NFC"))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .reduce((rest, name) => rest.split(name).join(" | "), value.normalize("NFC"));
  return [...new Set(patterns.flatMap((pattern) => [...text.matchAll(pattern)].map(([word]) => word.toLowerCase())))];
}
