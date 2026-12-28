# Relevance benchmark baseline

Current production scoring (`scoreCandidate` in `src/collectCandidates.ts`) measured over
`src/fixtures/relevanceLabelled.json` (120 items: 46 keep, 68 reject, 6 borderline excluded from every metric;
41 adversarial rejects, 15 tricky keeps).

Regenerate with `npm run test:bench -- --write-baseline`. Metrics are deterministic and offline.
Later PRs should quote this table before/after; there are no quality thresholds asserted yet.

**Labels are one reviewer's judgement (written by an AI assistant as a proxy for a Principal DS designer) and need the owner's review before being treated as ground truth.**

## Metrics

```
metric                     worth-first  composite
precision@10                     80.0%      80.0%
precision@20                     85.0%      80.0%
recall of keeps in top 30        47.8%      43.5%
noise rate, top 10               20.0%      20.0%
```

`worth-first` ranks by worthYourTimeScore (integer 1-5) with the production composite as tie-break, as specified for this benchmark.
`composite` ranks by the production composite (worth weighted with relevance, source, recency and audience values).

## Shape of the ranking

- Tricky keeps in top 30: 3/15
- Adversarial rejects in top 30: 8/41
- Items tied at the top worthYourTimeScore: 2
- Rejects the artifact filter would drop before scoring (scored here regardless): 5/68
- worthYourTimeScore distribution (score: keep/reject): 5: 2/0, 4: 19/6, 3: 23/53, 2: 2/9

## Rejects ranked in the top 20 (3)

```
#3 [r087] Design system interview questions: 25 answers to prepare (Design Systems Collective) worth=4 relevance=5 tags=adversarial
     why it is a reject: Listicle.
     matched terms: DS: design system, design systems, figma, governance | action: tokens
#8 [r085] Job: Staff Design Systems Engineer at fintech startup (Product Disrupt) worth=4 relevance=5 tags=adversarial
     why it is a reject: Job post.
     matched terms: DS: design system, design systems, component library, design tokens | action: api, tokens
#18 [r088] Storybook release: v9.0.17 (Storybook Releases) worth=4 relevance=3 tags=adversarial,patch
     why it is a reject: Patch release without DS impact.
     matched terms: DS: storybook | action: release, docs | novelty: release
```
