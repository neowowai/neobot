/**
 * Drives the built desktop app end to end: key onboarding for an OpenAI-compatible service,
 * a task with tool calls and approvals, settings, undo, skills, connectors and plugins, a task
 * that works in the built-in browser, a message with attachments and mentions, and resuming
 * after a restart.
 * Screenshots land in e2e/screenshots/.
 *
 *   pnpm --filter @neobot/desktop e2e
 *
 * NEOBOT_E2E_APP=…/NeoBot.app/Contents/MacOS/NeoBot drives a packaged app instead of the build.
 *
 * By default the service is a local mock, so nothing leaves the machine. To run the same
 * flow against a real service (it spends tokens and stores the key in a temporary profile):
 *
 *   NEOBOT_E2E_BASE_URL=… NEOBOT_E2E_API_KEY=… NEOBOT_E2E_MODEL=… pnpm --filter @neobot/desktop e2e
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { OTHER_SITE, type Step, startMockOpenAI } from "./mock-openai.mts";

const desktopDir = path.resolve(import.meta.dirname, "..");
const shotsDir = path.join(desktopDir, "e2e", "screenshots");
const electronPath = createRequire(import.meta.url)("electron") as string;
const TASK = "What's in this project? Add a NOTES.md that summarises it.";
const BROWSER_TASK = "Order two coffees for Ada on the order form, then check the supplier's site.";
const LINK_TASK = "Open the links page and follow the supplier link.";
/** A name that resolves nowhere: the test only needs NeoBot to ask before it would go there. */
const OUTSIDE_SITE = "https://supplier.neobot-e2e.invalid/";

const liveKey = process.env.NEOBOT_E2E_API_KEY;
let mockURL = "";
const mock = liveKey
  ? null
  : await startMockOpenAI({
      apiKey: "sk-mock-e2e-key-Q7xZ",
      model: "mock-model",
      reply: (lastToolCall, turn) => {
        if (turn.userText.includes("<recent-commits>")) return { text: "Add a changelog" };
        if (turn.userText.includes("Remember that we use pnpm")) {
          if (lastToolCall !== null) return { text: "I will remember that." };
          return { toolCall: { id: "call_remember", name: "remember", arguments: { note: "Use pnpm, never npm.", scope: "project" } } };
        }
        if (turn.userText.includes("What do you remember")) return { text: "That this project uses pnpm." };
        if (turn.userText.includes("List what changed in")) return { text: "Nothing changed today." };
        if (turn.userText.includes("Write a changelog")) {
          if (lastToolCall !== null) return { text: "The changelog is written." };
          return { text: "Writing it.", toolCall: { id: "call_changelog", name: "write_file", arguments: { path: "CHANGELOG.md", content: "# Changelog\n\n- Started.\n" } } };
        }
        if (turn.userText.includes("order form")) return browserStep(lastToolCall, turn.toolText);
        if (turn.userText.includes("supplier link")) return linkStep(lastToolCall, turn.toolText);
        if (turn.userText.includes("Look at these")) return { text: "Got them: a picture, the README, the brief, the script and the release skill." };
        if (turn.userText.includes("Summarize the transcript inside <summary>")) {
          return { text: "<summary>The user sent two pictures; both arrived.</summary>" };
        }
        if (turn.userText.includes("Touch a marker")) {
          if (lastToolCall === null) return { toolCall: { id: "call_touch", name: "bash", arguments: { command: "touch marker.txt" } } };
          return { text: "Touched the marker." };
        }
        if (turn.userText.includes("Count the lines of README")) {
          if (lastToolCall === null) return { toolCall: { id: "call_wc", name: "bash", arguments: { command: "wc -l README.md" } } };
          return { text: `Counted with wc: ${turn.toolText.trim()}` };
        }
        if (turn.userText.includes("Use a helper")) {
          if (lastToolCall !== null) return { text: `The helper reports: ${turn.toolText}` };
          const task = { description: "Count README lines", prompt: "Count the lines of README.md and report the number." };
          return { text: "Asking a helper.", toolCall: { id: "call_agent", name: "agent", arguments: task } };
        }
        if (turn.userText.includes("Plan a notes file")) {
          const call = (id: string, name: string, args: unknown, text?: string) => ({ text, toolCall: { id, name, arguments: args } });
          if (lastToolCall === null) return call("call_look", "web_fetch", { url: `${mockURL}/form` }, "Looking first.");
          if (lastToolCall === "call_look") return call("call_early", "write_file", { path: "plan-note.txt", content: "early\n" }, "Trying to write.");
          if (lastToolCall === "call_early") {
            return call("call_present", "present_plan", { plan: "## Plan\n\n1. Write `plan-note.txt`\n2. Check it is there" }, "Here is my plan.");
          }
          if (lastToolCall === "call_present") return call("call_write", "write_file", { path: "plan-note.txt", content: "planned\n" });
          return { text: "The note is written, as planned." };
        }
        if (turn.userText.includes("Count the files")) {
          if (lastToolCall === null) {
            const command = "ls | wc -l && echo held > sandbox-note.txt && (exec 3<>/dev/tcp/192.0.2.1/80)";
            return { text: "Counting.", toolCall: { id: "call_count", name: "bash", arguments: { command } } };
          }
          if (lastToolCall === "call_count") {
            return { text: "Now a note outside.", toolCall: { id: "call_outside", name: "bash", arguments: { command: "touch outside-note.txt", unsandboxed: true } } };
          }
          return { text: "Counted, and left both notes." };
        }
        if (turn.userText.includes("Also say which folder")) return { text: "Made it, in the project folder." };
        if (turn.userText.includes("Make a scratch file")) {
          if (lastToolCall !== null) return { text: "Made it." };
          return { text: "Making it.", toolCall: { id: "call_scratch", name: "write_file", arguments: { path: "scratch.txt", content: "scratch\n" } } };
        }
        if (turn.userText.includes("What have we done")) return { text: "We looked at two pictures." };
        if (turn.userText.includes("Which model")) return { text: "The second one, from the summary." };
        if (turn.userText.includes("And now")) return { text: "Carrying on from the summary." };
        if (turn.userText.includes("Two pictures")) return { text: "Both pictures arrived." };
        const plan = (done: number) => ({
          todos: ["Look at the project files", "Write NOTES.md", "Summarise the result"].map((content, i) => ({
            content,
            status: i < done ? "completed" : i === done ? "in_progress" : "pending",
          })),
        });
        if (lastToolCall === null) {
          return {
            reasoning: "Planning the steps first.",
            text: "I'll look at the project, then write the notes.",
            toolCall: { id: "call_plan", name: "todo_write", arguments: plan(0) },
          };
        }
        if (lastToolCall === "call_plan") {
          return {
            reasoning: "Looking at what is in the project first.",
            toolCall: { id: "call_find", name: "glob", arguments: { pattern: "*.js" } },
          };
        }
        if (lastToolCall === "call_find") {
          return { toolCall: { id: "call_ls", name: "bash", arguments: { command: "ls" } } };
        }
        if (lastToolCall === "call_write") {
          return { toolCall: { id: "call_done", name: "todo_write", arguments: plan(3) } };
        }
        if (lastToolCall === "call_ls") {
          return {
            text: "There's a README and one script. Adding the notes file now.",
            toolCall: {
              id: "call_write",
              name: "write_file",
              arguments: { path: "NOTES.md", content: "# Notes\n\n- index.js prints a greeting\n" },
            },
          };
        }
        return {
          text:
            "Done. The folder has:\n\n- `README.md`, the project description\n- `index.js`, which prints a greeting\n\n" +
            "I added **NOTES.md** with a short summary. Run `node index.js` to try the script, " +
            `or open [the demo page](${mockURL}/preview). The project's own page is [page.html](file://${workspace}/page.html).`,
        };
      },
    });
mockURL = mock?.url ?? "";
const backend = liveKey
  ? { baseURL: required("NEOBOT_E2E_BASE_URL"), apiKey: liveKey, model: required("NEOBOT_E2E_MODEL") }
  : { baseURL: mock?.url ?? "", apiKey: "sk-mock-e2e-key-Q7xZ", model: "mock-model" };

const dataDir = await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-home-")));
const workspace = await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-project-")));
await writeFile(path.join(workspace, "README.md"), "# Demo\n\nA tiny project.\n");
await writeFile(path.join(workspace, "index.js"), 'console.log("hello");\n');
await writeFile(
  path.join(workspace, "page.html"),
  "<!doctype html><title>Demo</title><body style='font-family:sans-serif;padding:24px'><h1>Preview works</h1><p>Loaded from the project folder.</p></body>",
);
await mkdir(shotsDir, { recursive: true });
// Start in English so the steps below can find things by their English labels.
await writeFile(path.join(dataDir, "settings.json"), JSON.stringify({ language: "en", theme: "light" }));

await mkdir(path.join(dataDir, "commands"), { recursive: true });
await writeFile(path.join(dataDir, "commands", "standup.md"), "---\ndescription: Say what changed\nargument-hint: <when>\n---\n\nList what changed in $ARGUMENTS.\n");
const skillDir = path.join(dataDir, "skills", "release");
await mkdir(skillDir, { recursive: true });
await writeFile(path.join(skillDir, "SKILL.md"), "---\nname: release\ndescription: Cut a release and tag it\n---\n\nRun the bump script, then tag.\n");
const pluginDir = path.join(await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-plugin-"))), "demo");
await mkdir(path.join(pluginDir, ".claude-plugin"), { recursive: true });
await writeFile(path.join(pluginDir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "demo", version: "1.0.0", description: "A demo plugin" }));
await mkdir(path.join(pluginDir, "skills", "review"), { recursive: true });
await writeFile(path.join(pluginDir, "skills", "review", "SKILL.md"), "---\nname: review\ndescription: Review a change\n---\n\nRead the diff.\n");
const mcpFixture = path.resolve(desktopDir, "..", "host", "test", "fixtures", "mcp-server.mjs");
const { startOAuthServer } = (await import(path.resolve(desktopDir, "..", "host", "test", "fixtures", "oauth-server.mjs"))) as {
  startOAuthServer(): Promise<{ url: string; close(): void }>;
};
const oauthServer = await startOAuthServer();
const gitServer = await serveGitRepository();
const PULL_REQUEST_PAGE = "http://git.neobot-e2e.invalid/team/tracker/-/merge_requests/new";
const gitProject = await makeGitProject();
const CONNECTOR_SECRET = "e2e-connector-secret-91c4";

/** The browser task: every step takes its refs from the page as the previous tool result described it. */
function browserStep(lastToolCall: string | null, page: string): Step {
  const ref = (pattern: RegExp) => {
    const found = pattern.exec(page)?.[1];
    if (!found) throw new Error(`The page outline has nothing matching ${pattern}:\n${page}`);
    return found;
  };
  switch (lastToolCall) {
    case null:
      return { text: "Opening the form.", toolCall: { id: "call_open", name: "browser_navigate", arguments: { url: `${mockURL.replace("http://", "")}/form` } } };
    case "call_open":
      return { toolCall: { id: "call_name", name: "browser_type", arguments: { ref: ref(/textbox "Name" \[ref=(e\d+)\]/), text: "Ada" } } };
    case "call_name":
      return { toolCall: { id: "call_item", name: "browser_type", arguments: { ref: ref(/combobox "Item" \[ref=(e\d+)\]/), text: "coffee" } } };
    case "call_item":
      return { toolCall: { id: "call_qty", name: "browser_type", arguments: { ref: ref(/textbox "Quantity" \[ref=(e\d+)\]/), text: "2" } } };
    case "call_qty":
      return { toolCall: { id: "call_submit", name: "browser_click", arguments: { ref: ref(/button "Place order" \[ref=(e\d+)\]/) } } };
    case "call_submit":
      return { toolCall: { id: "call_help", name: "browser_click", arguments: { ref: ref(/clickable "Help" \[ref=(e\d+)\]/) } } };
    case "call_help":
      return { toolCall: { id: "call_shot", name: "browser_screenshot", arguments: {} } };
    case "call_shot":
      return { toolCall: { id: "call_outside", name: "browser_navigate", arguments: { url: OUTSIDE_SITE } } };
    default:
      return { text: "The order is placed. I did not open the supplier's site." };
  }
}

/** The link task: a click on a page of this computer that lands on a site nobody approved. */
function linkStep(lastToolCall: string | null, page: string): Step {
  switch (lastToolCall) {
    case null:
      return { toolCall: { id: "call_links", name: "browser_navigate", arguments: { url: `${mockURL.replace("http://", "")}/links` } } };
    case "call_links": {
      const ref = /"Supplier catalog" \[ref=(e\d+)\]/.exec(page)?.[1];
      if (!ref) throw new Error(`The page outline has no supplier link:\n${page}`);
      return { toolCall: { id: "call_follow", name: "browser_click", arguments: { ref } } };
    }
    default:
      return { text: "The link led to another site." };
  }
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required when NEOBOT_E2E_API_KEY is set.`);
  return value;
}

function launch(): Promise<ElectronApplication> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k, v]) => v !== undefined && !k.startsWith("ANTHROPIC_") && !k.startsWith("OPENAI_") && !k.startsWith("NEOBOT_E2E_"),
    ),
  ) as Record<string, string>;
  const packaged = process.env.NEOBOT_E2E_APP;
  return electron.launch({
    executablePath: packaged ?? electronPath,
    // The package folder, as in development, so the app reads its name and version from package.json.
    // The other site resolves to the mock service, so following a link there loads a page.
    args: [...(packaged ? [] : [desktopDir]), `--host-resolver-rules=MAP ${OTHER_SITE} 127.0.0.1`],
    // The app's git has the settings of this run alone: nobody's hooks, signing or name.
    env: { ...env, NEOBOT_HOME: dataDir, NEOBOT_UPDATE_FEED: `${gitServer.url}/updates`, GIT_CONFIG_GLOBAL: gitProject.config, GIT_CONFIG_NOSYSTEM: "1" },
    // Playwright pins prefers-color-scheme to light unless told not to; the app sets it from Appearance.
    colorScheme: null,
  });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) });
}

const steps: string[] = [];
/**
 * A one-commit repository at `<url>/demo.git`, served as plain files (git's "dumb" HTTP
 * protocol), and `<url>/hang/…`, which never answers; `held` counts requests it left waiting.
 */
async function serveGitRepository() {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
  const work = await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-repo-"));
  git(work, "init", "-q");
  git(work, "config", "user.email", "e2e@example.invalid");
  git(work, "config", "user.name", "e2e");
  git(work, "config", "commit.gpgsign", "false");
  await writeFile(path.join(work, "README.md"), "# Demo\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "init");
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-served-")));
  git(root, "clone", "-q", "--bare", work, "demo.git");
  git(path.join(root, "demo.git"), "update-server-info");
  // What electron-builder writes beside a release, here for a version that will always be newer; the zip it names is not served.
  await mkdir(path.join(root, "updates"));
  await writeFile(
    path.join(root, "updates", "latest-mac.yml"),
    "version: 9.9.9\nfiles:\n  - url: NeoBot-9.9.9-arm64.zip\n    sha512: AAAA\n    size: 1\npath: NeoBot-9.9.9-arm64.zip\nsha512: AAAA\nreleaseDate: '2026-12-01T00:00:00.000Z'\n",
  );
  const state = { held: 0 };
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    if (pathname.startsWith("/hang/")) {
      state.held++;
      return;
    }
    const file = path.join(root, pathname);
    if (!file.startsWith(`${root}${path.sep}`)) return void res.writeHead(404).end();
    readFile(file).then(
      (data) => res.writeHead(200, { "content-type": "application/octet-stream" }).end(data),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    state,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * A project that is a git repository with one commit, and the remote it pushes to: a bare
 * repository beside it that answers a push the way GitLab does, by naming the page that opens
 * a merge request.
 */
async function makeGitProject() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-git-")));
  const config = path.join(root, "gitconfig");
  await writeFile(config, "[user]\n\tname = E2E\n\temail = e2e@example.invalid\n[init]\n\tdefaultBranch = main\n");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const dir = path.join(root, "tracker");
  const remote = path.join(root, "tracker.git");
  await mkdir(dir);
  git(dir, "init", "-q");
  await writeFile(path.join(dir, "README.md"), "# Tracker\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "Start the tracker");
  git(root, "init", "-q", "--bare", remote);
  await writeFile(
    path.join(remote, "hooks", "post-receive"),
    `#!/bin/sh\necho\necho "To create a merge request for the branch, visit:"\necho "  ${PULL_REQUEST_PAGE}"\necho\n`,
    { mode: 0o755 },
  );
  git(dir, "remote", "add", "origin", remote);
  git(dir, "push", "-q", "-u", "origin", "main");
  return { dir, remote, config, git };
}

/**
 * Records the app's notifications in place of showing them: the window is never in front
 * during a run, so every task would otherwise notify the person at this computer. Nothing in
 * the stub may be a named function inside another: tsx 4 wraps those in a helper that the
 * app's main process does not have.
 */
async function recordNotifications(target: ElectronApplication): Promise<void> {
  await target.evaluate(({ Notification }) => {
    const shown: Electron.Notification[] = [];
    (globalThis as unknown as { shownNotes: typeof shown }).shownNotes = shown;
    Notification.prototype.show = function (this: Electron.Notification) {
      shown.push(this);
    };
  });
}

function step(name: string): void {
  steps.push(name);
  console.log(`· ${name}`);
}

/** Approves every request until the run ends; returns how many approvals it gave. */
async function approveUntilDone(page: Page, timeoutMs: number): Promise<number> {
  const stop = page.getByRole("button", { name: "Stop" });
  await stop.waitFor();
  const deadline = Date.now() + timeoutMs;
  let approvals = 0;
  for (;;) {
    const card = page.locator(".permission-card");
    if (await card.isVisible()) {
      if (approvals === 0) await shot(page, "04-permission");
      console.log(`  approving: ${await card.locator(".permission-target").textContent()}`);
      await card.getByRole("button", { name: "Allow", exact: true }).click();
      approvals++;
      continue;
    }
    if (!(await stop.isVisible())) return approvals;
    if (Date.now() > deadline) throw new Error("The task did not finish in time.");
    await page.waitForTimeout(250);
  }
}

let app = await launch();
await recordNotifications(app);
try {
  const page = await app.firstWindow();
  const keyTail = backend.apiKey.slice(-4);

  step("onboarding offers the providers");
  await page.getByRole("heading", { name: "Welcome to NeoBot" }).waitFor();
  await page.getByRole("radio", { name: /^OpenAI-compatible/ }).click();
  await page.locator('input[name="base-url"]').fill(backend.baseURL);
  await shot(page, "01-onboarding");

  if (mock) {
    step("a rejected key is reported and not saved");
    await page.locator('input[name="api-key"]').fill("sk-wrong-key-0000");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("alert").filter({ hasText: "rejected this key" }).waitFor();
    assert.equal(existsSync(path.join(dataDir, "secrets.json")), false);
  }

  step("a working key lists the models to pick from");
  await page.locator('input[name="api-key"]').fill(backend.apiKey);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator('input[name="model"]').waitFor();
  const offered = await page.locator("datalist option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  assert.ok(offered.includes(backend.model), `${backend.model} should be offered, got ${offered.join(", ")}`);
  if (mock) assert.ok(!offered.includes("mock-image-1"), "image models are not offered");
  await page.locator('input[name="model"]').fill(backend.model);
  await shot(page, "02-pick-model");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: "What should we work on?" }).waitFor();

  step("the key is stored encrypted and the endpoint normalised");
  const secrets = await readFile(path.join(dataDir, "secrets.json"), "utf8");
  assert.ok(!secrets.includes(backend.apiKey.slice(3, 15)), "secrets.json must not contain the key in plain text");
  const settings = JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8"));
  assert.equal(settings.provider, "openai-compatible");
  assert.equal(settings.providers["openai-compatible"].model, backend.model);
  assert.match(settings.providers["openai-compatible"].baseURL, /\/v1$/);

  step("an empty sidebar offers to add a project, and the message box adds an existing folder");
  await page.locator(".sidebar-empty").getByRole("button", { name: "New project" }).waitFor();
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
  }, workspace);
  await page.getByRole("button", { name: "Choose project" }).click();
  await page.getByRole("menu", { name: "Project" }).getByText("No projects yet").waitFor();
  await page.getByRole("menuitem", { name: "Use an existing folder" }).click();
  await page.locator(".composer-bar").getByRole("button", { name: path.basename(workspace) }).waitFor();
  await page.locator(".session-group.folder", { hasText: path.basename(workspace) }).getByText("No tasks yet").waitFor();
  assert.equal(JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")).projects[0].path, workspace);
  await shot(page, "03-new-task");

  step("run a task, approving what it asks for");
  await page.locator(".composer-input").fill(TASK);
  await page.keyboard.press("Enter");
  const approvals = await approveUntilDone(page, liveKey ? 300_000 : 30_000);
  assert.ok(approvals >= 1, "creating a file in ask mode needs an approval");
  if (mock) assert.equal(approvals, 1, "the read-only ls runs without asking");
  const errors = await page.locator(".notice.error").allTextContents();
  assert.deepEqual(errors, [], `the run reported errors: ${errors.join(" / ")}`);
  assert.ok(existsSync(path.join(workspace, "NOTES.md")), "NOTES.md was created");
  if (mock) {
    await page.getByText("I added").waitFor();
    await page.getByText("3 of 3 done").waitFor();
  }
  await page.locator(".tool-group-head").last().click();
  await shot(page, "05-done");

  step("the sidebar groups tasks by folder, and a task moves into a new section");
  const sidebar = page.locator(".sidebar");
  const taskButton = sidebar.getByRole("button", { name: /What's in this project/ });
  await sidebar.locator(".session-group.folder .session-group-label", { hasText: path.basename(workspace) }).waitFor();
  await sidebar.getByRole("button", { name: "View options" }).click();
  await page.getByRole("menuitem", { name: /Group by/ }).hover();
  assert.equal(await page.getByRole("menuitemradio", { name: "Folder" }).getAttribute("aria-checked"), "true");
  await shot(page, "05b-sidebar-menu");
  await page.getByRole("menuitem", { name: "New section" }).click();
  await sidebar.getByRole("textbox", { name: "Section name" }).fill("Review");
  await page.keyboard.press("Enter");
  await taskButton.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to “Review”" }).click();
  await sidebar.locator(".session-group.section", { hasText: "Review" }).getByRole("button", { name: /What's in this project/ }).waitFor();
  const sidebarSettings = JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")).sidebar;
  assert.equal(sidebarSettings.sections[0].name, "Review");
  assert.equal(sidebarSettings.sections[0].sessionIds.length, 1);
  await shot(page, "05c-sidebar-section");

  step("a new project is made from the sidebar in a chosen place, renamed, and removed until added again");
  const projectsRoot = await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-projects-"));
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
  }, projectsRoot);
  const workspaceGroup = sidebar.locator(".session-group.folder", { hasText: path.basename(workspace) });
  assert.equal(await workspaceGroup.getByText("No tasks yet").count(), 0, "a folder whose task is in a section is not empty");
  await sidebar.getByRole("button", { name: "Add project" }).click();
  await shot(page, "05c2-add-project-menu");
  await page.getByRole("menuitem", { name: /New project/ }).click();
  const newProject = page.getByRole("dialog", { name: "New project" });
  await newProject.getByRole("button", { name: "Change…" }).click();
  await newProject.getByText(path.basename(projectsRoot)).waitFor();
  await newProject.getByRole("textbox", { name: "Project name" }).fill("Launch site");
  await newProject.getByText(`Creates ${path.join(projectsRoot, "Launch site")}`).waitFor();
  await shot(page, "05d-new-project");
  await newProject.getByRole("button", { name: "Create project" }).click();
  await newProject.waitFor({ state: "detached" });
  assert.ok(existsSync(path.join(projectsRoot, "Launch site")), "the project folder was made");
  const launchGroup = sidebar.locator(".session-group.folder", { hasText: "Launch site" });
  await launchGroup.getByText("No tasks yet").waitFor();
  await page.locator(".composer-bar").getByRole("button", { name: "Launch site" }).waitFor();

  await launchGroup.locator(".session-group-head").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await sidebar.getByRole("textbox", { name: "Project name" }).fill("Launch");
  await page.keyboard.press("Enter");
  const renamed = sidebar.locator(".session-group.folder", { hasText: "Launch" });
  await renamed.locator(".session-group-label", { hasText: /^Launch$/ }).waitFor();
  await page.locator(".composer-bar").getByRole("button", { name: "Launch" }).click();
  const picker = page.getByRole("menu", { name: "Project" });
  assert.deepEqual(
    await picker.getByRole("menuitemradio").locator(".menu-item-label").allTextContents(),
    ["Launch", path.basename(workspace)],
    "the newest project comes first",
  );
  await shot(page, "05d2-project-picker");
  await picker.getByRole("menuitemradio", { name: new RegExp(path.basename(workspace)) }).click();

  await renamed.hover();
  await renamed.getByRole("button", { name: "Options for Launch" }).click();
  await page.getByRole("menuitem", { name: "Remove from sidebar" }).click();
  await page.getByText("“Launch” was removed from the sidebar.", { exact: false }).waitFor();
  await renamed.waitFor({ state: "detached" });
  assert.ok(existsSync(path.join(projectsRoot, "Launch site")), "removing a project keeps its folder");
  const removed = JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")).projects;
  assert.deepEqual(
    removed.map((p: { name: string | null; hidden: boolean }) => [p.name, p.hidden]),
    [[null, false], ["Launch", true]],
  );
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
  }, path.join(projectsRoot, "Launch site"));
  await sidebar.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("menuitem", { name: /Use an existing folder/ }).click();
  await sidebar.locator(".session-group.folder .session-group-label", { hasText: /^Launch$/ }).waitFor();
  await shot(page, "05e-projects");

  step("a git repository is cloned into a new project, and closing the dialog stops a clone");
  await sidebar.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("menuitem", { name: /Clone from Git/ }).click();
  const cloneDialog = page.getByRole("dialog", { name: "Clone a repository" });
  await cloneDialog.getByRole("textbox", { name: "Git address" }).fill(`${gitServer.url}/demo.git`);
  assert.equal(await cloneDialog.getByRole("textbox", { name: "Project name" }).inputValue(), "demo", "the name comes from the address");
  await cloneDialog.getByText(`Clones into ${path.join(projectsRoot, "demo")}`).waitFor();
  await shot(page, "05f-clone");
  await cloneDialog.getByRole("button", { name: "Clone", exact: true }).click();
  await cloneDialog.waitFor({ state: "detached" });
  assert.equal(await readFile(path.join(projectsRoot, "demo", "README.md"), "utf8"), "# Demo\n");
  await sidebar.locator(".session-group.folder .session-group-label", { hasText: /^demo$/ }).waitFor();
  await page.locator(".composer-bar .project-chip", { hasText: "demo" }).waitFor();

  await sidebar.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("menuitem", { name: /Clone from Git/ }).click();
  await cloneDialog.getByRole("textbox", { name: "Git address" }).fill(`${gitServer.url}/hang/slow.git`);
  await cloneDialog.getByRole("button", { name: "Clone", exact: true }).click();
  await cloneDialog.getByRole("status").getByText(/Cloning into|Connecting/).waitFor();
  for (let i = 0; gitServer.state.held === 0; i++) {
    assert.ok(i < 100, "git asked the server for the repository");
    await page.waitForTimeout(100);
  }
  await shot(page, "05g-cloning");
  await cloneDialog.getByRole("button", { name: "Cancel" }).click();
  await cloneDialog.waitFor({ state: "detached" });
  for (let i = 0; existsSync(path.join(projectsRoot, "slow")); i++) {
    assert.ok(i < 50, "a stopped clone leaves no folder behind");
    await page.waitForTimeout(100);
  }

  step("dropping something that is not a folder on the sidebar is refused, and the message box does not take it");
  const dropOnSidebar = (kind: "dragenter" | "drop") =>
    page.evaluate((type) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["plain words"], "notes.txt", { type: "text/plain" }));
      document.querySelector(".sidebar .session-list")?.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }, kind);
  await dropOnSidebar("dragenter");
  await sidebar.locator(".sidebar-drop", { hasText: "Drop folders to add them as projects" }).waitFor();
  assert.equal(await page.locator(".composer.dragging").count(), 0, "the message box ignores a drag over the sidebar");
  await shot(page, "05h-sidebar-drop");
  await dropOnSidebar("drop");
  await page.locator(".toast", { hasText: "Only folders can be added as projects." }).waitFor();
  await sidebar.locator(".sidebar-drop").waitFor({ state: "detached" });
  assert.equal(await page.locator(".composer-attachments .attachment-chip").count(), 0, "nothing was attached");

  await page.locator(".composer-bar .project-chip").click();
  await picker.getByRole("menuitemradio", { name: new RegExp(path.basename(workspace)) }).click();
  await page.locator(".composer-bar").getByRole("button", { name: path.basename(workspace) }).waitFor();
  await sidebar.locator(".session-item", { hasText: /What's in this project/ }).click();

  step("the files panel lists the project and previews a file");
  await page.locator(".panel-toggles").getByRole("button", { name: "Files" }).click();
  await page.locator(".tree-row", { hasText: "NOTES.md" }).click();
  await page.locator(".file-markdown h1", { hasText: "Notes" }).waitFor();
  await shot(page, "06-files");

  step("the file list's width follows the divider");
  const drag = async (target: import("playwright").Locator, dx: number) => {
    // A window that is still growing moves what is to be dragged: wait until it has stayed put.
    let box = await target.boundingBox();
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(75);
      const again = await target.boundingBox();
      if (box && again && again.x === box.x && again.y === box.y) break;
      box = again;
    }
    assert.ok(box, "the drag target is on screen");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, y, { steps: 6 });
    await page.mouse.up();
  };
  // The default window leaves the panel too narrow for two panes.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1600, 900));
  // The panel's width is capped by the window's, so a drag before the window has grown would be cut short.
  await page.waitForFunction(() => window.innerWidth >= 1590);
  await drag(page.locator(".panel-resizer"), -260);
  const filesPane = page.locator(".panel-page:not(.hidden)");
  const fileList = filesPane.locator(".files-split:not(.compact) .files-tree:not(.closed)");
  await fileList.waitFor();
  const listBefore = (await fileList.boundingBox())?.width ?? 0;
  // The list is on the right, so it grows as its left edge is dragged to the left.
  await drag(filesPane.locator(".split-handle"), -90);
  const listAfter = (await fileList.boundingBox())?.width ?? 0;
  assert.ok(Math.abs(listAfter - listBefore - 90) <= 2, `the list follows the drag: ${listBefore} → ${listAfter}`);
  assert.equal(await page.evaluate(() => localStorage.getItem("neobot.files.listWidth")), String(Math.round(listAfter)));
  await shot(page, "06b-files-split");
  await filesPane.locator(".split-handle").dblclick();
  assert.ok(Math.abs(((await fileList.boundingBox())?.width ?? 0) - listBefore) <= 1, "a double-click restores the default width");

  step("the file tree can be hidden, and the file opened in another app");
  const previewPane = filesPane.locator(".files-preview");
  const previewBefore = (await previewPane.boundingBox())?.width ?? 0;
  await filesPane.getByRole("button", { name: "Hide file tree" }).click();
  await fileList.waitFor({ state: "detached" });
  await filesPane.locator(".files-tree.closed").waitFor({ state: "hidden" });
  assert.ok(((await previewPane.boundingBox())?.width ?? 0) > previewBefore, "the preview takes the tree's room");
  assert.equal(await page.evaluate(() => localStorage.getItem("neobot.files.tree")), "hidden");
  await filesPane.locator(".crumb.current", { hasText: "NOTES.md" }).waitFor();
  await filesPane.getByRole("button", { name: "Open with" }).click();
  const openWithMenu = page.getByRole("menu", { name: "Open with" });
  await openWithMenu.getByRole("menuitem", { name: "Default app" }).waitFor();
  await openWithMenu.getByRole("menuitem", { name: "Save as…" }).waitFor();
  await shot(page, "06c-files-open-with");
  await page.keyboard.press("Escape");
  await openWithMenu.waitFor({ state: "detached" });
  await filesPane.getByRole("button", { name: "Show file tree" }).click();
  await fileList.waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1240, 820));
  await page.waitForTimeout(200);

  step("the changes panel shows the new file's diff");
  await page.getByRole("tab", { name: /Changes/ }).click();
  await page.locator(".change-row", { hasText: "NOTES.md" }).click();
  await page.locator(".diff-line.add", { hasText: "# Notes" }).waitFor();
  await shot(page, "07-changes");

  step("an HTML file opens as its page, and in the browser");
  const guestURLs = () =>
    app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().filter((w) => w.getType() === "webview").map((w) => w.getURL()),
    );
  const showsPage = async (count: number) => {
    for (let i = 0; i < 50; i++) {
      if ((await guestURLs()).filter((u) => u.startsWith("file://") && u.endsWith("page.html")).length >= count) return;
      await page.waitForTimeout(100);
    }
    throw new Error("page.html was not shown");
  };
  await page.getByRole("tab", { name: /Files/ }).click();
  // A narrow panel slides the tree away once a file is open; bring it back.
  const showFiles = page.locator(".panel-page:not(.hidden)").getByRole("button", { name: "Show file tree" });
  if (await showFiles.isVisible()) await showFiles.click();
  await page.locator(".tree-row", { hasText: "page.html" }).click();
  await page.locator(".page-preview webview").waitFor();
  await showsPage(1);
  await page.waitForTimeout(400);
  await shot(page, "07b-html-preview");
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await page.locator(".code-view", { hasText: "Preview works" }).waitFor();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.locator(".page-preview webview").waitFor();
  await page.getByRole("button", { name: "Preview in browser" }).click();
  await page.waitForFunction(() =>
    (document.querySelector<HTMLInputElement>(".address-input")?.value ?? "").endsWith("page.html"),
  );
  await showsPage(2);
  await page.waitForTimeout(400);
  await shot(page, "08-browser");

  if (mock) {
    step("links in a reply open web pages in the browser and project files as previews");
    await page.locator(".markdown a", { hasText: "the demo page" }).click();
    await page.waitForFunction(() =>
      (document.querySelector<HTMLInputElement>(".address-input")?.value ?? "").endsWith("/preview"),
    );
    assert.ok((await guestURLs()).some((u) => u.endsWith("/preview")));
    await page.locator(".markdown .file-link", { hasText: "page.html" }).click();
    await page.getByRole("tab", { name: /Files/, selected: true }).waitFor();
    const filePage = page.locator(".panel-page:not(.hidden)");
    assert.equal(await filePage.locator(".crumb.current").textContent(), "page.html", "the link opened the project file, by its path in the project");
    await filePage.locator(".page-preview webview").waitFor();
  }

  step("the terminal runs the user's shell in the project folder");
  await page.getByRole("tab", { name: /Terminal/ }).click();
  await page.locator(".terminal-host .xterm").waitFor();
  await page.keyboard.type('echo neobot-$((6*7)) "$(basename "$PWD")"\n');
  const terminalRows = page.locator(".terminal-host .xterm-rows");
  await terminalRows.getByText(`neobot-42 ${path.basename(workspace)}`).waitFor({ timeout: 20_000 });
  await shot(page, "08c-terminal");

  step("the account menu opens settings at the saved key, which can be tested");
  const accountButton = page.locator(".sidebar-bottom .account-button");
  await accountButton.getByText(`OpenAI-compatible · ${backend.model}`).waitFor();
  await accountButton.click();
  const accountMenu = page.getByRole("menu", { name: /settings and preferences/ });
  const { version } = JSON.parse(await readFile(path.join(desktopDir, "package.json"), "utf8")) as { version: string };
  await accountMenu.getByText(`NeoBot ${version}`).waitFor();
  await shot(page, "09-account-menu");
  await page.getByRole("menuitem", { name: "Models and API keys" }).click();
  await page.getByRole("button", { name: "Models" }).click();
  await page.getByText(`sk-…${keyTail}`).waitFor();
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await page.getByText("The key works").waitFor();
  await shot(page, "09-settings");
  await page.keyboard.press("Escape");

  step("a newer version on the update feed is announced, and getting it is the user's choice");
  await page.keyboard.press("Meta+,");
  const announced = page.locator(".settings").getByText("Version 9.9.9 is available");
  // The app also checks by itself a little after launch; whichever came first, the answer is the same.
  if (!(await announced.isVisible())) {
    await page.getByRole("button", { name: "Check for updates" }).click({ timeout: 3000 }).catch(() => {});
  }
  await announced.waitFor();
  await page.locator(".update-pill", { hasText: "Version 9.9.9 is available" }).waitFor();
  await shot(page, "09a-update");
  await page.locator(".settings").getByRole("button", { name: "Download" }).click();
  await page.locator(".settings").getByText(/^The update failed: /).waitFor();
  await page.locator(".settings").getByRole("button", { name: "Try again" }).waitFor();
  await page.keyboard.press("Escape");

  step("undo reverts the files the task changed with file tools");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  const toast = page.locator(".toast");
  await toast.waitFor();
  const undone = (await toast.textContent()) ?? "";
  if (mock) {
    assert.match(undone, /Reverted 1 file/);
    assert.equal(existsSync(path.join(workspace, "NOTES.md")), false);
  } else {
    console.log(`  ${undone}`);
  }

  step("the customize page lists skills, connects a connector and installs a plugin");
  const extensionsFile = path.join(dataDir, "extensions.json");
  const readExtensions = async () => JSON.parse(await readFile(extensionsFile, "utf8").catch(() => "{}"));
  await page.locator(".sidebar").getByRole("button", { name: "Customize" }).click();
  await page.getByRole("heading", { name: "Customize" }).waitFor();
  await page.getByRole("tab", { name: "Skills" }).click();
  const skillCard = page.locator(".ext-card", { hasText: "release" });
  await skillCard.getByText("Cut a release and tag it").waitFor();
  await skillCard.getByRole("switch", { name: "release" }).click();
  await page.waitForFunction(() => document.querySelector('.ext-card [role="switch"]')?.getAttribute("aria-checked") === "false");
  assert.deepEqual((await readExtensions()).disabledSkills, ["user/release"]);
  await skillCard.getByRole("switch", { name: "release" }).click();
  await skillCard.getByRole("button", { name: "More actions for release" }).click();
  await page.getByRole("menuitem", { name: "View SKILL.md" }).click();
  await page.locator(".skill-source", { hasText: "Run the bump script" }).waitFor();
  await page.keyboard.press("Escape");
  await shot(page, "09b-skills");

  await page.getByRole("tab", { name: "Connectors" }).click();
  await page.getByRole("button", { name: "Add connector" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Name", { exact: true }).fill("Echo");
  await form.getByLabel(/^Command/).fill(`'${process.execPath}' '${mcpFixture}'`);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await form.getByRole("textbox", { name: "Variable name" }).fill("GREETING");
  await form.getByLabel("Value", { exact: true }).fill(CONNECTOR_SECRET);
  await shot(page, "09c-connector-form");
  await form.getByRole("button", { name: "Save" }).click();
  const echoCard = page.locator(".ext-card", { hasText: "Echo" });
  await echoCard.getByRole("button", { name: "Connected · 3 tools" }).click({ timeout: 30_000 });
  await echoCard.getByText("Upper-cases the text.").waitFor();
  const extensionsText = await readFile(extensionsFile, "utf8");
  assert.ok(extensionsText.includes("GREETING") && !extensionsText.includes(CONNECTOR_SECRET), "only the variable's name is in extensions.json");
  await shot(page, "09d-connectors");

  // The browser a sign-in opens is the real one; here the page is fetched instead, and the
  // test server approves at once, as a user who clicked "Allow" would.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`the sign-in page answered ${res.status}`);
    };
  });
  await page.getByRole("button", { name: "Add connector" }).click();
  await form.getByLabel("Name", { exact: true }).fill("Secure");
  await form.getByRole("radio", { name: "Remote (HTTP)" }).click();
  await form.getByLabel(/^Server address/).fill(oauthServer.url);
  await form.getByRole("button", { name: "Save" }).click();
  const secureCard = page.locator(".ext-card", { hasText: "Secure" });
  await secureCard.getByRole("button", { name: "Connected · 1 tool" }).waitFor({ timeout: 30_000 });
  await secureCard.getByRole("button", { name: "More actions for Secure" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).waitFor();
  await page.keyboard.press("Escape");
  await shot(page, "09d2-connector-signed-in");

  await page.getByRole("tab", { name: "Plugins" }).click();
  await page.getByRole("button", { name: "Install plugin" }).click();
  await page.getByRole("dialog").getByLabel("Git address").fill(pluginDir);
  await page.getByRole("dialog").getByRole("button", { name: "Install", exact: true }).click();
  await page.locator(".ext-card", { hasText: "A demo plugin" }).getByText("1 skill").waitFor();
  assert.ok(existsSync(path.join(dataDir, "plugins", "demo", ".claude-plugin", "plugin.json")), "the plugin was copied into the data folder");
  await shot(page, "09e-plugins");
  await page.getByRole("tab", { name: "Skills" }).click();
  await page.locator(".ext-card", { hasText: "demo:review" }).waitFor();

  if (mock) {
    step("settings offer browser and computer control, the computer off until switched on");
    await page.locator(".sidebar-bottom .account-button").click();
    await page.getByRole("menuitem", { name: /^Settings/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Computer use" }).click();
    assert.equal(await page.getByRole("switch", { name: "Use the built-in browser" }).getAttribute("aria-checked"), "true");
    const computerSwitch = page.getByRole("switch", { name: "Control apps on this Mac" });
    assert.equal(await computerSwitch.getAttribute("aria-checked"), "false");
    if (process.platform === "darwin") {
      await computerSwitch.click();
      const steps = page.locator(".setup-step");
      await steps.nth(2).waitFor();
      assert.deepEqual(await steps.locator(".setup-title").allTextContents(), ["Allow Accessibility", "Allow Screen Recording", "Try it"]);
      await shot(page, "09f-settings-control");
      await computerSwitch.click();
      await steps.first().waitFor({ state: "detached" });
    }
    await page.keyboard.press("Escape");

    step("the agent fills in and submits a form in the built-in browser, without being asked for a local page");
    const browserGuest = <T,>(code: string) =>
      app.evaluate(async ({ webContents }, source) => {
        const guest = webContents.getAllWebContents().find((w) => w.getType() === "webview" && w.getURL().endsWith("/form"));
        return guest ? ((await guest.executeJavaScript(source)) as unknown) : null;
      }, code) as Promise<T | null>;
    await page.locator(".sidebar .nav-item").first().click();
    await page.locator(".composer-input").fill(BROWSER_TASK);
    await page.keyboard.press("Enter");
    const siteCard = page.locator(".permission-card");
    await siteCard.waitFor({ timeout: 60_000 });
    assert.equal(await browserGuest("document.getElementById('out').textContent"), "Ordered 2 × Coffee for Ada");
    assert.equal(await browserGuest("document.title"), "Order placed");
    await page.getByRole("tab", { name: /Browser/, selected: true }).waitFor();
    await shot(page, "09g-browser-control");

    step("it asks before using a site outside this computer, and a refusal stops it there");
    await siteCard.getByText("Allow NeoBot to use this site in the browser?").waitFor();
    assert.equal(await siteCard.locator(".permission-target").textContent(), new URL(OUTSIDE_SITE).hostname);
    await siteCard.getByRole("button", { name: "Always allow this site" }).waitFor();
    await shot(page, "09h-site-permission");
    await siteCard.getByRole("button", { name: "Deny" }).click();
    await page.getByText("The order is placed.").waitFor();
    assert.ok(((await browserGuest<string>("location.href")) ?? "").endsWith("/form"), "the browser stayed on the form");

    const browserCalls = mock.requests
      .filter((r) => r.path === "/v1/chat/completions")
      .map((r) => r.body as { messages: { role: string; content: unknown; tool_call_id?: string }[]; tools: { function: { name: string } }[] })
      .filter((b) => b.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("order form")));
    assert.equal(browserCalls.length, 9, "nine model turns for the browser task");
    const names = browserCalls[0]?.tools.map((t) => t.function.name) ?? [];
    assert.ok(names.includes("browser_navigate") && !names.includes("computer"), "the task has the browser tools and not the computer's");
    const finalMessages = browserCalls.at(-1)?.messages ?? [];
    const toolResult = (id: string) => String(finalMessages.find((m) => m.role === "tool" && m.tool_call_id === id)?.content ?? "");
    assert.match(toolResult("call_open"), /Page: Order form[\s\S]*heading "Order" \[level=1\][\s\S]*combobox "Item" \[ref=e\d+\] value="Tea" options=\["Tea","Coffee"\]/);
    assert.match(toolResult("call_item"), /^Chose "Coffee"\./);
    assert.match(toolResult("call_submit"), /Page: Order placed[\s\S]*text: Ordered 2 × Coffee for Ada/);
    assert.match(toolResult("call_help"), /The page showed a dialog, which was accepted: alert: "Call 555-0100"/);
    assert.match(toolResult("call_shot"), /^Screenshot of http:\/\/127\.0\.0\.1:\d+\/form, \d+×\d+ CSS pixels\./);
    assert.match(toolResult("call_outside"), /^Error: The user did not allow: open https:\/\/supplier\.neobot-e2e\.invalid\//);
    const picture = finalMessages.find((m) => m.role === "user" && Array.isArray(m.content) && JSON.stringify(m.content).includes("image_url"));
    const pictureURL = (picture?.content as { type: string; image_url?: { url: string } }[] | undefined)?.find((p) => p.type === "image_url")?.image_url?.url ?? "";
    assert.match(pictureURL, /^data:image\/jpeg;base64,\/9j\//, "the screenshot reached the model as a JPEG");
    assert.ok(pictureURL.length > 3000, "the screenshot is not an empty picture");

    step("a click that lands on a site nobody approved does not bring that site's page back to the model");
    await page.locator(".sidebar .nav-item").first().click();
    await page.locator(".composer-input").fill(LINK_TASK);
    await page.keyboard.press("Enter");
    await page.getByText("The link led to another site.").waitFor();
    const guestURLs = await app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().filter((w) => w.getType() === "webview").map((w) => w.getURL()),
    );
    assert.ok(guestURLs.some((url) => url.includes(`${OTHER_SITE}:`) && url.endsWith("/catalog")), `the browser went to the other site: ${guestURLs.join(", ")}`);
    const linkCalls = mock.requests
      .filter((r) => r.path === "/v1/chat/completions")
      .map((r) => r.body as { messages: { role: string; content: unknown; tool_call_id?: string }[] })
      .filter((b) => b.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("supplier link")));
    const followed = String(linkCalls.at(-1)?.messages.find((m) => m.role === "tool" && m.tool_call_id === "call_follow")?.content ?? "");
    assert.match(followed, /not the page this call was approved for, so its content was not read/);
    assert.ok(!JSON.stringify(linkCalls).includes("CATALOG-E2E-7731"), "nothing of the other site's page reached the model");
  }

  if (mock) {
    step("pictures and files are attached, and a file and a skill mentioned, from the message box");
    const dot = path.join(await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-e2e-files-"))), "dot.png");
    await writeFile(dot, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
    const brief = path.join(path.dirname(dot), "brief.pdf");
    await writeFile(brief, "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
    await page.locator(".sidebar .nav-item").first().click();
    await page.locator(".composer-file-input").setInputFiles([dot, path.join(workspace, "README.md"), brief]);
    await page.locator(".composer-attachments .attachment-chip.image img").waitFor();
    await page.locator(".composer-attachments .attachment-chip.file", { hasText: "README.md" }).waitFor();
    const box = page.locator(".composer-input");
    await box.click();
    await page.keyboard.type("Look at these with @ind");
    await page.getByRole("option", { name: /index\.js/ }).waitFor();
    await page.keyboard.press("Enter");
    const chips = box.locator(".mention");
    await chips.first().waitFor();
    await page.keyboard.type("and @rel");
    await page.getByRole("option", { name: /release/ }).waitFor();
    await shot(page, "09i-composer-mention");
    await page.getByRole("option", { name: /release/ }).click();
    assert.deepEqual(await chips.allTextContents(), ["index.js", "release"], "each mention is a chip that shows its name");
    assert.deepEqual(await chips.evaluateAll((els) => els.map((el) => el.getAttribute("contenteditable"))), ["false", "false"]);

    step("a mention is one unit: a single Backspace removes it, and copying gives its token");
    await page.keyboard.press("Backspace");
    assert.equal(await chips.count(), 2, "the space after a chip goes first");
    await page.keyboard.press("Backspace");
    assert.deepEqual(await chips.allTextContents(), ["index.js"], "one Backspace removes the whole mention");
    await page.keyboard.type("@rel");
    await page.getByRole("option", { name: /release/ }).waitFor();
    await page.keyboard.press("Tab");
    assert.equal(await chips.count(), 2);
    // Read from the event, not the system clipboard, which belongs to whoever runs this.
    const copied = await box.evaluate((el) => {
      document.getSelection()?.selectAllChildren(el);
      const transfer = new DataTransfer();
      el.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
      document.getSelection()?.collapseToEnd();
      return transfer.getData("text/plain");
    });
    assert.equal(copied, "Look at these with @index.js and @release ");
    await shot(page, "09i2-composer-chips");
    await page.keyboard.press("Enter");
    assert.equal(await chips.count(), 0, "the box is empty after sending");
    await page.getByText("Got them:").waitFor();
    await page.locator(".message.user .message-pictures img").waitFor();
    assert.deepEqual(await page.locator(".message.user .bubble .mention").allTextContents(), ["index.js", "release"], "the sent message shows the mentions as chips");
    assert.deepEqual(await page.locator(".message.user .message-chips .attachment-chip").allTextContents(), ["README.md", "brief.pdf"], "what the text mentions is not listed a second time");
    await shot(page, "09j-message-attachments");

    const sent = mock.requests
      .filter((r) => r.path === "/v1/chat/completions")
      .map((r) => (r.body as { messages: { role: string; content: unknown }[] }).messages)
      .findLast((messages) => JSON.stringify(messages).includes("Look at these"));
    type Part = { type: string; text?: string; image_url?: { url: string }; file?: { filename: string; file_data: string } };
    const parts = sent?.find((m) => m.role === "user")?.content as Part[];
    assert.deepEqual(parts.map((p) => p.type), ["file", "text", "image_url"]);
    assert.equal(parts[0]?.file?.filename, "brief.pdf");
    assert.match(parts[0]?.file?.file_data ?? "", /^data:application\/pdf;base64,JVBERi0/, "the PDF itself went to the model");
    assert.match(parts[2]?.image_url?.url ?? "", /^data:image\/png;base64,iVBOR/);
    const words = parts[1]?.text ?? "";
    assert.ok(words.includes("Look at these with @index.js and @release"), "the model reads the mentions as @ tokens in the text");
    assert.ok(words.includes(`- file "brief.pdf" at ${JSON.stringify(brief)}`) && words.includes("document 1 above"), "the PDF is listed as a document the model was shown");
    assert.ok(words.includes(`- image "dot.png" at ${JSON.stringify(dot)} — picture 1 above`), "the picture is listed with the file it came from");
    assert.ok(words.includes('- file "README.md" at "README.md"'), "the attached project file is listed by its path in the project");
    assert.ok(words.includes('- file "index.js" at "index.js" — mentioned as @index.js'), "the mentioned file is listed");
    assert.ok(words.includes('- skill "release" — load it with the skill tool'), "the mentioned skill is listed");
  }

  if (mock) {
    step("a picture dropped on the window and one pasted into the box are attached; a dropped blob that is no file is refused");
    await page.locator(".sidebar .nav-item").first().click();
    const box = page.locator(".composer-input");
    await box.click();
    // Events made in the page carry files that are on no disk, as a screenshot from the clipboard is.
    const carry = (event: "drop" | "paste" | "dragenter", name: string, type: string) =>
      page.evaluate(
        ([kind, fileName, mime]) => {
          const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
          const transfer = new DataTransfer();
          transfer.items.add(new File([mime === "image/png" ? png : "plain words"], fileName as string, { type: mime as string }));
          if (kind === "paste") {
            document.querySelector(".composer-input")?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
          } else {
            window.dispatchEvent(new DragEvent(kind as string, { dataTransfer: transfer, bubbles: true, cancelable: true }));
          }
        },
        [event, name, type],
      );
    await carry("dragenter", "dropped.png", "image/png");
    await page.locator(".composer.dragging .composer-drop", { hasText: "Drop to add to your message" }).waitFor();
    await shot(page, "09k-composer-drop");
    await carry("drop", "dropped.png", "image/png");
    await page.locator(".composer-attachments .attachment-chip.image", { hasText: "dropped.png" }).waitFor();
    await page.locator(".composer.dragging").waitFor({ state: "detached" });
    await carry("paste", "pasted.png", "image/png");
    await page.locator(".composer-attachments .attachment-chip.image", { hasText: "pasted.png" }).waitFor();
    await carry("drop", "notes.txt", "text/plain");
    await page.locator(".toast", { hasText: "notes.txt can't be attached" }).waitFor();
    assert.equal(await page.locator(".composer-attachments .attachment-chip").count(), 2);
    await page.locator(".attachment-chip", { hasText: "pasted.png" }).getByRole("button", { name: "Remove pasted.png" }).click();
    assert.equal(await page.locator(".composer-attachments .attachment-chip").count(), 1);
    await carry("paste", "pasted.png", "image/png");
    await page.locator(".composer-attachments .attachment-chip.image", { hasText: "pasted.png" }).waitFor();
    await box.click();
    await page.keyboard.type("Two pictures");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("please");
    await page.keyboard.press("Enter");
    await page.getByText("Both pictures arrived.").waitFor();
    assert.equal(await page.locator(".message.user .message-pictures img").count(), 2);

    const carried = mock.requests
      .filter((r) => r.path === "/v1/chat/completions")
      .map((r) => (r.body as { messages: { role: string; content: unknown }[] }).messages)
      .findLast((messages) => JSON.stringify(messages).includes("Two pictures"));
    const carriedParts = carried?.find((m) => m.role === "user")?.content as { type: string; text?: string }[];
    assert.deepEqual(carriedParts.map((p) => p.type), ["text", "image_url", "image_url"]);
    assert.ok((carriedParts[0]?.text ?? "").includes("Two pictures\nplease\n"), "Shift+Enter makes a line break in the message");
    const savedAt = [...(carriedParts[0]?.text ?? "").matchAll(/- image "(?:dropped|pasted)\.png" at ("[^"]+")/g)].map((m) => JSON.parse(m[1] ?? '""') as string);
    assert.equal(savedAt.length, 2, "both pictures are listed with where they were saved");
    assert.ok(savedAt.every((file) => file.startsWith(path.join(dataDir, "sessions")) && existsSync(file)), "pictures that came from no file are kept in the session folder");

    step("a conversation is summarized when asked, and the next message goes to the model with the summary in its place");
    const chatMessages = () =>
      (mock.requests.findLast((r) => r.path === "/v1/chat/completions")?.body as { messages: { role: string; content: unknown }[] }).messages;
    await page.getByRole("button", { name: /Context used: \d+%/ }).click();
    const contextMenu = page.getByRole("menu", { name: /Context used/ });
    await contextMenu.getByText("1K of 128K tokens").waitFor();
    await shot(page, "09l-context");
    await contextMenu.getByRole("menuitem", { name: "Summarize now" }).click();
    const dividers = page.locator(".compaction");
    await dividers.first().getByRole("button", { name: "Earlier conversation summarized" }).click();
    await dividers.first().getByText("The user sent two pictures; both arrived.").waitFor();
    assert.deepEqual(chatMessages().map((m) => m.role), ["system", "user", "assistant", "user"], "the summary is asked for after the whole conversation");
    await page.locator(".message.user .message-pictures img").first().waitFor();
    await shot(page, "09m-summarized");
    await box.click();
    await page.keyboard.type("What have we done so far?");
    await page.keyboard.press("Enter");
    await page.getByText("We looked at two pictures.").waitFor();
    const continued = chatMessages();
    assert.deepEqual(continued.map((m) => m.role), ["system", "user", "user"], "nothing from before the summary is sent again");
    const summaryText = String(continued[1]?.content);
    assert.ok(summaryText.startsWith("<environment>"), "the summary message describes the workspace again");
    assert.ok(summaryText.includes("<conversation-summary>\nThe user sent two pictures; both arrived.\n</conversation-summary>"));
    assert.ok(summaryText.includes("transcript.jsonl"), "the model is told where the whole conversation is saved");
    assert.equal(continued[2]?.content, "What have we done so far?");

    step("with a small context window set, the conversation is summarized on its own before the next message");
    await page.keyboard.press("Meta+,");
    await page.getByRole("button", { name: "Models" }).click();
    const windowField = page.getByRole("textbox", { name: /Context window/ });
    await windowField.fill("1000");
    await windowField.blur();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Context used: 100%" }).waitFor();
    assert.equal(JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")).providers["openai-compatible"].contextWindow, 1000);
    await box.click();
    await page.keyboard.type("And now?");
    await page.keyboard.press("Enter");
    await page.getByText("Carrying on from the summary.").waitFor();
    assert.equal(await dividers.count(), 2, "a second summary was made without being asked for");
    assert.deepEqual(chatMessages().map((m) => m.role), ["system", "user", "user"]);
    assert.equal(chatMessages()[2]?.content, "And now?");
    await page.keyboard.press("Meta+,");
    await page.getByRole("button", { name: "Models" }).click();
    await windowField.fill("");
    await windowField.blur();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Context used: [0-9]%/ }).waitFor();
    assert.equal(JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8")).providers["openai-compatible"].contextWindow, null);

    step("a message sent while the agent waits for approval is queued, can be taken back, and arrives with the tool's result");
    await page.locator(".sidebar .nav-item").first().click();
    await box.click();
    await page.keyboard.type("Make a scratch file");
    await page.keyboard.press("Enter");
    await page.locator(".permission-card").waitFor();
    await box.click();
    await page.keyboard.type("Never mind this one");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Also say which folder it is in");
    await page.keyboard.press("Enter");
    const waiting = page.getByRole("group", { name: "Waiting to be sent" });
    await waiting.getByText("Also say which folder it is in").waitFor();
    assert.equal(await page.locator(".message.user").count(), 1, "a waiting message is not part of the conversation yet");
    await shot(page, "09n-queued");
    const unwanted = waiting.locator(".queued-item", { hasText: "Never mind this one" });
    await unwanted.getByRole("button", { name: "Take this message back" }).click();
    await unwanted.waitFor({ state: "detached" });
    await page.locator(".permission-card").getByRole("button", { name: "Allow", exact: true }).click();
    await page.getByText("Made it, in the project folder.").waitFor();
    await waiting.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Stop" }).waitFor({ state: "detached" });
    assert.equal(await box.textContent(), "", "a delivered message is not put back in the box");
    assert.deepEqual(await page.locator(".message.user .bubble").allTextContents(), ["Make a scratch file", "Also say which folder it is in"]);
    const delivered = chatMessages();
    assert.deepEqual(delivered.slice(-2).map((m) => m.role), ["tool", "user"], "the message follows the result of the tool that was running");
    assert.equal(delivered.at(-1)?.content, "Also say which folder it is in");
    assert.ok(!JSON.stringify(delivered).includes("Never mind this one"), "a message taken back never reaches the model");
    assert.ok(existsSync(path.join(workspace, "scratch.txt")));

    step("a task is renamed, archived and found again, then deleted for good while its files stay");
    const scratch = sidebar.locator(".session-row", { hasText: "Make a scratch file" });
    await scratch.hover();
    await scratch.getByRole("button", { name: "Task options" }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await sidebar.getByRole("textbox", { name: "Task name" }).fill("Scratch work");
    await page.keyboard.press("Enter");
    const renamedTask = sidebar.locator(".session-row", { hasText: "Scratch work" });
    await renamedTask.waitFor();
    await page.locator(".main-header .title-text", { hasText: "Scratch work" }).waitFor();
    await renamedTask.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();
    await renamedTask.waitFor({ state: "detached" });
    await sidebar.getByRole("button", { name: "View options" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Show archived tasks" }).click();
    const archivedGroup = sidebar.locator(".session-group.archived");
    await archivedGroup.locator(".session-row", { hasText: "Scratch work" }).waitFor();
    await shot(page, "09o-archived");
    const savedSessions = (await readdir(path.join(dataDir, "sessions"))).length;
    await archivedGroup.locator(".session-row", { hasText: "Scratch work" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const confirmDelete = page.getByRole("dialog", { name: "Delete this task?" });
    await confirmDelete.getByText("“Scratch work” and its whole conversation will be deleted for good.", { exact: false }).waitFor();
    await shot(page, "09p-delete");
    await confirmDelete.getByRole("button", { name: "Delete task" }).click();
    await archivedGroup.waitFor({ state: "detached" });
    await page.getByRole("heading", { name: "What should we work on?" }).waitFor();
    assert.equal((await readdir(path.join(dataDir, "sessions"))).length, savedSessions - 1, "the conversation is gone from disk");
    assert.ok(existsSync(path.join(workspace, "scratch.txt")), "deleting a task leaves the project's files alone");
    await sidebar.getByRole("button", { name: "View options" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Show archived tasks" }).click();

    step("in auto-edit mode a command runs in the sandbox without asking, and one that wants out of it asks first");
    const chooseMode = async (name: RegExp) => {
      await page.locator(".composer-bar .mode-chip").click();
      await page.getByRole("menuitemradio", { name }).click();
    };
    await page.locator(".sidebar .nav-item").first().click();
    await chooseMode(/Auto-edit/);
    await box.click();
    await page.keyboard.type("Count the files");
    await page.keyboard.press("Enter");
    const outsideCard = page.locator(".permission-card");
    await outsideCard.getByText("touch outside-note.txt").waitFor();
    await outsideCard.getByText("outside the sandbox", { exact: false }).waitFor();
    assert.ok(existsSync(path.join(workspace, "sandbox-note.txt")), "the first command ran, in the sandbox, without a question");
    await shot(page, "09q-outside-sandbox");
    const held = chatMessages().findLast((m) => m.role === "tool")?.content as string;
    assert.match(held, /Operation not permitted/, "the sandbox refused the connection to another computer");
    assert.match(held, /ran in the sandbox \(macOS Seatbelt\)[\s\S]*unsandboxed: true/, "and the model is told why and what to do");
    assert.ok(!existsSync(path.join(workspace, "outside-note.txt")), "a command outside the sandbox waits for an answer");
    await outsideCard.getByRole("button", { name: "Allow", exact: true }).click();
    await page.getByText("Counted, and left both notes.").waitFor();
    assert.ok(existsSync(path.join(workspace, "outside-note.txt")));
    await page.locator(".sidebar .nav-item").first().click();
    await chooseMode(/Ask first/);

    step("in plan mode the agent reads a page but changes nothing, presents a plan, and starts once it is approved");
    await chooseMode(/Plan first/);
    await box.click();
    await page.keyboard.type("Plan a notes file");
    await page.keyboard.press("Enter");
    await page.locator(".plan-card").getByRole("heading", { name: "Plan" }).waitFor();
    await page.locator(".plan-card").getByText("Check it is there").waitFor();
    const approval = page.locator(".permission-card");
    await approval.getByText("Carry out this plan?").waitFor();
    await shot(page, "09r-plan");
    const looked = chatMessages().filter((m) => m.role === "tool").map((m) => String(m.content));
    assert.match(looked[0] ?? "", /^# Order form\nhttp:\/\/127\.0\.0\.1:\d+\/form\n\n# Order[\s\S]*Place order/, "web_fetch read a page on this computer without asking");
    assert.match(looked[1] ?? "", /Not run: plan mode is on, and this would change something \(write plan-note\.txt\)/);
    assert.ok(!existsSync(path.join(workspace, "plan-note.txt")), "nothing is written while planning");
    assert.equal(await page.locator(".message.user .bubble").last().textContent(), "Plan a notes file", "the note about plan mode is for the model only");
    await approval.getByRole("button", { name: "Approve and start" }).click();
    await approval.getByText("plan-note.txt").waitFor();
    await page.locator('.composer-bar .mode-chip[title="Ask first"]').waitFor();
    await approval.getByRole("button", { name: "Allow", exact: true }).click();
    await page.getByText("The note is written, as planned.").waitFor();
    assert.equal(await readFile(path.join(workspace, "plan-note.txt"), "utf8"), "planned\n");
    await page.locator(".sidebar .nav-item").first().click();
    await chooseMode(/Ask first/);

    step("a sub-agent does a piece of the work in a context of its own, and only its report comes back");
    await box.click();
    await page.keyboard.type("Use a helper to count the README");
    await page.keyboard.press("Enter");
    await page.getByText(/The helper reports: Counted with wc: \d+ README\.md/).waitFor();
    const helperRow = page.locator(".tool-group", { hasText: "Sub-agent: Count README lines" });
    await helperRow.locator(".tool-group-head").click();
    await helperRow.locator(".tool-output").getByText(/Counted with wc: \d+ README\.md/).waitFor();
    await shot(page, "09s-sub-agent");
    const conversations = mock.requests
      .filter((r) => r.path === "/v1/chat/completions")
      .map((r) => (r.body as { messages: { role: string; content: unknown }[] }).messages)
      .filter((messages) => JSON.stringify(messages).includes("Count the lines of README"));
    const helper = conversations.filter((messages) => String(messages[0]?.content).startsWith("You are a sub-agent of NeoBot"));
    const leader = conversations.filter((messages) => String(messages[0]?.content).startsWith("You are NeoBot"));
    assert.equal(helper.length, 2, "the sub-agent had two turns of its own");
    assert.equal(leader.length, 1, "the lead saw the task only as the report came back");
    assert.ok(!JSON.stringify(helper).includes("Use a helper"), "the sub-agent knows nothing of the lead's conversation");
    assert.ok(!JSON.stringify(leader).includes("wc -l"), "the sub-agent's own tool calls stay out of the lead's context");

    step("an always-allow is kept for the project: the next task there does not ask, until it is taken back in Settings");
    await page.locator(".sidebar .nav-item").first().click();
    await box.click();
    await page.keyboard.type("Touch a marker");
    await page.keyboard.press("Enter");
    const touchCard = page.locator(".permission-card");
    await touchCard.getByText("touch marker.txt").waitFor();
    await touchCard.getByRole("button", { name: "Always allow in this project" }).click();
    await page.getByText("Touched the marker.").waitFor();
    assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, "permissions.json"), "utf8")), { [workspace]: ["bash:touch"] });

    // From here the window counts as out of sight, whatever the desktop the test runs on makes of it.
    await app.evaluate(({ BrowserWindow }) => {
      (globalThis as unknown as { shownNotes: unknown[] }).shownNotes.length = 0;
      BrowserWindow.prototype.isFocused = () => false;
    });
    await page.locator(".sidebar .nav-item").first().click();
    await box.click();
    await page.keyboard.type("Touch a marker again");
    await page.keyboard.press("Enter");
    await page.getByText("Touched the marker.").waitFor();
    assert.equal(await page.locator(".permission-card").count(), 0, "the remembered command ran without a question");

    step("a task that finishes out of sight is announced, and the notification leads back to it");
    const notes = () =>
      app.evaluate(() => (globalThis as unknown as { shownNotes: { title: string; body: string }[] }).shownNotes.map((n) => `${n.title} | ${n.body}`));
    for (let i = 0; (await notes()).length === 0; i++) {
      assert.ok(i < 50, "a notification was shown");
      await page.waitForTimeout(100);
    }
    assert.deepEqual(await notes(), ["Touch a marker again | Touched the marker."]);
    await page.locator(".sidebar .nav-item").first().click();
    await page.getByRole("heading", { name: "What should we work on?" }).waitFor();
    await app.evaluate(() => (globalThis as unknown as { shownNotes: { emit(event: string): void }[] }).shownNotes[0]?.emit("click"));
    await page.locator(".main-header .title-text", { hasText: "Touch a marker again" }).waitFor();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.prototype.isFocused = () => true;
    });

    step("Settings lists what is always allowed, and taking it back makes the agent ask again");
    await page.keyboard.press("Meta+,");
    await page.getByRole("button", { name: "Permissions" }).click();
    const rule = page.locator(".rules-row", { hasText: "Run commands starting with touch" });
    await rule.waitFor();
    await shot(page, "09t-rules");
    await rule.getByRole("button", { name: /Stop always allowing/ }).click();
    await page.getByText("Nothing yet.", { exact: false }).waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, "permissions.json"), "utf8")), {});

    step("tasks are found by their title and by what was said in them");
    await page.keyboard.press("Meta+k");
    const search = sidebar.getByRole("textbox", { name: "Search tasks" });
    await search.fill("HELPER");
    const found = sidebar.getByRole("navigation", { name: "Search results" });
    await found.getByRole("button", { name: /Use a helper to count the README/ }).waitFor();
    await search.fill("Counted with wc");
    await found.locator(".session-item", { hasText: "Use a helper to count the README" }).locator(".session-meta", { hasText: "The helper reports: Counted with wc" }).waitFor();
    await shot(page, "09u-search");
    await search.fill("no task says this");
    await found.getByText("No task has that in its title or conversation.").waitFor();
    await search.fill("Counted with wc");
    await found.locator(".session-item", { hasText: "Use a helper to count the README" }).click();
    await page.locator(".main-header .title-text", { hasText: "Use a helper" }).waitFor();
    await search.waitFor({ state: "detached" });

    step("the context menu says what the task has used, and its model can be changed, by way of a summary, and its effort beside it");
    await page.getByRole("button", { name: /Context used: \d+%/ }).click();
    // Two turns of the lead and two of its sub-agent, each 1,200 tokens in (900 of them cached) and 80 out.
    await page.getByRole("menu", { name: /Context used/ }).getByText("5K tokens in (4K from cache), 320 out").waitFor();
    await shot(page, "09v-spending");
    await page.keyboard.press("Escape");
    await page.locator(".composer-bar .model-button").click();
    const effortMenu = page.getByRole("dialog", { name: "Effort" });
    const slider = effortMenu.getByRole("slider", { name: "Effort" });
    assert.equal(await slider.getAttribute("aria-valuetext"), "High");
    await slider.focus();
    await shot(page, "09w-model-effort");
    await page.keyboard.press("Home");
    await effortMenu.locator(".effort-name", { hasText: "Low" }).waitFor();
    await page.locator(".composer-bar .model-effort", { hasText: "Low" }).waitFor({ state: "attached" });
    await effortMenu.getByRole("button", { name: backend.model, exact: true }).click();
    const models = page.getByRole("menu", { name: "Model" });
    await models.getByText("first summarizes the conversation", { exact: false }).waitFor();
    assert.equal(await models.getByRole("menuitemradio", { name: backend.model, exact: true }).getAttribute("aria-checked"), "true");
    await models.getByRole("menuitemradio", { name: `${backend.model}-2` }).click();
    await effortMenu.waitFor({ state: "detached" });
    await page.locator(".composer-bar .model-button", { hasText: `${backend.model}-2` }).waitFor();
    await page.locator(".compaction").getByRole("button", { name: "Earlier conversation summarized" }).waitFor();
    assert.equal((mock.requests.findLast((r) => r.path === "/v1/chat/completions")?.body as { model: string }).model, backend.model, "the model the task was on wrote the summary");
    await box.click();
    await page.keyboard.type("Which model are you now?");
    await page.keyboard.press("Enter");
    await page.getByText("The second one, from the summary.").waitFor();
    const moved = mock.requests.findLast((r) => r.path === "/v1/chat/completions")?.body as {
      model: string;
      messages: { role: string }[];
      reasoning_effort?: string;
    };
    assert.equal(moved.model, `${backend.model}-2`);
    assert.equal(moved.reasoning_effort, "low", "the effort picked beside the model is what the next turn asks for");
    assert.deepEqual(moved.messages.map((m) => m.role), ["system", "user", "user"], "the new model starts from the summary");

    step("a message is edited and sent again in a new task that has what came before it");
    const lastMessage = page.locator(".message.user").last();
    await lastMessage.hover();
    await lastMessage.getByRole("button", { name: "Edit and send again, in a new task" }).click();
    await page.locator(".toast", { hasText: "A new task starts from before that message." }).waitFor();
    await page.waitForFunction(() => document.querySelector(".composer-input")?.textContent === "Which model are you now?");
    assert.deepEqual(await page.locator(".message.user .bubble").allTextContents(), ["Use a helper to count the README"], "the new task has only what came before");
    assert.equal(await sidebar.locator(".session-row", { hasText: "Use a helper to count the README" }).count(), 2, "the old task is still there, beside the new one");
    await page.locator(".compaction").waitFor();
    await box.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" And now?");
    await page.keyboard.press("Enter");
    await page.getByText("The second one, from the summary.").waitFor();
    const branched = mock.requests.findLast((r) => r.path === "/v1/chat/completions")?.body as { model: string; messages: { role: string; content: unknown }[] };
    assert.equal(branched.model, `${backend.model}-2`, "the new task is on the model the old one was moved to");
    assert.equal(branched.messages.at(-1)?.content, "Which model are you now? And now?");

    step("a note is kept when the user allows it, is listed in Settings, and the project's next task starts with it");
    await page.locator(".sidebar .nav-item").first().click();
    await box.click();
    await page.keyboard.type("Remember that we use pnpm");
    await page.keyboard.press("Enter");
    const noteCard = page.locator(".permission-card");
    await noteCard.getByText("Keep this note for later tasks?").waitFor();
    await noteCard.getByText("Use pnpm, never npm.").waitFor();
    await noteCard.getByText("Every later task in this project starts with it.", { exact: false }).waitFor();
    await shot(page, "09v2-remember");
    assert.ok(!existsSync(path.join(dataDir, "memory.json")), "nothing is kept before the user answers");
    await noteCard.getByRole("button", { name: "Allow", exact: true }).click();
    await page.getByText("I will remember that.").waitFor();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await page.keyboard.press("Meta+,");
    await settingsDialog.getByRole("button", { name: "Memory", exact: true }).click();
    await settingsDialog.locator(".note-row", { hasText: "Use pnpm, never npm." }).waitFor();
    await settingsDialog.getByRole("button", { name: "Add a note", exact: true }).click();
    await settingsDialog.getByRole("textbox", { name: "Note", exact: true }).fill("Reply briefly.");
    await settingsDialog.getByRole("button", { name: "Keep", exact: true }).click();
    await settingsDialog.locator(".rules-project", { hasText: "Every project" }).locator(".note-row", { hasText: "Reply briefly." }).waitFor();
    await shot(page, "09v3-memory");
    await page.keyboard.press("Escape");
    await page.locator(".sidebar .nav-item").first().click();
    await box.click();
    await page.keyboard.type("What do you remember?");
    await page.keyboard.press("Enter");
    await page.getByText("That this project uses pnpm.").waitFor();
    const remembered = JSON.stringify((mock.requests.findLast((r) => r.path === "/v1/chat/completions")?.body as { messages: unknown[] }).messages[1]);
    assert.match(remembered, /<memory>.*\(everywhere\) Reply briefly\..*Use pnpm, never npm\..*<\/memory>/, "the new task's first message carries both notes");

    step("a hook of the user's refuses a call before it runs, without a question being asked");
    await page.keyboard.press("Meta+,");
    await settingsDialog.getByRole("button", { name: "Hooks", exact: true }).click();
    await settingsDialog.getByRole("button", { name: "Add a hook", exact: true }).click();
    await settingsDialog.getByRole("radio", { name: "Before a tool call" }).click();
    await settingsDialog.getByLabel("Tools", { exact: true }).fill("bash");
    await settingsDialog.getByLabel("Command", { exact: true }).fill('echo "Not today." >&2; exit 1');
    await settingsDialog.getByRole("button", { name: "Save", exact: true }).click();
    const hookCard = settingsDialog.locator(".hook-card", { hasText: "Not today." });
    await hookCard.getByText("Before a tool call · bash · Every project").waitFor();
    await shot(page, "09v4-hooks");
    await page.keyboard.press("Escape");
    await page.locator(".sidebar .nav-item").first().click();
    await box.click();
    await page.keyboard.type("Touch a marker under a hook");
    await page.keyboard.press("Enter");
    await page.getByText("Touched the marker.").waitFor();
    assert.equal(await page.locator(".permission-card").count(), 0, "a call a hook refuses is never asked about");
    const refusedByHook = chatMessages().findLast((m) => m.role === "tool")?.content as string;
    assert.match(refusedByHook, /^Error: Not run: the user's hook “echo "Not today\." >&2; exit 1” refused this call:\nNot today\.$/);
    await page.keyboard.press("Meta+,");
    await settingsDialog.getByRole("button", { name: "Hooks", exact: true }).click();
    await hookCard.getByRole("button", { name: /^Delete the hook/ }).click();
    await settingsDialog.getByText("No hooks yet.").waitFor();
    await page.keyboard.press("Escape");

    step("typing / lists the commands, and one of the user's is sent by name and reaches the model as what it stands for");
    await box.click();
    await page.keyboard.type("/");
    const commandMenu = page.getByRole("listbox", { name: "Commands" });
    assert.deepEqual(await commandMenu.getByRole("option").locator(".menu-item-label").allTextContents(), ["/compact", "/memory", "/new", "/plan", "/undo", "/standup"]);
    await shot(page, "09v5-commands");
    await page.keyboard.type("sta");
    assert.deepEqual(await commandMenu.getByRole("option").allTextContents(), ["/standup<when>  ·  Say what changed"]);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".composer-input")?.textContent === "/standup ");
    await page.keyboard.type("today");
    await page.keyboard.press("Enter");
    await page.getByText("Nothing changed today.").waitFor();
    assert.equal(await page.locator(".message.user .bubble").last().textContent(), "/standup today", "the conversation shows what was typed");
    const commanded = JSON.stringify(chatMessages().findLast((m) => m.role === "user")?.content);
    assert.match(commanded, /\/standup today.*<command name=\\"standup\\">.*List what changed in today\./, "the model is sent what the command stands for");
    await page.keyboard.type("/mem");
    await commandMenu.getByRole("option", { name: /\/memory/ }).waitFor();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Memory", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await box.textContent(), "", "a command of the app's own leaves nothing in the box");

    step("a task in a git project works in a worktree of its own, on a branch named after it");
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog;
    }, gitProject.dir);
    await sidebar.getByRole("button", { name: "Add project" }).click();
    await page.getByRole("menuitem", { name: /Use an existing folder/ }).click();
    await page.locator(".composer-bar .project-chip", { hasText: "tracker" }).waitFor();
    const where = page.locator(".composer-bar .where-chip");
    await page.locator('.composer-bar .where-chip[title="In the project folder · main"]').click();
    const whereMenu = page.getByRole("menu", { name: "Where the task works" });
    await whereMenu.getByText("On main, beside your own changes and other tasks.").waitFor();
    await shot(page, "09w-worktree-choice");
    await whereMenu.getByRole("menuitemradio", { name: /In a new worktree/ }).click();
    await page.locator('.composer-bar .where-chip.on[title="In a new worktree"]').waitFor();
    await chooseMode(/Auto-edit/);
    await box.click();
    await page.keyboard.type("Write a changelog");
    await page.keyboard.press("Enter");
    await page.getByText("The changelog is written.").waitFor();
    const headerBranch = page.locator(".main-header .header-branch-name");
    await headerBranch.filter({ hasText: /^neobot\/write-a-changelog-[0-9a-f]{4}$/ }).waitFor();
    const taskBranch = (await headerBranch.textContent()) ?? "";
    const worktrees = `${dataDir}-worktrees`;
    const [worktreeTag] = await readdir(worktrees);
    const worktreeDir = path.join(worktrees, worktreeTag ?? "", "tracker");
    assert.equal(await readFile(path.join(worktreeDir, "CHANGELOG.md"), "utf8"), "# Changelog\n\n- Started.\n", "the agent wrote in the worktree");
    assert.ok(!existsSync(path.join(gitProject.dir, "CHANGELOG.md")), "and the project's own folder has nothing new");
    assert.equal(gitProject.git(gitProject.dir, "rev-parse", "--abbrev-ref", "HEAD"), "main");
    assert.equal(await sidebar.locator(".session-group.folder", { hasText: "tracker" }).locator(".session-row", { hasText: "Write a changelog" }).count(), 1, "the task is listed under its project");

    step("its changes are committed with a message the model wrote, put on a new branch, pushed, and a pull request is one click away");
    const changesTab = page.getByRole("tab", { name: /Changes/ });
    if (await changesTab.isVisible()) await changesTab.click();
    else await page.locator(".main-header").getByRole("button", { name: "Changes" }).click();
    const changesPane = page.locator(".panel-page:not(.hidden)");
    await changesPane.locator(".change-row", { hasText: "CHANGELOG.md" }).click();
    await changesPane.locator(".diff-line.add", { hasText: "# Changelog" }).waitFor();
    // A narrow panel shows the list or the diff, not both.
    const backToList = changesPane.locator(".file-preview .pane-toolbar").getByRole("button", { name: "Changes" });
    if (await backToList.isVisible()) await backToList.click();
    await changesPane.locator(".branch-chip", { hasText: taskBranch }).waitFor();
    const commitButton = changesPane.getByRole("button", { name: "Commit (1)" });
    assert.ok(await commitButton.isDisabled(), "a commit waits for its message");
    await changesPane.getByRole("button", { name: "Write the message from the changes" }).click();
    const messageBox = changesPane.getByRole("textbox", { name: "Commit message" });
    await page.waitForFunction(() => (document.querySelector(".commit-message textarea") as HTMLTextAreaElement | null)?.value === "Add a changelog");
    const asked = mock.requests.findLast((r) => r.path === "/v1/chat/completions")?.body as { messages: { role: string; content: string }[]; tools?: unknown[] };
    assert.match(asked.messages[0]?.content ?? "", /^You write git commit messages/);
    assert.match(asked.messages[1]?.content ?? "", /<recent-commits>\nStart the tracker\n<\/recent-commits>[\s\S]*--- CHANGELOG\.md \(added, \+3 -0\)/);
    assert.equal(asked.messages.length, 2, "the message is written outside the conversation");
    await shot(page, "09x-commit");
    await messageBox.press("End");
    await commitButton.click();
    await changesPane.locator(".commit-note", { hasText: /^Committed as [0-9a-f]{7}\.$/ }).waitFor();
    await changesPane.getByText("No changes yet.").waitFor();
    assert.equal(gitProject.git(worktreeDir, "log", "--format=%s", "-1"), "Add a changelog");

    await changesPane.locator(".branch-chip").click();
    const branchMenu = page.getByRole("menu", { name: "Branch" });
    assert.equal(await branchMenu.getByRole("menuitemradio", { name: taskBranch }).getAttribute("aria-checked"), "true");
    await branchMenu.getByRole("menuitem", { name: "New branch…" }).click();
    await branchMenu.getByRole("textbox", { name: "Branch name" }).fill("docs/changelog");
    await branchMenu.getByRole("button", { name: "Create" }).click();
    await changesPane.locator(".branch-chip", { hasText: "docs/changelog" }).waitFor();
    await headerBranch.filter({ hasText: "docs/changelog" }).waitFor();

    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { openedPages?: string[] }).openedPages = opened;
      shell.openExternal = async (url: string) => void opened.push(url);
    });
    const pushButton = changesPane.getByRole("button", { name: /^Push/ });
    assert.equal(await pushButton.locator(".count-badge").textContent(), "1", "one commit is not on the remote yet");
    await pushButton.click();
    await changesPane.locator(".commit-note", { hasText: "Pushed to origin/docs/changelog." }).waitFor();
    await pushButton.waitFor({ state: "detached" });
    assert.equal(gitProject.git(gitProject.remote, "log", "--format=%s", "-1", "docs/changelog"), "Add a changelog");
    await shot(page, "09y-pushed");
    await changesPane.getByRole("button", { name: "Create pull request" }).click();
    for (let i = 0; ; i++) {
      const opened = await app.evaluate(() => (globalThis as { openedPages?: string[] }).openedPages ?? []);
      if (opened.length > 0) {
        assert.deepEqual(opened, [PULL_REQUEST_PAGE], "the page the server named is opened in the browser");
        break;
      }
      assert.ok(i < 50, "the pull request page was opened");
      await page.waitForTimeout(100);
    }

    step("deleting the task takes its worktree away, and what was committed stays on its branch");
    const worktreeTask = sidebar.locator(".session-row", { hasText: "Write a changelog" });
    await worktreeTask.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const deleteWorktree = page.getByRole("dialog", { name: "Delete this task?" });
    await deleteWorktree.getByText(`What was committed stays on the branch ${taskBranch}.`, { exact: false }).waitFor();
    await deleteWorktree.getByRole("button", { name: "Delete task" }).click();
    await worktreeTask.waitFor({ state: "detached" });
    for (let i = 0; existsSync(worktreeDir); i++) {
      assert.ok(i < 50, "the worktree's folder is removed");
      await page.waitForTimeout(100);
    }
    assert.equal(gitProject.git(gitProject.dir, "log", "--format=%s", "-1", "docs/changelog"), "Add a changelog");
    assert.ok(!gitProject.git(gitProject.dir, "worktree", "list").includes(worktreeDir), "git no longer lists the worktree");
    await page.locator(".sidebar .nav-item").first().click();
    await chooseMode(/Ask first/);
    await where.click();
    await page.getByRole("menuitemradio", { name: /In the project folder/ }).click();
  }

  await app.close();

  step("after a restart the key and the task are still there");
  app = await launch();
  await recordNotifications(app);
  const again = await app.firstWindow();
  await again.getByRole("heading", { name: "What should we work on?" }).waitFor();
  await again.locator(".sidebar .session-group.section", { hasText: "Review" }).waitFor();
  await again.getByRole("button", { name: /What's in this project/ }).click();
  await again.locator(".message.user").filter({ hasText: "NOTES.md" }).waitFor();
  await again.locator(".tool-group").first().waitFor();
  if (mock) await again.getByText("3 of 3 done").waitFor();
  await shot(again, "10-resumed");

  step("switching to Chinese and dark mode from the account menu changes the whole window");
  const account = again.locator(".sidebar-bottom .account-button");
  await account.click();
  await again.getByRole("menuitem", { name: /^Language/ }).hover();
  await again.getByRole("menuitemradio", { name: "简体中文" }).click();
  await account.click();
  await again.getByRole("menuitem", { name: /^外观/ }).hover();
  await again.getByRole("menuitemradio", { name: "深色" }).click();
  await account.click();
  await again.getByRole("menuitem", { name: /^语言/ }).hover();
  await again.getByRole("menuitemradio", { name: "简体中文", checked: true }).waitFor();
  await shot(again, "11-account-menu-zh-dark");
  await again.keyboard.press("Escape");
  await account.click();
  await again.getByRole("menuitem", { name: /^设置/ }).click();
  await again.getByRole("heading", { name: "设置" }).waitFor();
  await shot(again, "11-settings-zh");
  await again.getByRole("button", { name: "模型" }).click();
  await shot(again, "12-models-zh");
  await again.keyboard.press("Escape");
  await again.locator('.composer-input[data-placeholder="回复 NeoBot…"]').waitFor();
  await shot(again, "13-session-zh-dark");
  await again.locator(".sidebar .nav-item").first().click();
  await again.getByRole("heading", { name: "今天想做点什么？" }).waitFor();
  await shot(again, "14-home-zh-dark");
  await again.locator(".sidebar").getByRole("button", { name: "自定义" }).click();
  await again.getByRole("tab", { name: "连接器" }).click();
  await again.locator(".ext-card", { hasText: "Echo" }).getByText("已连接 · 3 个工具").waitFor({ timeout: 30_000 });
  await again.locator(".ext-card", { hasText: "Secure" }).getByText("已连接 · 1 个工具").waitFor({ timeout: 30_000 });
  await shot(again, "15-customize-zh-dark");
  const saved = JSON.parse(await readFile(path.join(dataDir, "settings.json"), "utf8"));
  assert.equal(saved.language, "zh-CN");
  assert.equal(saved.theme, "dark");

  if (mock) {
    const calls = mock.requests.filter((r) => r.path === "/v1/chat/completions");
    assert.equal(
      calls.length,
      54,
      "six model turns for the first task, nine for the browser task, three for the link task, one for each message with attachments, two summaries with a message after each, two for the scratch file, three for the sandboxed commands, five for the plan, four with the sub-agent, four for the marker, two for the change of model, one in the branch, two for the note and one for the task after it, two under the hook, one for the command, two for the changelog, and one for its commit message",
    );
    const found = calls[2]?.body as { messages: { role: string; content: string }[] };
    assert.match(found.messages.at(-1)?.content ?? "", /index\.js/, "glob ran ripgrep and found index.js");
    assert.ok(calls.every((r) => r.authorization === `Bearer ${backend.apiKey}`), "every call carries the saved key");
    const onOther = calls.filter((r) => (r.body as { model: string }).model !== backend.model);
    assert.equal(onOther.length, 2, "the chosen model is used, but for the two turns after a task was moved to another");
  }

  console.log(`\nPassed ${steps.length} steps${liveKey ? " against the live service" : ""}. Screenshots: ${shotsDir}`);
} catch (err) {
  const [page] = app.windows();
  if (page) await page.screenshot({ path: path.join(shotsDir, "failure.png") }).catch(() => {});
  console.error(`\nFailed during: ${steps.at(-1)}`);
  if (mock) console.error("Mock service saw:", mock.requests.map((r) => `${r.method} ${r.path}`));
  throw err;
} finally {
  await app.close().catch(() => {});
  await mock?.close();
  oauthServer.close();
  gitServer.close();
}
