export type AuditMode = "human" | "agent" | "json";

export interface TerminalLine {
  readonly id: string;
  readonly t: string;
  readonly c: string;
}

export interface AuditProgressItem {
  readonly stage: number;
  readonly text: string;
}

export interface AuditStageNode {
  readonly stage: number;
  readonly name: string;
  readonly detail: string;
}

export interface AgentLoopStep {
  readonly num: string;
  readonly label: string;
  readonly sub: string;
  readonly statusKind: "fail" | "neutral" | "pass";
  readonly title: string;
  readonly perf: string;
  readonly perfCls: string;
  readonly lcp: string;
  readonly lcpCls: string;
  readonly cls: string;
  readonly clsCls: string;
  readonly gate: string;
  readonly gateCls: string;
  readonly lines: readonly TerminalLine[];
}

export interface WebUiPreviewCard {
  readonly k: string;
  readonly v: string;
  readonly d: string;
}

export interface WebUiModule {
  readonly key: "lighthouse" | "seo" | "images";
  readonly label: string;
  readonly badge: string;
  readonly isLive: boolean;
  readonly summary: string;
  readonly url: string;
  readonly title?: string;
  readonly desc?: string;
  readonly cards: readonly WebUiPreviewCard[];
}

export interface StatusSectionMeta {
  readonly id: string;
  readonly label: string;
  readonly statusText: string;
}

export interface CrtHelpLine {
  readonly k: string;
  readonly v: string;
  readonly role: "head" | "blank" | "body" | "section" | "opt" | "cmd";
}

export interface TerminalPalette {
  readonly bg: string;
  readonly bloom: string;
  readonly prompt: string;
  readonly cmd: string;
  readonly section: string;
  readonly optKey: string;
  readonly cmdKey: string;
  readonly body: string;
  readonly dim: string;
  readonly bar: string;
  readonly stats: string;
  readonly cursor: string;
  readonly isLight: boolean;
}

const ln = (id: string, t: string, c = ""): TerminalLine => ({ id, t, c });

function makeLines(
  prefix: string,
  rows: readonly (readonly [string, string?])[],
): readonly TerminalLine[] {
  return rows.map(([t, c], idx) => ln(`${prefix}-${idx}`, t, c ?? ""));
}

function makeAgentAuditLines(
  prefix: string,
  opts: {
    readonly perf: number;
    readonly scoreColor: string;
    readonly lcp: string;
    readonly lcpStatus: string;
    readonly lcpColor: string;
    readonly cls: string;
    readonly clsStatus: string;
    readonly clsColor: string;
    readonly clsNote: string;
    readonly gateSummary: string;
    readonly gateColor: string;
  },
): readonly TerminalLine[] {
  return makeLines(prefix, [
    [
      "$ devtools lighthouse http://127.0.0.1:4000/pricing --agent --fail-under perf:90,lcp:2500",
      "t-dim",
    ],
    [""],
    ["# Lighthouse Audit: http://127.0.0.1:4000/pricing (mobile)", "t-cyan"],
    [
      `Scores: Performance: ${opts.perf} | Accessibility: 100 | Best Practices: 100 | SEO: 91`,
      opts.scoreColor,
    ],
    [""],
    ["## Core Web Vitals", "t-yellow"],
    [
      `| LCP | ${opts.lcp} | <= 2,500 ms | ${opts.lcpStatus} | Element: img.hero-banner |`,
      opts.lcpColor,
    ],
    [
      `| CLS | ${opts.cls} | <= 0.100 | ${opts.clsStatus} | ${opts.clsNote} |`,
      opts.clsColor,
    ],
    [""],
    [opts.gateSummary, opts.gateColor],
  ]);
}

export const INSTALL_COMMAND =
  "curl -fsSL https://ahmedhanye.github.io/devtools/install.sh | sh";
export const GITHUB_REPO_URL = "https://github.com/AhmedHanye/devtools";
export const DOCS_URL = "/docs";
export const GETTING_STARTED_URL = "/docs/quickstart";

export const STATUS_SECTIONS: readonly StatusSectionMeta[] = [
  {
    id: "fd-sec-hero",
    label: "Overview",
    statusText: "devtools · Local developer tools for humans and coding agents",
  },
  {
    id: "fd-sec-audit",
    label: "Terminal CLI",
    statusText: "CLI · Human tables, compact agent Markdown, and JSON output",
  },
  {
    id: "sec-agent-loop",
    label: "For Agents",
    statusText: "Agents · Measure, patch, re-audit, and verify every fix",
  },
  {
    id: "sec-web-ui",
    label: "Web Dashboard",
    statusText: "Dashboard · Inspect audit history and Core Web Vitals locally",
  },
  {
    id: "sec-start",
    label: "Install",
    statusText: "MIT License · Copyright (c) 2026 Ahmed Hanye",
  },
];

export const AUDIT_STAGES: readonly AuditStageNode[] = [
  { stage: 0, name: "locating_browser", detail: "Chromium" },
  { stage: 1, name: "launching_browser", detail: "157.0" },
  { stage: 2, name: "navigating", detail: ":4000" },
  { stage: 3, name: "analyzing", detail: "CWV & DOM" },
  { stage: 4, name: "generating_report", detail: "JSON+HTML" },
  { stage: 5, name: "complete", detail: "c7a03058" },
];

export const AUDIT_PROGRESS: readonly AuditProgressItem[] = [
  {
    stage: 0,
    text: "[lighthouse] [locating_browser] Resolving Chromium executable",
  },
  {
    stage: 0,
    text: "[lighthouse] [locating_browser] Loading Lighthouse runtime...",
  },
  {
    stage: 1,
    text: "[lighthouse] [launching_browser] Launching headless Chromium (Google Chrome for Testing 157.0.8103.38)",
  },
  {
    stage: 2,
    text: "[lighthouse] [navigating] Navigating to http://127.0.0.1:4000/",
  },
  { stage: 2, text: "[lighthouse] [navigating] Connecting to headless Chrome" },
  {
    stage: 2,
    text: "[lighthouse] [navigating] Preparing browser cache and network conditions",
  },
  {
    stage: 3,
    text: "[lighthouse] [analyzing] Capturing page trace and artifacts",
  },
  {
    stage: 3,
    text: "[lighthouse] [analyzing] Collecting accessibility tree and DOM metrics",
  },
  {
    stage: 3,
    text: "[lighthouse] [analyzing] Analyzing Core Web Vitals and running audits",
  },
  {
    stage: 3,
    text: "[lighthouse] [analyzing] Scoring categories and computing insights",
  },
  {
    stage: 4,
    text: "[lighthouse] [generating_report] Generating JSON and HTML reports",
  },
  {
    stage: 5,
    text: "[lighthouse] [complete] Lighthouse audit complete (c7a03058-19f2-40a1-a0bf-42c2d6385a23)",
  },
];

export const AUDIT_OUTPUTS: Record<AuditMode, readonly TerminalLine[]> = {
  human: makeLines("audit-human", [
    ["Lighthouse Audit Report: http://127.0.0.1:4000/", "t-white"],
    [
      "════════════════════════════════════════════════════════════════",
      "t-dim",
    ],
    ["Category Scores:", "t-white"],
    ["  Performance:     100", "t-green"],
    ["  Accessibility:   100", "t-green"],
    ["  Best Practices:  100", "t-green"],
    ["  SEO:             91", "t-green"],
    [
      "────────────────────────────────────────────────────────────────",
      "t-dim",
    ],
    ["Core Web Vitals:", "t-white"],
    ["  LCP (Largest Contentful Paint)       607 ms  Good", "t-green"],
    ["  CLS (Cumulative Layout Shift)         0.000  Good", "t-green"],
    ["  TBT (Total Blocking Time)              2 ms  Good", "t-green"],
    ["  FCP (First Contentful Paint)         607 ms  Good", "t-green"],
    ["  Speed Index                          607 ms  Good", "t-green"],
    ["  TTFB (Time to First Byte)              0 ms  Good", "t-green"],
    [
      "────────────────────────────────────────────────────────────────",
      "t-dim",
    ],
    ["Performance Budget Evaluation:", "t-white"],
    ["  Performance      >= 90          Actual: 100        [PASS]", "t-green"],
    ["  LCP              <= 2500        Actual: 607.335    [PASS]", "t-green"],
    ["✔ All performance budgets passed (2 evaluated)", "t-green"],
  ]),
  agent: makeLines("audit-agent", [
    ["# Lighthouse Audit: http://127.0.0.1:4000/ (mobile)", "t-cyan"],
    [
      "Scores: Performance: 100 | Accessibility: 100 | Best Practices: 100 | SEO: 91",
      "t-white",
    ],
    [""],
    ["## Core Web Vitals", "t-yellow"],
    ["| Metric | Value | Target | Status | Note |", "t-dim"],
    ["| :--- | :--- | :--- | :--- | :--- |", "t-dim"],
    [
      "| LCP | 631 ms | <= 2,500 ms | GOOD | Element: body > main > h1 |",
      "t-white",
    ],
    ["| CLS | 0.000 | <= 0.100 | GOOD | - |", "t-white"],
    ["| TBT | 0 ms | <= 200 ms | GOOD | - |", "t-white"],
    [""],
    ["## Performance Budget", "t-yellow"],
    ["| Performance | >= 90 | 100 | PASS |", "t-green"],
    ["| LCP | <= 2500 | 631 | PASS |", "t-green"],
    ["> ✅ **Performance Budget Passed**: All 2 rules met.", "t-green"],
  ]),
  json: makeLines("audit-json", [
    ["{", "t-white"],
    ['  "requestedUrl": "http://127.0.0.1:4000/",', "t-cyan"],
    ['  "finalUrl": "http://127.0.0.1:4000/",', "t-cyan"],
    ['  "scores": {', "t-white"],
    ['    "performanceScore": 100,', "t-green"],
    ['    "accessibilityScore": 100,', "t-green"],
    ['    "bestPracticesScore": 100,', "t-green"],
    ['    "seoScore": 91', "t-green"],
    ["  },", "t-white"],
    [
      '  "metrics": { "lcpMs": 602.053, "cls": 0, "tbtMs": 0, "fcpMs": 602.053 },',
      "t-yellow",
    ],
    [
      '  "summary": { "lcpElement": { "selector": "body > main > h1" } }',
      "t-white",
    ],
    ["}", "t-white"],
  ]),
};

export const AUDIT_META: Record<AuditMode, string> = {
  human: "format: ANSI table · interactive",
  agent: "format: ~500 tokens · zero ANSI",
  json: "format: application/json",
};

export const AGENT_LOOP_STEPS: readonly AgentLoopStep[] = [
  {
    num: "01",
    label: "Baseline audit",
    sub: "Perf 68 · LCP 3,420ms · exit 1",
    statusKind: "fail",
    title: "01. baseline — devtools lighthouse --agent",
    perf: "68",
    perfCls: "t-orange",
    lcp: "3,420 ms",
    lcpCls: "t-orange",
    cls: "0.140",
    clsCls: "t-yellow",
    gate: "2 failed",
    gateCls: "t-orange",
    lines: makeAgentAuditLines("step-01", {
      perf: 68,
      scoreColor: "t-orange",
      lcp: "3,420 ms",
      lcpStatus: "POOR",
      lcpColor: "t-orange",
      cls: "0.140",
      clsStatus: "WARN",
      clsColor: "t-yellow",
      clsNote: "Element: img.hero-banner",
      gateSummary:
        "> ❌ **Performance Budget Failed**: 2 rules failed (exit 1)",
      gateColor: "t-orange",
    }),
  },
  {
    num: "02",
    label: "Agent diagnosis",
    sub: "Reads img.hero-banner (~500 tok)",
    statusKind: "neutral",
    title: "02. agent diagnosis — ~500 tokens · zero ANSI",
    perf: "68",
    perfCls: "t-orange",
    lcp: "3,420 ms",
    lcpCls: "t-orange",
    cls: "0.140",
    clsCls: "t-yellow",
    gate: "diagnosing",
    gateCls: "t-yellow",
    lines: makeLines("step-02", [
      ["Agent (Claude Code / Codex / Cursor):", "t-yellow"],
      [
        "  1. Parsed --agent Markdown output (no ANSI scraping needed)",
        "t-white",
      ],
      ["  2. Identified LCP & CLS culprit: img.hero-banner", "t-cyan"],
      ["  3. Root causes:", "t-white"],
      ["     • 1.8 MB uncompressed PNG delaying LCP to 3,420 ms", "t-orange"],
      ["     • Missing width/height causing 0.140 layout shift", "t-orange"],
      ['     • Missing fetchPriority="high" on hero image', "t-orange"],
    ]),
  },
  {
    num: "03",
    label: "Patch hero.tsx",
    sub: "WebP + dimensions + fetchPriority",
    statusKind: "neutral",
    title: "03. patch — src/app/pricing/hero.tsx",
    perf: "patching",
    perfCls: "t-yellow",
    lcp: "fixing...",
    lcpCls: "t-yellow",
    cls: "0.000",
    clsCls: "t-green",
    gate: "+4 -1 diff",
    gateCls: "t-cyan",
    lines: makeLines("step-03", [
      [
        "diff --git a/src/app/pricing/hero.tsx b/src/app/pricing/hero.tsx",
        "t-dim",
      ],
      ["--- a/src/app/pricing/hero.tsx", "t-dim"],
      ["+++ b/src/app/pricing/hero.tsx", "t-dim"],
      ["@@ -12,1 +12,5 @@ export function PricingHero() {", "t-cyan"],
      ['-  <img src="/hero-banner.png" alt="Pricing" />', "t-orange"],
      ["+  <img", "t-green"],
      ['+    src="/hero-banner.webp"', "t-green"],
      ["+    width={1200} height={630}", "t-green"],
      ['+    fetchPriority="high" alt="Pricing"', "t-green"],
      ["+  />", "t-green"],
    ]),
  },
  {
    num: "04",
    label: "Re-audit pass",
    sub: "Perf 98 · LCP 840ms · exit 0",
    statusKind: "pass",
    title: "04. re-audit — devtools lighthouse --agent",
    perf: "98",
    perfCls: "t-green",
    lcp: "840 ms",
    lcpCls: "t-green",
    cls: "0.000",
    clsCls: "t-green",
    gate: "PASS (exit 0)",
    gateCls: "t-green",
    lines: makeAgentAuditLines("step-04", {
      perf: 98,
      scoreColor: "t-green",
      lcp: "840 ms",
      lcpStatus: "GOOD",
      lcpColor: "t-green",
      cls: "0.000",
      clsStatus: "GOOD",
      clsColor: "t-green",
      clsNote: "-",
      gateSummary:
        "> ✅ **Performance Budget Passed**: All 2 rules met (exit 0)",
      gateColor: "t-green",
    }),
  },
  {
    num: "05",
    label: "Verify diff & regressions",
    sub: "+30 Perf · 0 regressions",
    statusKind: "pass",
    title: "05. verify — devtools lighthouse diff a41c902b c7a03058",
    perf: "98 (+30)",
    perfCls: "t-green",
    lcp: "840 ms",
    lcpCls: "t-green",
    cls: "0.000",
    clsCls: "t-green",
    gate: "0 regressions",
    gateCls: "t-green",
    lines: makeLines("step-05", [
      ["$ devtools lighthouse diff a41c902b c7a03058", "t-dim"],
      [""],
      ["Lighthouse Pairwise Audit Comparison:", "t-white"],
      ["  Performance         68  →  98         +30", "t-green"],
      ["  LCP           3,420 ms  →  840 ms     -2,580 ms", "t-green"],
      ["  CLS              0.140  →  0.000      -0.140", "t-green"],
      ["  TBT             180 ms  →  12 ms      -168 ms", "t-green"],
      [""],
      ["Resolved Insights:", "t-yellow"],
      ["  ✔ LCP request discovery (img.hero-banner)", "t-green"],
      ["  ✔ Image delivery (1.8 MB → 118 KB)", "t-green"],
      ["New Regressions: None (0 issues · all budgets PASS)", "t-green"],
    ]),
  },
];

export const WEB_UI_MODULES: Record<
  "lighthouse" | "seo" | "images",
  WebUiModule
> = {
  lighthouse: {
    key: "lighthouse",
    label: "Lighthouse",
    badge: "live",
    isLive: true,
    summary:
      "Audit Core Web Vitals, inspect LCP phases, and compare multi-run trends locally.",
    url: "http://127.0.0.1:4000/lighthouse",
    cards: [],
  },
  seo: {
    key: "seo",
    label: "SEO",
    badge: "soon",
    isLive: false,
    summary:
      "Check metadata, canonicals, Open Graph tags, and crawlability in the same local UI.",
    url: "http://127.0.0.1:4000/seo",
    title: "SEO Audits",
    desc: "Inspect metadata, canonical links, structured data, and crawlability in the same local UI.",
    cards: [
      {
        k: "Meta & Canonical",
        v: "Planned",
        d: "Title, description, robots, canonical URL",
      },
      {
        k: "Open Graph",
        v: "Planned",
        d: "og:title, og:image, social card preview",
      },
      {
        k: "Crawl & Sitemap",
        v: "Planned",
        d: "Broken links, status codes, sitemap diff",
      },
    ],
  },
  images: {
    key: "images",
    label: "Image Optimization",
    badge: "soon",
    isLive: false,
    summary:
      "Spot oversized assets, missing dimensions, and WebP/AVIF savings across your build.",
    url: "http://127.0.0.1:4000/images",
    title: "Image Optimization",
    desc: "Detect uncompressed PNG/JPEG payloads, missing width/height attributes, and WebP/AVIF savings.",
    cards: [
      {
        k: "Format Savings",
        v: "Planned",
        d: "PNG/JPEG → WebP & AVIF byte deltas",
      },
      {
        k: "CLS Prevention",
        v: "Planned",
        d: "Missing width/height & aspect-ratio checks",
      },
      {
        k: "LCP Priority",
        v: "Planned",
        d: "Hero fetchPriority & preload suggestions",
      },
    ],
  },
};

export const CRT_HELP_LINES: readonly CrtHelpLine[] = [
  { k: "Usage: devtools [options] [command]", v: "", role: "head" },
  { k: "", v: "", role: "blank" },
  { k: "DevTools Developer CLI", v: "", role: "body" },
  { k: "", v: "", role: "blank" },
  { k: "Options:", v: "", role: "section" },
  {
    k: "  -V, --version               ",
    v: "output the version number",
    role: "opt",
  },
  {
    k: "  -h, --help                  ",
    v: "display help for command",
    role: "opt",
  },
  { k: "", v: "", role: "blank" },
  { k: "Commands:", v: "", role: "section" },
  {
    k: "  web [options]               ",
    v: "Start the unified local loopback daemon",
    role: "cmd",
  },
  {
    k: "  browser                     ",
    v: "Manage and inspect local browser provisioning for audit tools",
    role: "cmd",
  },
  {
    k: "  lighthouse [options] [url]  ",
    v: "Execute Lighthouse performance audits and query audit history",
    role: "cmd",
  },
  {
    k: "  help [command]              ",
    v: "display help for command",
    role: "cmd",
  },
];

export const DARK_TERM_PAL: TerminalPalette = {
  bg: "#0c0b0a",
  bloom: "rgba(255, 255, 255, 0.025)",
  prompt: "#8fd16a",
  cmd: "#ffffff",
  section: "#e2b86b",
  optKey: "#e2b86b",
  cmdKey: "#67e8f9",
  body: "#e4e4e7",
  dim: "#a19d96",
  bar: "#8fd16a",
  stats: "#f4f4f5",
  cursor: "#e2b86b",
  isLight: false,
};

export const LIGHT_TERM_PAL: TerminalPalette = {
  bg: "#faf6ee",
  bloom: "rgba(255, 255, 255, 0.25)",
  prompt: "#15803d",
  cmd: "#1c1917",
  section: "#8f5b10",
  optKey: "#8f5b10",
  cmdKey: "#0e7490",
  body: "#292524",
  dim: "#666057",
  bar: "#15803d",
  stats: "#1c1917",
  cursor: "#8f5b10",
  isLight: true,
};
