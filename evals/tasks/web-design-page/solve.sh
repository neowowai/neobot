set -e
cp "$NEOBOT_HOME/builtin-skills/web-design/starter.html" index.html
node - <<'EOF'
const { readFileSync, writeFileSync } = require("node:fs");
const body = `<header class="topbar"><div class="container">
  <a class="brand" href="#"><span class="brand-mark">t</span>tidyx</a>
  <nav class="nav"><a href="#use">Use</a><a class="btn small primary" href="#install">Install</a></nav>
</div></header>
<main>
  <section class="hero"><div class="container split">
    <div class="hero-text">
      <span class="badge accent"><span class="dot"></span>MIT licence</span>
      <h1>Tidy a folder, and put it back</h1>
      <p class="lead">tidyx moves the files in a folder into subfolders by type, by month or by size, and can undo the last sort.</p>
      <div class="actions"><a class="btn primary" href="#install">Install</a><a class="btn" href="#use">See how</a></div>
    </div>
    <div class="window"><div class="window-bar">Terminal</div><pre>tidyx sort ~/Downloads --by type
tidyx undo ~/Downloads</pre></div>
  </div></section>
  <section class="section soft" id="use"><div class="container">
    <div class="section-head"><span class="eyebrow">Use</span><h2>Three ways to sort</h2><p class="lead">Hidden files and folders stay where they are.</p></div>
    <div class="grid cols-3">
      <div class="card"><h3>By type</h3><p>images/, documents/, audio/, video/, archives/ and other/.</p></div>
      <div class="card"><h3>By month</h3><p>One folder a month, such as 2025-11/ and 2025-12/.</p></div>
      <div class="card"><h3>By size</h3><p>small/ under 1 MB, medium/ under 100 MB, and large/.</p></div>
    </div>
  </div></section>
  <section class="section"><div class="container narrow">
    <ol class="steps">
      <li><h3>Look first</h3><p><code>--dry-run</code> prints what would move and moves nothing.</p></li>
      <li><h3>Sort</h3><p>Each sort writes <code>.tidyx-undo.json</code> in the folder.</p></li>
      <li><h3>Undo</h3><p><code>tidyx undo</code> puts every file back. A second sort replaces the record, so only the last sort can be undone.</p></li>
    </ol>
  </div></section>
  <section class="cta" id="install"><div class="container">
    <h2>Install</h2>
    <p class="lead">Needs Node 20 or later. Works on macOS, Linux and Windows.</p>
    <pre><code>npm install -g tidyx</code></pre>
  </div></section>
</main>
<footer class="footer"><div class="container"><span>tidyx, MIT licence</span></div></footer>
`;
const page = readFileSync("index.html", "utf8")
  .replace("<title>Title</title>", "<title>tidyx: tidy a folder, and put it back</title>")
  .replace("What the page is, in one sentence", "tidyx sorts a folder's files into subfolders by type, month or size, and can undo the last sort.")
  .replace("<main>\n</main>", body.trim());
writeFileSync("index.html", page);
EOF
