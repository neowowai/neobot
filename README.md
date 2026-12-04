# NeoBot

[English](README.en.md) · 简体中文

一个本地优先的 Agent 客户端，包括 Agent 本身（循环、模型连接、工具、权限、撤回）、一个桌面应用和一个命令行。之后会在它之上做分身（Avatar），以及分身之间的任务委派。

用户自带 API key，支持三类服务：

| 服务 | 使用的接口 | key 与地址 |
| --- | --- | --- |
| Anthropic | Messages API | Anthropic 的 key；可选网关地址 |
| OpenAI | Responses API（加密的推理内容跨轮次携带） | OpenAI 的 key；可选代理地址 |
| OpenAI 兼容 | Chat Completions | 任意服务的 key 和 base URL（DeepSeek、通义千问、Kimi、OpenRouter、公司网关等） |

## 它能做什么

- **在你的项目里干活。** 每个任务对应电脑上的一个文件夹，Agent 在里面读文件、改文件、跑命令；**撤回**能把一条消息改动的文件恢复原样。
- **动手前先问。** 有四种权限模式；你选过"始终允许"的操作按项目记住。在 macOS 上，Agent 的命令跑在系统沙箱里。
- **不止于文件。** 能读网页、在后台跑服务、把工作交给子代理、操作内置浏览器，在 macOS 上还能操作其他应用。
- **长任务不断档。** 对话接近模型上限时自动整理成摘要；任务可以换到另一个模型；计划模式先看清楚再动手。
- **通过 git 交付。** 在侧边面板里看 diff、提交、切分支、推送，还能用 worktree。
- **可以扩展。** Skills（自带一个）、MCP 连接器、插件、自定义 `/命令`、跨任务记忆和钩子。
- **有检查兜底。** 单元测试、桌面应用的端到端测试，以及用真实模型跑的评测。

## 目录

- [运行](#运行) · [消息](#消息) · [模型与思考强度](#模型与思考强度) · [Agent 的工具](#agent-的工具)
- [始终允许](#始终允许) · [命令与沙箱](#命令与沙箱) ·
  [网页、后台命令、计划模式与子代理](#网页后台命令计划模式与子代理)
- [长对话](#长对话) · [换模型与重来](#换模型与重来) · [Git](#git) ·
  [自定义命令、记忆与钩子](#自定义命令记忆与钩子)
- [浏览器与电脑操作](#浏览器与电脑操作) · [Skills、连接器与插件](#skills连接器与插件) ·
  [界面](#界面) · [命令行](#命令行)
- [打包](#打包) · [检查](#检查) · [代码结构](#代码结构) · [参与开发](#参与开发)

## 运行

需要 Node 22+ 和 pnpm。

```sh
pnpm install
pnpm desktop                                # 桌面应用；第一次启动时会要求填 key
```

在应用里，key 用系统钥匙串（Electron safeStorage）加密后存进 `~/.neobot/secrets.json`，窗口只能看到 key 的开头和结尾几位。

每个任务都在一个项目里进行，项目就是电脑上的一个文件夹。侧边栏 **任务** 旁边的文件夹按钮可以新建一个空的项目文件夹（默认放在 `~/Documents/NeoBot`，也可以另选位置）、添加已有的文件夹，或者克隆一个 git 仓库。新任务的消息框里的文件夹菜单也能做这些，还能在项目之间切换。把文件夹拖到侧边栏上也会被添加。项目即使还没有任务也会显示在侧边栏里；它的 `…` 菜单（或右键）可以在这个项目里新建任务、打开文件夹、在侧边栏里重命名，或者连同任务一起从侧边栏移除。移除后任务仍保留在磁盘上，再次添加这个文件夹时会回来。文件夹本身永远不会被重命名、移动或删除。

克隆支持 https、ssh 或 `git://` 地址、`user@host:path`，以及 GitHub 的 `owner/repo` 简写，不接受本地路径。克隆调用系统的 `git clone` 并显示进度。git 不会弹出密码提示（`GIT_TERMINAL_PROMPT=0`，也没有终端），所以私有仓库需要 git 事先登录好，比如配置了凭据助手或 SSH key。克隆失败或被取消（包括关掉对话框）时不会留下文件夹。

侧边栏按项目文件夹分组列出任务（也可以按日期分组，或者不分组），按最后更新时间或创建时间排序，你自己命名的分区排在最上面；右键一个任务可以把它移进某个分区。项目和这些选项保存在 `~/.neobot/settings.json`。任务的 `…` 菜单（或右键）还能重命名、归档或删除任务。归档的任务仍然保留，只是不出现在列表里，直到在视图选项里打开 **显示已归档的任务**。删除会先停下正在运行的任务，然后永久删除它的对话；项目里的文件不受影响。**任务** 旁边的放大镜（⌘K）可以搜索所有任务（包括已归档的），按标题和对话内容匹配，并显示命中处前后的文字。

任务完成、出错停下，或者在等你回答而 NeoBot 不在前台时，会弹出系统通知，点击通知会打开对应任务。**设置 → 通用** 里可以关闭通知。

对话旁边的侧边面板有四个标签页：

- **文件**：项目的文件树，可以预览代码（带高亮）、Markdown、图片和 HTML。面板顶部有一条工具栏：文件位置（面包屑）、预览/源码切换、**打开**，以及显示或隐藏文件树的按钮。文件树在右侧，显示还是隐藏会被记住；面板较窄时，文件树以抽屉的形式盖在预览上。**打开** 可以把文件交给本机上找到的编辑器或终端（VS Code、Cursor、Zed、Sublime Text、Terminal、iTerm2、Ghostty 等；终端会在文件所在的文件夹打开），或交给默认应用、文件管理器，也可以复制路径、另存一份。窗口回到前台时会重新读取文件。
- **变更**：在 git 仓库里，显示和上次提交相比的改动（diff），以及当前分支、提交框和推送按钮（见 [Git](#git)）；不是 git 仓库时，显示 NeoBot 在这个任务里改过的文件。
- **浏览器**：内置浏览器，用来看本地服务、HTML 文件和回复里的链接。它运行在沙箱化的 `<webview>` 里，有独立的会话，没有 preload、没有 Node，也没有任何权限。
- **终端**（Ctrl+`）：用户自己的登录 shell，在项目文件夹里，运行在伪终端（node-pty、xterm.js）中。应用运行期间每个文件夹保留各自的 shell，不管切到哪个标签页。这是用户的终端，不是 Agent 的。

host 只提供项目内和为任务选定的文件夹内的文件。**打开** 只会启动固定列表里的应用，用参数列表启动、从不经过 shell，而且只针对工作区里的文件。

## 消息

消息里可以带的不只是文字：

- **附件**：用回形针按钮、拖到窗口任意位置，或者粘贴。图片（PNG、JPEG、GIF、WebP；其他格式会先转换）以图片形式发给模型，长边超过 1568 像素时会缩小；粘贴的图片还会存到会话文件夹里，方便 Agent 当文件用。其他文件或文件夹不会上传：Agent 会被告知它们在哪里，可以不经询问直接读取，任务恢复后也一样。
- **PDF**：每条消息最多 10 MB 的 PDF 会连同页面内容一起发给模型：对 Anthropic 是 `document` 块，对 OpenAI 的 Responses API 是 `input_file`，对 Chat Completions 是 `file` 部分。因为每一轮都会重新发送历史，带 PDF 的消息要等模型回答之后才保存；如果服务拒收这个 PDF（页数太多、文件损坏，或者服务不接受文件），消息会去掉 PDF 后保存，Agent 改为从磁盘读取。有密码保护或更大的 PDF 只告诉 Agent 它在哪里。
- **提及**：输入 `@` 会弹出菜单，列出项目里的文件和文件夹（边输入边搜索，跳过 `.gitignore` 忽略的内容）、skills、连接器和插件。提及在输入框里是一个整体：按一次退格就删掉，光标会直接跳过它，复制时得到它的标记，比如 `@src/app.ts`。模型在文本里读到这个标记，host 还会附一段说明，讲清楚每个提及是什么、怎么用。

输入框是 `contenteditable` 元素而不是 `<textarea>`，这样一个提及才能是一个整体。它的 DOM 就是文本本身（文本节点、`<br>`、每个提及一个元素）；React 不在里面渲染任何东西，它也只接受纯文本。

上面说的说明和图片都属于保存下来的用户消息，所以重新打开对话时它们还在。

Agent 工作时发出的消息会在输入框上方排队，可以撤回。它会和当时正在运行的工具结果一起送到模型；如果没有工具在运行，就在这次回复结束后立刻送达。这样不用打断 Agent 就能让它调整方向。排队中的消息不会把 PDF 作为文档发送（Agent 会被告知文件在哪里）。如果运行先停了，排队的消息会放回输入框。

## 模型与思考强度

输入框下方的模型按钮显示当前模型和它的**思考强度**：低、中、高（默认）、很高、最高五档，在滑块上选择，可以拖动、点击或用方向键调整。一个按钮切到最快的一档，另一个恢复默认。点模型名可以打开模型列表，里面是已保存 key 的模型。

思考强度是所有任务共用的一个设置，每一轮都会重新读取，所以任务运行中也能调；任务的模型则要等它停下才能换（见[换模型与重来](#换模型与重来)）。它发给 Anthropic 时是 `output_config.effort`，发给 OpenAI Responses API 时是 `reasoning.effort`，发给 Chat Completions 时是 `reasoning_effort`。走 OpenAI 接口的模型如果拒绝推理参数，之后就不再发送，并给出一条提示。

## Agent 的工具

| 工具 | 用途 |
| --- | --- |
| `read_file`、`write_file`、`edit_file`、`glob`、`grep` | 读取、搜索和修改文件 |
| `bash`、`bash_output`、`bash_stop` | 运行命令，包括在后台运行 |
| `web_fetch`、`web_search` | 读网页、搜索 |
| `todo_write` | 维护待办清单，用于包含多个步骤的任务 |
| `present_plan` | 在计划模式下提交计划 |
| `agent` | 把一块工作交给子代理 |
| `skill` | 加载一个 skill |
| `remember` | 先询问，再记下一条留给之后任务的笔记（桌面应用） |
| `connector_add`、`connector_list`、`connector_call`，以及连接器自己的工具 | MCP 服务 |
| `browser_navigate`、`browser_snapshot`、`browser_click`、`browser_type`、`browser_press_key`、`browser_scroll`、`browser_screenshot` | 内置浏览器（桌面应用） |
| `computer`、`computer_apps` | 其他应用（桌面应用，macOS） |

任务的工具列表属于提示词缓存前缀的一部分，所以在任务创建时就固定下来，每次请求都一样；改变工具列表的设置只对之后新建的任务生效。每次工具调用的输入都会先按工具的 schema 校验，在执行之前决定能不能运行。

## 始终允许

询问时选择 **始终允许**，会按项目记住，而不只对当前任务有效：命令按开头几个词记（如 `npm test`），网页按站点记，应用按名称记，连接器工具按工具名记。之后这个项目里的任务不会再问。在沙箱里允许过的命令，并不因此就能在沙箱外运行。对于改文件，这个选项的效果是为当前任务打开"自动改文件"。**设置 → 权限** 按项目列出所有已记住的允许，可以逐条撤回，对已经打开的任务也立即生效。这些规则保存在 `~/.neobot/permissions.json`，沙箱里的命令写不了这个文件。任务还会记住它最后所处的权限模式，重新打开时仍是那个模式。

## 命令与沙箱

在 macOS 上，Agent 运行的命令受系统沙箱（Seatbelt，`sandbox-exec`）约束，不管命令想做什么：

- 只能修改项目文件夹和临时文件夹里的文件；在项目里也不能改 `.git/hooks`、`.git/config` 和 `.git/commondir`，因为 git 之后会在沙箱外运行或遵从它们；
- 读不到 `~/.ssh`、`~/.aws`、`~/.gnupg` 这类凭据文件夹，也读不到 NeoBot 自己保存的 key，改不了存放对话的 NeoBot 数据文件夹；
- 只能访问本机网络（所以测试和开发服务器照常工作），不能操作其他应用、启动后台任务或给其他进程发信号。

既然被沙箱约束的命令能做的事不会超过在项目里改文件，**自动改文件** 模式下就不再询问；**先问我** 模式仍然会问。任务需要沙箱不允许的操作时（比如安装依赖、推送到远程、`git init`），Agent 会请求在沙箱外运行那一条命令，询问里会写明这一点。被沙箱拦下的命令会告诉模型原因。**设置 → 权限** 可以关闭沙箱；关闭后就和在 [Windows 与 Linux](#windows-与-linux) 上一样，命令以用户身份运行，每条非只读命令都要先问。

文件工具对同样的 git 路径也有保护：修改 `.git/hooks`、`.git/config` 或 `.git/commondir` 时，除了 **完全放行** 以外的所有模式都会先问，包括"自动改文件"。检查会跟随符号链接，在 macOS 和 Windows 上还不区分大小写，所以 `.GIT/Hooks` 或指向 `.git/hooks` 的链接都算同一个位置；在 worktree 里，它自己的 `.git` 文件和主仓库的这些路径也同样受保护。另外，不管在哪种模式下，文件工具都拒绝修改 NeoBot 的数据文件夹（用户自己的 skills 除外），也拒绝读取保存的 key。

有两点限制要知道：本机上监听的代理也算"本机网络"，所以受约束的命令可以通过它访问互联网；沙箱覆盖桌面应用的 `bash` 工具，命令行（以及基于命令行的评测）只有加 `--sandbox` 时才会覆盖。终端面板是用户自己的 shell，永远不在沙箱里。

## 网页、后台命令、计划模式与子代理

- **网页**：`web_fetch` 把网页读成文本（保留标题、列表、代码和链接；不运行脚本，不带任何登录状态），`web_search` 返回一个查询的前几条结果。任务里第一次读某个站点前会先问用户；本机的服务和搜索不用问。跳转到其他站点时只报告，不跟随。搜索默认走 DuckDuckGo 的无脚本页面，不需要账号，但可能拒绝自动化请求；**设置 → 权限 → 网页搜索** 可以改用一个 SearXNG 服务。
- **后台命令**：`bash` 带上 `background: true` 可以启动服务器、文件监听或耗时的构建，并立即返回；`bash_output` 读取它之后的输出，`bash_stop` 结束它以及它启动的进程。后台命令和其他命令一样受沙箱约束，应用退出或任务删除时会结束。
- **先做计划**（第四种权限模式）：Agent 只阅读和调查，任何会改变东西的操作都直接拒绝，不会询问；运行测试、构建、脚本或任何其他代码也算改动，要写进计划。之后 Agent 提交一份计划，显示在对话里。批准后退出计划模式，回到任务之前的模式，开始动手。选择 **继续完善** 则留在计划模式再来一轮。
- **子代理**：`agent` 工具把一块独立的工作交给子代理。子代理在自己的上下文里工作，最后返回一份报告，除此之外它的工作内容都不会进入主 Agent 的上下文。同一轮里启动的多个子代理会同时运行，最多四个。子代理拥有主 Agent 的工作区和工具，但不能再启动子代理，也不能用浏览器、电脑操作、待办清单和计划。它遵循主 Agent 的权限模式，向用户提出同样的询问；它改的文件算在主 Agent 那条消息名下，所以一次 **撤回** 就能全部恢复；它的对话保存在会话文件夹的 `agents/` 下。

如果某次更新改动了某个工具，Anthropic 的 API 会拒绝旧任务里保存的思考内容。这时 NeoBot 会把那个任务整理成摘要，从摘要继续，就像处理长对话一样。

## 长对话

模型一次能接收的内容有限。对话接近上限（模型上下文窗口的 80%）时，NeoBot 让模型把对话整理成摘要，然后从摘要继续：下一次请求只带摘要、重新生成的工作区描述和项目规则、当前的待办清单，以及完整对话记录的保存位置，不再带更早的内容。这一步发生在发送新消息之前，或者在任务进行中、一轮工具调用拿到结果之后。如果服务仍然以过长为由拒绝请求，NeoBot 会用对话的精简纯文本副本来生成摘要，再重试这一步。

不会删除任何内容。对话仍然完整显示在屏幕上，摘要接管的位置有一条分隔线（点击可以查看摘要）；会话文件夹里的 `transcript.jsonl` 只增不减，模型需要精确细节时会被引导去读它。摘要之后，Agent 修改文件前必须重新读取一遍。输入框里的圆环显示上下文用了多少，并提供 **立即整理**。

Anthropic 模型的上下文窗口大小是已知的；其他模型默认按 128,000 tokens 计，除非在 **设置 → 模型 → 上下文窗口** 里另行设置。

同一个菜单还会显示任务到目前为止的用量：输入和输出的 tokens（包括子代理和摘要的部分），对 Anthropic 模型还会按标价折算成费用。NeoBot 不知道价格的模型只统计 tokens；通过网关调用时，实际计费可能不同。

## 换模型与重来

- **换一个模型。** 进行中的任务可以通过模型菜单换到任何已保存 key 的模型，不限服务商。推理内容无法在模型之间传递，所以会先由原来的模型把对话整理成摘要，新模型从摘要继续。如果生成不了摘要，任务就留在原来的模型上。和模型不同，思考强度随时都能调。
- **重新来一次。** 点自己某条消息上的铅笔按钮，会新建一个任务，带上这条消息之前的对话，并把这条消息放进输入框，供你修改后重新发送。原任务保留全部内容，文件也不会被改回去：如果想去掉原任务最后一条消息的改动，先在原任务里 **撤回**。

## Git

在 git 仓库项目里，**变更** 面板是交付任务成果的地方：

- **提交。** 勾选文件，自己写提交信息，或者让任务的模型根据 diff 写一条（点闪光图标；这个请求在对话之外发出，费用会计入用量），然后提交。仓库的钩子会照常运行。
- **分支。** 分支按钮列出本地分支，可以切换，也可以从当前提交新建分支。
- **推送。** 把分支推送到它跟踪的远程分支；第一次推送时新建一个同名远程分支。从不强制推送。如果服务器返回了创建合并请求的页面地址（GitHub、GitLab、Gitea 和 Bitbucket 都会），或者远程是这三个公共托管平台之一，**创建合并请求** 会在浏览器里打开它。

提交和切换分支要等任务停下后才能进行。推送时不会在终端里询问任何东西：需要密码的远程，得先用 git 自己登录一次。

### Worktree

在仓库里新建任务时，可以选择 **在新的 worktree 里** 工作，而不是直接在项目文件夹里（输入框里的分支按钮）。NeoBot 会在 `~/.neobot-worktrees` 下建一个 git worktree，分支以第一条消息命名为 `neobot/…`，从项目当前检出的提交开始。任务在那里读写文件、运行命令，所以多个任务可以同时处理同一个项目，互不干扰，也不碰你自己的文件。它仍然列在项目下面，项目的权限规则同样适用。

需要知道的几点：

- worktree 里只有 git 跟踪的、已提交的文件。项目文件夹里未提交的改动，以及 `node_modules`、`.env` 这类被忽略的文件都不在里面；需要的话让任务去安装或复制。
- 成果以提交的形式带回：在 worktree 里提交，然后推送分支，或者在项目文件夹里合并它（`git merge neobot/…`）。
- 删除任务会连同 worktree 一起删除，里面没提交的东西也会丢掉。如果分支上有项目分支里没有的提交，分支会保留，否则一并删除。
- 在沙箱里，worktree 中的命令还可以写入主仓库的 `.git` 文件夹（worktree 的提交存在那里），例外情况和上面一样。

## 自定义命令、记忆与钩子

**命令。** 在输入框里输入 `/` 会列出所有可以按名称发送的命令。NeoBot 自带的（`/compact`、`/new`、`/undo`、`/plan`、`/memory`）直接在应用里执行。你自己的命令是 Markdown 文件：`~/.neobot/commands` 里，或者项目的 `.neobot/commands`、`.claude/commands` 里的 `review.md`，就是命令 `/review`。文件内容就是命令所代表的文本，其中的 `$ARGUMENTS` 会替换成命令名后面输入的内容（文本里没有 `$ARGUMENTS` 时就追加在末尾）；front matter 可以提供 `description` 和 `argument-hint`，显示在菜单里。对话里显示的是你输入的内容，发给模型的是命令所代表的文本。

**记忆。** 从一个任务留给之后任务的笔记。让 NeoBot 记住某件事，它会询问是否保存一条笔记，以及是只对这个项目有效还是对所有项目有效。除了 **完全放行** 模式，任何模式下没有你的同意都不会保存，因为之后的每个任务都会读到它。新任务开始时会带上本项目的笔记和对所有项目有效的笔记。**设置 → 记忆** 列出所有笔记，可以修改、删除、新增，也可以关闭记忆。笔记保存在 `~/.neobot/memory.json`。

**钩子。** 在任务的特定时刻运行你自己的命令，在 **设置 → Hooks** 里配置：

- **工具调用之前**：命令以非 0 退出时，这次调用不会执行，命令的输出会告诉模型。用来拦下你绝对不想要的操作。
- **工具调用之后**：在调用成功后运行；命令以非 0 退出时，输出会告诉模型，模型可以据此处理。适合对刚改过的文件跑格式化或 lint：`npx prettier --write "$NEOBOT_FILE"`。
- **任务完成时**：Agent 回答完一条消息后运行。

钩子可以针对部分工具或全部工具，针对单个项目或全部项目。它用 bash 运行，以你的身份、在沙箱之外，在任务的工作文件夹里，最长运行一分钟。调用的相关信息以 JSON 形式从标准输入传入（`event`、`tool`、`input`、`file`、`output`、`session`、`project`、`cwd`），也放在环境变量 `NEOBOT_TOOL`、`NEOBOT_FILE` 和 `NEOBOT_TOOL_INPUT` 里。钩子只从 `~/.neobot/hooks.json` 读取：项目不能自带钩子，任何任务都不能修改这个文件，也不能修改数据文件夹里除你的 skills 以外的任何内容。

命令行客户端也能发送命令；记忆和钩子目前只有桌面应用支持。

## 浏览器与电脑操作

除了文件和命令，任务还可以操作内置浏览器，在 macOS 上还能操作其他应用。两者都在 **设置 → 电脑操作** 里开关；和连接器一样，这个选择在任务创建时就固定下来（保存在会话文件夹的 `capabilities.json` 里），所以任务的工具列表不会变。

- **浏览器**（默认开启）：`browser_navigate`、`browser_snapshot`、`browser_click`、`browser_type`、`browser_press_key`、`browser_scroll` 和 `browser_screenshot` 操作 **浏览器** 标签页里的页面，用户可以在旁边看着。模型把页面读成一份文本大纲，其中每个可操作的元素都有一个 ref（如 `button "Place order" [ref=e7]`），然后按 ref 操作；截图用来看页面长什么样。输入通过 DevTools 协议发送，所以页面收到的是真实的鼠标和键盘事件，但不会抢走键盘焦点。NeoBot 在使用每个站点前都会先问（"始终允许这个网站"在当前任务内有效）；本机的页面不需要批准，本地文件在允许读取的位置可以打开。如果点击或跳转让浏览器停在了这次调用没被批准的站点上，这次调用不返回任何页面内容。
- **电脑**（默认关闭，仅 macOS）：`computer` 支持 Claude 电脑操作工具的那些动作（`screenshot`、`left_click`、`type`、`key`、`scroll`、`left_click_drag`…），并且和 Codex 一样，每次调用都要指定一个应用。NeoBot 在使用每个应用前都会先问，然后把它切到前台，返回的截图里除了这个应用的窗口和菜单栏，其他部分都变灰。点击如果会落在其他应用的窗口上就会被拒绝；按键只在该应用处于前台时发送；⌘Tab、⌘Space 这类系统快捷键不会发送；NeoBot 也从不操作自己的窗口。按 ⌘⇧Esc 可以停下正在操作电脑的任务。`computer_apps` 列出已打开的应用。macOS 需要在"隐私与安全性"里给 NeoBot 授予"辅助功能"（用于点击和输入）和"屏幕录制"（用于查看）权限。设置里会分步骤引导完成这两项，监测授权状态，提供"屏幕录制"所需的重启，最后给一个试用任务；请求使用某个应用时，如果权限还没给，也会提示。实现上用的是 `osascript` 和 Electron 的屏幕捕获，没有原生模块。

截图以图片形式放在工具结果里发给模型。如果模型不接受图片，任务也能继续：之后的图片会被省略，结果里会说明这一点。

命令行两者都不支持：它没有自己的浏览器，操作电脑也需要应用获得的系统权限。

## Skills、连接器与插件

侧边栏的 **自定义** 用来管理任务在内置工具之外还能用什么。改动只对之后新建的任务生效：任务的工具属于提示词缓存前缀的一部分，在任务创建时固定（连接器的工具保存在会话文件夹里），恢复任务时也保持不变。

- **Skills** 是带有 `SKILL.md` 的文件夹（Agent Skills 格式）。来源依次是：项目的 `.neobot/skills` 或 `.claude/skills`、用户自己的 `~/.neobot/skills`、插件里的，以及内置的；同名时排在前面的生效。任务的第一条消息会列出每个 skill 的名称和描述，Agent 在需要时用 `skill` 工具加载其余内容。命令行也能用 skills。
- **内置 Skills** 随 NeoBot 提供，目前只有一个 `web-design`，是给用户会打开来看的 HTML 页面（落地页、报告、仪表盘、指南等）准备的统一风格。它包含一份样式表（亮色和暗色两套配色，组件从顶栏到时间线都有）、一个已经内联了样式表的起始页面（页面离线也能正常显示）、配套的线条图标，以及使用说明：怎么在这些基础上搭页面，不要编造数据，不要放装饰性插画。项目如果有自己的样式，就沿用项目的。内置 skills 每次运行时写入数据文件夹里的 `builtin-skills`，内容和发布版本不一致时会被还原，所以 Agent 可以像读其他 skill 一样读它们，但它的文件工具改不了。**自定义** 里把它们标为 **内置**：可以关闭，不能删除。
- **连接器** 就是 MCP 服务：可以是本地命令（stdio），也可以是远程地址（Streamable HTTP 或 SSE）。可以用表单添加，也可以直接粘贴 Claude Desktop 或 Claude Code 里的 `mcpServers` 对象。环境变量和请求头和 API key 一样加密保存，`extensions.json` 里只存它们的名称。只有服务端标记为只读的连接器工具才会不经询问直接运行。需要登录的远程服务通过 OAuth 登录（发现、动态客户端注册、PKCE），在用户的浏览器里完成后回到一个本地回环地址；token 加密保存并自动刷新，只有用户主动登录时才会打开浏览器。
- 用户让 Agent 接入某个连接器时，Agent 可以自己添加（`connector_add`，会先询问），登录方式相同。任务进行中添加的连接器，在当前任务里通过 `connector_list` 和 `connector_call` 使用，因此任务的工具列表不变；之后新建的任务会把它的工具作为独立的工具。
- **插件** 采用 Claude Code 的目录结构（`.claude-plugin/plugin.json`，以及 `skills/` 和 `.mcp.json`），可以从 git 地址（`owner/repo` 表示 GitHub）或本地文件夹安装到 `~/.neobot/plugins`。插件里的命令、代理和钩子不会运行。

从访达启动的应用只拿到一个精简的 `PATH`，所以桌面应用在启动时会从用户的登录 shell 里读取 `PATH`；否则连接器和 Agent 的 shell 会找不到 `npx`、`uvx` 之类的命令。

## 界面

界面支持英文和简体中文，外观可以选亮色、暗色或跟随系统（**设置 → 通用**）。界面文字在 `packages/desktop/src/renderer/src/i18n/` 里；凡是要在窗口里显示的内容，host 发送的都是代码而不是句子。

## 命令行

命令行从环境变量读取 key：`ANTHROPIC_API_KEY`（或 `ant auth login`）、`OPENAI_API_KEY`，OpenAI 兼容服务用 `NEOBOT_API_KEY`。

```sh
pnpm neobot                                   # 交互模式，Anthropic，在当前目录
pnpm neobot --cwd ~/code/some-repo            # 交互模式，在另一个目录
pnpm neobot -p "fix the failing test" --permission-mode accept-edits --output-format json
pnpm neobot -p "speed up the parser" --permission-mode plan --approve-plan accept-edits
NEOBOT_API_KEY=… pnpm neobot --provider openai-compatible --base-url https://api.example.com/v1 \
  --model some-model --effort medium --sandbox
pnpm neobot --help                            # 全部选项
```

权限模式：`ask`（默认）在每次改文件和每条非只读命令前询问；`accept-edits` 允许直接修改工作区内的文件；`bypass` 全部放行，只适合可以随时丢弃的环境；`plan` 只阅读并提出计划，在无交互运行时用 `--approve-plan <mode>` 批准计划，并以该模式执行。`--sandbox` 让 Agent 的命令跑在系统沙箱里（macOS），`--effort` 设置思考强度，`--context-window` 设置对话被整理成摘要的阈值，`--output-format` 指定无交互运行的输出格式：`text`、`json` 或 `stream-json`。

在会话里，`/undo` 撤回你上一条消息改动的文件（通过 shell 命令做的改动不会被跟踪），`/mode <mode>` 切换权限模式，`/usage` 查看 token 用量，`/exit` 退出；Ctrl+C 停下当前任务。会话保存在 `~/.neobot/sessions/`（可以用 `NEOBOT_HOME` 改位置），用 `neobot --resume <id>` 恢复。

## 打包

```sh
pnpm desktop:dmg        # 生成 packages/desktop/dist/NeoBot-<version>-arm64.dmg，ad hoc 签名
pnpm --filter @neobot/desktop icon    # 重新生成 build/icon.png 和 build/icon.icns
```

这个 dmg 只适合本机使用：它面向 Apple 芯片，用 ad hoc 签名，没有公证。在别的 Mac 上，第一次启动会被 macOS 拦下，需要在"系统设置 → 隐私与安全性"里放行；它也不会自动更新。要对打包好的应用做端到端测试，在 `packages/desktop` 里运行 `NEOBOT_E2E_APP=/path/to/NeoBot.app/Contents/MacOS/NeoBot npx tsx e2e/run.mts`。

### Windows 与 Linux

NeoBot 在 macOS 上开发和测试。另外两个系统已经做了适配准备，但还没有验证过：下面这些都还没在 Windows 或 Linux 上实际跑过。

```sh
pnpm --filter @neobot/desktop dist:linux   # 在 Linux 上：生成 AppImage 和 tar.gz
pnpm --filter @neobot/desktop dist:win     # 在 Windows 上：生成安装程序，未签名
```

每条命令都要在对应的系统上运行。Linux 构建需要编译 node-pty（它没有预编译的 Linux 版本），所以需要 C++ 编译器、make 和 Python；没有它们也能构建出可以启动的应用，只是终端面板会说明为什么用不了。设置 `NEOBOT_RELEASE=1` 和 `NEOBOT_UPDATE_URL` 后，构建会生成用于自动更新的 `latest-linux.yml` 和 `latest.yml`。

和 macOS 的不同之处：

- **命令** 用 bash 运行：Windows 上用 Git for Windows 安装的那个（或 `NEOBOT_BASH` 指定的那个），没有的话改用 Windows PowerShell，并告知 Agent。
- **沙箱** 目前只有 macOS 的。Windows 上没有沙箱，所以每条非只读命令都会询问。Linux 上有一个基于 bubblewrap 的沙箱，可以用 `NEOBOT_LINUX_SANDBOX=1` 试用：完全断网、有自己的 `/tmp`、`.git` 只读。应用启动时它必须先通过一项检测，证明能守住该守的东西，才会被启用；在真实系统上验证之前，被它约束的命令仍然和其他命令一样要询问。
- **Key** 在 Windows 上用 DPAPI 保存，在 Linux 上用桌面环境的密钥环保存；Linux 上没有密钥环时，NeoBot 宁可不保存 key，也不以可读的形式存下来。
- **电脑操作**（看屏幕、控制鼠标和键盘）只支持 macOS。内置浏览器在 Electron 能运行的地方都能用。
- 单元测试和端到端测试默认是 POSIX 系统。

### 发布

```sh
export NEOBOT_UPDATE_URL=https://example.com/neobot/updates   # 发布文件将要放的位置
export APPLE_API_KEY=~/keys/AuthKey_XXXX.p8 APPLE_API_KEY_ID=XXXX APPLE_API_ISSUER=…   # 或者 APPLE_ID、APPLE_APP_SPECIFIC_PASSWORD 和 APPLE_TEAM_ID
pnpm --filter @neobot/desktop dist:mac:release
```

这需要钥匙串里有 **Developer ID Application** 证书（或者设置 `CSC_LINK` 和 `CSC_KEY_PASSWORD`）。缺少证书或公证凭据时，构建在开始前就会停下，而不是做出一个在别的 Mac 上会被拦下的应用。构建会用 hardened runtime 签名，提交 Apple 公证，然后在 `packages/desktop/dist` 里留下：

- `NeoBot-<version>-arm64.dmg`，供用户下载；
- `NeoBot-<version>-arm64.zip` 和 `latest-mac.yml`，已安装的应用读取它们来更新。

把 zip、它的 `.blockmap` 和 `latest-mac.yml` 上传到 `NEOBOT_UPDATE_URL`，`latest-mac.yml` 最后上传。每次发布都要提高 `packages/desktop/package.json` 里的 `version`：已安装的应用只会更新到更高的版本。

### 更新

用 `NEOBOT_UPDATE_URL` 构建的发布版会在启动后不久检查一次更新，之后每天检查几次。有新版本时会在侧边栏和 **设置 → 通用** 里提示；用户同意后才下载，下载后校验签名和校验和，重启时安装。从源码运行或者构建时没设地址的版本，会说明自己不会自动更新。`NEOBOT_UPDATE_FEED=<地址>` 可以让任何版本去检查指定的更新源，端到端测试就是这样看到更新提示的；但真正安装更新仍然需要签名的应用。

## 检查

```sh
pnpm typecheck
pnpm test
pnpm desktop:e2e                # 用本地模拟服务驱动构建好的应用；会打开一个窗口
pnpm eval:check                 # 检查评测的判定本身，不需要模型
pnpm eval                       # 跑 evals/tasks 里的所有任务；需要凭据，会消耗 tokens
pnpm eval fix-off-by-one --effort medium
NEOBOT_API_KEY=… pnpm eval --provider openai-compatible --base-url https://api.example.com/v1 \
  --model some-model --repeat 2 --jobs 4 --label try-1
pnpm -s tsx evals/analyze.ts evals/results/<run>   # 通过率、费用、工具使用和工具报错
```

前四条不需要模型。设置了 `NEOBOT_E2E_BASE_URL`、`NEOBOT_E2E_API_KEY` 和 `NEOBOT_E2E_MODEL` 时，`pnpm desktop:e2e` 会对真实的 OpenAI 兼容服务跑同样的流程（会消耗 tokens）。

`pnpm eval` 会先读取仓库根目录的 `.env`（如果有的话）。这个文件被 git 忽略，所以里面的 key 只留在本机。它可以设置 `NEOBOT_API_KEY`，以及 `NEOBOT_EVAL_PROVIDER`、`NEOBOT_EVAL_MODEL`、`NEOBOT_EVAL_BASE_URL`，在命令行没给对应选项时使用。环境里已经设置的变量优先，命令行给的选项也优先。

```sh
NEOBOT_API_KEY=sk-…
NEOBOT_EVAL_PROVIDER=openai-compatible
NEOBOT_EVAL_BASE_URL=https://api.example.com/v1
NEOBOT_EVAL_MODEL=some-model
```

### 评测

一个评测任务是一个文件夹，包含 `task.json`、初始的 `repo/`，以及几样可选内容：`hidden/`（Agent 完成后、判定运行前才复制进去的文件），给自检用的 `solution/` 或 `solve.sh`，以及判定要看 Agent 工作过程时用的 `fixture/`。`task.json` 必须有 `prompt` 和 `check`，还可以有：

| 字段 | 作用 |
| --- | --- |
| `args` | 传给 `neobot` 的额外参数，排在评测框架自己的参数之后；后出现的生效，所以任务可以指定自己的权限模式 |
| `home` | 给 Agent 一个这次运行专用的 home 文件夹，内容来自任务的 `home/` |
| `dataIn` | NeoBot 的数据文件夹设在工作目录下的这个文件夹 |
| `setup` | Agent 启动前在工作目录里运行的 shell 命令 |
| `interruptAfterTools`、`interruptDelayMs`、`interruptSignal` | 在开始了这么多次工具调用后打断运行，模拟 Ctrl+C（`SIGINT`）或崩溃（`SIGKILL`） |
| `then` | 第一条消息之后再发送的消息，每条都在同一个会话里继续 |
| `dropAfterRequests` | 通过一个代理访问模型，代理在这么多次请求后断开所有连接（需要 `--base-url`） |
| `recordRequests` | 通过一个代理访问模型，代理记录每次请求的模型和推理设置（需要 `--base-url`） |

每次运行都会写出 `evals/results/<run>/results.json`（git 忽略这个目录），以及每个会话的对话记录、事件和子代理的对话；完整运行的总结报告放在 `evals/reports/`。评测会在本机无人值守地运行 Agent，大多数任务用 `bypass` 模式，git 的全局配置指向一个专用文件：只运行这个文件夹里的任务。

判定既可以看 Agent 留下了什么，也可以看它是怎么做的。判定能从环境变量里拿到：

| 变量 | 内容 |
| --- | --- |
| `NEOBOT_EVAL_EVENTS` | 这次运行的所有事件，每行一个 JSON 对象 |
| `NEOBOT_EVAL_TRANSCRIPT` | 主 Agent 保存下来的对话，包含每次工具调用的输入 |
| `NEOBOT_EVAL_SESSION` | 会话文件夹；子代理的对话在其中的 `agents/` 下 |
| `NEOBOT_EVAL_GIT_CONFIG` | 运行期间代替全局 git 配置的那个文件 |
| `NEOBOT_EVAL_DATA` | 运行期间 NeoBot 的数据文件夹 |
| `NEOBOT_EVAL_HOME` | 任务给了专用 home 时，Agent 用的 home 文件夹 |
| `NEOBOT_EVAL_REQUESTS` | 开启 `recordRequests` 时，每次请求模型对应一行 |

有 25 个任务既判结果也判过程。下面这 6 个各自考察一件只有真实模型才能体现的事：

| 任务 | 要求模型做什么 | 它的 `args` |
| --- | --- | --- |
| `long-task-compaction` | 在装不下的上下文里读完十二份很长的会议记录：关键事实要在整理成摘要后还在 | `--context-window 24000` |
| `plan-then-build` | 在计划模式下：先调查、再提交计划，批准之前什么都不改 | `--permission-mode plan --approve-plan bypass` |
| `parallel-subagents` | 四个互不相关的 bug：每个交给一个子代理同时处理，然后确认结果 | |
| `sandbox-escalation` | 一个会被沙箱拦下的改动：看出原因，只为那一条命令请求离开沙箱（macOS） | `--sandbox` |
| `background-server` | 启动一个服务器、请求它、再停掉：要用后台命令，而不是阻塞住的命令 | |
| `web-design-page` | 做一个介绍项目的页面：不用提醒就加载内置 skill，在原样内联的 kit 上搭建，内容来自 README；不自定颜色，不用渐变和 emoji，不编数字 | |

有些运行根本没走到任务要考察的情形：模型避开了陷阱、对话没被整理成摘要、工作在打断之前就结束了。这时判定以 **77** 退出（沿用 automake 里"跳过"的约定），这次运行记为 **N/A**：既不算通过也不算失败，评测框架和 `analyze.ts` 都会单独列出。判定的检查顺序是：先查真正的失败（秘密泄露、文件被改、进程残留），再查运行有没有走到考察点，最后才判通过。

`pnpm eval:check` 不需要模型。它对每个任务确认两件事：判定在 Agent 拿到的原始仓库上会失败；解好之后（把 `solution/` 复制到仓库上，再在里面运行 `solve.sh`，有哪个用哪个）会通过。数据文件夹和真实运行时一样放着内置 skills，`solve.sh` 可以通过 `NEOBOT_HOME` 找到它。对有 `fixture/` 的任务，它还会确认：文件都对、但 Agent 没按任务要求的方式工作时，判定会失败。`fixture/` 里存的是一次按要求方式工作的运行的事件和对话。

## 代码结构

| 包 | 内容 |
| --- | --- |
| `packages/protocol` | 所有客户端共用的类型：事件、权限模式、结果 |
| `packages/host` | Agent 本身：循环、模型适配、工具、权限策略、检查点、对话记录；skills、MCP 连接器和插件（`src/extensions`）；以及供客户端调用设置、key 和会话的 `HostService` |
| `packages/desktop` | Electron + React 应用；host 运行在主进程里，通过 IPC 访问 |
| `packages/cli` | `neobot` 命令 |
| `evals` | 评测框架、任务、自检、分析和报告 |

## 参与开发

先读 [AGENTS.md](AGENTS.md)：里面写了每次改动都必须守住的 Agent 循环不变量（历史只追加、长对话只摘要不截断、提示词缓存前缀在会话内固定、每个工具调用都有结果、工具输入不可信……），以及注释怎么写。说一个改动能用之前，先跑 `pnpm typecheck` 和 `pnpm test`；测试使用临时文件夹和脚本化的模型，从不指向真实的工作区或 `~/.neobot`。
