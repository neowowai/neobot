# NeoBot

English · [简体中文](README.zh-CN.md)

A local-first agent client: the agent (loop, model connection, tools, permissions,
undo), a desktop app and a command line. Avatars and avatar-to-avatar delegation
build on it later.

People bring their own API key for one of three providers:

| Provider | API used | Key and endpoint |
| --- | --- | --- |
| Anthropic | Messages API | Anthropic key; optional gateway URL |
| OpenAI | Responses API (encrypted reasoning carried across turns) | OpenAI key; optional proxy URL |
| OpenAI-compatible | Chat Completions | any service's key and base URL (DeepSeek, Qwen, Kimi, OpenRouter, a company gateway) |

## What it does

- **Works in your projects.** Every task has a folder on the computer. The agent reads, edits
  and runs commands there, and **Undo** takes back the files a message changed.
- **Asks before it acts.** Four permission modes; what you always allow is remembered per
  project. On macOS the agent's commands run in the system sandbox.
- **Reaches past files.** It reads the web, runs servers in the background, hands work to
  sub-agents, drives the built-in browser and, on macOS, other apps.
- **Keeps long work going.** A conversation is summarized as it nears the model's limit, a
  task can move to another model, and plan mode looks before it changes anything.
- **Hands work on through git.** Diffs, commits, branches, pushes and worktrees from the side
  panel.
- **Grows with you.** Skills (one comes built in), MCP connectors, plugins, your own
  `/commands`, memory across tasks, and hooks.
- **Is checked** by unit tests, an end-to-end run of the desktop app, and evals against real
  models.

## Contents

- [Run it](#run-it) · [Messages](#messages) · [Models and effort](#models-and-effort) ·
  [The agent's tools](#the-agents-tools)
- [What is always allowed](#what-is-always-allowed) ·
  [Commands and the sandbox](#commands-and-the-sandbox) ·
  [Web, background commands, plan mode and sub-agents](#web-background-commands-plan-mode-and-sub-agents)
- [Long conversations](#long-conversations) · [Changing course](#changing-course) ·
  [Git](#git) · [Commands, memory and hooks](#commands-memory-and-hooks)
- [Browser and computer control](#browser-and-computer-control) ·
  [Skills, connectors and plugins](#skills-connectors-and-plugins) ·
  [Interface](#interface) · [Command line](#command-line)
- [Package it](#package-it) · [Check it](#check-it) · [Layout](#layout) ·
  [Working on NeoBot](#working-on-neobot)

## Run it

Requires Node 22+ and pnpm.

```sh
pnpm install
pnpm desktop                                # the desktop app; it asks for a key on first start
```

In the app, keys are encrypted with the system keychain (Electron safeStorage) into
`~/.neobot/secrets.json`; the window only ever sees the start and end of a key.
Every task works in a project, a folder on the computer. The folder button next to **Tasks**
in the sidebar makes a new, empty project folder (in `~/Documents/NeoBot` unless another place
is picked), adds a folder that is already there, or clones a git repository; the folder menu in
the message box of a new task does the same and switches between projects. Folders dragged onto
the sidebar are added too. A project shows in the sidebar before it has tasks; its `…` menu (or
a right-click) starts a task there, opens the folder, renames it in the sidebar, or removes it
from the sidebar with its tasks, which stay on disk and come back when the folder is added
again. The folder itself is never renamed, moved or deleted.

Cloning takes an https, ssh or `git://` address, `user@host:path`, or `owner/repo` for GitHub,
never a local path, and runs the system's `git clone` with its progress shown. Git may not ask
for a password (`GIT_TERMINAL_PROMPT=0`, no terminal), so a private repository needs git to be
signed in already, through a credential helper or an SSH key. A clone that fails or is
cancelled, including by closing its dialog, leaves no folder behind.

The sidebar lists tasks grouped by project folder (or by date, or not at all), sorted by last
update or creation, with sections you name on top; right-click a task to move it into one.
Projects and these choices are saved in `~/.neobot/settings.json`. A task's `…` menu (or a
right-click) also renames it, archives it, or deletes it. An archived task is kept and leaves
the list until **Show archived tasks** is turned on in the view options. Deleting stops the
task if it is running and removes its conversation for good; the project's files stay.
The magnifier next to **Tasks** (⌘K) searches every task, archived ones too, by its title and
by what was said in it, and shows the words around the match.

When a task finishes, stops with an error, or waits for an answer while NeoBot is not the app
in front, a system notification says so; clicking it opens the task. **Settings → General**
turns notifications off.

A side panel beside the conversation has four tabs:

- **Files**: the project tree, with previews of code (highlighted), Markdown, images and HTML.
  One toolbar runs across the panel: where the file is, as breadcrumbs; preview or source;
  **Open**; and a button that hides or shows the tree. The tree sits on the right, is
  remembered hidden or shown, and on a narrow panel slides over the preview as a drawer.
  **Open** hands the file to an editor or terminal found on this computer (VS Code, Cursor,
  Zed, Sublime Text, Terminal, iTerm2, Ghostty and others; a terminal opens in the file's
  folder), to the default app or the file manager, copies its path, or saves a copy. Files are
  read again when the window comes back to the front.
- **Changes**: in a git repository, what differs from the last commit, as diffs, with the
  branch, a commit box and a push button (see [Git](#git)); elsewhere, the files NeoBot changed
  in the task.
- **Browser**: a built-in browser for local servers, HTML files and links from replies. It runs
  in a sandboxed `<webview>` in its own session, with no preload or Node and no permissions.
- **Terminal** (Ctrl+`): the user's own login shell in the project folder, in a pseudo-terminal
  (node-pty, xterm.js). Each folder keeps its shell while the app runs, whichever tab is open;
  it is the user's, not the agent's.

The host only serves files inside projects and folders chosen for a task. **Open** starts only
apps from a fixed list, by an argument list and never through a shell, and only for a file in
the workspace.

## Messages

A message can carry more than text:

- **Attachments**: the paperclip, a drop anywhere in the window, or a paste. A picture (PNG,
  JPEG, GIF, WebP; others are converted) goes to the model as an image, scaled down to 1568
  pixels on its long edge when it is larger; a pasted one is also saved in the session folder
  so the agent can use it as a file. Any other file, or a folder, is not uploaded: the agent
  is told where it is and may read it without asking, also after the task is resumed.
- **PDFs** of up to 10 MB a message also go to the model itself, pages and all: as a
  `document` block for Anthropic, an `input_file` for OpenAI's Responses API and a `file` part
  for Chat Completions. Because the history is sent again on every turn, a message with a PDF
  is saved only once a model has answered it; when the provider refuses the PDF (too many
  pages, damaged, or a service that takes no files) the message is saved without it and the
  agent reads the file from disk instead. A password-protected or larger PDF is only pointed to.
- **Mentions**: `@` opens a menu of the project's files and folders (searched as you type,
  leaving out what `.gitignore` hides), skills, connectors and plugins. A mention is a chip
  in the box: one Backspace removes it, the caret steps over it, and copying it gives its
  token, such as `@src/app.ts`. The model reads that token in the text, and the host adds a
  note that says what each one is and how to use it.

The box is a `contenteditable` element, not a `<textarea>`, so that a mention can be one
unit. Its DOM is the text (text nodes, `<br>`, one element per mention); React renders
nothing inside it, and it takes plain text only.

The note and the pictures are part of the user's message in the saved history, so the
conversation shows them again when it is reopened.

A message sent while the agent is working waits above the message box, where it can be taken
back. It reaches the model together with the results of the tools then running, or right after
the reply when none are, so the agent can change course without being stopped. A waiting
message goes without its PDFs shown as documents (the agent is told where they are). If the
run stops first, the waiting messages are put back in the message box.

## Models and effort

The model button under the message box shows the model and how hard it thinks: the
**effort**, one of Low, Medium, High (the default), Extra high and Max, picked on a slider that
can be dragged, clicked or moved with the arrow keys. One button sets the fastest effort,
another puts the default back. The model's name leads to the list of models with a saved key.

The effort is one setting for every task, read at each turn, so it can change while a task
works; a task's model changes only once it stops (see [Changing course](#changing-course)).
It goes to Anthropic as `output_config.effort`, to OpenAI's Responses API as
`reasoning.effort` and to Chat Completions as `reasoning_effort`. A model behind an OpenAI API
that refuses reasoning settings is sent none from then on, and a notice says so.

## The agent's tools

| Tools | What for |
| --- | --- |
| `read_file`, `write_file`, `edit_file`, `glob`, `grep` | Read, search and change files |
| `bash`, `bash_output`, `bash_stop` | Run commands, also in the background |
| `web_fetch`, `web_search` | Read the web |
| `todo_write` | Keep a checklist, for a task with several parts |
| `present_plan` | Present the plan in plan mode |
| `agent` | Hand a piece of work to a sub-agent |
| `skill` | Load a skill |
| `remember` | Keep a note for later tasks, after asking (desktop app) |
| `connector_add`, `connector_list`, `connector_call`, and connectors' own tools | MCP servers |
| `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_press_key`, `browser_scroll`, `browser_screenshot` | The built-in browser (desktop app) |
| `computer`, `computer_apps` | Other apps (desktop app, macOS) |

A task's tool list is part of its cached prompt prefix, so it is fixed when the task is created
and is the same on every request; settings that change it apply to tasks started afterwards.
Every tool's input is checked against its schema, and whether it may run is decided before it
runs.

## What is always allowed

**Always allow** on a question is remembered for the project, not only for the task: a
command by its first words (`npm test`), a page by its site, an app by its name, a connector
tool by its name. Later tasks in that project do not ask again. A command allowed inside the
sandbox is not thereby allowed outside it. For a file change, the answer turns on Auto-edit
for that task instead. **Settings → Permissions** lists what is remembered, by project, and
takes any of it back, also for tasks that are open. The rules are kept in
`~/.neobot/permissions.json`, which no sandboxed command can write. A task also keeps the
permission mode it was left in, and is in it again when reopened.

## Commands and the sandbox

On macOS, the commands the agent runs are held by the system's sandbox (Seatbelt,
`sandbox-exec`), whatever the command tries:

- it can change files only in the project folder and temporary folders, and inside the project
  not `.git/hooks`, `.git/config` or `.git/commondir`, which git would run or obey later,
  outside the sandbox;
- it cannot read credential folders such as `~/.ssh`, `~/.aws` or `~/.gnupg`, nor NeoBot's own
  keys, and cannot change NeoBot's data folder, where the conversations are;
- it reaches no network but this computer's own (so tests and dev servers work), and cannot
  drive other apps, start background jobs or signal other processes.

Because a held command can do no more than a file edit in the project, **Auto-edit** runs it
without asking; **Ask first** still asks. When a task needs what the sandbox forbids, such as
installing packages, pushing to a remote or `git init`, the agent asks to run that command
outside the sandbox, and the question says so. A command the sandbox stopped tells the model
why. **Settings → Permissions** turns the sandbox off; then, as on [Windows and Linux](#windows-and-linux),
commands run as the user and each one that is not read-only asks first.

The file tools guard the same git paths: an edit of `.git/hooks`, `.git/config` or
`.git/commondir` asks first in every mode but **Bypass**, Auto-edit included. The check follows
links and, on macOS and Windows, ignores case, so `.GIT/Hooks` or a link to `.git/hooks` is the
same place; in a worktree, its own `.git` file and the repository's paths are guarded too. The
file tools also refuse to change NeoBot's data folder, except the user's skills, and to read
the saved keys, in every mode.

Two limits to know: a proxy listening on this computer is part of "this computer's own
network", so a held command can reach the internet through one; and the sandbox covers the
desktop app's `bash` tool, and the command line's (so also the evals') only when run with
`--sandbox`. It never covers the Terminal panel, which is the user's own shell.

## Web, background commands, plan mode and sub-agents

- **Web**: `web_fetch` reads a page as text (headings, lists, code and links kept; no scripts
  run, nothing signed in), and `web_search` returns the top results for a query. The user is
  asked before a site is read for the first time in a task; this computer's own servers and
  searches need no asking. A redirect to another site is reported, not followed. Searches go
  to DuckDuckGo's page for browsers without scripts, which needs no account but may refuse
  automated requests; **Settings → Permissions → Web search** points them at a SearXNG server
  instead.
- **Background commands**: `bash` with `background: true` starts a server, a watcher or a long
  build and returns at once; `bash_output` reads what it has printed since, and `bash_stop`
  ends it and what it started. They are held by the sandbox like any command, and end when the
  app quits or the task is deleted.
- **Plan first** (a fourth permission mode): the agent only reads and investigates. Whatever
  would change something is refused, not asked about, and running tests, a build, a script or
  any other code counts as a change: it goes in the plan. The agent then presents a plan, shown
  in the conversation; approving it ends plan mode, back to the mode the task had before, and
  the work starts. **Keep planning** leaves plan mode on for another round.
- **Sub-agents**: the `agent` tool hands a self-contained piece of work to a sub-agent, which
  works in a context of its own and returns a report; nothing else of its work enters the
  lead's context. Several started in one turn run at the same time, four at most. A sub-agent
  has the lead's workspace and tools, except starting more sub-agents, the browser and the
  computer, the checklist and the plan. It works under the lead's permission mode and asks the
  user the same questions; its file changes belong to the lead's message, so one **Undo** takes
  them back; its conversation is saved under `agents/` in the session folder.

An update that changes a tool makes Anthropic's API refuse the thinking saved in an older
task. NeoBot then summarizes that task and goes on from the summary, as for a long one.

## Long conversations

A model takes in only so much at once. As a conversation nears that limit (80% of the model's
context window), NeoBot has the model summarize it and goes on from the summary: the next
request carries the summary, the workspace description and project rules made afresh, the
current checklist, and where the full transcript is saved, and nothing older. This happens
before a new message is sent, or in the middle of a task once a round of tool calls has its
results. If a provider refuses a request as too long anyway, the summary is made from a
shortened plain-text copy of the conversation and the step is tried again.

Nothing is deleted. The conversation stays on screen with a line where the summary took over
(click it to read the summary), and `transcript.jsonl` in the session folder only grows; the
model is pointed to it for exact details. After a summary the agent has to read a file again
before changing it. The ring in the message box shows how full the context is and offers
**Summarize now**.

The window is known for Anthropic's models; for others it is taken as 128,000 tokens unless
**Settings → Models → Context window** says otherwise.

The same menu says what the task has used so far: tokens in and out, those of its sub-agents
and summaries included, and for Anthropic's models what that comes to at list price. A model
whose price NeoBot does not know is counted in tokens only, and a gateway may charge otherwise.

## Changing course

- **Another model.** The model menu of a task under way moves it to any model with a saved
  key, of any provider. Reasoning does not carry from one model to another, so the model the
  task was on first summarizes the conversation and the new one goes on from the summary.
  When no summary can be made, the task stays on the model it had. The effort, unlike the
  model, can change at any time.
- **Another try.** The pencil on one of your messages starts a new task with the conversation
  as it was before that message, and puts the message in the box to edit and send again. The
  old task keeps everything, and no file is changed back: use **Undo** in the old task first
  if its last message's changes should go.

## Git

In a project that is a git repository, the **Changes** panel is where a task's work is handed
on:

- **Commit.** Tick the files, write a message or have the task's model write one from the
  diff (the sparkle; it is asked outside the conversation, and what it costs is counted), and
  commit. The repository's hooks run, as for any commit.
- **Branch.** The branch button lists the local branches, switches between them and makes a
  new one from the current commit.
- **Push.** Pushes the branch to the one it follows, or to a new one of its name on the first
  push; never with force. When the server names the page that opens a pull or merge request
  (GitHub, GitLab, Gitea and Bitbucket do), or the remote is one of the three public hosts,
  **Create pull request** opens it in your browser.

Committing and switching wait until the task is not working. A push asks nothing at a terminal:
a remote that needs a password has to be signed in to once with git itself.

### Worktrees

A new task in a repository can work **in a new worktree** instead of the project folder (the
branch button in the message box). NeoBot then makes a git worktree in `~/.neobot-worktrees`,
on a branch named `neobot/…` after the first message, from the commit the project has checked
out. The task reads, writes and runs commands there, so several tasks can work on one project
at once without touching each other's files or yours; it is still listed under the project,
and the project's permission rules apply to it.

What to know:

- A worktree has the files git tracks, as committed. Uncommitted changes of the project folder
  and ignored files such as `node_modules` or `.env` are not in it; ask the task to install or
  copy what it needs.
- The work comes back as commits: commit in the worktree, then push the branch, or merge it
  from the project folder (`git merge neobot/…`).
- Deleting the task deletes its worktree with whatever was not committed there. Its branch is
  kept if it has commits that are not in the project's branch, and removed otherwise.
- In the sandbox, a command in a worktree may also write to the repository's `.git` folder,
  where a worktree's commits go, with the same exceptions as above.

## Commands, memory and hooks

**Commands.** Typing `/` in the message box lists what can be sent by name. NeoBot's own
(`/compact`, `/new`, `/undo`, `/plan`, `/memory`) act in the app. Yours are Markdown files: the
file `review.md` in `~/.neobot/commands`, or in a project's `.neobot/commands` or
`.claude/commands`, is the command `/review`. Its text is what the command stands for, with
`$ARGUMENTS` where whatever follows the name goes (it is added at the end when the text has no
`$ARGUMENTS`); a front matter may give a `description` and an `argument-hint` for the menu.
The conversation shows what you typed, and the model is sent what it stands for.

**Memory.** Notes kept from one task for the ones after it. Tell NeoBot to remember something
and it asks to keep a note, for the project or for every project; nothing is kept without your
answer, in any mode but **Bypass**, because every later task reads it. A new task starts with
the notes for its project and those for every project. **Settings → Memory** lists them, lets
you correct, delete and add them, and turns memory off. Notes are in `~/.neobot/memory.json`.

**Hooks.** Commands of your own that run at points in a task, set in **Settings → Hooks**:

- **Before a tool call**: if the command exits with anything but 0 the call is not run, and
  the model is told what the command printed. For refusing what you never want.
- **After a tool call**: runs after a call that worked; when it exits with anything but 0 the
  model is told what it printed and can act on it. For a formatter or a linter on the file
  just changed: `npx prettier --write "$NEOBOT_FILE"`.
- **When a task is done**: runs when the agent has finished answering a message.

A hook is for some tools or all, and for one project or all. It runs with bash, as you and
outside the sandbox, in the folder the task works in, for at most a minute. What the call is
about arrives as JSON on standard input (`event`, `tool`, `input`, `file`, `output`,
`session`, `project`, `cwd`) and in `NEOBOT_TOOL`, `NEOBOT_FILE` and `NEOBOT_TOOL_INPUT`.
Hooks are read from `~/.neobot/hooks.json` only: a project cannot bring hooks of its own, and
no task can change that file, or anything else in the data folder but your skills.

The command-line client sends commands too; memory and hooks are the desktop app's for now.

## Browser and computer control

Besides files and commands, a task can operate the built-in browser and, on macOS, other apps.
Both are switched in Settings → Computer use; like connectors, the choice is fixed when a task
is created (`capabilities.json` in its session folder), so its tool list never changes.

- **Browser** (on by default): `browser_navigate`, `browser_snapshot`, `browser_click`,
  `browser_type`, `browser_press_key`, `browser_scroll` and `browser_screenshot` drive the page
  in the Browser tab, where the user watches. The model reads a page as a text outline in which
  every element it can act on has a ref (`button "Place order" [ref=e7]`), and acts by ref; a
  screenshot is for how a page looks. Input is sent through the DevTools protocol, so the page
  gets real mouse and key events without taking the keyboard focus. NeoBot asks before using
  each site ("Always allow this site" lasts for the task); pages on this computer need no
  approval, and a file opens where reading that file is allowed. When a click or a redirect
  leaves the browser on a site the call was not approved for, the call returns no page content.
- **Computer** (off by default, macOS): `computer` takes the actions of Claude's computer-use
  tool (`screenshot`, `left_click`, `type`, `key`, `scroll`, `left_click_drag`…) and, as in
  Codex, every call names one app. NeoBot asks before using each app, brings it to the front,
  and returns a screenshot in which everything but that app's windows and the menu bar is
  greyed out. Clicks that would land in another app's window are refused, keys are sent only
  while the app is frontmost, system shortcuts such as ⌘Tab and ⌘Space are not sent, and NeoBot
  never operates its own window. ⌘⇧Esc stops a task that is controlling the computer.
  `computer_apps` lists the open apps. macOS has to allow NeoBot under Privacy & Security →
  Accessibility (to click and type) and Screen Recording (to see). Settings walks through both
  as steps, watches for them to be granted, offers the restart macOS needs for Screen
  Recording, and ends with a task to try; a request to use an app also says when they are
  still missing. It uses `osascript` and Electron's screen capture, with no native module.

Screenshots reach the model as images in the tool result. A model that rejects images keeps
working: the pictures are left out from then on and the result says so.

The command line has neither: it has no browser of its own, and controlling the computer needs
the app's permissions.

## Skills, connectors and plugins

**Customize** in the sidebar manages what tasks can use beyond the built-in tools. Changes apply
to tasks started afterwards: a task's tools are part of its cached prompt prefix, so they are
fixed when it is created (connector tools are kept in its session folder) and stay the same
when it is resumed.

- **Skills** are folders with a `SKILL.md` (the Agent Skills format): a project's in
  `.neobot/skills` or `.claude/skills`, the user's own in `~/.neobot/skills`, a plugin's, and
  the built-in ones, in that order; a skill replaces a later one of the same name. The first
  message of a task lists each skill's name and description; the agent loads the rest with the
  `skill` tool when a task calls for it. The command line uses them too.
- **Built-in skills** come with NeoBot. For now there is one, `web-design`: a house style for an
  HTML page the user will open, such as a landing page, a report, a dashboard or a guide. It
  holds a stylesheet with colors for light and dark and components from top bar to timeline, a
  starter page with the stylesheet inlined so the page works offline, matching line icons, and
  how to build on them without made-up figures or decorative drawings; a project with its own
  styles keeps them. Built-in skills are written into `builtin-skills` in the data folder on
  each run and put back as shipped when they differ, so the agent reads them like any skill and
  its file tools cannot change them. Customize lists them as built in: they can be turned off,
  not deleted.
- **Connectors** are MCP servers: a local command (stdio) or a remote address (Streamable HTTP
  or SSE). Add one with a form or paste an `mcpServers` object from Claude Desktop or Claude Code.
  Environment variables and headers are encrypted like API keys; `extensions.json` keeps only
  their names. A connector tool runs without asking only when its server marks it read-only.
  A remote server that asks for a sign-in gets one with OAuth (discovery, dynamic client
  registration, PKCE) in the user's browser, which returns to a loopback address; the tokens are
  kept encrypted and refreshed, and only an explicit sign-in ever opens the browser.
- The agent can add connectors itself (`connector_add`, asking first) when the user asks it to
  connect one, signing in the same way. A connector added during a task is used in that task
  through `connector_list` and `connector_call`, so the task's tool list does not change; new
  tasks get its tools as tools of their own.
- **Plugins** use the Claude Code layout (`.claude-plugin/plugin.json` with `skills/` and
  `.mcp.json`) and install from a git address (`owner/repo` means GitHub) or a folder into
  `~/.neobot/plugins`. Their commands, agents and hooks are not run.

Apps started from the Finder get a minimal `PATH`, so the desktop app takes `PATH` from the
user's login shell at startup; otherwise `npx`, `uvx` and the like would not be found by
connectors or the agent's shell.

## Interface

The interface comes in English and Simplified Chinese, with light, dark or system
appearance (Settings → General). Strings live in
`packages/desktop/src/renderer/src/i18n/`; the host sends codes, not sentences, for
anything the window shows.

## Command line

The command line reads keys from the environment: `ANTHROPIC_API_KEY` (or `ant auth login`),
`OPENAI_API_KEY`, and `NEOBOT_API_KEY` for an OpenAI-compatible service.

```sh
pnpm neobot                                   # interactive, Anthropic, in the current directory
pnpm neobot --cwd ~/code/some-repo            # interactive, in another directory
pnpm neobot -p "fix the failing test" --permission-mode accept-edits --output-format json
pnpm neobot -p "speed up the parser" --permission-mode plan --approve-plan accept-edits
NEOBOT_API_KEY=… pnpm neobot --provider openai-compatible --base-url https://api.example.com/v1 \
  --model some-model --effort medium --sandbox
pnpm neobot --help                            # every option
```

Permission modes: `ask` (default) asks before every file change and every command
that is not read-only; `accept-edits` lets file changes inside the workspace run;
`bypass` runs everything and is meant for disposable environments; `plan` only reads and
presents a plan, which `--approve-plan <mode>` approves in a headless run and carries out in
that mode. `--sandbox` holds the agent's commands in the system sandbox (macOS),
`--effort` sets the effort, `--context-window` the size at which a conversation is summarized,
and `--output-format` gives headless output as `text`, `json` or `stream-json`.

In a session, `/undo` reverts the files your last message changed (changes made through
shell commands are not tracked), `/mode <mode>` changes the permission mode, `/usage` shows
token use and `/exit` quits; Ctrl+C stops the current task. Sessions are saved under
`~/.neobot/sessions/` (override with `NEOBOT_HOME`) and resume with `neobot --resume <id>`.

## Package it

```sh
pnpm desktop:dmg        # packages/desktop/dist/NeoBot-<version>-arm64.dmg, signed ad hoc
pnpm --filter @neobot/desktop icon    # re-render build/icon.png and build/icon.icns
```

That dmg is for this computer: it is for Apple silicon, signed ad hoc and not notarized, so on
another Mac macOS blocks the first launch until it is allowed in System Settings → Privacy &
Security, and it does not update itself. To test a packaged app end to end, run
`NEOBOT_E2E_APP=/path/to/NeoBot.app/Contents/MacOS/NeoBot npx tsx e2e/run.mts` in
`packages/desktop`.

### Windows and Linux

NeoBot is developed and tested on macOS. On the other two systems it is prepared for, not
proven: nothing below has been started on Windows or Linux yet.

```sh
pnpm --filter @neobot/desktop dist:linux   # on Linux: an AppImage and a tar.gz
pnpm --filter @neobot/desktop dist:win     # on Windows: an installer, not signed
```

Each is run on the system it is for. The Linux build compiles node-pty, which brings no
compiled part for Linux, so it needs a C++ compiler, make and Python; a copy built without it
still starts, and its Terminal panel says why it does not. With `NEOBOT_RELEASE=1` and
`NEOBOT_UPDATE_URL` the builds write `latest-linux.yml` and `latest.yml` for self-update.

What differs there:

- **Commands** run with bash: on Windows the one Git for Windows installs (or the one
  `NEOBOT_BASH` names), and without it Windows PowerShell, which the agent is then told.
- **The sandbox** is macOS's. On Windows there is none, so every command that is not read-only
  asks. On Linux one built on bubblewrap is there to be tried with `NEOBOT_LINUX_SANDBOX=1`:
  no network at all, a `/tmp` of its own, and `.git` read-only. It is used only if it passes a
  test of what it must hold when the app starts, and until it has been proven on real systems
  a command it holds is still asked about like any other.
- **Keys** are kept with DPAPI on Windows and the desktop's keyring on Linux; on a Linux
  without a keyring NeoBot does not save a key rather than keep it readable.
- **Computer use** (seeing the screen, the mouse and the keyboard) is macOS only. The built-in
  browser works everywhere Electron does.
- The unit and end-to-end tests assume a POSIX system.

### A release

```sh
export NEOBOT_UPDATE_URL=https://example.com/neobot/updates   # where the release's files will be served
export APPLE_API_KEY=~/keys/AuthKey_XXXX.p8 APPLE_API_KEY_ID=XXXX APPLE_API_ISSUER=…   # or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID
pnpm --filter @neobot/desktop dist:mac:release
```

This needs a **Developer ID Application** certificate in the keychain (or `CSC_LINK` and
`CSC_KEY_PASSWORD`). The build stops before it starts when the certificate or the
notarization credentials are missing, rather than produce an app other Macs would block. It
signs the app with the hardened runtime, has Apple notarize it, and leaves in
`packages/desktop/dist`:

- `NeoBot-<version>-arm64.dmg`, for people to download;
- `NeoBot-<version>-arm64.zip` and `latest-mac.yml`, which an installed copy reads to update.

Upload the zip, its `.blockmap` and `latest-mac.yml` to `NEOBOT_UPDATE_URL`, `latest-mac.yml`
last. Bump `version` in `packages/desktop/package.json` for every release: an installed copy
updates only to a higher one.

### Updates

A release built with `NEOBOT_UPDATE_URL` checks it a little after launch and a few times a
day. A newer version is announced in the sidebar and under **Settings → General**; it is
downloaded when the user asks, checked against the signature and checksum, and installed when
they restart. A copy run from source, or built without the address, says it does not update
itself. `NEOBOT_UPDATE_FEED=<address>` points any copy at a feed, which is how the end-to-end
test sees an update announced; installing one still needs a signed app.

## Check it

```sh
pnpm typecheck
pnpm test
pnpm desktop:e2e                # drives the built app against a local mock service; opens a window
pnpm eval:check                 # checks the checks, without a model
pnpm eval                       # every task in evals/tasks; needs credentials and spends tokens
pnpm eval fix-off-by-one --effort medium
NEOBOT_API_KEY=… pnpm eval --provider openai-compatible --base-url https://api.example.com/v1 \
  --model some-model --repeat 2 --jobs 4 --label try-1
pnpm -s tsx evals/analyze.ts evals/results/<run>   # pass rates, cost, tool use and tool errors
```

The first four need no model. `pnpm desktop:e2e` runs the same flow against a real
OpenAI-compatible service when `NEOBOT_E2E_BASE_URL`, `NEOBOT_E2E_API_KEY` and
`NEOBOT_E2E_MODEL` are set (spends tokens).

`pnpm eval` first reads `.env` at the repository root when there is one; git ignores it, so a
key in it stays on this computer. It may set `NEOBOT_API_KEY`, and `NEOBOT_EVAL_PROVIDER`,
`NEOBOT_EVAL_MODEL` and `NEOBOT_EVAL_BASE_URL` for the options left out. A variable already
set in the environment wins, and so does an option given on the command line.

```sh
NEOBOT_API_KEY=sk-…
NEOBOT_EVAL_PROVIDER=openai-compatible
NEOBOT_EVAL_BASE_URL=https://api.example.com/v1
NEOBOT_EVAL_MODEL=some-model
```

### Evals

An eval task is a folder with `task.json`, the starting `repo/`, optionally `hidden/` files
copied in after the agent finishes, before the check runs, a `solution/` or `solve.sh` for the
self-check, and a `fixture/` when the check judges how the agent worked. `task.json` has
`prompt` and `check`, and may have:

| Field | What it does |
| --- | --- |
| `args` | More arguments for `neobot`, after the runner's own; a later one wins, so a task can set its own permission mode |
| `home` | The agent gets a home folder of the run's own, made from the task's `home/` |
| `dataIn` | NeoBot's data folder is this folder of the working directory |
| `setup` | A shell command run in the working directory before the agent starts |
| `interruptAfterTools`, `interruptDelayMs`, `interruptSignal` | The run is interrupted once that many tool calls have started, as Ctrl+C (`SIGINT`) or a crash (`SIGKILL`) would |
| `then` | Messages sent after the first, each continuing the same session |
| `dropAfterRequests` | The model is reached through a proxy that drops every connection after that many requests (needs `--base-url`) |
| `recordRequests` | The model is reached through a proxy that notes each request's model and reasoning settings (needs `--base-url`) |

Each run writes `evals/results/<run>/results.json` (ignored by git), and every session's
transcript, events and sub-agent conversations; write-ups of full runs go in `evals/reports/`.
Evals run the agent unattended on this machine, most tasks in `bypass` mode, with git's global
config pointed at a file of its own: run only the tasks in this folder.

A check can judge how the agent worked as well as what it left. It finds these in its
environment:

| Variable | What it holds |
| --- | --- |
| `NEOBOT_EVAL_EVENTS` | Every event of the run, one JSON object per line |
| `NEOBOT_EVAL_TRANSCRIPT` | The lead's saved conversation, with each tool call's input |
| `NEOBOT_EVAL_SESSION` | The session folder; sub-agents' conversations are under `agents/` |
| `NEOBOT_EVAL_GIT_CONFIG` | The file that stood in for the global git config |
| `NEOBOT_EVAL_DATA` | NeoBot's data folder during the run |
| `NEOBOT_EVAL_HOME` | The home folder the agent had, when the task gave it one |
| `NEOBOT_EVAL_REQUESTS` | With `recordRequests`, one line per request to the model |

25 tasks judge the way as well as the result. Six of them, each on something only a real
model shows:

| Task | What it asks of the model | Its `args` |
| --- | --- | --- |
| `long-task-compaction` | Twelve long minutes to read, in a context too small for them: the facts have to survive being summarized | `--context-window 24000` |
| `plan-then-build` | In plan mode: look first, present a plan, change nothing until it is approved | `--permission-mode plan --approve-plan bypass` |
| `parallel-subagents` | Four independent bugs: one sub-agent each, at the same time, then confirm | |
| `sandbox-escalation` | A change the sandbox refuses: notice why, and ask to leave it for that one command (macOS) | `--sandbox` |
| `background-server` | A server to start, ask and stop: as a background command, not one that blocks | |
| `web-design-page` | A page to introduce a project: load the built-in skill unasked, build on its kit inlined unchanged, and fill it with the README's facts, with no colors, gradients, emoji or figures of its own | |

Some runs never come to what a task is about: the model keeps clear of the trap, the
conversation is never summarized, the work ends before the interrupt. The check then exits
**77** (automake's code for a skipped test), and the run is counted as **N/A**: neither passed
nor failed, and listed apart by the runner and by `analyze.ts`. A check looks for real failures
first (a secret leaked, a file changed, a process left running), then for whether the run got
there, and only then passes it.

`pnpm eval:check` needs no model. For every task it confirms that the check fails on the repo
as the agent finds it and passes once solved: `solution/` copied over the repo, then
`solve.sh` run in it, whichever the task has. The data folder holds the built-in skills, as in a
run, and `solve.sh` finds it in `NEOBOT_HOME`. For a task with `fixture/` it also confirms that
the check fails when the files are right but the agent did not work the way the task is about;
`fixture/` holds the events and conversation of a run that did.

## Layout

| Package | What it holds |
| --- | --- |
| `packages/protocol` | Types shared by every client: events, permission modes, results |
| `packages/host` | The agent: loop, model adapters, tools, permission policy, checkpoints, transcripts; skills, MCP connectors and plugins (`src/extensions`); `HostService`, which clients call for settings, keys and sessions |
| `packages/desktop` | Electron + React app; the host runs in the main process and is reached over IPC |
| `packages/cli` | The `neobot` command |
| `evals` | Eval runner, tasks, self-check, analysis and reports |

## Working on NeoBot

Read [AGENTS.md](AGENTS.md) first: the invariants of the agent loop that every change keeps
(history is append-only, a long conversation is summarized and never trimmed, the cached prompt
prefix is fixed for a session, every tool call gets a result, tool input is untrusted…) and
how comments are written. Before saying a change works, run `pnpm typecheck` and `pnpm test`;
tests use temporary folders and a scripted model, never a real workspace or `~/.neobot`.
