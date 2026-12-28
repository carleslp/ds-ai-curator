// Article body extraction for shortlisted candidates (PR-83).
//
// Dependency-free: a small tolerant HTML tokenizer builds a tree, boilerplate is
// pruned, and the best content container is chosen by how much real prose it
// holds relative to everything else inside it. Only server-rendered HTML can be
// read; pages that build their content in the browser yield nothing useful.

export const MAX_BODY_CHARS = 6000;
const MAX_HTML_CHARS = 2_000_000;
const MAX_DEPTH = 400;

export type ExtractMethod =
  | "article"
  | "main"
  | "role-main"
  | "p-cluster"
  | "json-ld"
  | "og-description"
  | "github-release"
  | "arxiv-abstract"
  | "blocked"
  | "pdf-skipped"
  | "none";

export interface ExtractedArticle {
  text: string;
  title?: string;
  method: ExtractMethod;
  truncated: boolean;
  /** YYYY-MM-DD, when the page states when it was first published. */
  publishedDate?: string;
  /** Only with method 'blocked': which kind of wall was detected. */
  blockedReason?: "js-required" | "bot-wall" | "paywall";
}

// ---------------------------------------------------------------------------
// Entities and whitespace
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  sbquo: "‚", bdquo: "„", laquo: "«", raquo: "»", bull: "•", middot: "·", copy: "©",
  reg: "®", trade: "™", times: "×", divide: "÷", euro: "€", pound: "£", yen: "¥",
  cent: "¢", deg: "°", plusmn: "±", micro: "µ", para: "¶", sect: "§", dagger: "†",
  rarr: "→", larr: "←", uarr: "↑", darr: "↓", harr: "↔", infin: "∞", ne: "≠",
  le: "≤", ge: "≥", shy: "", zwj: "", zwnj: "", thinsp: " ", ensp: " ", emsp: " ",
  agrave: "à", aacute: "á", acirc: "â", atilde: "ã", auml: "ä", aring: "å", ccedil: "ç",
  egrave: "è", eacute: "é", ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í", icirc: "î",
  iuml: "ï", ntilde: "ñ", ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ", ouml: "ö",
  ugrave: "ù", uacute: "ú", ucirc: "û", uuml: "ü", yacute: "ý", szlig: "ß",
  Agrave: "À", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  Ntilde: "Ñ", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", Ccedil: "Ç"
};

export function decodeEntities(input: string): string {
  if (!input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
      return String.fromCodePoint(code);
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : whole;
  });
}

function collapse(text: string): string {
  return text.replace(/[\u200b\u200c\u200d\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Tolerant HTML tree
// ---------------------------------------------------------------------------

interface TextNode {
  kind: "text";
  text: string;
  raw: boolean;
  norm?: string;
}

interface ElementNode {
  kind: "el";
  tag: string;
  attrs: Record<string, string>;
  children: Child[];
  total: number;
  link: number;
  prose: number;
  dropped: boolean;
}

type Child = TextNode | ElementNode;

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW_TAGS = new Set(["script", "style", "noscript", "textarea", "title", "template", "iframe"]);
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins",
  "kbd", "label", "mark", "q", "s", "samp", "small", "span", "strike", "strong", "sub", "sup", "time", "tt", "u", "var"
]);
const P_CLOSERS = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figure", "footer", "form",
  "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "menu", "nav", "ol", "p", "pre", "section", "table", "ul"
]);
const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "body", "caption", "center", "dd", "details", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "html",
  "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul"
]);

function makeEl(tag: string, attrs: Record<string, string>): ElementNode {
  return { kind: "el", tag, attrs, children: [], total: 0, link: 0, prose: 0, dropped: false };
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const name = m[1].toLowerCase();
    if (name in attrs) continue;
    attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function closeUp(stack: ElementNode[], names: Set<string>, stop: (tag: string) => boolean): void {
  for (let i = stack.length - 1; i > 0; i--) {
    const tag = stack[i].tag;
    if (names.has(tag)) {
      stack.length = i;
      return;
    }
    if (stop(tag)) return;
  }
}

const P_ONLY = new Set(["p"]);
const LI_ONLY = new Set(["li"]);
const DD_DT = new Set(["dd", "dt"]);
const TR_ONLY = new Set(["tr"]);
const TD_TH = new Set(["td", "th"]);

function impliedClose(stack: ElementNode[], tag: string): void {
  if (P_CLOSERS.has(tag)) closeUp(stack, P_ONLY, (t) => !INLINE_TAGS.has(t));
  if (tag === "li") closeUp(stack, LI_ONLY, (t) => t === "ul" || t === "ol" || t === "menu");
  else if (tag === "dd" || tag === "dt") closeUp(stack, DD_DT, (t) => t === "dl");
  else if (tag === "tr") closeUp(stack, TR_ONLY, (t) => t === "table");
  else if (tag === "td" || tag === "th") closeUp(stack, TD_TH, (t) => t === "tr" || t === "table");
}

function parseHtml(html: string): ElementNode {
  const root = makeEl("#root", Object.create(null));
  const stack: ElementNode[] = [root];
  const tagRe =
    /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>|<\?[^>]*>|<\/([a-zA-Z][^\s>/]*)[^>]*>|<([a-zA-Z][^\s>/]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const top = () => stack[stack.length - 1];
  const addText = (raw: string) => {
    if (!raw) return;
    top().children.push({ kind: "text", text: decodeEntities(raw), raw: false });
  };

  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    if (m.index > last) addText(html.slice(last, m.index));
    last = tagRe.lastIndex;

    if (m[1]) {
      const tag = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (!m[2]) continue; // comment, doctype, CDATA, processing instruction

    const tag = m[2].toLowerCase();
    const attrSource = m[3] ?? "";
    const selfClosing = /\/\s*$/.test(attrSource);
    impliedClose(stack, tag);
    const el = makeEl(tag, parseAttrs(attrSource));
    top().children.push(el);

    if (RAW_TAGS.has(tag) && !selfClosing) {
      const closeRe = new RegExp(`</${tag}(?=[\\s>/])`, "ig");
      closeRe.lastIndex = tagRe.lastIndex;
      const close = closeRe.exec(html);
      const rawEnd = close ? close.index : html.length;
      el.children.push({ kind: "text", text: html.slice(tagRe.lastIndex, rawEnd), raw: true });
      let after = rawEnd;
      if (close) {
        const gt = html.indexOf(">", rawEnd);
        after = gt < 0 ? html.length : gt + 1;
      }
      tagRe.lastIndex = after;
      last = after;
      continue;
    }
    if (VOID_TAGS.has(tag) || selfClosing) continue;
    if (stack.length < MAX_DEPTH) stack.push(el);
  }
  if (last < html.length) addText(html.slice(last));
  return root;
}

function walk(el: ElementNode, visit: (node: ElementNode) => void): void {
  visit(el);
  for (const child of el.children) if (child.kind === "el") walk(child, visit);
}

function findAll(root: ElementNode, pred: (el: ElementNode) => boolean): ElementNode[] {
  const out: ElementNode[] = [];
  walk(root, (el) => {
    if (pred(el)) out.push(el);
  });
  return out;
}

function findFirst(root: ElementNode, pred: (el: ElementNode) => boolean): ElementNode | undefined {
  let found: ElementNode | undefined;
  const visit = (el: ElementNode): void => {
    if (found) return;
    if (pred(el)) {
      found = el;
      return;
    }
    for (const child of el.children) if (child.kind === "el") visit(child);
  };
  visit(root);
  return found;
}

function hasDescendant(el: ElementNode, pred: (el: ElementNode) => boolean): boolean {
  for (const child of el.children) {
    if (child.kind !== "el") continue;
    if (pred(child) || hasDescendant(child, pred)) return true;
  }
  return false;
}

/** All text of an element, including raw text nodes, entity-decoded and collapsed. */
function plainText(el: ElementNode): string {
  const parts: string[] = [];
  const visit = (node: ElementNode) => {
    for (const child of node.children) {
      if (child.kind === "text") parts.push(child.raw ? decodeEntities(child.text) : child.text);
      else if (child.tag !== "script" && child.tag !== "style") visit(child);
    }
  };
  visit(el);
  return collapse(parts.join(" "));
}

function classList(el: ElementNode): string[] {
  return ((el.attrs.class ?? "") + " " + (el.attrs.id ?? "")).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Boilerplate pruning and prose statistics
// ---------------------------------------------------------------------------

const ALWAYS_DROP_TAGS = new Set([
  "script", "style", "noscript", "template", "svg", "canvas", "iframe", "object", "embed", "button", "select",
  "textarea", "input", "dialog", "figcaption", "head", "title", "meta", "link", "audio", "video", "picture", "map", "menu"
]);
// Dropped unless they wrap the main content (some sites put everything in one <form> or <header>).
const LANDMARK_DROP_TAGS = new Set(["nav", "header", "footer", "aside"]);
const DROP_ROLES = new Set(["navigation", "banner", "contentinfo", "complementary", "dialog", "alertdialog", "search", "menu", "menubar"]);
// Class/id words that mark cookie banners, share widgets, related-post blocks, comments, ads and menus.
const NOISE_TOKENS = new Set([
  "cookie", "cookies", "consent", "gdpr", "onetrust", "share", "sharing", "sharedaddy", "social", "addthis",
  "newsletter", "subscribe", "signup", "paywall", "related", "relatedposts", "recommended", "trending", "outbrain",
  "taboola", "breadcrumb", "breadcrumbs", "comment", "comments", "sidebar", "popup", "modal", "ad", "ads", "advert",
  "advertisement", "adsbygoogle", "nav", "navbar", "navigation", "menu", "skip"
]);
const PROSE_TAGS = new Set(["p", "li", "blockquote", "pre", "dd"]);
const GENERIC_PROSE_TAGS = new Set(["div", "section", "article", "main", "td", "center"]);
const LINK_PRUNE_TAGS = new Set(["ul", "ol", "li", "div", "section", "table", "tr", "td", "dl", "p"]);
const NEVER_PRUNE = new Set(["html", "body", "article", "main", "#root"]);

function normText(node: TextNode): string {
  if (node.norm === undefined) node.norm = node.raw ? "" : collapse(node.text);
  return node.norm;
}

function isHidden(el: ElementNode): boolean {
  if ("hidden" in el.attrs) return true;
  if (el.attrs["aria-hidden"] === "true") return true;
  const style = el.attrs.style;
  return !!style && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
}

function wrapsMainContent(el: ElementNode, allowArticle: boolean): boolean {
  return hasDescendant(
    el,
    (d) =>
      d.tag === "main" ||
      d.attrs.role === "main" ||
      d.tag === "h1" ||
      d.attrs.itemprop === "articleBody" ||
      (allowArticle && d.tag === "article")
  );
}

function clearStats(el: ElementNode, dropped: boolean): void {
  el.total = 0;
  el.link = 0;
  el.prose = 0;
  el.dropped = dropped;
}

function analyze(el: ElementNode, inLink: boolean, lenient: boolean): void {
  clearStats(el, false);
  const tag = el.tag;
  if (ALWAYS_DROP_TAGS.has(tag) || isHidden(el)) return void clearStats(el, true);
  if ((LANDMARK_DROP_TAGS.has(tag) || DROP_ROLES.has(el.attrs.role ?? "")) && !wrapsMainContent(el, false)) {
    return void clearStats(el, true);
  }

  const linked = inLink || tag === "a";
  let total = 0;
  let link = 0;
  let prose = 0;
  let blockChild = false;
  for (const child of el.children) {
    if (child.kind === "text") {
      const n = normText(child).length;
      total += n;
      if (linked) link += n;
      continue;
    }
    analyze(child, linked, lenient);
    if (child.dropped) continue;
    total += child.total;
    link += child.link;
    prose += child.prose;
    if (BLOCK_TAGS.has(child.tag)) blockChild = true;
  }
  el.total = total;
  el.link = link;

  if (prose === 0 && total > 0 && link / total < 0.5) {
    if (PROSE_TAGS.has(tag)) {
      if (total >= (tag === "li" ? 25 : 40)) prose = total;
    } else if (lenient && GENERIC_PROSE_TAGS.has(tag) && !blockChild && total >= 80) {
      prose = total;
    }
  }
  el.prose = prose;

  // Link farms: menus, tag clouds, "more stories" lists without a real paragraph in them.
  if (LINK_PRUNE_TAGS.has(tag) && !NEVER_PRUNE.has(tag) && total > 0 && prose === 0 && link / total >= 0.65) {
    return void clearStats(el, true);
  }

  // Class/id based noise: cookie banners, share bars, related posts, comments, ads.
  if (!NEVER_PRUNE.has(tag) && el.attrs.role !== "main") {
    const tokens = classList(el).filter((t) => NOISE_TOKENS.has(t));
    if (tokens.length > 0) {
      const commentsOnly = tokens.every((t) => t === "comment" || t === "comments");
      const allowArticle = tokens.every((t) => t === "sidebar");
      if (commentsOnly || !wrapsMainContent(el, allowArticle)) return void clearStats(el, true);
    }
  }
  // <form> is dropped too, unless it is an ASP.NET-style wrapper around the whole page.
  if (tag === "form" && el.prose < 800) return void clearStats(el, true);
}

// ---------------------------------------------------------------------------
// Rendering text
// ---------------------------------------------------------------------------

const BOILERPLATE_LINE =
  /^(advertisement|sponsored content|skip to (main )?content|back to top|click to share.*|share this:?|leave a (reply|comment)|read more|continue reading|related posts?:?|like this:?|loading\.\.\.|print|tweet|share|email|pin it)$/i;
const MAX_PRE_CHARS = 400;

function renderParagraphs(root: ElementNode): string[] {
  const paragraphs: string[] = [];
  let current = "";
  const flush = () => {
    const text = collapse(current);
    current = "";
    if (text && text !== "-") paragraphs.push(text);
  };
  const visit = (node: ElementNode) => {
    for (const child of node.children) {
      if (child.kind === "text") {
        if (!child.raw) current += child.text;
        continue;
      }
      if (child.dropped) continue;
      if (child.tag === "br") {
        current += " ";
        continue;
      }
      if (child.tag === "pre") {
        flush();
        const code = plainPre(child);
        if (code && code.length <= MAX_PRE_CHARS) paragraphs.push(code);
        continue;
      }
      const block = BLOCK_TAGS.has(child.tag);
      if (block) flush();
      if (child.tag === "li") current = "- ";
      visit(child);
      if (block) flush();
    }
  };
  visit(root);
  flush();
  return paragraphs;
}

function plainPre(el: ElementNode): string {
  const parts: string[] = [];
  walk(el, (node) => {
    for (const child of node.children) if (child.kind === "text") parts.push(child.text);
  });
  return parts.join("").replace(/\u00a0/g, " ").replace(/[ \t]+$/gm, "").trim();
}

function finishParagraphs(paragraphs: string[], title?: string): string {
  const out: string[] = [];
  for (const p of paragraphs) {
    if (BOILERPLATE_LINE.test(p)) continue;
    if (out.length > 0 && out[out.length - 1] === p) continue;
    out.push(p);
  }
  if (title && out.length > 1 && collapse(out[0]).toLowerCase() === collapse(title).toLowerCase()) out.shift();
  return out.join("\n\n");
}

/** Cap at MAX_BODY_CHARS, cutting at a sentence boundary where one exists in the back half. */
export function capText(text: string, max = MAX_BODY_CHARS): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const window = text.slice(0, max + 1);
  const floor = Math.floor(max * 0.5);
  let cut = -1;
  const sentenceEnd = /[.!?…]["'”’)\]]*(?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = sentenceEnd.exec(window))) {
    const end = m.index + m[0].length;
    if (end <= max) cut = end;
  }
  if (cut >= floor) return { text: text.slice(0, cut).trim(), truncated: true };
  const para = window.lastIndexOf("\n\n", max);
  if (para >= floor) return { text: text.slice(0, para).trim(), truncated: true };
  const space = window.lastIndexOf(" ", max - 1);
  const end = space >= floor ? space : max - 1;
  return { text: text.slice(0, end).trimEnd() + "…", truncated: true };
}

// ---------------------------------------------------------------------------
// Metadata, JSON-LD, titles
// ---------------------------------------------------------------------------

function collectMeta(root: ElementNode): Record<string, string> {
  const meta: Record<string, string> = Object.create(null);
  walk(root, (el) => {
    if (el.tag !== "meta") return;
    const key = (el.attrs.property ?? el.attrs.name ?? el.attrs.itemprop ?? "").toLowerCase();
    const content = el.attrs.content;
    if (key && content && !(key in meta)) meta[key] = collapse(content);
  });
  return meta;
}

const ARTICLE_TYPE = /(Article|BlogPosting|Report|NewsArticle|TechArticle|ScholarlyArticle)/;

function collectJsonLd(root: ElementNode): { body?: string; headline?: string; dates: string[] } {
  let body: string | undefined;
  let headline: string | undefined;
  const dates: string[] = [];
  const scripts = findAll(root, (el) => el.tag === "script" && /ld\+json/i.test(el.attrs.type ?? ""));
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) return void value.forEach((v) => visit(v, depth + 1));
    const obj = value as Record<string, unknown>;
    const type = obj["@type"];
    const typeText = Array.isArray(type) ? type.join(",") : typeof type === "string" ? type : "";
    if (ARTICLE_TYPE.test(typeText)) {
      if (typeof obj.articleBody === "string" && (!body || obj.articleBody.length > body.length)) body = obj.articleBody;
      if (!headline && typeof obj.headline === "string") headline = obj.headline;
      if (typeof obj.datePublished === "string") dates.push(obj.datePublished);
    }
    for (const v of Object.values(obj)) visit(v, depth + 1);
  };
  for (const script of scripts) {
    const raw = script.children.map((c) => (c.kind === "text" ? c.text : "")).join("").trim();
    try {
      visit(JSON.parse(raw), 0);
    } catch {
      /* malformed JSON-LD is common; ignore it */
    }
  }
  return { body, headline, dates };
}

// Only a full, plausible day counts: "2026-03" would invent one, "PT5M" is a
// duration, and some templates print 1970-01-01 for "unknown".
function publishedDay(value: string | undefined): string | undefined {
  const text = collapse(value ?? "");
  const isoDay = /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0];
  if (!isoDay && !/\b\d{1,2}\b.*\b20\d\d\b/.test(text)) return undefined;
  const time = Date.parse(isoDay ?? text);
  if (Number.isNaN(time)) return undefined;
  const day = new Date(time).toISOString().slice(0, 10);
  return day >= "2000-01-01" && (!isoDay || day === isoDay) ? day : undefined;
}

/** The one day all values agree on. Several different days are ambiguous. */
function agreedDay(values: (string | undefined)[]): string | undefined {
  const days = new Set(values.map(publishedDay).filter(Boolean));
  return days.size === 1 ? [...days][0] : undefined;
}

// <time> elements of the article itself: not those in menus, related-post cards
// or comments, which carry other dates.
function articleTimes(root: ElementNode): ElementNode[] {
  const hasHeading = (el: ElementNode) => hasDescendant(el, (d) => d.tag === "h1");
  const scope =
    findFirst(root, (el) => el.tag === "article" && hasHeading(el)) ?? findFirst(root, (el) => el.tag === "main" && hasHeading(el)) ?? root;
  const times: ElementNode[] = [];
  const visit = (el: ElementNode): void => {
    for (const child of el.children) {
      if (child.kind !== "el" || ["nav", "aside", "footer"].includes(child.tag)) continue;
      if (child.tag === "article" && scope !== root && !hasHeading(child)) continue;
      if (child.tag === "time" && child.attrs.datetime) times.push(child);
      visit(child);
    }
  };
  visit(scope);
  return times;
}

function publishedDateOf(root: ElementNode, meta: Record<string, string>, ldDates: string[]): string | undefined {
  for (const key of ["article:published_time", "og:article:published_time", "og:published_time", "datepublished"]) {
    const day = publishedDay(meta[key]);
    if (day) return day;
  }
  const times = articleTimes(root);
  const marked = times.filter((el) => /datePublished/i.test(el.attrs.itemprop ?? "") || "pubdate" in el.attrs);
  const daysOf = (elements: ElementNode[]) => agreedDay(elements.map((el) => el.attrs.datetime));
  return agreedDay(ldDates) ?? daysOf(marked) ?? daysOf(times);
}

function jsonLdBodyToText(body: string): string {
  const withBreaks = body.replace(/<\s*(?:br\s*\/?|\/p|\/div|\/li|\/h[1-6])\s*>/gi, "\n\n").replace(/<[^>]*>/g, " ");
  return decodeEntities(withBreaks)
    .split(/\n+/)
    .map(collapse)
    .filter(Boolean)
    .join("\n\n");
}

function cleanTitle(raw: string): string {
  const title = collapse(raw);
  const m = title.match(/^(.{10,}?)\s+[|–—-]\s+[^|–—-]{2,40}$/);
  return (m ? m[1] : title).slice(0, 200);
}

function pickTitle(root: ElementNode, meta: Record<string, string>, ldHeadline: string | undefined, rawTitle: string): string | undefined {
  const h1 = findFirst(root, (el) => el.tag === "h1");
  const candidates = [meta["og:title"], h1 ? plainText(h1) : undefined, ldHeadline, meta["twitter:title"], rawTitle ? cleanTitle(rawTitle) : undefined];
  for (const c of candidates) {
    const t = c ? collapse(c) : "";
    if (t) return t.slice(0, 200);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Interstitial / paywall / bot-wall detection
// ---------------------------------------------------------------------------

const STRONG_TITLE =
  /^(just a moment|attention required|access denied|403 forbidden|forbidden|error 403|are you (a )?(robot|human)|robot check|security check|please verify|verify you are human|pardon our interruption|checking your browser|one more step|ddos protection|human verification|bot verification|request blocked|you have been blocked)/i;
const JS_PHRASES = [
  "enable javascript", "javascript is required", "javascript must be enabled", "requires javascript",
  "turn javascript on", "javascript is disabled", "javascript is not enabled"
];
const BOT_PHRASES = [
  "verify you are human", "verify you are a human", "are you a robot", "not a robot", "security check",
  "checking your browser", "unusual traffic", "automated queries", "access denied", "request blocked",
  "just a moment", "captcha", "403 forbidden"
];
const PAYWALL_PHRASES = [
  "subscribe to continue", "subscribe to read", "to continue reading", "subscribers only", "for subscribers",
  "this content is for members", "sign in to continue", "log in to continue", "create a free account to continue",
  "free article limit", "unlock this article", "already a subscriber"
];
const CHALLENGE_MARKERS =
  /cf-challenge|challenge-platform|cf-browser-verification|id="challenge-form"|g-recaptcha|h-captcha|hcaptcha\.com|captcha-delivery\.com|px-captcha|perimeterx|\/cdn-cgi\/challenge/;
const SHORT_BODY = 1000;
const SHORT_PAGE = 2500;

function visibleText(root: ElementNode): string {
  const parts: string[] = [];
  const visit = (el: ElementNode) => {
    if (el.tag === "script" || el.tag === "style" || el.tag === "template") return;
    for (const child of el.children) {
      if (child.kind === "text") {
        parts.push(el.tag === "noscript" ? child.text.replace(/<[^>]*>/g, " ") : child.text);
      } else visit(child);
    }
  };
  visit(root);
  return collapse(decodeEntities(parts.join(" "))).toLowerCase().replace(/[’‘]/g, "'");
}

function detectWall(
  rawTitle: string,
  visible: string,
  htmlLower: string,
  bodyLength: number
): ExtractedArticle["blockedReason"] | undefined {
  if (STRONG_TITLE.test(collapse(rawTitle)) && visible.length < SHORT_PAGE) return "bot-wall";
  if (bodyLength >= SHORT_BODY) return undefined;
  if (JS_PHRASES.some((p) => visible.includes(p))) return "js-required";
  if (BOT_PHRASES.some((p) => visible.includes(p))) return "bot-wall";
  if (PAYWALL_PHRASES.some((p) => visible.includes(p))) return "paywall";
  if (visible.length < SHORT_PAGE && CHALLENGE_MARKERS.test(htmlLower)) return "bot-wall";
  return undefined;
}

// ---------------------------------------------------------------------------
// Site-specific extractors
// ---------------------------------------------------------------------------

function renderForced(el: ElementNode): string {
  const wasDropped = el.dropped;
  el.dropped = false;
  const paragraphs = renderParagraphs(el);
  el.dropped = wasDropped;
  return finishParagraphs(paragraphs);
}

function hasClass(el: ElementNode, name: string): boolean {
  return (el.attrs.class ?? "").split(/\s+/).includes(name);
}

function extractGithubRelease(root: ElementNode, host: string, path: string): string | undefined {
  if (host !== "github.com" && host !== "www.github.com") return undefined;
  if (!/\/releases(\/|$)/.test(path)) return undefined;
  const bodies = findAll(root, (el) => hasClass(el, "markdown-body")).filter((el) => !hasDescendant(el, (d) => hasClass(d, "markdown-body")));
  const texts = bodies.slice(0, path.includes("/releases/tag/") ? 1 : 3).map(renderForced).filter((t) => t.length >= 20);
  return texts.length > 0 ? texts.join("\n\n") : undefined;
}

function extractArxivAbstract(root: ElementNode, host: string, path: string): { text: string; title?: string } | undefined {
  if (!/(^|\.)arxiv\.org$/.test(host) || !path.startsWith("/abs/")) return undefined;
  const block = findFirst(root, (el) => el.tag === "blockquote" && hasClass(el, "abstract"));
  if (!block) return undefined;
  const text = collapse(plainText(block)).replace(/^Abstract\s*:\s*/i, "");
  if (text.length < 40) return undefined;
  const h1 = findFirst(root, (el) => el.tag === "h1" && hasClass(el, "title"));
  const title = h1 ? collapse(plainText(h1)).replace(/^Title\s*:\s*/i, "") : undefined;
  return { text, title };
}

// ---------------------------------------------------------------------------
// Main entry: extractArticleText
// ---------------------------------------------------------------------------

interface DomCandidate {
  method: "article" | "main" | "role-main" | "p-cluster";
  node: ElementNode;
  score: number;
}

const BONUS = { article: 1.25, main: 1.15, "role-main": 1.1, "p-cluster": 1 } as const;
const MIN_SCORE = 200;

/** prose * density: a container with little junk around its prose beats a larger one full of it. */
function containerScore(el: ElementNode): number {
  return el.total > 0 ? (el.prose * el.prose) / el.total : 0;
}

function domCandidates(root: ElementNode): DomCandidate[] {
  const best: Partial<Record<DomCandidate["method"], ElementNode>> = {};
  const consider = (method: DomCandidate["method"], el: ElementNode) => {
    const current = best[method];
    if (!current || containerScore(el) > containerScore(current) * 1.0001) best[method] = el;
  };
  walk(root, (el) => {
    if (el.dropped || el.prose < 80) return;
    if (el.tag === "article") consider("article", el);
    if (el.tag === "main") consider("main", el);
    if (el.attrs.role === "main") consider("role-main", el);
    consider("p-cluster", el);
  });
  const out: DomCandidate[] = [];
  for (const method of ["article", "main", "role-main", "p-cluster"] as const) {
    const node = best[method];
    if (node) out.push({ method, node, score: containerScore(node) * BONUS[method] });
  }
  return out;
}

function bestDom(root: ElementNode): DomCandidate | undefined {
  let best: DomCandidate | undefined;
  for (const c of domCandidates(root)) if (!best || c.score > best.score) best = c;
  return best;
}

function finalize(text: string, method: ExtractMethod, title: string | undefined): ExtractedArticle {
  const capped = capText(text);
  const result: ExtractedArticle = { text: capped.text, method, truncated: capped.truncated };
  if (title) result.title = title;
  return result;
}

function blocked(reason: NonNullable<ExtractedArticle["blockedReason"]>): ExtractedArticle {
  return { text: "", method: "blocked", truncated: false, blockedReason: reason };
}

function parseUrl(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.hostname.toLowerCase(), path: u.pathname };
  } catch {
    return { host: "", path: "" };
  }
}

function extractInner(html: string, url: string): ExtractedArticle {
  const source = html.length > MAX_HTML_CHARS ? html.slice(0, MAX_HTML_CHARS) : html;
  const root = parseHtml(source);
  const meta = collectMeta(root);
  const ld = collectJsonLd(root);
  // A paywalled page still says when it was published.
  const publishedDate = publishedDateOf(root, meta, ld.dates);
  return { ...extractBody(root, source, url, meta, ld), ...(publishedDate ? { publishedDate } : {}) };
}

function extractBody(
  root: ElementNode,
  source: string,
  url: string,
  meta: Record<string, string>,
  ld: ReturnType<typeof collectJsonLd>
): ExtractedArticle {
  const titleEl = findFirst(root, (el) => el.tag === "title");
  const rawTitle = titleEl ? plainText(titleEl) : "";
  const visible = visibleText(root);
  const htmlLower = source.length > 400_000 ? source.slice(0, 400_000).toLowerCase() : source.toLowerCase();
  const title = pickTitle(root, meta, ld.headline, rawTitle);
  const { host, path } = parseUrl(url);

  if (STRONG_TITLE.test(rawTitle) && visible.length < SHORT_PAGE) return blocked("bot-wall");

  const release = extractGithubRelease(root, host, path);
  if (release) return finalize(release, "github-release", title);
  const abstract = extractArxivAbstract(root, host, path);
  if (abstract) return finalize(abstract.text, "arxiv-abstract", abstract.title ?? title);

  // DOM candidates: strict prose first; count bare text blocks only if that finds too little.
  analyze(root, false, false);
  let dom = bestDom(root);
  if (!dom || dom.score < MIN_SCORE) {
    analyze(root, false, true);
    const lenient = bestDom(root);
    if (lenient && (!dom || lenient.score > dom.score)) dom = lenient;
  }
  const domText = dom ? finishParagraphs(renderParagraphs(dom.node), title) : "";
  const ldText = ld.body ? jsonLdBodyToText(ld.body) : "";

  let method: ExtractMethod = "none";
  let text = "";
  const domScore = dom && domText ? dom.score : 0;
  if (ldText.length >= MIN_SCORE && ldText.length >= domScore) {
    method = "json-ld";
    text = ldText;
  } else if (dom && domText && domScore >= MIN_SCORE) {
    method = dom.method;
    text = domText;
  } else if (ldText.length >= 100) {
    method = "json-ld";
    text = ldText;
  } else {
    const description = meta["og:description"] ?? meta["description"] ?? meta["twitter:description"] ?? "";
    if (description.length >= 40) {
      method = "og-description";
      text = description;
    } else if (dom && domText.length >= 60) {
      method = dom.method;
      text = domText;
    }
  }

  const bodyLength = method === "og-description" || method === "none" ? 0 : text.length;
  const wall = detectWall(rawTitle, visible, htmlLower, bodyLength);
  if (wall) return blocked(wall);
  if (method === "none") return { text: "", method: "none", truncated: false, ...(title ? { title } : {}) };
  return finalize(text, method, title);
}

/**
 * Best-effort readable body text for a page. Never throws; unreadable input
 * gives { text: "", method: "none" }.
 */
export function extractArticleText(html: string, url: string): ExtractedArticle {
  try {
    return extractInner(typeof html === "string" ? html : "", url);
  } catch {
    return { text: "", method: "none", truncated: false };
  }
}

// ---------------------------------------------------------------------------
// Fetching (PR-84)
// ---------------------------------------------------------------------------

export const USER_AGENT = "DS-AI-Curator/1.0";
export const MAX_READ_BYTES = 1_500_000;
const MAX_REDIRECTS = 5;

export type FetchBodyResult =
  | ({ ok: true; url: string; finalUrl: string; status: number; bodyCapped: boolean } & ExtractedArticle)
  | { ok: false; url: string; reason: string; status?: number };

export interface FetchBodyOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Reason reported when the timeout fires. The shortlist runner sets 'budget' when its budget capped the timeout. */
  timeoutReason?: string;
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?$)/i;

function failure(url: string, reason: string, status?: number): FetchBodyResult {
  return status === undefined ? { ok: false, url, reason } : { ok: false, url, reason, status };
}

async function readCapped(res: Response, max: number): Promise<{ bytes: Uint8Array; capped: boolean }> {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > max ? { bytes: buf.subarray(0, max), capped: true } : { bytes: buf, capped: false };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let capped = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (size + value.length >= max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      capped = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.length;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return { bytes, capped };
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  let label = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!label) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
    label = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(label ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

async function fetchOnce(url: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<FetchBodyResult> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return failure(url, "invalid-url");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return failure(url, "unsupported-protocol");
    if (PRIVATE_HOST.test(parsed.hostname)) return failure(url, "blocked-host");

    const res = await fetchImpl(current, {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1" }
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel().catch(() => undefined);
      try {
        current = new URL(res.headers.get("location") as string, current).toString();
      } catch {
        return failure(url, "invalid-redirect", res.status);
      }
      continue;
    }
    if (res.status < 200 || res.status >= 300) {
      await res.body?.cancel().catch(() => undefined);
      return failure(url, `http-${res.status}`, res.status);
    }

    const contentType = res.headers.get("content-type") ?? "";
    const mime = contentType.split(";")[0].trim().toLowerCase();
    if (mime === "application/pdf") {
      await res.body?.cancel().catch(() => undefined);
      return { ok: true, url, finalUrl: current, status: res.status, bodyCapped: false, text: "", method: "pdf-skipped", truncated: false };
    }
    if (mime && mime !== "text/html" && mime !== "application/xhtml+xml") {
      await res.body?.cancel().catch(() => undefined);
      return failure(url, `content-type:${mime}`, res.status);
    }

    const { bytes, capped } = await readCapped(res, MAX_READ_BYTES);
    const extracted = extractArticleText(decodeBody(bytes, contentType), current);
    return { ok: true, url, finalUrl: current, status: res.status, bodyCapped: capped, ...extracted };
  }
  return failure(url, "too-many-redirects");
}

/** One GET with a deadline over headers and body. Never throws. */
export async function fetchArticleBody(url: string, options: FetchBodyOptions = {}): Promise<FetchBodyResult> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<FetchBodyResult>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(failure(url, options.timeoutReason ?? "timeout"));
    }, Math.max(1, timeoutMs));
  });
  const work = fetchOnce(url, fetchImpl, controller.signal).catch((error: unknown) =>
    failure(url, `network:${error instanceof Error ? error.message : String(error)}`.slice(0, 160))
  );
  try {
    return await Promise.race([work, deadline]);
  } catch (error) {
    return failure(url, `network:${error instanceof Error ? error.message : String(error)}`.slice(0, 160));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ShortlistFetchOptions {
  concurrency?: number;
  perHostConcurrency?: number;
  totalBudgetMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Fetch many URLs under a global concurrency cap, a per-host cap and one total
 * time budget. Items not finished in time report reason 'budget'. The returned
 * Map is in input order (duplicates collapse to their first position).
 */
export async function fetchBodiesForShortlist(
  urls: string[],
  options: ShortlistFetchOptions = {}
): Promise<Map<string, FetchBodyResult>> {
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const perHost = Math.max(1, options.perHostConcurrency ?? 2);
  const budget = options.totalBudgetMs ?? 12000;
  const timeoutMs = options.timeoutMs ?? 8000;
  const unique = [...new Set(urls)];
  const hosts = unique.map((u) => {
    try {
      return new URL(u).hostname.toLowerCase();
    } catch {
      return "";
    }
  });
  const results: FetchBodyResult[] = new Array(unique.length);
  const deadline = Date.now() + budget;
  const pending = unique.map((_, i) => i);
  const hostActive = new Map<string, number>();
  let active = 0;

  await new Promise<void>((resolve) => {
    const pump = (): void => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        for (const i of pending.splice(0)) results[i] = failure(unique[i], "budget");
      }
      for (let p = 0; p < pending.length && active < concurrency; ) {
        const i = pending[p];
        const host = hosts[i];
        if ((hostActive.get(host) ?? 0) >= perHost) {
          p++;
          continue;
        }
        pending.splice(p, 1);
        active++;
        hostActive.set(host, (hostActive.get(host) ?? 0) + 1);
        const capped = remaining < timeoutMs;
        fetchArticleBody(unique[i], {
          timeoutMs: Math.min(timeoutMs, remaining),
          timeoutReason: capped ? "budget" : "timeout",
          fetchImpl: options.fetchImpl
        })
          .then((r) => {
            results[i] = r;
          })
          .finally(() => {
            active--;
            hostActive.set(host, (hostActive.get(host) ?? 1) - 1);
            pump();
          });
      }
      if (pending.length === 0 && active === 0) resolve();
    };
    pump();
  });

  return new Map(unique.map((u, i) => [u, results[i]]));
}
