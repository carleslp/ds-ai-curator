import type { SourceCategory } from "./collectCandidates.js";

export type CuratedSource = {
  name: string;
  url: string;
  kind: "rss" | "html" | "arxiv";
  tier: 1 | 2 | 3;
  sourceScore: 1 | 2 | 3 | 4 | 5;
  // What the source publishes. Read when assigning editorial roles (for the
  // Editor's Pick and Recommended Reading), and only where collection found
  // nothing better than its "Official" default. Selection and scoring do not
  // read it.
  category: SourceCategory;
};

const tier1 = 1;
const tier2 = 2;
const tier3 = 3;

export const curatedSources: CuratedSource[] = [
  { name: "Storybook Releases", url: "https://github.com/storybookjs/storybook/releases.atom", kind: "rss", tier: tier1, sourceScore: 5, category: "Official" },
  { name: "Style Dictionary Releases", url: "https://github.com/amzn/style-dictionary/releases.atom", kind: "rss", tier: tier1, sourceScore: 5, category: "Official" },
  { name: "Adobe React Spectrum Releases", url: "https://github.com/adobe/react-spectrum/releases.atom", kind: "rss", tier: tier1, sourceScore: 5, category: "Official" },
  { name: "GitHub Design Engineering", url: "https://github.blog/category/engineering/", kind: "html", tier: tier1, sourceScore: 5, category: "Official" },
  { name: "Material Web Releases", url: "https://github.com/material-components/material-web/releases.atom", kind: "rss", tier: tier1, sourceScore: 5, category: "Official" },
  { name: "IBM Carbon Releases", url: "https://github.com/carbon-design-system/carbon/releases.atom", kind: "rss", tier: tier1, sourceScore: 5, category: "Official" },
  { name: "arXiv design systems AI", url: "https://export.arxiv.org/api/query?search_query=all:%22design%20systems%20AI%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv design tokens", url: "https://export.arxiv.org/api/query?search_query=all:%22design%20tokens%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv design to code", url: "https://export.arxiv.org/api/query?search_query=all:%22design%20to%20code%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv Figma", url: "https://export.arxiv.org/api/query?search_query=all:Figma&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv Storybook", url: "https://export.arxiv.org/api/query?search_query=all:Storybook&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv component generation", url: "https://export.arxiv.org/api/query?search_query=all:%22component%20generation%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv UI generation", url: "https://export.arxiv.org/api/query?search_query=all:%22UI%20generation%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv LLM UI", url: "https://export.arxiv.org/api/query?search_query=all:%22LLM%20UI%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv AI agents", url: "https://export.arxiv.org/api/query?search_query=all:%22AI%20agents%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv MCP", url: "https://export.arxiv.org/api/query?search_query=all:%22Model%20Context%20Protocol%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv design system agent", url: "https://export.arxiv.org/api/query?search_query=all:%22design%20system%20agent%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },
  { name: "arXiv design QA AI", url: "https://export.arxiv.org/api/query?search_query=all:%22design%20QA%20AI%22&start=0&max_results=10&sortBy=submittedDate&sortOrder=descending", kind: "arxiv", tier: tier1, sourceScore: 5, category: "Research" },

  { name: "Design Systems Collective", url: "https://medium.com/feed/design-systems-collective", kind: "rss", tier: tier1, sourceScore: 5, category: "Practical" },
  { name: "UX Collective", url: "https://uxdesign.cc/feed", kind: "rss", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Sparkbox Foundry", url: "https://sparkbox.com/foundry/feed", kind: "rss", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Brad Frost", url: "https://bradfrost.com/feed/", kind: "rss", tier: tier2, sourceScore: 4, category: "Practical" },

  { name: "Smashing Newsletter", url: "https://www.smashingmagazine.com/the-smashing-newsletter/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "DesignOps Newsletter", url: "https://designops.substack.com/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Sidebar", url: "https://sidebar.io/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Figmalion", url: "https://figmalion.com/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Femke.design", url: "https://www.femke.design/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "TLDR Design", url: "https://tldr.tech/design", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Lenny's Newsletter", url: "https://www.lennysnewsletter.com/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "CSS-Tricks", url: "https://css-tricks.com/", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "Chrome Developers", url: "https://developer.chrome.com/blog", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },
  { name: "React Blog", url: "https://react.dev/blog", kind: "html", tier: tier2, sourceScore: 4, category: "Practical" },

  { name: "Into Design Systems", url: "https://intodesignsystems.com/", kind: "html", tier: tier2, sourceScore: 4, category: "Talk" },
  { name: "Frontend Masters", url: "https://frontendmasters.com/blog/", kind: "html", tier: tier3, sourceScore: 3, category: "Talk" },
  { name: "Syntax FM", url: "https://syntax.fm/", kind: "html", tier: tier3, sourceScore: 3, category: "Talk" },
  { name: "Latent Space", url: "https://www.latent.space/", kind: "html", tier: tier2, sourceScore: 4, category: "Talk" },

  { name: "Medium Design Systems", url: "https://medium.com/feed/tag/design-systems", kind: "rss", tier: tier3, sourceScore: 3, category: "Practical" },
  { name: "Medium Figma", url: "https://medium.com/feed/tag/figma", kind: "rss", tier: tier3, sourceScore: 3, category: "Practical" },
  { name: "Medium Design Tokens", url: "https://medium.com/feed/tag/design-tokens", kind: "rss", tier: tier3, sourceScore: 3, category: "Practical" },
  { name: "TOOOLS.design", url: "https://www.toools.design/", kind: "html", tier: tier3, sourceScore: 3, category: "Practical" },
  { name: "Product Disrupt", url: "https://productdisrupt.com/", kind: "html", tier: tier3, sourceScore: 3, category: "Practical" },
  { name: "Dev.to Design Systems", url: "https://dev.to/t/designsystems", kind: "html", tier: tier3, sourceScore: 2, category: "Community" },
  { name: "Hashnode Design Systems", url: "https://hashnode.com/n/designsystems", kind: "html", tier: tier3, sourceScore: 2, category: "Community" },

  { name: "OpenAI", url: "https://openai.com/news/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Anthropic", url: "https://www.anthropic.com/news", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Google DeepMind", url: "https://deepmind.google/discover/blog/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Vercel", url: "https://vercel.com/blog", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "GitHub Blog", url: "https://github.blog/changelog/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Microsoft Developer Blog", url: "https://devblogs.microsoft.com/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Cursor", url: "https://cursor.com/changelog", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Windsurf", url: "https://windsurf.com/changelog", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "GitHub Copilot", url: "https://github.blog/changelog/label/copilot/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Claude Code", url: "https://docs.anthropic.com/en/docs/claude-code/overview", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "OpenAI Codex", url: "https://developers.openai.com/codex/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Vercel AI SDK", url: "https://ai-sdk.dev/docs", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "LangGraph", url: "https://blog.langchain.com/tag/langgraph/", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "CrewAI", url: "https://www.crewai.com/blog", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "OpenHands", url: "https://github.com/All-Hands-AI/OpenHands/releases", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Browser Use", url: "https://github.com/browser-use/browser-use/releases", kind: "html", tier: tier2, sourceScore: 4, category: "Official" },
  { name: "Playwright MCP", url: "https://github.com/microsoft/playwright-mcp/releases", kind: "html", tier: tier2, sourceScore: 4, category: "Official" }
];
