import type { BuiltinSkill } from "../builtin";

const SKILL = `---
name: web-design
description: NeoBot's house style for an HTML page the user will open and look at, such as an intro or landing page, a report, a document, a dashboard, a guide, an invitation or a résumé. Load it before writing such a page, so that it is built on the kit's stylesheet and looks finished in light and dark. Not for a page in a project that has its own styles, framework or design system; follow the project there.
---

# Web pages in NeoBot's style

A page made here should look finished and calm: real content, a clear hierarchy, room around everything, one accent color. This folder holds:

- \`kit.css\`: the stylesheet, with color tokens for light and dark, type, layout and components.
- \`starter.html\`: an empty page with the kit already inlined. Start from it.
- \`icons.md\`: line icons drawn to match the kit.

## Making the page

1. Copy \`starter.html\` to where the page goes, with one \`cp\`, then read the copy and fill in its title, description and body. If you write the file yourself instead, paste \`kit.css\` into the first \`<style>\` unchanged. Never retype, trim or rewrite the kit, and never link to it: the page has to stand alone, open offline and print.
2. Set \`lang\` on \`<html>\` to the language of the content. Choose the accent with \`data-accent\` on \`<html>\`: leave it out for NeoBot's gold, or use \`blue\`, \`green\`, \`red\` or \`violet\` when the subject asks for it (a brand's own color, a sober business report). One accent per page.
3. Build the page from the components below. CSS for this page alone goes in the second \`<style>\`, and takes every color, radius and font from the kit's variables (\`var(--text-2)\`, \`var(--accent)\`, \`var(--radius)\`, \`var(--font-mono)\`), so that dark mode keeps working. No hex or rgb colors outside the kit.
4. No web fonts, CSS frameworks, icon fonts or CDN scripts unless the user asks for them. Add a script only for behavior the page needs, such as filtering a table or switching tabs, and keep it small and inline.

## What makes it look right

- Content comes first. Write the copy from what the user gave you. Do not invent figures, customers, quotes, logos or prices: ask, or leave them out. No placeholder text.
- Nothing purely decorative: no robots, people, devices, blobs, waves or 3D shapes drawn in SVG, no gradient text or gradient backgrounds, no glows, glass effects or emoji used as icons. When a picture helps, use an image the user has, a \`.window\` showing something real (a screenshot, a short code sample, a mock of the actual interface built from kit parts), a table, or \`.bars\`.
- Hierarchy comes from size, weight and space, not from color. One \`h1\` per page. Keep headings short; open a section with eyebrow, \`h2\` and lead.
- The accent marks what matters most: the primary button, an eyebrow, a link, a key number. If everything is accented, nothing is.
- Align text to the left; center only a short hero, a section head or a call to action. Long text sits in \`.prose\` or \`.container.narrow\`, which keep lines readable.
- Chinese text takes no letter-spacing, italics or all-caps, and uses full-width punctuation.
- Icons only where they help scanning, such as one per feature card. Take them all from \`icons.md\`, at one size; never mix in emoji.
- Spacing comes from the kit's sections and grids; do not add margins between every element. Separate bands by alternating \`.section\` and \`.section.soft\`, not with borders and shadows.

## Components

The page's frame:

\`\`\`html
<header class="topbar"><div class="container">
  <a class="brand" href="#"><span class="brand-mark">N</span>Name</a>
  <nav class="nav"><a href="#features">Features</a><a class="btn small primary" href="#start">Start</a></nav>
</div></header>
<main>
  <section class="section"><div class="container">…</div></section>
  <section class="section soft">…</section>
</main>
<footer class="footer"><div class="container"><span>© 2026 Name</span><a href="#">Contact</a></div></footer>
\`\`\`

- \`.container\` is 1120px wide, \`.container.narrow\` 720px for text. \`.section\` is a band of the page; \`.tight\` makes it shorter and \`.soft\` tints it.
- \`.section-head\` (add \`.center\` to center it) holds \`.eyebrow\`, \`h2\` and \`.lead\`.
- \`.grid\` makes columns of at least 260px (change that with \`style="--min: 200px"\`); \`.grid.cols-2\`, \`.cols-3\` and \`.cols-4\` fix the count and collapse on narrow screens. \`.split\` is two columns that stack on phones. \`.row\` is a wrapping line and \`.stack\` a column, both spaced by \`--gap\`.

A hero, with something real beside it:

\`\`\`html
<section class="hero"><div class="container split">
  <div class="hero-text">
    <span class="badge accent"><span class="dot"></span>Tag</span>
    <h1>Headline</h1>
    <p class="lead">One or two sentences.</p>
    <div class="actions"><a class="btn primary" href="#">Main action</a><a class="btn" href="#">Second</a></div>
  </div>
  <div class="window"><div class="window-bar">Title</div><div class="window-body">…</div></div>
</div></section>
\`\`\`

Centered instead: \`<section class="hero center"><div class="container"><div class="hero-text">…</div></div></section>\`.

The other pieces:

- Buttons: \`.btn\`, \`.btn.primary\`, \`.btn.ghost\`, \`.btn.small\`. An icon inside one takes \`class="i"\`.
- Text: \`.eyebrow\`, \`.lead\`, \`.muted\`, \`.small\`, \`.accent\`, and \`<mark>\` for a highlighted phrase.
- \`.card\`, also \`.card.soft\` and \`.card.raised\`; \`<a class="card">\` is a card that links. It may start with \`<span class="icon"><svg …></svg></span>\`, then \`h3\` and \`p\`.
- \`.badge\`, with \`.accent\`, \`.ok\`, \`.warn\` or \`.danger\`; it may start with \`<span class="dot"></span>\`.
- Key figures: \`<div class="stats"><div class="stat"><span class="stat-label">Label</span><span class="stat-value">1,284</span><span class="stat-note up">↑ 18%</span></div>…</div>\`; \`.down\` for a fall.
- Bars: \`<div class="bars"><div class="bar" style="--value: 58%"><span>Label</span><span class="bar-track"><span></span></span><span class="bar-value">58%</span></div>…</div>\`.
- Tables go in \`<div class="table-wrap">\`; \`class="num"\` on a \`th\` or \`td\` aligns numbers right.
- \`.callout\`, with \`.note\`, \`.ok\`, \`.warn\` or \`.danger\`: a \`<span class="callout-title">\`, then a \`p\`.
- \`<ol class="steps">\` of \`li\`s holding \`h3\` and \`p\`; \`<ol class="timeline">\` likewise, each \`li\` starting with \`<span class="when">date</span>\`.
- \`.faq\` holding \`<details><summary>Question</summary><p>Answer</p></details>\`.
- \`.window\`: a \`.window-bar\` with a title, then a \`.window-body\`, an \`img\` or a \`pre\`.
- \`.cta\`: a closing band holding \`h2\`, \`.lead\` and \`.actions\`.
- Documents: \`.doc-head\` holding a \`.row\` of badges, the \`h1\` and \`<div class="meta"><span>Date</span><span>Author</span></div>\`; then \`.prose\` for long text, which spaces headings, lists, figures and tables for reading.
- \`blockquote\` with a \`cite\`, \`figure\` with a \`figcaption\`, \`code\`, \`pre\` and \`kbd\`.

## Shapes of page

- Intro or landing page: \`.topbar\`, a \`.hero\`, features as a \`.grid.cols-3\` of \`.card\`s, how it works as \`.steps\`, a \`.faq\`, a \`.cta\`, the \`.footer\`.
- Report or document: \`<main class="section"><div class="container narrow">\`, a \`.doc-head\`, the conclusion first in a \`.callout\`, \`.stats\`, then \`.prose\` with \`h2\` sections, tables, \`.bars\` and a \`.timeline\`; a \`.footer\` giving the data's date and source.
- Dashboard: \`.topbar\`, \`.stats\` across a \`.container\`, then a \`.grid.cols-2\` of \`.card\`s holding \`.bars\` and tables.
- Invitation, résumé or one-pager: a \`.container.narrow\` column with a \`.doc-head\`, then \`.card\`s or \`.prose\`. \`data-font="reading"\` on \`<html>\` gives the body text a serif face, for a more literary page.

## Before you finish

If you can open the page in a browser, look at it at desktop width and at about 390px wide: nothing may overflow sideways or overlap. Fix what you see before you tell the user it is done.
`;

const KIT = `/* NeoBot page kit: tokens, base, layout, components. Page CSS takes every color from these tokens. */
:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --bg-soft: #f6f7f9;
  --surface: #ffffff;
  --surface-2: #eef0f4;
  --text: #141a22;
  --text-2: #384150;
  --muted: #5f6878;
  --faint: #939bab;
  --border: rgb(20 26 34 / 0.1);
  --border-strong: rgb(20 26 34 / 0.18);
  --accent: #ad8729;
  --on-accent: #231c0a;
  --ok: #2f7d4f;
  --warn: #b45309;
  --danger: #b4321f;
  --code-bg: #f1f3f6;
  --shadow: 0 1px 3px rgb(20 26 34 / 0.05), 0 10px 30px rgb(20 26 34 / 0.07);
  --radius: 14px;
  --radius-sm: 8px;
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
  --font-serif: ui-serif, "New York", "Iowan Old Style", Georgia, "Songti SC", "Noto Serif CJK SC", serif;
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  --font-body: var(--font-sans);
  --container: 1120px;
  --gutter: clamp(20px, 5vw, 48px);
}
@media screen and (prefers-color-scheme: dark) {
  :root {
    --bg: #12161c;
    --bg-soft: #171c23;
    --surface: #1c222a;
    --surface-2: #262d37;
    --text: #eef1f6;
    --text-2: #cdd3dc;
    --muted: #98a2b3;
    --faint: #6b7586;
    --border: rgb(255 255 255 / 0.09);
    --border-strong: rgb(255 255 255 / 0.17);
    --accent: #d4b05a;
    --on-accent: #231c0a;
    --ok: #74c493;
    --warn: #f0a35a;
    --danger: #ef8a7a;
    --code-bg: #0e1217;
    --shadow: 0 1px 3px rgb(0 0 0 / 0.3), 0 10px 30px rgb(0 0 0 / 0.35);
  }
}
[data-accent="blue"] { --accent: #2f5fd0; --on-accent: #ffffff; }
[data-accent="green"] { --accent: #24774f; --on-accent: #ffffff; }
[data-accent="red"] { --accent: #b8432b; --on-accent: #ffffff; }
[data-accent="violet"] { --accent: #6a4fc8; --on-accent: #ffffff; }
@media screen and (prefers-color-scheme: dark) {
  [data-accent="blue"] { --accent: #82a8f8; --on-accent: #0b1430; }
  [data-accent="green"] { --accent: #6cc495; --on-accent: #0a2016; }
  [data-accent="red"] { --accent: #f08c74; --on-accent: #2a0d07; }
  [data-accent="violet"] { --accent: #ab98f6; --on-accent: #170f33; }
}
:root, [data-accent] {
  --accent-text: color-mix(in oklab, var(--accent) 76%, var(--text));
  --accent-hover: color-mix(in oklab, var(--accent) 88%, var(--text));
  --accent-soft: color-mix(in oklab, var(--accent) 14%, transparent);
}
[data-font="reading"] { --font-body: ui-serif, "New York", "Iowan Old Style", Georgia, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", serif; }

/* Base */
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 16px/1.75 var(--font-body);
  -webkit-font-smoothing: antialiased;
  print-color-adjust: exact;
  -webkit-print-color-adjust: exact;
}
h1, h2, h3, h4 { margin: 0; font-family: var(--font-sans); font-weight: 680; line-height: 1.3; letter-spacing: -0.01em; text-wrap: balance; }
h1 { font-size: clamp(2.25rem, 1.55rem + 2.8vw, 3.5rem); line-height: 1.15; letter-spacing: -0.02em; }
h2 { font-size: clamp(1.625rem, 1.35rem + 1.2vw, 2.25rem); line-height: 1.25; }
h3 { font-size: 1.125rem; }
h4 { font-size: 1rem; }
p, ul, ol, dl, figure, blockquote { margin: 0; }
p { text-wrap: pretty; }
a { color: var(--accent-text); text-decoration-thickness: 1px; text-underline-offset: 3px; }
a:hover { text-decoration-thickness: 2px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
img, svg, video { display: block; max-width: 100%; height: auto; }
hr { margin: 0; border: 0; border-top: 1px solid var(--border); }
strong, b { font-weight: 650; }
mark { padding: 0 0.15em; border-radius: 3px; background: var(--accent-soft); color: inherit; }
::selection { background: color-mix(in oklab, var(--accent) 30%, transparent); }
code, kbd, pre { font-family: var(--font-mono); font-size: 0.875em; }
:not(pre) > code { padding: 0.12em 0.4em; border-radius: 5px; background: var(--code-bg); }
pre { overflow-x: auto; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--code-bg); line-height: 1.6; }
kbd { padding: 0.1em 0.45em; border: 1px solid var(--border-strong); border-bottom-width: 2px; border-radius: 5px; background: var(--surface); }

/* Text */
.eyebrow { color: var(--accent-text); font-size: 0.8125rem; font-weight: 650; letter-spacing: 0.06em; }
.lead { max-width: 38em; color: var(--text-2); font-size: clamp(1.0625rem, 1rem + 0.35vw, 1.25rem); line-height: 1.7; }
.muted { color: var(--muted); }
.small { font-size: 0.875rem; }
.center { text-align: center; }
.accent { color: var(--accent-text); }

/* Layout */
.container { width: min(var(--container), 100% - 2 * var(--gutter)); margin-inline: auto; }
.container.narrow { --container: 720px; }
.section { padding-block: clamp(56px, 8vw, 104px); }
.section.tight { padding-block: clamp(36px, 5vw, 56px); }
.section.soft { background: var(--bg-soft); }
.section-head { display: grid; gap: 12px; max-width: 680px; margin-bottom: clamp(28px, 4vw, 48px); }
.section-head.center { margin-inline: auto; justify-items: center; text-align: center; }
.section-head .lead { font-size: 1.0625rem; }
.stack { display: flex; flex-direction: column; gap: var(--gap, 16px); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap, 12px); }
.grid { display: grid; gap: var(--gap, 20px); grid-template-columns: repeat(auto-fit, minmax(min(var(--min, 260px), 100%), 1fr)); }
.grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.grid.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.grid.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.split { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: center; gap: clamp(32px, 6vw, 80px); }
@media (max-width: 900px) {
  .grid.cols-3, .grid.cols-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .split { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 600px) {
  .grid.cols-2, .grid.cols-3, .grid.cols-4 { grid-template-columns: minmax(0, 1fr); }
}

/* Top bar and footer */
.topbar { position: sticky; top: 0; z-index: 10; border-bottom: 1px solid var(--border); background: color-mix(in srgb, var(--bg) 86%, transparent); backdrop-filter: saturate(1.4) blur(14px); -webkit-backdrop-filter: saturate(1.4) blur(14px); }
.topbar > .container { display: flex; align-items: center; gap: 24px; min-height: 64px; }
.brand { display: inline-flex; align-items: center; gap: 10px; color: var(--text); font-size: 1.0625rem; font-weight: 700; text-decoration: none; }
.brand-mark { display: grid; flex: none; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: var(--accent); color: var(--on-accent); font-size: 0.875rem; font-weight: 750; }
.nav { display: flex; align-items: center; gap: 4px; margin-left: auto; }
.nav a:not(.btn) { padding: 6px 12px; border-radius: 8px; color: var(--text-2); font-size: 0.9375rem; text-decoration: none; }
.nav a:not(.btn):hover { background: var(--surface-2); color: var(--text); }
@media (max-width: 640px) { .nav a:not(.btn) { display: none; } }
.footer { padding-block: 28px; border-top: 1px solid var(--border); color: var(--muted); font-size: 0.875rem; }
.footer > .container { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 24px; }
.footer a { color: inherit; }

/* Hero */
.hero { padding-block: clamp(64px, 10vw, 132px) clamp(56px, 8vw, 104px); }
.hero-text { display: grid; justify-items: start; gap: 20px; }
.hero.center .hero-text { justify-items: center; text-align: center; }
.hero.center .lead { margin-inline: auto; }
.actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; }
.hero.center .actions { justify-content: center; }

/* Buttons */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 42px; padding: 0 18px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--surface); color: var(--text); font: 600 0.9375rem/1 var(--font-sans); text-decoration: none; cursor: pointer; transition: background-color 0.15s, border-color 0.15s; }
.btn:hover { background: var(--surface-2); }
.btn.primary { border-color: transparent; background: var(--accent); color: var(--on-accent); }
.btn.primary:hover { background: var(--accent-hover); }
.btn.ghost { border-color: transparent; background: transparent; }
.btn.ghost:hover { background: var(--surface-2); }
.btn.small { min-height: 34px; padding: 0 12px; border-radius: 8px; font-size: 0.875rem; }
.btn svg { width: 16px; height: 16px; }

/* Icons: 24×24 line drawings, in an .icon tile or inline */
svg.i, .icon svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.btn svg.i { width: 16px; height: 16px; }
.icon { display: grid; flex: none; place-items: center; width: 40px; height: 40px; border-radius: 10px; background: var(--accent-soft); color: var(--accent-text); }

/* Cards */
.card { display: flex; flex-direction: column; gap: 10px; padding: 24px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
.card > .icon { margin-bottom: 6px; }
.card h3 { font-size: 1.0625rem; }
.card p { color: var(--text-2); font-size: 0.9375rem; line-height: 1.7; }
.card.soft { border-color: transparent; background: var(--bg-soft); }
.section.soft .card.soft { background: var(--surface); }
.card.raised { box-shadow: var(--shadow); }
a.card { color: inherit; text-decoration: none; transition: border-color 0.15s, box-shadow 0.15s; }
a.card:hover { border-color: var(--border-strong); box-shadow: var(--shadow); }

/* Badges */
.badge { --tone: var(--muted); display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border-radius: 999px; background: color-mix(in oklab, var(--tone) 13%, transparent); color: color-mix(in oklab, var(--tone) 80%, var(--text)); font-size: 0.8125rem; font-weight: 600; line-height: 1.6; white-space: nowrap; }
.badge.accent { --tone: var(--accent); }
.badge.ok { --tone: var(--ok); }
.badge.warn { --tone: var(--warn); }
.badge.danger { --tone: var(--danger); }
.dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }

/* Figures */
.stats { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); }
.stat { display: grid; align-content: start; gap: 2px; padding: 18px 20px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
.stat-label { color: var(--muted); font-size: 0.8125rem; }
.stat-value { font-size: clamp(1.75rem, 1.45rem + 1vw, 2.25rem); font-weight: 700; letter-spacing: -0.02em; line-height: 1.25; font-variant-numeric: tabular-nums; }
.stat-note { color: var(--muted); font-size: 0.8125rem; }
.up { color: var(--ok); }
.down { color: var(--danger); }
.bars { display: grid; gap: 12px; }
.bar { display: grid; grid-template-columns: minmax(72px, 9em) minmax(0, 1fr) 4.5em; align-items: center; gap: 14px; font-size: 0.9375rem; }
.bar-track { height: 10px; overflow: hidden; border-radius: 999px; background: var(--surface-2); }
.bar-track > span { display: block; width: var(--value, 0%); height: 100%; border-radius: inherit; background: var(--accent); }
.bar-value { color: var(--text-2); font-variant-numeric: tabular-nums; text-align: right; }

/* Tables */
.table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
table { width: 100%; border-collapse: collapse; font-size: 0.9375rem; font-variant-numeric: tabular-nums; }
th, td { padding: 12px 16px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; }
th { background: var(--bg-soft); color: var(--muted); font-size: 0.8125rem; font-weight: 600; white-space: nowrap; }
tbody tr:last-child > * { border-bottom: 0; }
.num { text-align: right; }

/* Notes and quotes */
.callout { --tone: var(--accent); display: grid; gap: 4px; padding: 16px 20px; border: 1px solid color-mix(in oklab, var(--tone) 28%, transparent); border-radius: var(--radius-sm); background: color-mix(in oklab, var(--tone) 7%, var(--bg)); }
.callout.note { --tone: var(--muted); }
.callout.ok { --tone: var(--ok); }
.callout.warn { --tone: var(--warn); }
.callout.danger { --tone: var(--danger); }
.callout-title { color: color-mix(in oklab, var(--tone) 75%, var(--text)); font-weight: 650; }
blockquote, .quote { padding-left: 20px; border-left: 3px solid var(--accent); color: var(--text-2); font-size: 1.0625rem; }
blockquote cite, .quote cite { display: block; margin-top: 8px; color: var(--muted); font-size: 0.875rem; font-style: normal; }

/* Sequences */
.steps, .timeline { display: grid; margin: 0; padding: 0; list-style: none; counter-reset: step; }
.steps > li, .timeline > li { position: relative; padding: 0 0 28px 52px; counter-increment: step; }
.steps > li:last-child, .timeline > li:last-child { padding-bottom: 0; }
.steps > li::before { content: counter(step); position: absolute; top: 0; left: 0; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--accent-soft); color: var(--accent-text); font-size: 0.875rem; font-weight: 700; }
.timeline > li::before { content: ""; position: absolute; top: 9px; left: 11px; width: 10px; height: 10px; border: 2px solid var(--accent); border-radius: 50%; background: var(--bg); }
.steps > li::after, .timeline > li::after { content: ""; position: absolute; top: 40px; bottom: 8px; left: 16px; width: 1px; background: var(--border-strong); }
.timeline > li::after { top: 26px; }
.steps > li:last-child::after, .timeline > li:last-child::after { display: none; }
.steps h3, .timeline h3 { font-size: 1.0625rem; }
.steps h3 { line-height: 32px; }
.steps p, .timeline p { color: var(--text-2); }
.when { color: var(--muted); font-size: 0.8125rem; font-variant-numeric: tabular-nums; }
.faq { border-top: 1px solid var(--border); }
.faq details { border-bottom: 1px solid var(--border); }
.faq summary { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 0; font-weight: 600; list-style: none; cursor: pointer; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: "+"; flex: none; color: var(--muted); font-size: 1.375rem; font-weight: 400; line-height: 1; transition: transform 0.2s; }
.faq details[open] summary::after { transform: rotate(45deg); }
.faq details > :not(summary) { padding-bottom: 18px; color: var(--text-2); }

/* Frames */
.window { overflow: hidden; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); box-shadow: var(--shadow); }
.window-bar { display: flex; align-items: center; gap: 12px; height: 40px; padding: 0 14px; border-bottom: 1px solid var(--border); background: var(--bg-soft); color: var(--muted); font-size: 0.8125rem; }
.window-bar::before { content: ""; flex: none; width: 10px; height: 10px; margin-right: 32px; border-radius: 50%; background: var(--border-strong); box-shadow: 16px 0 var(--border-strong), 32px 0 var(--border-strong); }
.window-body { padding: 20px; }
.window > img { width: 100%; }
.window pre { border: 0; border-radius: 0; margin: 0; }
.cta { display: grid; justify-items: center; gap: 16px; padding: clamp(40px, 6vw, 72px) 24px; border: 1px solid var(--border); border-radius: calc(var(--radius) + 6px); background: var(--bg-soft); text-align: center; }
.cta .lead { font-size: 1.0625rem; }
figure > img { border-radius: var(--radius); }
figcaption { margin-top: 10px; color: var(--muted); font-size: 0.875rem; }

/* Long text: articles, reports, documentation */
.prose { max-width: 720px; }
.prose > * + * { margin-top: 1em; }
.prose > h2 { margin-top: 2.2em; font-size: 1.5rem; }
.prose > h3 { margin-top: 1.8em; font-size: 1.1875rem; }
.prose > h2 + *, .prose > h3 + * { margin-top: 0.6em; }
.prose > ul, .prose > ol { padding-left: 1.4em; }
.prose > ul > li + li, .prose > ol > li + li { margin-top: 0.35em; }
.prose > ul > li::marker, .prose > ol > li::marker { color: var(--faint); }
.prose > :is(figure, .table-wrap, .callout, pre, .bars, .steps, .timeline, blockquote) { margin-block: 1.6em; }
.doc-head { display: grid; gap: 14px; padding-bottom: 28px; margin-bottom: 36px; border-bottom: 1px solid var(--border); }
.meta { display: flex; flex-wrap: wrap; gap: 4px 18px; color: var(--muted); font-size: 0.875rem; }

@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
@media print {
  @page { margin: 16mm; }
  body { font-size: 11pt; }
  .topbar { position: static; backdrop-filter: none; }
  .section, .hero { padding-block: 24px; }
  .card, .stat, .callout, .window, figure, tr, .bar, .steps > li, .timeline > li { break-inside: avoid; }
  h2, h3 { break-after: avoid; }
  .actions, .nav { display: none; }
}
`;

const ICONS = `# Icons

Line icons from Lucide (ISC license), drawn on a 24×24 grid. Paste one inside an \`.icon\` tile, or give it \`class="i"\` to use it inline (in a button or beside text); the kit sets the stroke, so leave out fill and stroke attributes.

\`\`\`html
<span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></span>
\`\`\`

| Name | Inside the \`<svg viewBox="0 0 24 24" aria-hidden="true">\` |
| --- | --- |
| arrow-right | \`<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>\` |
| arrow-down | \`<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>\` |
| check | \`<path d="M20 6 9 17l-5-5"/>\` |
| x | \`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>\` |
| plus | \`<path d="M5 12h14"/><path d="M12 5v14"/>\` |
| search | \`<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>\` |
| folder | \`<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>\` |
| file-text | \`<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>\` |
| code | \`<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>\` |
| terminal | \`<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>\` |
| image | \`<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>\` |
| video | \`<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>\` |
| music | \`<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>\` |
| message | \`<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>\` |
| mail | \`<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>\` |
| users | \`<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>\` |
| calendar | \`<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>\` |
| clock | \`<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>\` |
| chart | \`<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>\` |
| trending-up | \`<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>\` |
| zap | \`<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>\` |
| shield | \`<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>\` |
| lock | \`<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>\` |
| globe | \`<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>\` |
| download | \`<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>\` |
| link | \`<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>\` |
| settings | \`<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>\` |
| book | \`<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>\` |
| lightbulb | \`<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>\` |
| heart | \`<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>\` |
| map-pin | \`<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>\` |
`;

const STARTER = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Title</title>
<meta name="description" content="What the page is, in one sentence">
<style>
${KIT}</style>
<style>
/* This page's own CSS: colors, radii and fonts from the kit's variables. */
</style>
</head>
<body>
<main>
</main>
</body>
</html>
`;

/** NeoBot's house style for HTML pages: a stylesheet, a page to start from, and how to use them. */
export const webDesign: BuiltinSkill = {
  folder: "web-design",
  files: { "SKILL.md": SKILL, "kit.css": KIT, "starter.html": STARTER, "icons.md": ICONS },
};
