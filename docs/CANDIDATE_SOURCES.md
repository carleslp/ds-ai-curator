# Candidate sources (unverified)

Status: **UNVERIFIED.** Nothing here has been fetched. The network was blocked when this list was written, so every URL, feed path and "is this a real feed" claim comes from memory. Do not add any entry to `src/sources.ts` until `scripts/probe_candidates.mjs` has run from a networked machine and the verdict is HEALTHY.

These files are not imported by the pipeline: `src/candidateSources.json` is probe input only.

Excluded as already tracked or known dead: everything in `src/sources.ts`; Figma Blog /blog/feed, Storybook blog RSS, Tokens Studio RSS, NN/g AI topic page, Adobe experience-design blog, AutoGen blog.

## How to probe

```
node scripts/probe_candidates.mjs
```

Writes `candidate_probe.csv` and prints verdicts grouped. Promote only HEALTHY rss/arxiv entries (newest item under ~60 days), plus html entries you have checked by hand.

Confidence: **known feed** = URL pattern I am confident exists; **guessed feed** = plausible path, may 404; **html only** = no feed asserted.

58 candidates.

## Official (31)

| Name | URL | Kind | Tier | Confidence | Why |
|---|---|---|---|---|---|
| Shopify Polaris Releases | https://github.com/Shopify/polaris/releases.atom | rss | tier1 | known feed | Polaris is a flagship DS; releases show token and component direction, increasingly with AI/MCP tooling. |
| GitHub Primer React Releases | https://github.com/primer/react/releases.atom | rss | tier1 | known feed | Primer ships DS changes in public and GitHub writes openly about Copilot-assisted DS work. |
| Adobe Spectrum Web Components Releases | https://github.com/adobe/spectrum-web-components/releases.atom | rss | tier1 | known feed | Spectrum web-component layer; complements the React Spectrum feed already tracked. |
| Microsoft Fluent UI Releases | https://github.com/microsoft/fluentui/releases.atom | rss | tier1 | known feed | Large multi-platform DS with token and theming changes at scale. |
| Chakra UI Releases | https://github.com/chakra-ui/chakra-ui/releases.atom | rss | tier2 | known feed | Widely used React DS; token and recipe system changes plus MCP/LLM docs. |
| Panda CSS Releases | https://github.com/chakra-ui/panda/releases.atom | rss | tier2 | known feed | Token-driven styling engine; shows how tokens compile to code. |
| MUI (Material UI) Releases | https://github.com/mui/material-ui/releases.atom | rss | tier2 | known feed | Most-used React DS; release notes and migration signals for mature systems. |
| Ant Design Releases | https://github.com/ant-design/ant-design/releases.atom | rss | tier2 | known feed | Enterprise DS with a large token/theme model and AI-oriented tooling. |
| Pinterest Gestalt Releases | https://github.com/pinterest/gestalt/releases.atom | rss | tier2 | known feed | Mature in-house DS published openly; good for governance and adoption patterns. |
| Radix Primitives Releases | https://github.com/radix-ui/primitives/releases.atom | rss | tier2 | guessed feed | Accessible primitives under many DSs; changes ripple into agent-generated UI. |
| shadcn/ui Releases | https://github.com/shadcn-ui/ui/releases.atom | rss | tier1 | guessed feed | Registry + CLI + MCP model is the reference for AI-consumable component distribution. |
| shadcn/ui Changelog | https://ui.shadcn.com/docs/changelog | html | tier1 | html only | Changelog for the registry and MCP server; fallback if releases.atom is sparse. |
| Atlassian Design System What's New | https://atlassian.design/whats-new | html | tier2 | html only | Atlassian DS updates, including tokens and AI-facing guidance. |
| Salesforce Lightning Design System Releases | https://github.com/salesforce-ux/design-system/releases.atom | rss | tier2 | guessed feed | Long-lived enterprise DS; styling hooks and tokens history. |
| Uber Base Design System | https://base.uber.com/ | html | tier2 | html only | Uber's DS site; no feed expected, watch for blog/news changes. |
| Wise Design (Neptune) | https://wise.design/ | html | tier2 | html only | Wise's public DS; strong content-design and token documentation. |
| Tokens Studio Plugin Releases | https://github.com/tokens-studio/figma-plugin/releases.atom | rss | tier1 | known feed | Replaces the dead Tokens Studio RSS; Figma-to-token workflow changes. |
| Tokens Studio sd-transforms Releases | https://github.com/tokens-studio/sd-transforms/releases.atom | rss | tier2 | known feed | Bridge between Tokens Studio and Style Dictionary; DTCG compatibility changes. |
| DTCG Community Group Commits | https://github.com/design-tokens/community-group/commits/main.atom | rss | tier1 | guessed feed | Commit stream of the W3C Design Tokens format spec; first signal of format changes. |
| Terrazzo Releases | https://github.com/terrazzoapp/terrazzo/releases.atom | rss | tier1 | known feed | DTCG-native token toolchain (Cobalt successor); modern alternative to Style Dictionary. |
| Penpot Releases | https://github.com/penpot/penpot/releases.atom | rss | tier2 | known feed | Open-source design tool with tokens and an MCP angle; Figma alternative watch. |
| Figma Code Connect Releases | https://github.com/figma/code-connect/releases.atom | rss | tier1 | known feed | Maps Figma components to code; core of design-to-code with a DS. |
| Figma MCP Server Guide Commits | https://github.com/figma/mcp-server-guide/commits/main.atom | rss | tier1 | guessed feed | Guidance repo for the Figma MCP server; changes show how Figma wants agents to use DSs. |
| Figma Release Notes | https://www.figma.com/release-notes/ | html | tier1 | html only | Replaces the dead blog feed; product changes for variables, Dev Mode and Make. |
| Storybook MCP Releases | https://github.com/storybookjs/mcp/releases.atom | rss | tier1 | guessed feed | Storybook's MCP addon so agents read component docs and stories. |
| Model Context Protocol Spec Releases | https://github.com/modelcontextprotocol/modelcontextprotocol/releases.atom | rss | tier1 | known feed | Protocol spec releases underpin every DS-over-MCP integration. |
| MCP TypeScript SDK Releases | https://github.com/modelcontextprotocol/typescript-sdk/releases.atom | rss | tier2 | known feed | SDK changes affect anyone building a DS MCP server. |
| Playwright Releases | https://github.com/microsoft/playwright/releases.atom | rss | tier2 | known feed | Browser automation underlying visual QA and agent testing; Playwright MCP already tracked separately. |
| Claude Code Releases | https://github.com/anthropics/claude-code/releases.atom | rss | tier1 | known feed | Agent that consumes DS rules, MCP and skills; fast-moving behaviour changes. |
| Anthropic Engineering | https://www.anthropic.com/engineering | html | tier1 | html only | Engineering posts on agents, MCP and skills; directly shapes DS-for-agents practice. |
| W3C WAI News | https://www.w3.org/WAI/news/feed.xml | rss | tier2 | guessed feed | WCAG and ARIA updates that DS components must track. |

## Practical (19)

| Name | URL | Kind | Tier | Confidence | Why |
|---|---|---|---|---|---|
| Spotify Design | https://spotify.design/ | html | tier2 | html only | Encore DS and design-engineering essays. |
| Airbnb Design (Medium) | https://medium.com/feed/airbnb-design | rss | tier2 | known feed | Design language system and design-engineering practice at scale. |
| Intuit Design (Medium) | https://medium.com/feed/intuit-design | rss | tier3 | guessed feed | Intuit's design system and AI-assisted design practice. |
| Duolingo Blog (design) | https://blog.duolingo.com/tag/design/ | html | tier3 | html only | Duolingo design system and design-engineering posts. |
| Zeroheight Blog | https://zeroheight.com/blog/ | html | tier1 | html only | Vendor with the annual DS report; frequent practitioner content on governance and AI. |
| Knapsack Blog | https://www.knapsack.cloud/blog | html | tier2 | html only | DS platform focused on design-to-code and AI-ready systems. |
| Supernova Blog | https://www.supernova.io/blog | html | tier1 | html only | Token/DS platform shipping MCP and AI-consumable DS features. |
| Specify Blog | https://specifyapp.com/blog | html | tier2 | html only | Design-token pipeline vendor; token sync and DTCG commentary. |
| Chromatic Blog | https://www.chromatic.com/blog/rss.xml | rss | tier2 | guessed feed | Visual testing and Storybook ecosystem; UI review in AI-assisted workflows. |
| Builder.io Blog | https://www.builder.io/blog/rss.xml | rss | tier2 | guessed feed | Design-to-code and AI UI generation from a vendor in the space. |
| EightShapes / Nathan Curtis (Medium) | https://medium.com/feed/eightshapes-llc | rss | tier1 | known feed | Foundational DS governance and tokens writing by Nathan Curtis. |
| Dan Mall | https://danmall.me/articles/rss.xml | rss | tier2 | guessed feed | DS practice and design-engineering collaboration; Design System Collaborative. |
| Big Medium (Josh Clark) | https://bigmedium.com/ideas/ | html | tier2 | html only | AI-era interface design thinking, including generative UI. |
| Adam Argyle | https://nerdy.dev/rss.xml | rss | tier2 | guessed feed | Chrome CSS/UI advocate; platform features that reshape token and component design. |
| Una Kravets | https://una.im/rss.xml | rss | tier2 | guessed feed | CSS/UI platform and design-engineering; Chrome and Google design context. |
| Smashing Magazine Articles | https://www.smashingmagazine.com/feed/ | rss | tier2 | known feed | Feed for articles; the tracked entry points at the newsletter page only. |
| Simon Willison's Weblog | https://simonwillison.net/atom/everything/ | rss | tier1 | known feed | Best daily signal on LLM tooling, MCP and agent behaviour. |
| Deque Blog | https://www.deque.com/blog/feed/ | rss | tier2 | known feed | Accessibility testing and axe; DS accessibility governance and AI a11y tooling. |
| Adrian Roselli | https://adrianroselli.com/feed | rss | tier2 | known feed | Rigorous accessibility guidance on components and patterns. |

## Research (7)

| Name | URL | Kind | Tier | Confidence | Why |
|---|---|---|---|---|---|
| Hugging Face Papers | https://huggingface.co/papers | html | tier2 | html only | Daily curated AI papers; filter for UI generation and GUI agents. |
| arXiv screenshot to code | https://export.arxiv.org/api/query?search_query=all:%22screenshot%20to%20code%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending | arxiv | tier1 | known feed | Design-to-code research, distinct from the tracked 'design to code' query. |
| arXiv design system | https://export.arxiv.org/api/query?search_query=all:%22design%20system%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending | arxiv | tier1 | known feed | Broader net than 'design systems AI'; catches papers that don't mention AI in title. |
| arXiv GUI agent | https://export.arxiv.org/api/query?search_query=all:%22GUI%20agent%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending | arxiv | tier2 | known feed | Agents that operate interfaces; informs agent-readable DS and accessibility. |
| arXiv web accessibility LLM | https://export.arxiv.org/api/query?search_query=all:%22web%20accessibility%22%20AND%20LLM&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending | arxiv | tier2 | known feed | LLMs for accessibility repair and audits; direct DS governance relevance. |
| arXiv front-end code generation | https://export.arxiv.org/api/query?search_query=all:%22front-end%22%20AND%20%22code%20generation%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending | arxiv | tier2 | known feed | Benchmarks of LLM-generated front-end code against component libraries. |
| Nielsen Norman Group Articles | https://www.nngroup.com/feed/rss/ | rss | tier2 | known feed | Replaces the dead AI topic page; research-backed UX and AI-in-design findings. |

## Community (1)

| Name | URL | Kind | Tier | Confidence | Why |
|---|---|---|---|---|---|
| Design Systems News | https://designsystemsnews.com/ | html | tier2 | html only | Link roundup dedicated to design systems. |

