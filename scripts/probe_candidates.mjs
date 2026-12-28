// Candidate source probe. Run from the repo root: node scripts/probe_candidates.mjs
// Reads src/candidateSources.json, fetches each URL, reports what it really returns,
// writes candidate_probe.csv. Not part of the pipeline.
import { readFileSync, writeFileSync } from "node:fs";

const entries = JSON.parse(readFileSync("src/candidateSources.json", "utf8"));
const DAY = 86400000;
const now = Date.now();
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 ds-ai-curator-probe/1.0";

function dates(body) {
  const tags = ["pubDate", "published", "updated", "dc:date"];
  const found = {};
  for (const t of tags) {
    const m = [...body.matchAll(new RegExp(`<${t}[^>]*>([^<]+)</${t}>`, "g"))]
      .map((x) => Date.parse(x[1].trim()))
      .filter((n) => !Number.isNaN(n));
    if (m.length) found[t] = Math.max(...m);
  }
  return found;
}

async function probe({ name, url, kind, suggestedTier, category, confidence }) {
  const out = { name, url, kind, suggestedTier, category, confidence, status: "", contentType: "",
    realFeed: false, items: 0, newestDays: "", dateTagsUsed: "", verdict: "" };
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000),
      headers: { "user-agent": UA, accept: "application/rss+xml, application/atom+xml, application/xml, text/html;q=0.8, */*;q=0.5" } });
    const body = await res.text();
    out.status = res.status;
    out.contentType = res.headers.get("content-type") || "";
    const looksXml = /<(rss|feed|rdf:RDF)[\s>]/i.test(body.slice(0, 2000));
    out.realFeed = looksXml;
    out.items = (body.match(/<(item|entry)[\s>]/g) || []).length;
    const d = dates(body);
    out.dateTagsUsed = Object.keys(d).join("|");
    const newest = Math.max(0, ...Object.values(d));
    out.newestDays = newest ? Math.round((now - newest) / DAY) : "";
    const feedKind = kind === "rss" || kind === "arxiv";
    if (res.status >= 400) out.verdict = "DEAD";
    else if (feedKind && !looksXml) out.verdict = "FAKE-200 (not a feed)";
    else if (feedKind && out.items === 0) out.verdict = "EMPTY";
    else if (feedKind && out.newestDays === "") out.verdict = "NO-PARSEABLE-DATES";
    else if (feedKind && out.newestDays > 60) out.verdict = "DORMANT";
    else out.verdict = feedKind ? "HEALTHY" : "CHECK-HTML";
  } catch (e) {
    out.verdict = "ERROR " + (e.cause?.code || e.message);
  }
  return out;
}

const results = new Array(entries.length);
let next = 0;
async function worker() {
  while (next < entries.length) {
    const i = next++;
    results[i] = await probe(entries[i]);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

const cols = Object.keys(results[0]);
writeFileSync("candidate_probe.csv",
  [cols.join(","), ...results.map((r) => cols.map((c) => JSON.stringify(r[c] ?? "")).join(","))].join("\n"));

const by = {};
for (const r of results) (by[r.verdict] ||= []).push(r.name);
for (const [v, names] of Object.entries(by)) console.log(`${v} (${names.length}): ${names.join(", ")}`);
console.log(`\nProbed ${results.length} candidates. Wrote candidate_probe.csv`);
