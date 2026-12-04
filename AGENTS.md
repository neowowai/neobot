# Working on NeoBot

Before saying a change works, run `pnpm typecheck` and `pnpm test`. Tests use temporary
directories and a scripted model; never point them at a real workspace or `~/.neobot`.

## Invariants of the agent loop

- **History is append-only.** Assistant content goes back to the API exactly as received.
  Thinking blocks are bound to the prefix that produced them, so editing, reordering or
  deleting an earlier message invalidates them and the prompt cache. Add instructions
  later in the conversation instead.
- **A long conversation is summarized, never trimmed.** The summary is appended as a message
  and the model is then sent that message and what follows it, nothing older: a kept older
  turn would carry thinking blocks made for a prefix that is gone. It is made only when the
  last message is the user's side, never between a tool call and its result, and
  `transcript.jsonl` keeps every message.
- **The cached prefix is fixed for a session:** `SYSTEM_PROMPT` has no dynamic content,
  and the tool list is the same set in the same order on every request. Per-session facts
  (directory, date, project rules) go in the first user message.
- **Every `tool_use` gets a `tool_result`** in the next message, including refused,
  invalid, interrupted and cut-off calls.
- **Tool input is untrusted.** Validate it with the tool's schema and decide permissions
  from `access()` before `run()`; paths are checked with symlinks resolved.
- **A command is held by the sandbox unless the call says otherwise, and saying otherwise is
  what gets asked about.** Where the system has a sandbox and the setting is on, `bash` runs
  inside it: writes only in the workspace and temporary folders, never `.git/hooks`,
  `.git/config`, `.git/commondir` or the data folder; no credentials read; no network but this computer's own.
  `accept-edits` lets a held command run unasked for that reason only. The file tools ask before
  changing those git paths in every mode but bypass: git runs and obeys them later, outside the
  sandbox. Paths reach the profile
  as parameters, never as text in it. A sandbox marked `experimental` (bubblewrap on Linux)
  holds a command without earning it that: it is used only after `holdsUp` passes on the
  computer, and its commands are asked about as if nothing held them.
- **What outlives a task is the user's to decide.** A note for later tasks is kept only by the
  `remember` tool, which asks in every mode but bypass, or by the user in Settings; it reaches a
  task in its first user message, never in the system prompt. Hooks run as the user, outside
  the sandbox, so they are read from the data folder alone, never from a project, and get a
  call's input on stdin and in variables, never as text in their command. The file tools refuse
  to change anything in the data folder but the user's skills, and to read the saved keys,
  whatever the workspace and the mode. A command (`/name`) reaches the model as a block after
  the user's own words, so the history is still what was sent.
- **Git the host runs is told what it may not learn from the workspace.** Every host-run git
  command goes through `runGit` (or the browser's own helper): `core.fsmonitor` is off, since a
  repository nested in the workspace has a config the sandbox does not guard, and for a worktree
  `GIT_DIR`, `GIT_COMMON_DIR` and `GIT_WORK_TREE` are the ones noted when it was made, not what
  its `.git` and `commondir` files say now. A task's `workspace` is its project; where it works
  is `worktree.path` when it has one. A worktree is removed only from the host's own folder.
- **A task's past is never rewritten to change course.** Another model starts from a summary
  made by the one before, since thinking does not carry between models. Starting again from an
  earlier message makes a new session holding a copy of the history up to that message, whole
  turns only; the old session is not cut.
- **A sub-agent is the lead under another prompt, not a way around it.** It shares the lead's
  permission policy, approver, sandbox, undo and workspace, so nothing is allowed to it that
  would be asked of the lead, and it cannot start sub-agents. Its system prompt and tool list
  are fixed too, as one cached prefix for every sub-agent; only its report enters the lead's
  history, as an ordinary tool result.
- **A page or a screen is untrusted too, and is approved by where it is.** Browser calls are
  approved per site and computer calls per app. What a site shows reaches the model only
  through a call approved for that site (a call that ends on another site returns no page),
  and a screenshot shows only the app the call names; input is refused outside that app's
  windows, and NeoBot never operates its own window, where its approvals are given.

## Comments

Write a comment only for what the code cannot say: a fact forced by something outside
this code (an API, SDK, OS or CLI behaviour, with its version when it has one), the doc
comment of a shared contract (`packages/protocol`, tool descriptions the model reads), or
a security invariant. Don't narrate the next line, restate a name, or record history.
