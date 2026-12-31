# Threads

A thread is where you ask an agent to investigate a project,
explain code, plan a change, or carry out work with you. The agent can stream
its reply, inspect files, use tools, and ask for approval before making
changes or running commands.

Each thread remembers its own agent and model choice. This lets you use
a local model for one project, an OpenAI-compatible service for another, and
an external agent such as Claude Code or GitHub Copilot in a third without
changing the other threads.

Settings > Thread also has global defaults for the model, effort, and
permission level of side threads, project threads, and task and other threads. They
apply when that kind of thread has no explicit choice; an explicit
thread or task choice always wins. Sub-agents have no defaults of
their own: the thread that starts them picks their agent, model and effort,
and they run at its permission level (see [Sub-agents](#sub-agents)). These are global
app preferences, not board or project settings. Each role picks an agent and
model with the same pickers as the thread footer; the effort and permission
pickers follow that agent, showing its own levels and modes from the catalog
AI Leash caches (no session is started), and AI Leash's own three
permission levels for a native agent.
"<Agent>'s default" (the empty value, named after the default agent) leaves the agent, model, effort and mode
to whichever agent answers; a configured model, effort or mode only
applies to its own agent. Permission defaults to Ask first. A side thread with its own
default agent no longer inherits its main thread's agent.

What these settings come to for a thread is worked out in one place
(`crates/core/src/thread/selection.rs`), for its turns as for its message box:
what's picked for it, then the defaults of its kind, then the model last used on
that agent, then the first one the agent lists. The first message saves the
agent, model, effort and mode it went with, so changing a default later doesn't
move a thread that's under way. A permission level nobody picked isn't saved: it
keeps following Settings.

## Start a thread

Open a project and type a request in the thread view. Press **Send** or use
the keyboard shortcut shown by the input: **Enter** sends and
**Shift+Enter** inserts a new line. If you would rather write multi-line
messages, turn on **Compose mode** in Settings > Thread; then
**Enter** inserts a new line and **Ctrl+Enter** sends. The thread is saved with the
project and can be reopened from the project history; see
[thread history](./thread-history.md).

**What you haven't sent** stays in its message box, with its attachments, when
you go to another thread, reload the window or quit. Each thread has its own, and
so does the next new thread of each project. Pick another project on the
new-thread screen and what you wrote goes along, unless something is waiting
there already.

The host keeps these drafts (`drafts.save` and the topic `draft`,
`crates/core/src/drafts.rs`), so every client shows the same one. Typing never
waits for it: the window shows its own copy at once and saves it when you pause
for 300 ms (`packages/core/src/host/drafts.ts`, `data/drafts.ts`). A copy in
`localStorage` has what couldn't be saved yet, which goes out the next time. Of
two written in two places, the later one stays. A draft goes when its thread is
deleted or its project removed. The next new thread's also keeps the [new
worktree](./ui-shell.md#worktree-and-branch) it is to have (`newWorktree`),
which stays with that project.

### The new-thread screen

A new thread (one with no message sent yet) opens as a centred landing
column. Its heading reads **New thread in** followed by the project name,
which is a dropdown: it lists **No project** first, then your recent
projects (with their paths) and **Add project…**. Choosing another project starts the new thread there
instead, so the worktree and branch bar under the message box switches to
that project's checkout. **No project** starts a thread that belongs to no
project, in your home folder, with no worktree and branch bar (see [Threads
without a project](./ui-shell.md#threads-without-a-project)). **Add project…** opens the folder picker and starts
the thread in the folder you add.

**First run.** The setup (`OnboardingDialog`) opens once, at launch, until
`onboardingDone` is set, whatever is installed, so a provider can be added
even when an agent CLI is already found. A fresh install has only the
[built-in agents](#built-in-agents), Claude Code and GitHub Copilot, which run
as soon as their CLI and Node.js are installed. The setup can't be dismissed,
and a stepper above its content shows three steps, with Back / Next buttons:

1. **Agents** — explains that AI Leash drives the agent CLIs you already have
   through their ACP mode (so they keep their own login and settings), and
   shows the Settings → Agents page in two columns — what to add on the left
   (an add form replaces it), what is already added on the right, where each
   built-in agent that can't run says what to install. `agents.find_programs`
   looks on `PATH` for the other agent CLIs AI Leash has presets for
   (Antigravity's `agy`), and asks Ollama's default address
   (`localhost:11434`) whether it answers. Each one found is listed under
   **Found on this computer** with an **Add** button: a CLI saves the matching
   ACP preset (`acp-preset-antigravity`, `agy acp`), a running Ollama a
   "Local Ollama" provider at that address (shown as added when an enabled
   Ollama provider already points there). A row of **Add ACP agent**, **Add Ollama** and **Add OpenAI**
   buttons adds a custom ACP command or a provider (Add Ollama opens with "Local Ollama" and `localhost:11434` filled in; the same row ends
   Settings → Agents, where detected CLIs already added are left out). Next is
   disabled until an agent or provider is enabled, and while an add form
   holds unsaved input.
2. **Thread** — the per-thread settings in two columns: the default agent
   and the default model, effort and permission for each kind of thread (from
   Settings → Agents) on the left, and compose mode, message box height, collapse the agent's steps and
   new-thread hints on the right.
3. **Welcome** — four things worth knowing: mixing agents on one project, a
   board that agents can run, bringing any thread into the conversation, and
   memory, skills and Actions that belong to the project; then a line saying
   AI Leash is open source, has no telemetry and can run on local models.
   **Get started** sets `onboardingDone` and opens a new thread with **No
   project** picked. The setup is the same size on every step.

Which of the two opens is decided once per launch (`lib/firstRun.ts`), so
adding the first agent doesn't swap one for the other. It first waits for a
fresh check of the built-in agents (`agents.check_installed`: what's on
`PATH`, and `node --version`), so the wrong one never flashes. It starts no
agent.

A **Default agent** setting tops the Thread step and the defaults under the
agent list in Settings → Agents: a
thread with nothing configured starts on it, on that agent's own
default model. It is stored with the agents (`agents.set_default`);
until one is chosen, or if it is turned off or deleted, it is the first
enabled ACP agent, else the first enabled agent. Thread types set to
"<Agent>'s default" follow it, so their effort and mode pickers show that
agent's own levels and modes; when another agent becomes the default, the backend
clears those types' saved model, effort and mode. Each thread type can also pick just an agent, via its "<Agent>'s default"
entry above that agent's models (ACP, Ollama or OpenAI-compatible alike), so
the effort and permission pickers follow it without choosing a model.
While Rust is still discovering an added ACP agent's models (it runs from the
home directory when no project is open yet), the thread-type rows show
"Loading models…" and the welcome dialog's Next stays disabled.
Every model picker (the composer's, Settings → Agents' thread types, a task's)
is one popover (`ModelPickerPopover`) that works like the Ctrl+K palette:
Astryx's `CommandPaletteList`/`CommandPaletteItem` rows driven by the same
`useCombobox`, so focus stays in the search box at the top. Below it, two
columns are always both shown: providers on the left (each with its model
count), models on the right; a footer lists the keys. Up/Down move through
the models, Enter picks, Escape closes; Left/Right (with an empty search)
or Tab/Shift+Tab move between providers, wrapping. It opens on the picked
model's provider with that model highlighted; hovering a provider (after
a 150 ms pause, so a pointer crossing rows on its way to the models doesn't
flip through them) or clicking it browses it, and a click on a model picks
it. With a search, the right column is every
match grouped by provider (a provider whose name matches keeps all its
models), the left lists the providers with matches and follows the
highlighted one, and Tab jumps between groups. Where a "use what's set
elsewhere" choice exists (a task's **Settings default**, a thread type's
**Default agent**) it's the first provider row, with no models: the right
column says what it resolves to, and Enter or a click picks it.
Any model picker's tooltip reads "Provider > Model".

Settings → Agents owns these defaults, below its agent list (Settings → Thread
no longer has them). The agent new threads start on carries a **Default** Token
left of its on/off switch, and every other enabled agent has a **Make default**
button there, which sets the same Default agent (and clears the following
thread types' model, effort and mode, as the selector does). Settings search
finds "Default agent" and "Default model per thread type" in Agents, and the
new-thread hints about per-thread-type agents and permissions open Agents.

While no agent can run the new-thread screen shows the setup card
instead of a hint. In Settings → Agents the card of detected CLIs (those not
yet added) sits at the top of the **Add ACP agent** form rather than the main
list; adding one from there closes the form.

**Hints.** Each time the screen opens it shows one random calm hint under
the heading, most with a link. Most important first, with where the link goes:

1. A different agent per thread, and sub-agents on another one (Settings →
   Agents).
2. The project's [board](./project-board.md) (opens it). Not offered without a
   project.
3. [Mentioning a thread](#mention-a-thread) (puts `@thread:` in the message
   box, which lists the project's threads). Not offered when there are none.
4. [Mockups](#html-previews) that run in the thread (starts a request for two).
5. [Actions](./actions.md) (asks the agent to find some worth adding).
6. [Reviewing](#send-a-code-review) by commenting on lines (no link: the Diff
   tab takes no comments until the thread's first message).
7. [Side threads](#side-threads) (their agent, in Settings → Agents).
8. Limits and spend (Settings → Usage).
9. `/compact` summaries (no link).
10. Permission levels per thread type (Settings → Agents).
11. Collapsing the agent's steps (Settings → Threads).
12. `/`, `@` and `:` in the message box (no link).

Earlier hints show more often: of n hints offered, the first weighs n, the
next n − 1, down to 1 for the last (`pickHint` in `lib/newThreadHints.ts`).
With all 12, that's about 15% for the first and 1% for the last. A link that
puts text in the message box adds it after anything you've typed, with the
caret at the end. One to a setting opens its panel scrolled to it (Settings
search results do the same). A plain open of Settings (nav panel button,
shortcut) always starts on Agents. **Settings → Threads → New thread → Show
hints** (`showNewThreadHints`, default on) turns them off globally.

Under the message box and the worktree/branch bar, **The agent starts with**
lists, as tokens, what AI Leash will fold into the agent's instructions for
the checkout you picked: the global and project `AGENTS.md` files, global and
project memory, the number of skills and the number of Actions (see
[context and memory](./context-and-memory.md) and
[actions](./actions.md)). The row is hidden when there is nothing to list.
`AGENTS.md` files in subfolders aren't listed, because they are only added
once the agent works in that folder.

The row lists only what the selected agent actually gets. The native
agent gets all of the above. An external agent (ACP) gets only the Actions
and skills lists from AI Leash, so only those are shown, with an info icon
explaining that the agent reads its own instruction files and reads AI Leash
memory only when it asks for it.

The text in the new-thread message box is remembered while you switch
threads or projects, and across app restarts, until you send it or clear it.
Once you send the first message, the screen turns into the normal
thread view with the message box at the bottom, keeping what you had
chosen. The transcript scrolls under the message box and the worktree/branch
bar. Below the message box, messages fade away going down, to the page
colour at the bottom of the window; the worktree and branch buttons have a
frosted backdrop of their own so their names stay readable over it.

The agent's response appears as it is produced. While it works, the panel can
show:

- **Thinking**, when the selected model or agent provides a reasoning stream.
- **Tool activity**, such as reading a file, searching the project, editing a
  file, or running a command.
- **The answer**, rendered with Markdown formatting, including code blocks,
  lists, tables, links, and headings. A single line break in the text is
  shown as a line break.

Each code block has a header showing its language and a copy button, above
the syntax-highlighted code. Replies are spaced so their structure reads:
headings are bright, step down in size by level and have room above them;
paragraphs, lists, quotes and code blocks have a gap between them; and list
items sit a little apart. Code blocks, tool calls, the file editor and the
terminal all use the same code colours, from the app's theme. Blocks
in a shell language (such as `bash` or `sh`) also have an **Open in a new
terminal** button, which opens a terminal tab with the command typed at the
prompt but not run, so you can review or edit it first.

Thinking and tool activity are compact rows, so the thread stays
readable. Each row shows a status icon (a spinner while it runs, a check when
done, a red mark when it failed), the tool's name and what it acted on — a
file path, a command, a search. Every row, and the **Worked for** row, spans
the transcript's width, so its hover highlight and its opened detail are the
same width all the way down. Click a row to open its detail: the thought
itself, or a tool's input and output. A failed tool call keeps its output
(titled **Error**) available for inspection. While the agent uses a [Browser
tab](./browser.md), its browser calls have a globe that shows
[it](./browser.md#watch-it-and-take-over); one that has to wait because you
took the page over says **Waiting for you to hand back**.

Three or more consecutive thinking and tool steps form a group, shown as its
latest step with a muted **Show N more** under it (one or two steps in a row
just show as their rows); click it to list the earlier steps above (the
button becomes **Show less**). A group stays collapsed while it grows, so
the newest step is always the one on show. Sub-agent steps and messages to
other threads are never part of a group or a **Worked for** fold. What the
agent sends elsewhere shows as lines on the left, in its turn, built like
the incoming lines (see below) and opening into a bubble: **Message to**
and the thread it went to, named like an incoming sender (its title, or **Project thread**) and linking to it, for a `send_message`
(tagged **Not sent** if it failed), and one **Sub-agent started · *job*** line per sub-agent a
`spawn_sub_agent` call started, the job linking to the sub-agent's
transcript tab (**Sub-agent not started** if the call failed), opening to
the job it was given; how it went is its result's line. A
`message_sub_agent` continuing one is a **Messaged sub-agent *job*** line,
the job linking to its transcript tab, opening to the message (tagged
**Not sent** if it failed); its new result is a line of its own later. Each splits the
steps around it into separate groups while the turn runs; once it's over,
they come after the turn's **Worked for** row instead (see below). Only the
tools themselves count: a shell command or search that merely mentions
`send_message`, `spawn_sub_agent` or `message_sub_agent` is an ordinary step.

A sub-agent's result, when it comes back, is a block of its own rather than
a tool row: an incoming line on the right (see below), **Sub-agent finished
· *job*** (or **Sub-agent errored · *job*** if it failed), where the job
is a link that opens the sub-agent's transcript in a tab. Open the line to
read the result. It is never inside a group or a **Worked for** row.

Once a reply is complete, everything the agent did before its closing
message — thinking, tool calls and any text in between — folds into a single
**Worked for** row showing how long the turn took and what it did ("1
thought · 4 tools used · 2 messages"; only the counts that aren't zero;
sub-agents it started and messages it sent are lines of their own, never in
the fold), so only your message and the agent's final
summary stay on show. Click the row to see every step, grouped as it was
while the agent worked, indented a little from the turn's edge (about half
the **Worked for** label's indent) so they read as nested.
A sub-agent's start and a message the agent sends don't split the fold:
they're lifted out of it and listed right after the **Worked for** row,
before the reply, in the order they happened.
A finished turn with no closing reply folds whole into its **Worked for**
row, with only the sub-agents it started and messages it sent listed after
it: a turn you stopped, one that ended on a refused or failed tool call,
or one that ends on a sub-agent's start or a message (a task thread
reporting back with no closing text). The row shows
the turn's own time when it is known (a turn finished live, or one saved
with its time) and its figures (see [Usage reporting](#usage-reporting)).
A background result (a sub-agent's result, or a background terminal's exit)
does end the fold, like a message does, since it starts the turn that
reacts to it: the reply before it keeps its own footer and **Worked for**
time, and its line sits on the right, outside any fold, like an incoming
message (**Sub-agent finished**, or **Terminal finished**, **failed** or
**stopped** with the command's title; open it for the status and the last
of the output). The steps before it fold into their own **Worked** row (**Earlier steps** while the turn
runs; without a time if no reply came before the result), the result sits after it, and the
steps after it fold into the next one. For example, a finished turn
`[you, thought, read, spawn, grep, result, edit, reply]` shows as *you ·
Worked (1 thought · 2 tools used) · Sub-agent started · Sub-agent finished
· Worked for … (1 tool used) · reply*.

While the agent is still working you see what it's up to rather than
everything it has done: every tool call running right now (between steps, the
one that just finished; or "Thinking…"), and under them its latest message,
right above **Working for**. The message stays put there while the steps above
it come and go. What came before sits above them in one **Earlier steps** row
("4 tools used · 2 messages", with a history icon rather than a finished
tool's tick); click it for all of it. While it's open, the
latest message sits in its place between the tool calls instead of under
them; fold the row and it's back at the end. When a new message
starts, the one before joins that row, and when the turn ends the row becomes
**Worked for**, still open if you opened it. If the agent compacts partway
through a turn, the steps on each side get a row of their own, but only its
latest message shows. Sub-agents it started and
messages it sent stay on show here too. To keep every step on show instead,
turn off **Collapse the agent's steps** in Settings > Thread.

Your messages are bubbles on the right; the agent's replies have no avatar
and use the transcript's full width. Everything in an agent's turn shares one
left edge: its tool rows, the **Worked for** row, the reply text and the
time/copy line all start where the reply's text starts. The
transcript is a centred column (it uses the whole width in a narrow panel).
**Settings > Thread > Max transcript width** is a segmented switcher: SM
(800 px), MD (912 px, the default), LG (1024 px), XL (1280 px), or Full (no
maximum); the message box and a Markdown file's
[Preview](./editor.md#preview-markdown) follow the same setting, and compact
threads always fill their panel. A saved width from before SM and MD existed ("Default",
800 px) becomes MD. A new thread keeps its 720 px landing width at SM and MD.
Every message has a timestamp and a copy button, lined up with the
message's text: under an agent reply they start where the reply's text
starts, under your bubble they end where its text ends. The final assistant message
also shows how long the agent spent working once the reply is complete, when
there is no **Worked for** row above it already showing that. Before that
time it shows what the turn added up to, when the agent reported it: what
it cost, how many permission requests were refused, how often the context
was compacted (see [Usage reporting](#usage-reporting)). The line's
items are joined by dots, *10:42 · $0.42 · 1 permission denial · Worked
for 2m 10s · copy*, and the copy
(and retry) buttons are small, sized to the line's text. While the agent
works, the end of its reply shows a spinner with **Working for** and the
elapsed time (**Waiting** until it produces anything). The timing stays
accurate if you switch to another thread while the agent works.
So does the reply: a thread you open mid-reply shows the reply as far
as it has got (the saved transcript includes text the throttled database
write hasn't stored yet), and when the turn ends it re-reads the saved
transcript once, to fill in anything that streamed while it was opening.

Whatever comes into a thread from elsewhere sits on the right, with your own
messages, since it's input to this thread's agent as well: messages from
other threads (a task thread's message to the project thread or the other way
round, or a message from a thread in another project, see [Messaging between
threads](./project-board.md#messaging-between-threads)), notes another thread left, and sub-agents' results. Each is one line
with no card or background, and none of its text shows until you open it:
its icon in the muted text colour (an inbox, or a bot for a sub-agent),
the same size as a tool row's status icon and in the same column, so on the
left these lines line up with the tool rows around them. It turns into a
white open/close chevron while you hover the line,
then **Message from** (or **Note from**, for context the agent reads
on its next turn without one being started) and the sender, its title
or **Project thread**, followed by the sender's project (***title* ·
*project***) when it isn't this thread's. The sender is a link in the same muted
colour as the rest of the line, brightening when you hover it, with no
arrow. Clicking it opens that thread;
clicking anywhere else on the line opens the message
under it in a bubble like your own messages, and clicking again closes
it. Whether you left one open is remembered for the rest of the session.
Each of these lines, incoming or outgoing, takes at most 60% of the
transcript's width (the bubble it opens doesn't); as the line runs out of
room, the sender's name truncates with an ellipsis, and the link's tooltip
has the full name.
An older project thread's notes that you started, took over or handed back
a task it followed (from before messaging replaced following) still show
as a single small line on the right, capped at the same 60%: **You
started Task 85 · *title***, **You took over …** or **You handed back …**,
with the task linking to its thread and the text the agent got in the
tooltip.
A compaction, whether the built-in `/compact` or an external agent's own
(its `/compact`, or one it ran by itself when the context filled up), is a
**Context compacted** divider across the transcript: the text centred
between two lines (Astryx's `ThreadSystemMessage` `divider` variant). When
the agent says what it kept, **Show** opens that summary under the divider.
A compaction in the middle of a turn stays on show: the turn's work folds
on either side of it. A failed compaction stays a Status row. An empty thread (for example after
`/clear`) says so; while a saved thread loads, the transcript shows
placeholder rows in the shape of messages at the bottom, where the latest
messages will appear, and if it can't be read, it says
what failed and offers **Try again** (nothing is deleted).

A thread opens at its latest message, whether you open it, switch
back to it or its saved history finishes loading, and stays there as long
content such as code blocks finishes rendering. The transcript follows new
output while you are at the bottom, and keeps its last line above the
message box when the box grows (a longer draft, a drawer or banner
appearing): the room it leaves for the box is bottom padding, and
`useStickToEnd` watches the transcript's border box so that growing counts
too. The main thread and a side thread each keep their own measure of their
box's height. Scroll up to
read earlier messages and it stops following; a round scroll-to-bottom
button with a down arrow appears just above the message box to jump back
down. While there is more transcript scrolled away above, its top edge fades
out under the tab strip.

The whole transcript is loaded and scrollable, however long: the scrollbar
spans all of it, and you can scroll or drag straight to its first message.
Only the rows (a message, or one agent turn) on screen and a few either
side are rendered; the rest are blank space of their height. So a thread of
thousands of messages opens and scrolls like a short one. A row not seen
yet takes an estimated height from its text until it's first shown and
measured. When rows above what you're reading change height that way, the
view moves with them, so what you're reading stays put. Each thread's
measured heights are remembered (for the 50 most recently opened), so
reopening one lays it out at its real size from the first frame.
(`useVirtualRows` in `packages/ui/src/thread/`, over
`@tanstack/virtual-core`, driving the rows of `ThreadTranscript.tsx` between
two spacers so the list's own gap still spaces them; following the end
stays `useStickToEnd`'s.)

### Links to files

A link in rendered Markdown (a thread reply, a task's description, a Markdown
file's Preview) that points at a local file opens that file in the app
instead of the browser:

- **Which links**: relative paths (`docs/a.md`, `./a.md`, `../a.md`),
  absolute paths and `file://` URLs. `http(s)://`, `mailto:`, any other
  scheme and a bare `#anchor` open as before (web links in the system
  browser).
- **Resolved against** the thread's checkout (the task's worktree in a task
  thread, the project root otherwise); in a Markdown file's Preview, against
  that file's own folder.
- **Where they open**: a file opens in the side panel like a click in the
  file tree (code and text in the editor, Markdown in Preview, images and
  PDFs in their viewers); an `.html`/`.htm` file opens in a [browser
  tab](./browser.md#html-files), the same one a tool call's **Preview** button
  opens, or in the editor if you've set HTML files to open as source. A
  `#L12` or `#L12-L20` anchor opens the file at those lines in Source; any
  other anchor is ignored.
- **Outside the checkout**: a path outside it isn't read into the app. A
  toast names the file and says it will open in another app, with
  **Cancel** and **Open**; it stays until you pick, and **Open** hands the
  file to the OS's default app (`open_path_externally`, an existing
  absolute path only).
- **What isn't opened**: a file that can't be read (missing, a folder)
  shows a quiet toast instead of falling back to the browser. A file that isn't text
  opens to the editor's usual "Binary file" note, and a missing HTML file to
  the browser tab's "Couldn't open this file" message.

The routing is one function, `routeLink` in `packages/core/src/workspace/fileLinks.ts`
(external, file, preview or outside), called by `MarkdownLinkProvider`
(`features/links/`, at the app root) as the `UiHost`'s `openLink`
(`@ai-leash/ui/host`); a
Markdown file's Preview sets the base folder with `LinkBaseContext`
(`packages/ui/src/primitives/markdownContexts.ts`). `Markdown` keeps `file://` URLs, which
react-markdown's default URL filter would blank.

## Choose who answers

The picker in the thread bar combines all available ways to answer the
thread:

- **Ollama models** available from your configured Ollama server.
- **Saved OpenAI-compatible providers**, such as OpenAI, OpenRouter, or a
  self-hosted service.
- **External ACP agents**, including Claude Code and GitHub Copilot when they
  are configured.

Open the picker, search if needed, and select an option. Options are grouped
under a heading for each source: every Ollama connection, every saved
OpenAI-compatible provider, and every ACP agent (for example, "GitHub
Copilot" followed by that agent's models). The current choice is marked with
a check. The selection applies
to the current thread and is used for its next message. It does not
change threads that already have their own selection. A new
thread starts with the current default, then keeps its own choice after
you use it. Each Ollama connection and OpenAI-compatible provider remembers
the model last used on it, so a new thread on it starts with that model.
Sub-agents run on the agent of the thread that starts them (a
native agent's thread: that provider and model), on that
agent's default model and effort unless the call picks others.

The picker also shows an ACP agent's model choices when that agent advertises
them. If an agent has not advertised model choices, it still appears as an
agent option and uses its own default model. AI Leash remembers the last
model list each agent reported and refreshes it in the background, so the
list is available as soon as you open a thread, and one agent failing
to respond does not empty its list.

What each agent offers (its models, efforts and modes, and why it can't be used,
when it can't) is the topic `agents`, which every client follows
(`crates/core/src/backend/offers.rs`; `useAgents` in the window). While a picker
can show models, the window asks for them again once a minute
(`agents.refresh_models`), as a server doesn't say when its list changes. The
topic never has an agent's launch command, address or API key.

A new thread starts from Settings > Thread's "Task and other threads" defaults first (and
always their permission); whatever they leave unset comes from its project's
most recent thread, then the app's own defaults.

A new thread does not start the agent. Its model, effort and mode choices come
from that remembered list, and the agent is started only when you send the
first message. The agent then picks up what you chose before it answers.

What the box of one thread offers is the topic `composer`
(`crates/core/src/thread/composer.rs`; `useComposer` in the window): who answers,
the model, the efforts and modes to pick from, the permission level, the agent's
slash commands, whether it takes images, why nothing can be sent as things are, and
the queue. A new thread has one too, before it has an id. A pick is
`threads.pick`: the host saves it, and hands it to the thread's agent if that is
running. Every message hands it over again, as a thread can come back to an agent that
still runs from before. Picking another agent clears what went with the one before, and starts the
new one if somebody has the thread open.

If a thread's model is no longer offered once the model list has
loaded — for example, it was removed from Ollama or the agent stopped
listing it — the picker turns red, an error explains what happened, and
sending is blocked until you pick another model. The thread keeps the
old model selected rather than switching to another one on its own.

### Native agent providers

The native agent can use either:

- **Ollama**, connected to an Ollama server at the host configured in
  Settings. Ollama models are discovered automatically and appear in the
  picker with their context-window information when available.
- **An OpenAI-compatible API**, configured with a label, base URL, API key,
  and model ID in Settings. Because compatible services do not all provide a
  reliable model catalog, enter the model ID supplied by that service. The API
  key is stored in the system keychain (macOS Keychain, Windows Credential
  Manager, or the Secret Service on Linux) and is never shown again; leave
  the field blank when editing to keep it. If the keychain can't be used,
  Settings says so and the key is stored unencrypted in the app's settings
  file instead.

The page to add or edit an agent has a **Connection** row with a **Check** button. It asks about
what's in the form, saved or not: whether the server answers for Ollama and an OpenAI-compatible
API (the latter's API key isn't checked), and whether the program is found for an ACP agent,
without running it. What it found is gone once the form changes. A [paired
phone](./mobile.md#a-computers-own-settings) has the same check on a saved agent's page
(`agents.check`; the window's is `agents.check_setup`).

How the agents are set up is the topic `agent_settings`, and the methods
`agents.save`, `agents.delete` and `agents.import` change it
(`crates/core/src/backend/settings.rs`; `data/agentSettings.ts` in the window). Only
the app's own window has these. A launch command or an address can hold a password,
and whoever can write a launch command can run any program, so a paired phone
doesn't even hear that they exist. It gets the agents' names, their kinds, why one
can't answer and what they offer, and can check whether an agent answers or make
another one the default. An API key
goes to the backend and never comes back, not even to the window, which only knows
that there is one.

Open Settings from the gear button and select **Agents**. The built-in
agents, other external ACP agents and the model providers (Ollama,
OpenAI-compatible APIs) are listed in three groups, one row each, with the
other installed agent CLIs offered as one-click presets. Use a row's **⋯**
menu to **Edit** (for example the Ollama host or an API's base URL, key and
model) or **Delete** it (every row but a built-in agent's), and **Add ACP
agent**, **Add Ollama** or **Add OpenAI** to add one. Provider settings are used by the threads that select
that provider; the model or provider selection itself is still
thread-specific.

For Ollama and OpenAI-compatible providers, the edit form also has **Agent
and model settings**. The agent iteration limit defaults to 100 and can be
set from 1 to 10,000. It counts model response rounds per user turn, not
individual tool calls: a round may contain several calls. If the limit is
reached, **Continue** sends a new message and starts another turn with the
existing history. This setting also applies to native sub-agents; ACP agents
manage their own limits.

The optional context size controls Ollama's `num_ctx` and the context usage
indicator. Enter a token count, such as `1000000` for one million tokens;
the model and available hardware must support the requested size. For
OpenAI-compatible endpoints it only informs the indicator:
configure the actual context size on the endpoint. **Maximum output tokens**
and **Temperature** are optional; blank leaves them to the provider. They map
to Ollama's `num_predict` and `temperature` or the OpenAI-compatible
`max_tokens` and `temperature` fields. Not every model or compatible endpoint
supports these parameters. Context compaction remains manual via `/compact`.

Every provider and external agent row in **Settings > Agents** has a switch
to turn it off, a **Make default** button (or the **Default** Token) beside
it on enabled agents, and a ⋯ menu with Edit and (except on a built-in
agent) Delete. A turned-off agent stays saved, but it is hidden from the thread
bar picker, skipped by the background connection check and model discovery,
and cannot be the default for new threads (the default moves to the
next enabled agent). Turn it back on at any time. A thread that already
uses a turned-off agent keeps it selected, but sending is blocked (a notice
explains why, and a queued message stays at the head of the queue with the
reason) until you turn it back on or pick another agent from the thread bar.

### External agents

An external ACP agent is a separate agent program that manages its own model,
tools, and permissions. AI Leash presents its replies and activity in the
same thread view, so you can switch between the native agent and an external
agent without learning a different thread interface.

Two are built in (see [Built-in agents](#built-in-agents)):

- **Claude Code**, which runs your installed `claude` through AI Leash's
  own Claude adapter, built on the Claude Agent SDK and shipped inside the
  app. See [AI Leash's Claude adapter](#ai-leashs-claude-adapter).
- **GitHub Copilot**, which runs your installed `copilot` (and its sign-in)
  through AI Leash's own Copilot adapter, built on the GitHub Copilot SDK
  and shipped inside the app. See [AI Leash's Copilot
  adapter](#ai-leashs-copilot-adapter).

The corresponding command-line program must be installed and authenticated
on your computer. You can also add another ACP-compatible agent in Settings
by giving it a label and launch command. If an agent cannot be started, the
error usually means the command is misspelled, the program is not installed,
or it is not available on the desktop application's PATH.

An external agent may expose additional controls:

- **Model**: choose from the fixed model list supplied by that agent.
- **Effort**: choose a reasoning level when the agent supports
  one. Options and names come from the agent, so not every agent offers this
  picker.
- **Mode**: the agent's own permission levels. AI Leash's adapters offer
  **Ask first**, **Auto-review** and **Full access**; the community Claude
  Code adapter offers Claude Code's own (**Default**, **Accept Edits**,
  **Plan Mode**, …). When an agent offers modes, the permission picker
  shows them instead of AI Leash's own levels (see
  [Work with tools safely](#work-with-tools-safely)).

These controls are next to the main model/agent picker. Changing one affects
the current thread. If the app has to reconnect an external agent, or
starts it for a new thread's first message, it applies the thread's
selected model, effort, and mode when the agent supports them. When the agent changes its own mode, for example leaving plan
mode once you approve a plan, the picker follows it and the thread
remembers the new mode.

You can switch a thread from one external agent to another, or to the
native agent, at any time. While the new agent connects, the picker shows a
spinner and applies the model you chose once the agent is ready.

#### Switching agents mid-thread

The first message on another agent than the thread's last turn gets a
divider above it, like a compaction's: who and which model before and after,
"Claude Code · Opus → GitHub Copilot · Auto" (`thread/agent_switch.rs`, an
`agent_switch` row; `thread://{id}/agent_switch`). Changing only the model
within one agent adds none (see [Which model replied](#which-model-replied)).

The new agent gets the earlier thread:

- **The native agent** reads it like any thread's history.
- **An agent that takes our `seedHistory`** (AI Leash's Copilot and Claude
  Code adapters) gets it imported into its new session
  (`_meta["sh.pgd.ai-leash"].seedHistory` on `session/new`,
  `thread::history::seed_entries`): the user's messages, the agent's
  replies and its tool calls with each result as text, starting at the
  latest compaction's summary. Reasoning, status lines and plans aren't
  history, and old tool calls are never run again.
- **Any other agent** gets a handoff note. Before its first prompt the
  previous agent writes one (what the user wants, what was done, what's
  next) in a hidden thread of its own that resumes its own session
  (`db::create_handoff_thread`), and the note goes ahead of the user's
  message. The request isn't in the transcript and the note isn't a
  message of its own: the divider reads "Generating handoff…" meanwhile,
  then "Handoff note" with a **Show** link that opens the note under it
  (as a compaction's does its summary), or "Started without the earlier
  thread" if no note could be had, with why (the previous agent's error)
  on hover. What the hidden thread spent
  counts for the thread.

Every turn records the agent it ran on (`thread_turns`, migration 23). An
agent's saved session is resumed only when the thread's last turn ran on
that same agent: after a turn elsewhere it starts a new session (seeded or
handed off as above), since the old one doesn't have those turns. The
warning above the message box that an agent can't see the earlier history
is left for an agent that lost its own session.

#### Which model replied

Each turn also records the agent it ran on, the model and effort picked,
the concrete model that pick stands for when the agent says (an alias such
as Claude's `default`), and the model that replied (`db/thread_turns.rs`).
The model that replied comes from the agent's usage records (the main
agent's own calls), else from what the agent says answered last
(`effectiveModel` on its model option). Our adapters' records also say who
served it, the effort it ran at and whether the agent's Auto picked it:
Copilot from `assistant.usage` (`provider`, `reasoningEffort`, `isAuto`),
Claude from its `Stop` hook's effort level (after any automatic choice or
downgrade) and the API it was configured for (Anthropic, Amazon Bedrock,
Google Vertex AI, Microsoft Foundry).

Every reply that closes a turn names the model that replied, first in its
footer ("GPT-5.3-Codex · 1 premium request · Worked for 12s"). Hovering
the name shows who served it, the model and the effort it ran at, each
followed by "(auto)" when the agent chose it: "GitHub Copilot ·
GPT-5.3-Codex (auto) · Medium (auto)". A model is the
agent's choice when its Auto picked it, or when the pick was one our
adapters mark `picksModel` (Claude's Default, Copilot's Auto); an effort
is when none was picked or the pick was the agent's default. With no
provider reported the agent's name stands in ("Ollama · qwen3:8b"). The
native agent asks for its model by id and records it, with its effort, as
the reply's.

Every time an external agent connects, new session or resumed, the first
message it gets starts with a short block from AI Leash describing the thread
(for a task thread, the task and whether it has its own worktree, say) and naming the
built-in guides. Later messages on the same connection don't repeat it, and
it isn't added to the transcript. An agent that advertises ACP's
`systemPrompt` setup field gets this in its system prompt instead. See [What the agent is told about its
thread](./context-and-memory.md#what-the-agent-is-told-about-its-thread).

#### Built-in agents

Claude Code and GitHub Copilot are always listed in Settings → Agents, in
their own **Built-in agents** group, under their old preset ids
(`acp-preset-claude-code`, `acp-preset-github-copilot`; `backend/presets.rs`). They can be turned off but not deleted. Each
runs AI Leash's adapter for it (below), which ships inside the app: nothing
is downloaded from npm.

**What they need.** A built-in agent runs only when its CLI (`claude` /
`copilot`) is on `PATH` and so is a `node` the adapter supports: the
`engines.node` range in the adapter's `package.json` (`^20.19.0 ||
>=22.12.0` today), which the Rust backend reads from that file at compile
time (`backend/builtin.rs`), so the two can't drift. When something is
missing the row is greyed out, its switch is off and disabled, and its
description says what to install: the CLI, Node.js, or a newer Node.js
(with the version found). A thread already on it can't send until it's
installed, and new threads start on the next agent that can run; a
not-installed default stays the chosen default, so installing it brings it
back. What's missing is kept apart from your own on/off switch and never
saved: it's checked again at startup, whenever Settings → Agents opens and
when the background model discovery runs, so installing the missing piece
turns the agent on unless you turned it off yourself.

**The opt-out.** Editing a built-in agent shows **Use AI Leash's adapter**.
Turning it off runs the vendor's own ACP server instead: Copilot CLI's
`copilot --acp`, or the community Claude adapter
`npx -y @agentclientprotocol/claude-agent-acp@latest`. With it off the
**Launch command** field appears, holding that command, and can be edited
(e.g. `copilot --acp --model gpt-5`). An opt-out needs its CLI and the
command's own program (`npx` for the Claude one), not the adapter's Node.js
range.

**Launching.** While a built-in agent runs the adapter, its stored launch
command is `ai-leash:acp-claude` / `ai-leash:acp-copilot`: a name, not a
path (the app's resources move with every install and update), which also
keys the agent's stored sessions and model catalog. The backend turns it
into `node <adapter>` when the agent starts (`backend::builtin::agent`),
taking the adapter from, in order:

1. `$AI_LEASH_ADAPTER_DIR/acp-claude.js` / `acp-copilot.js`, when
   `AI_LEASH_ADAPTER_DIR` is set (a folder of bundles, e.g. to try release
   bundles in a debug build);
2. in a debug build, the workspace's `packages/acp-*/dist/bin.js`, which
   `tauri dev` builds before it starts (`beforeDevCommand` runs
   `pnpm build:adapters`, `tsc` on all three packages); the **adapters
   watch** Action (`tsc --watch`) keeps them fresh while you edit one;
3. otherwise the bundle in the app's resources, `adapters/acp-*.js`.

**Bundling.** `apps/desktop/scripts/bundle-adapters.mjs`
(`pnpm --filter @ai-leash/desktop bundle:adapters`) builds each adapter's
bin from its TypeScript source (the `@ai-leash/source` export condition)
into one ESM file with esbuild, targeting the lowest Node.js in its
`engines.node`, into `src-tauri/resources/adapters/` (gitignored), which
`tauri.conf.json` ships as the `adapters/` resource folder; `tauri build`
runs it first (`beforeBuildCommand`), so every bundle ships fresh adapters,
and the Arch package installs them where the deb does
(`/usr/lib/AI Leash/adapters/`). The vendors' native runtimes are left out:
`@anthropic-ai/claude-agent-sdk-<platform>` (the SDK's own Claude Code),
`@microsoft/copilot-sdk-<platform>` (the SDK's own Copilot runtime) and
`koffi` / `@koromix/koffi-*` (the FFI its in-process mode loads), since the
adapters run your installed CLIs. `koffi` becomes a stub that only throws,
with that explanation, if the Copilot SDK's in-process mode ever loads it.

**Existing setups.** At startup, once (`backend::registry::migrate`, the
`builtin-agents` marker in `backends.json`'s `appliedMigrations`), a saved
Claude Code or GitHub Copilot preset moves to the shipped adapter when it
ran the adapter from npm (`npx -y @ai-leash/acp-claude@0.1.0`,
`npx -y @ai-leash/acp-copilot@0.1.0`), or ran exactly the vendor's own ACP
server (`copilot --acp`, `claude-agent-acp@latest`) and the earlier one-time
move to the adapter (`copilot-preset-to-adapter`,
`claude-preset-to-adapter`) never ran. A preset you switched back to the
vendor's server after that move, or whose command you edited, keeps its
command as the built-in agent's opt-out; a deleted preset comes back as the
built-in agent, turned on; one you turned off stays off. Custom agents
running any of these commands are left alone. The two older markers are
replaced by the new one. Each thread's stored agent session is copied to the
new command, so it tries to resume the same session (the adapter and the
vendor's server share the vendor's session store); if that fails the thread
starts a new session the usual way.

**Publishing** the adapters to npm is optional: nothing in AI Leash depends
on it. The packages stay publish-ready for other ACP clients.

#### AI Leash's Copilot adapter

`packages/acp-copilot` (`@ai-leash/acp-copilot`, on `packages/acp-core`)
is an ACP agent for GitHub Copilot built on `@microsoft/copilot-sdk`. It
speaks v2 (and v1 to v1 clients) and is what the built-in GitHub Copilot
agent runs (see [Built-in agents](#built-in-agents) for how it ships and
launches, and how existing setups move to it).

It runs the `copilot` on your PATH (or `COPILOT_CLI_PATH`, the SDK's own
override, or `--copilot-executable=<path>`) as a child process over stdio
(`RuntimeConnection.forSpawnedStdio`), so sessions use your normal Copilot
sign-in and config; without one it stops at launch and says what to
install. When your Copilot CLI has updated itself to an SDK protocol the
adapter's SDK doesn't speak (or is older than it), starting a session
fails with "Your Copilot CLI 1.0.140 speaks protocol 5, but this version
of AI Leash supports protocol 4. Update AI Leash or your Copilot CLI."
(the CLI's version from `copilot --version`) instead of the SDK's own
message. `--copilot-executable=bundled` uses the SDK's in-process runtime
instead, which AI Leash's bundle doesn't ship.

What it sends that `copilot --acp` doesn't (all standard ACP v2 unless
noted; the full comparison is in
`docs/research/copilot-vs-claude-transcripts.md`):

- **Options before the session**: the model list (from Copilot's catalog)
  and each model's effort levels answer `session/options`. A model whose
  effort levels Copilot doesn't publish gets no effort picker until a
  session runs, rather than a guess.
- **Permission levels** as the `mode` picker: Ask first, Auto-review (a
  safety check approves what it judges low-risk and asks you about the
  rest) and Full access. Copilot's own Agent and Plan modes are a second
  option (`agent-mode`), which the thread bar doesn't show yet.
- **Questions** as form questions (`elicitation/create`), **plans** as
  `plan_update` plus an approval (a rejection sends your feedback as
  `ExitPlanModeResult.feedback`), **compaction** with the summary Copilot
  kept (`summaryContent`), **sub-agents** as
  `subagent_update`, and **notices** with Copilot's category in
  `_meta["sh.pgd.ai-leash"].infoType`. Copilot's feature-flag line,
  its "Operation cancelled by user" echo and the created-file path line
  are left out. The **to-do list** is the session database's `todos`
  table (Copilot writes it with its `sql` tool and signals each write
  with `session.todos_changed`), sent as `plan_update` items; `sql` calls
  that only touch the to-do tables are hidden.
- **Stop** ends the turn at once even with a background shell running
  (Copilot holds its own idle until the shell ends); what Copilot does
  after the abort stays out of the next turn.
- **A denied permission** ends the turn as cancelled, with the call closed
  once as rejected.
- **Usage limits** end the turn with ACP's quota-exceeded error (`-32003`)
  and `errorKind: "rate_limit"` error data, which drives the usage-limit
  banner. Both Copilot's rate limits and its quota errors (`errorType:
  "quota"`) count; the reset time is Copilot's retry-after, or for a quota
  the latest reset of the exhausted quotas (`rpc.quota.get()`), and
  otherwise left out.
- **Quota**: `quota/status_update` with a pool per quota type the
  session's `rpc.quota.get()` reports (`premium_interactions` first, as
  "Premium requests", then `thread`, `completions`, …), each with one
  `allowance` meter: used and limit in requests, the percent used, the
  reset date, and a status once it's used up (Copilot reports no warning
  level of its own, so none is sent before then). An unlimited allowance has no limit or percent
  and says "Unlimited". Read after setup, after each turn, on
  `session.quota_observation`, and from `quotaSnapshots` on an
  `assistant.usage` when the runtime sends them; `quota/status` reads the
  account afresh (`account.getQuota()`). The premium-request meter is
  marked `primary` (`packages/acp-copilot/src/quota.ts`). **Additional
  usage** (paid usage past the allowance: the snapshot's `overage`,
  `overageAllowedWithExhaustedQuota` and `overageEntitlement`, or the raw
  passthrough's `overage_count` / `overage_permitted`) is a second
  `additional_usage` meter in the pool when it's allowed or used: what was
  used past the allowance, and the budget as its limit when the account
  has one (from `overageEntitlement`, else the `cfi_overage` quota type,
  which is that budget on its own and is shown as an "Additional usage"
  pool only when no pool reports it). It is primary while used with a
  budget. A used-up allowance is `warning` while additional usage is
  allowed (`overageAllowedWithExhaustedQuota`, `overage_permitted` or
  `usageAllowedWithExhaustedQuota`), since requests go on, billed: its
  pool stays available and says "Using additional usage". It is
  `exceeded`, and its pool exhausted, only when additional usage isn't
  allowed. The additional-usage meter is `exceeded` once its own budget
  is spent.
- **Usage**: each model call's tokens, latency, time to first token and
  initiator (`assistant.usage`), with its AI credits (`copilotUsage.
  totalNanoAiu` / 10⁹) and the sub-agent that made it, go on the ledger as
  `call` records; Copilot's premium-request multiplier is kept as a detail,
  never as a cost. What a turn charged is the growth of the session's
  `rpc.usage.getMetrics()` totals (`totalPremiumRequestCost`,
  `totalNanoAiu`) over the turn, a `turn` record; the baseline is read when
  the session is attached, so a resumed session's earlier spend isn't
  counted again.
- **Images** as attachments, and the thread context and `AGENTS.md` in the
  system prompt (see [What the agent is told about its
  thread](./context-and-memory.md#what-the-agent-is-told-about-its-thread)).

- **Copilot's slash commands** as `available_commands_update` (read with
  the SDK's `rpc.commands.list`, again when Copilot reports a change). A
  prompt that is one of them (text only, `/name` first, any case, aliases
  included) runs with `rpc.commands.invoke` instead of going to the model;
  Copilot's `send()` never runs a command itself, so a typed `/name` that
  isn't offered is plain text to the model. What the command returns is
  carried out by kind: text as the reply (terminal text in a code block,
  escape sequences stripped; Markdown as it is), a prompt for the agent as
  a turn of its own (showing the short form the command gives, and
  switching to the mode it names, as `/plan` does), a finished command's
  message as the reply (or a "done" notice), a parent command's choices as
  a list of the commands to send (`/chronicle`), a model it picked through
  the model option, and the dialogs and timeline entries Copilot's
  terminal would show as a notice that says so. Not offered, because each
  takes over something AI Leash owns or runs turns the thread wouldn't show:
  `/allow-all`, `/permissions`, `/reset-allowed-tools` and `/add-dir` (the
  permission level), `/model` (the model picker), `/autopilot` (a launch
  setting), `/memory` and `/subconscious` (AI Leash's memory only), `/cwd`
  (the thread's folder), `/rename` (the thread's name), `/every` and `/after`
  (scheduled prompts) and `/remote` (steering from GitHub's apps);
  `EXCLUDED_COMMANDS` in `packages/acp-copilot/src/commands.ts` gives each
  reason.

**Launch settings.** Every default is passed explicitly at launch and can
be changed with a flag on the command (`--memory=on`, `--autopilot=on`,
`--infinite-sessions=off`, `--compaction-threshold=0.7`,
`--buffer-exhaustion-threshold=0.9`, `--ask-user=off`). Copilot's own
memory is off (AI Leash's memory is the one agents use), autopilot is off,
and infinite sessions use the SDK's documented thresholds (0.80 and 0.95);
`packages/acp-copilot/src/settings.ts` names the source of each.

#### AI Leash's Claude adapter

`packages/acp-claude` (`@ai-leash/acp-claude`, on `packages/acp-core`) is
an ACP agent for Claude Code built on `@anthropic-ai/claude-agent-sdk`
(pinned to 0.3.352). It speaks v2 (and v1 to v1 clients) and is what the
built-in Claude Code agent runs (see [Built-in agents](#built-in-agents)).

It runs the `claude` on your PATH, so a session uses the same Claude Code
version, models and authentication as your terminal; without one it stops
at launch and says how to point it at another (`--claude-executable`).
It needs authentication Claude Code supports for the Agent SDK: an API key
(`ANTHROPIC_API_KEY`) or a supported cloud provider. Without it, the first
turn fails with that hint.

What it sends (all standard ACP v2 unless noted; the comparison with
`claude-agent-acp` is in `docs/research/claude-adapter-parity.md`):

- **Options before the session**: model, effort, permission level and
  agent mode answer `session/options`, from a Claude Code query that never
  sends a message (no session, transcript or hooks). A model without auto
  mode can't take Auto-review: switching to one moves the thread to Ask
  first, with a notice.
- **Permission levels** as the `mode` picker: Ask first (Claude Code's
  `default`), Auto-review (`auto`, Claude Code's classifier) and Full
  access (`bypassPermissions`, only ever launched when you pick it). Plan
  is the second option (`agent-mode`), which the thread bar doesn't show
  yet; after a plan is approved, the chosen level applies again.
- **Permission questions** with real titles and diffs; "always allow"
  is remembered for the thread only, never written to Claude Code's
  settings files.
- **Questions** (`AskUserQuestion`) as one form, their options' previews
  too (below, "Answer an agent's questions"), **plans** as
  `plan_update` plus an approval (a rejection is a deny Claude reads, with
  your feedback, so it revises the plan), **sub-agents** as `subagent_update`,
  background shells as notices, and compaction as compaction entries with
  the summary Claude Code kept. The SDK hands that summary only to a
  `PostCompact` hook (no message carries it), so the adapter registers
  one; a summary that arrives after the compaction's boundary patches the
  entry (`compaction_update` with the same id). A sub-agent's own
  compaction (the hook's `agent_id`) is left out.
- **Live shell output.** Claude Code streams none (a Bash call's output
  comes with its result), but a command that runs for about three seconds
  becomes one of its tasks, whose output so far the SDK's
  `get_task_output` reads. The adapter reads it every 500 ms and streams
  the new part into the call as `tool_call_content_chunk`, until the
  result replaces it. A quicker command shows its output when it ends, as
  before. A command run in the background shows as a start notice and an
  end notice that carries what it printed (the last 8 KiB Claude Code
  keeps); its output isn't live, since the call that started it has
  already ended (`docs/research/claude-adapter-parity.md`).
- **The to-do list** as `plan_update` items. Claude Code's to-do tools
  (`TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet`; `TodoWrite` on older
  versions) are only offered when named in `allowedTools`, so the adapter
  always names them and rebuilds the list from their results; their calls,
  and the `ToolSearch` that loads them, are hidden. `claude-agent-acp`
  (0.113.0) maps the same tools but starts Claude Code with the default
  tool preset, which doesn't offer them, so through it Claude has no
  to-do list.
- **Cost** as an estimate on `usage_update.cost`, per-model token usage on
  the ledger (a `turn` record per model from the result's `modelUsage`,
  and a `call` record per API message from its `message_start` /
  `message_delta` stream events, tokens only), the context gauge, and
  Claude Code's usage limits as `quota/status_update` and `quota/status`:
  one snapshot for the login, from the `rate_limit_event`s (the window
  each names, plus every window in its `unifiedWindows` and the overage
  fields) and the SDK's experimental usage read
  (`usage_EXPERIMENTAL_…`, `/usage`'s data: 5-hour, weekly, each model's
  weekly, extra-usage credits) after each event and on `quota/status`. A
  read that fails, takes over 5 s or has another shape keeps the last good
  one; a window leaves the snapshot once it resets. Pools and labels match
  `claude-agent-acp`'s; the plan's 5-hour and weekly meters are `primary`
  (`packages/acp-claude/src/quota.ts`). The turn's
  permission denials (the result's `permission_denials`) go on the idle
  state's `_meta`. A refused turn ends with ACP's quota-exceeded error
  (`-32003`, `resetsAt`) and `errorKind: "rate_limit"` error data with the
  limit's type and reset time, which drives the usage-limit banner and
  auto-resume.
- **Claude Code's slash commands**, without the ones that don't work over
  ACP (`/clear`, `/doctor`, …); `/compact` and `/context` work.
- **The system prompt**: Claude Code's own plus AI Leash's (thread context
  and `AGENTS.md`, which Claude Code never reads itself), rendered fresh
  on every connect. No settings files are loaded, so your `CLAUDE.md`,
  hooks and plugins from Claude Code's settings don't apply, and Claude
  Code's own auto-memory is off (AI Leash's memory is the one agents use).

**Launch settings.** Every default is passed explicitly and can be changed
with a flag on the command (`--claude-executable=bundled`,
`--setting-sources=user,project,local`, `--auto-memory=on`,
`--agents-md=off`, `--max-budget-usd=5`, `--fallback-model=sonnet`,
`--ask-user=off`); `packages/acp-claude/src/settings.ts` names the source
of each.

#### Protocol versions

AI Leash speaks ACP v2 (the Preview) and v1. Each connection asks for
`protocolVersion: 2` first. An agent that selects v1 in its answer, or
rejects the v2 `initialize` the way a v1 agent does (`-32602` invalid
params, `-32022` unsupported version), is started again on v1, and the app
remembers that launch command as v1 until it restarts, so later connections
and model discovery go straight to v1. An agent that fails to start, or
fails `initialize` any other way, isn't retried. The ACP Events panel shows
the switch as `connection/fallback_v1`.

What differs on v2 (`acp/connection_v2.rs`; v1 is `acp/connection_v1.rs`):

- **Resume.** A stored session is reattached with `session/resume`, part of
  v2's baseline, without `replayFrom`: the transcript is AI Leash's, so the
  agent's replay isn't needed. A replay that still arrives is dropped until
  `replay_complete`. On v1 it's `session/load`, when the agent advertises
  `loadSession`, with its replay dropped the same way.
- **Turns.** `session/prompt` answers once the message is in, with its
  `messageId`; the turn ends on the idle `state_update` that follows, and
  its `stopReason` says how (`cancelled`, or `error` with the error, which
  drives the usage-limit banner as a failed v1 prompt does). An idle state
  without a stop reason, or with one the app doesn't know, ends the turn
  normally. A `session/prompt` error means the message never went in.
  **Stop** sends `session/cancel` and waits for the agent's idle state.
  The app sends one prompt at a time, so v2's held prompts never come up.
  An agent can also start working with no prompt open: Claude Code picks
  up a background terminal or agent that finishes after the turn that
  started it, and reports that as a `running` state. The app runs it as a
  turn of its own, like a prompt's: the thread shows the agent working,
  **Stop** cancels it, and it ends on the next idle. A message you send
  meanwhile goes to the agent once it ends. A `turn_start` row (not shown)
  marks where it began, so once finished it folds apart from the turn
  before, with its own **Worked for** time, after a reload too. A turn that
  one of our own background results starts (a sub-agent's result, a
  background terminal's exit, `deliver_background_result`) opens the same
  way, on both backends (`thread::open_background_turn`): a `turn_start` row
  goes in before the result, so its figures and time are its own rather
  than replacing the turn before's, and the reply before it stays on show
  instead of folding into the new turn's work. On ACP the result goes on
  the connection's command queue (`AcpCommand::Background`) and its turn
  opens when the loop gets to it, after the turn running then and anything
  queued before it. It takes every other result waiting by then with it
  (`Commands::take_background`; the native agent's wait in
  `AppState::background_results`), so results that come in while the agent
  works open one turn together: a line each in the transcript, one prompt
  for the agent. A result that comes in while the thread is idle starts its
  turn at once. A thread saved before these rows were written is shown one
  before each background result (`Transcript::load`).
- **Modes** are a config option of category `mode` only; there's no
  `session/set_mode`.
- **Terminals.** The client-side `terminal/*` (and `fs/*`) methods are v1
  only. On v2 the agent runs its own commands and streams their output in
  `terminal_update`/`terminal_output_chunk`, which a finished tool call that
  embeds the terminal shows as its result.
- **Live tool output.** While a call runs, what it has output so far shows
  in its detail (expand the running row): each `tool_call_content_chunk`
  (text chunks in a row are one stream) and each output of an agent
  terminal the call embeds tells the whole output so far as an `output` event
  (`Effect::ToolOutput`, newest end kept). It is never stored, only kept in
  memory for whoever opens the thread meanwhile (`thread/live.rs`); the
  call's result replaces it when it ends. Both of AI
  Leash's adapters stream shell output this way.
- **Permission requests** carry their own `title` and `subject`: a
  `command` subject asks to run that command, a `tool_call` one shows the
  call. The answer is picked by option kind, as on v1.
- **Renames** (`capabilities`, `info`, `configId`, typed command entries,
  tagged MCP servers) are handled by the typed v2 schema. AI Leash sends no
  `auth/login`; agents sign in on their own.

Unstable parts of the draft are used only when the agent advertises them:
`session/options` (`capabilities.session.options`) and quota
(`quota/status`, asked once a session is ready, and `quota/status_update`;
see [Account quota](#account-quota)). End-of-turn
token usage on the idle state is read when present, and goes on the usage
ledger as the turn's tokens (see [Usage reporting](#usage-reporting)).
Nothing in the Rust ACP code
is specific to one agent: vendor ids stay in `acp/process.rs` and
`db/acp_sessions.rs`.

**Options before the session.** On v2, an agent that advertises
`session.options` is asked `session/options` before `session/new`: what a
new session would offer, without creating one, so the thread bar's pickers
fill in while the session starts. The thread's remembered picks that
those options take as they are (an option the agent has, a value it still
offers, in the order picked) go out with `session/new` as its initial
`configOptions`; if `session/new` rejects them, it's sent again without
them. A stored session gets the same on `session/resume`, so it reopens at
its permission level instead of switching after: for Claude Code, switching
to Full access restarts Claude Code, and a continued sub-agent is prompted
straight after connecting. Whatever picks are left are then set one by one against the new
session's actual options, skipping any already current or no longer
offered. Without the capability, and on v1, all picks are set after
`session/new` as before. Every option list the agent sends (a setup
response, a `session/set_config_option` response, a `config_option_update`)
replaces the cached one whole, so a model switch that removes the effort
choice clears the effort picker.

Model discovery for the agent catalog works the same way: v2 first, and
`session/options` when advertised; otherwise a throwaway `session/new` that
is deleted again (`session/delete`) when the agent supports it, closed
otherwise; v1 agents get a v1 `session/new` as before.

#### How an external agent's updates show in the thread

AI Leash maps what the agent streams onto the transcript by ACP's rules
alone, the same for every agent, v1 or v2, AI Leash's own adapters or
anyone else's. Every agent's updates become the same events, in the same
shapes (see "One shape per event" below); the few rules that exist only for
older v1 agents live in one place, `acp/mapping/v1_workarounds.rs`.

- **Reply and thinking text** stream into one message per run. A run ends
  when a tool call or the other kind of text starts, or when the agent's
  `messageId` changes: a new `messageId` is a new message, so two messages
  are never run together.
- **Status lines** (a v1 workaround). A text chunk with no `messageId`
  that arrives while a tool call is still running, such as `copilot --acp`'s
  `Info: <path>` after it creates a file, isn't part of the reply (the model is waiting on the
  tool, not writing). It shows as a **Status** row among the turn's
  tool calls (and folds into **Worked for** with them). An untagged chunk
  while no tool call is running is still reply text; Copilot's end-of-turn
  summary comes that way. A `resource_link` or embedded `resource` in a
  reply also shows as a Status row naming it.
- **Tool calls** take their title from later updates too, so a call that
  opens as "Preparing file…" or "Terminal" shows its real title once the
  agent sends it. A call also carries its ACP `kind` and the files it's
  about (`locations`); the row shows the first file after the title unless
  the title already names it, and an `.html` file gets a Preview button.
  AI Leash's Claude Code and Copilot adapters title a shell call with the
  agent's short description of it ("Shell" without one), never the
  command, which the row shows after the title. A call's output is its `content`, or its `rawOutput` when
  it finished without any (Copilot's file views), rather than "(no output)".
  A failed call shows as an error, with the reason from `rawOutput` when it
  has one.
- **Turn ends.** Every agent is asked to end a turn that did work with a
  short summary of what it did and what's left. How closely it follows that
  is up to the agent: Copilot's autopilot mode ends with its own
  `task_complete` summary, which is sometimes just "Acknowledged."
- **`copilot --acp`'s `Task completion` call is hidden** (a v1
  workaround; AI Leash's Copilot adapter never sends it). Autopilot writes its
  real summary, then calls `task_complete` (a bare `Task completion` tool
  call of kind `other` over ACP), then echoes a short line such as "Done.".
  As a tool row it split the reply, so a finished turn folded the summary
  into **Worked for** and showed only the echo. The mapper drops the call
  and its updates, so the summary and the echo are both the turn's final
  reply. This is the one rule keyed on a tool's name; rows saved before it
  keep their `Task completion` row.

- **On v2**, every message chunk carries a `messageId`, so the untagged
  status rule above is v1 only. Whole-message updates (`agent_message`,
  `agent_thought`) show a message that wasn't streamed and leave a streamed
  one alone. A tool call is created by the first `tool_call_update` with a
  new id; later ones patch it (an omitted field stays, `null` clears it),
  and `cancelled` ends a call like `completed` and `failed` do.
- **Plans** show as a **Plan** row among the turn's tool calls, where the
  agent's plan used to show as a Status row. A to-do list (a v1 `plan`, a
  v2 `plan_update` with items) is a checklist: the row reads "2 of 5 done"
  and expands to the items, each with its status as its icon. A proposal (a
  v2 `plan_update` with Markdown text, such as a plan-mode plan) expands to
  its text, and the row says where it stands: "Waiting for approval",
  "Approved" or "Rejected", from the `planApproval` field AI Leash's
  adapters put in its `_meta`; the current proposal's row also has an
  **Open** button for the Plan tab. A plan updates its row in place within
  a turn; a later turn's update starts a new row. `plan_removed` (or an
  empty v1 `plan`) removes this turn's row. Besides the rows, the thread keeps
  its current to-do list and proposal, which are pinned above the message
  box and shown in the Plan tab (see [Plans and to-do
  lists](#plans-and-to-do-lists)).
- **Compactions** (`compaction_update`, v2; v1 too, since AI Leash
  advertises `session.compaction`) are a `compaction` row once one
  completes, holding the summary the agent kept: its `summary` blocks' text,
  or the `compaction_summary_chunk`s appended to it. A later update or chunk
  that changes the summary of a compaction already shown replaces it, live
  and on disk (one row per compaction id). A failed compaction is a Status
  row ("Compaction failed: …"); one in progress or cancelled shows nothing.
- **Notices and sub-agents** (v2) show as Status rows: a `notice` as its
  title and description, and a `subagent_update` when the sub-agent starts
  and when it goes idle.

Under the hood, `acp/mapping.rs`'s `TurnMapper` (with `acp/mapping/v2.rs`
for v2's updates and `acp/mapping/v1_workarounds.rs` for the v1-only rules)
turns each `session/update` into effects (text, status, tool call, tool
call update, result, plan, compaction), which `acp/events.rs` applies: each
is saved, then told. A status line is a
`status` row and a plan a `plan` row (its plan as JSON); neither is
sent to a model as history (`thread::history`), and both are skipped wherever
the last reply is read (sub-agent results).
The mapper forgets running tool calls on each new prompt, so a call a
cancelled turn never finished doesn't affect the next turn. Its tests
replay short update sequences in the shapes `copilot --acp`,
`claude-agent-acp` and AI Leash's v2 adapters send.

#### A thread's items and events

What a thread shows is a list of **items**: a user's message, a reply, a
thought, a tool call with its result, a status line, a plan, a note, the start
of a turn, a compaction, a change of agent. `ThreadItem` in
`crates/protocol/src/transcript.rs` has them all. An item's id is the saved
message it's part of and which part of that (`{ messageId, part }`), so items
sort by id and keep theirs across restarts.

**Save first, then tell.** `thread/transcript.rs` makes items out of saved
messages, both when a thread is opened and when one of its messages has just
been saved or changed, so what a client sees come in is what it reads back
later. `thread/live.rs` tells it, on the topic `thread` of the [host
API](../plans/unified-host-api.md):

- **the state**: the newest items, a cursor for the ones before them
  (`threads.page`, a page at a time as you scroll up), the plans that still hold
  from further up, and the thread's `info`;
- **`item`**: a new item, or one that changed, in full: a call that got its
  result, a plan with another status, a turn's opener once the turn has its time
  and report;
- **`text`**: a reply or a thought got longer. `at` says where it goes, so
  hearing the same twice changes nothing, and a gap is noticed (the thread is
  then told anew);
- **`output`**: all a running call has said so far;
- **`info`**: how the thread is doing, always in full: since when a turn runs, how the
  last one ended, what went wrong and isn't over, the context usage, a usage limit
  it waits on, whether the agent lost its session or can't see the history, the
  native agent's system prompt. Each error has an `id` of its own, so the same one again is shown again.
  One that ended a turn, or kept one from starting, is over once a turn starts; a
  notice (`isNotice`: the agent didn't take the model you picked) stays for the
  turn that ran without it.

On the other end `applyThreadEvents` in `@ai-leash/core/transcript`
(`threadState.ts`) keeps the items and makes the transcript's entries of them,
one function for what was read back and what comes in. A message you just sent
shows at once, and becomes the saved one when that arrives with the same
`clientId`. `@ai-leash/client`'s `threadStreams.ts` follows each open thread, for
the window (`data/threadStreams.ts`) and the phone app alike; a
sub-agent's tab the same way by its own id. The web demo plays scripts through
the same function (`@ai-leash/core/demo`, see `debug-mode.md`), so it can't
drift from the app.

The types on both ends are the Rust ones: ts-rs writes
`packages/core/src/types/generated/` from `crates/protocol`. The
`generated_types_are_current` test fails when a file is
out of date, and `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`
rewrites it.

A thread keeps its external agent's session only once something has
been sent in it. Opening a thread that has no messages yet, such as a
project's board thread, connects the agent but doesn't save the session, and
a thread with no messages never tries to resume one, so it never
shows a "couldn't restore its previous session" error.

## Work with tools safely

Agents can use project tools to inspect and modify files or run shell
commands. At the **Ask first** permission level, the thread input is replaced temporarily
by a permission request when approval is needed: one compact card,
marked by an amber icon and label. A single small header line says what the agent wants
("Wants to run a command", "Wants to edit a file") and how long it has been
waiting; under it are the target in monospace and the command or diff (a
long one is cut to its first lines, with **Show all**), then one row of
small buttons, **Allow once** first, then **Deny**, each showing its key.
See [Tools and permissions](./tools.md#your-choices) for the keys.

The permission level picker in the thread bar offers the external agent's own
modes when it has any (see above). Otherwise it offers AI Leash's own three
levels, the same as our adapters':

- **Ask first**: request approval for edits, shell commands, and other
  actions that need permission.
- **Auto-review**: edit files inside the project without asking; shell
  commands, memory updates and new Actions still ask.
- **Full access**: automatically approve every permission request for this
  thread. Use this only when you understand and trust the work the
  agent is performing.

While an agent's own modes are shown, AI Leash's level is not in effect: the
agent decides from its mode when to ask, and every request it does send
waits for your answer. A thread's level is kept, and applies again if
you switch it to an agent or model without modes. The backend sees to this
before every turn, and whenever a pick or the agent's modes change
(`enforce_level` in `thread/composer.rs`).

An external agent uses the same approval prompt when it asks AI Leash for
permission. The prompt shows what's being approved: a command, a diff, the
files a change names, or, for a tool call that says nothing else about
itself (an MCP tool such as AI Leash's own `shell`), the call's arguments
as `key: value` lines in the order the agent sent them. When it calls one of AI Leash's own tools over the MCP bridge
(`create_action`, for instance), AI Leash doesn't prompt again: the agent's
own mode already decided whether to ask (see
[Tools and permissions](./tools.md#why-permission-prompts-appear)). Stopping a turn sends a cancellation request to the external
agent as well, and Stop works even while the agent is partway through a
turn.

## Plans and to-do lists

An agent's plans show in two places besides their transcript rows, one for
each kind, whichever agent sent them (the frontend renders one plan shape,
`thread://{id}/plan`):

- **A plan-mode proposal** (a written plan that needs your approval before
  the agent starts) opens in the side panel's **Plan** tab, which opens by
  itself (and opens the side panel) when the agent asks you to approve it.
  The tab shows the plan as Markdown under a one-line status: "Waiting for
  your approval" in amber, "Approved" in green, "Rejected" in red. While the
  agent waits, the approval card sits at the tab's bottom, in place of the
  permission prompt that would otherwise take the message box: **Approve**
  (`Enter` or `1`), **Reject** (`Esc` or `2`) and **Reject with feedback**
  (`3`), which opens a field for what should change; there `Enter` sends
  the feedback with the rejection and `Esc` goes back. The message box stays
  free while the plan waits. The tab's icon is amber while it waits, and the
  thread's nav panel row highlights as for any approval. A plan for a
  thread that isn't on screen is waiting in its Plan tab when you open it.
  A rejected plan goes back to the agent, which revises it and asks again;
  stopping the turn dismisses it.
- **A to-do list** (a checklist the agent ticks off as it works) is pinned
  above the message box as one of its drawers, collapsed to a live bar:
  "2 of 5 done" and the item the agent is on. Click it (or focus it and
  press `Enter`) to expand the checklist, each item with its status as its
  icon; it updates in place. It goes away when the agent removes or empties
  the list, or once every item is finished and the turn has ended.

Each thread has its own: switching threads shows that thread's to-do list and,
in its own side panel, its plan. Both come back after a restart, from the
saved `plan` rows (`plansFromMessages` in `@ai-leash/core/transcript`'s
`threadPlans.ts`; removing an earlier turn's plan writes a removal row for
this).

Under the hood, a permission request about a `switch_mode` tool call that
carries text (the plan, as the request's description or the call's
content) is a `plan` permission (`PermissionKind::Plan`,
`acp/permissions.rs`). The frontend's `planRequestFor` routes it to the
Plan tab (`isPlanTabRequest`: a thread's own request; a sub-agent's, or a
side thread's, still uses the permission prompt), and
`addPendingPermission` opens the tab (`openPlanTab`). Approving answers as
any approval does. Rejecting picks the agent's `reject_once` option, so the
agent hears "not this plan" rather than a cancelled turn, with your
feedback under `_meta["sh.pgd.ai-leash"].feedback` on the selected outcome
(`feedback` in `prompts.answer_permission`). AI Leash's adapters read it through
`acp-core` (`SessionHost.askPermission`): the Claude adapter adds it to
the deny message Claude reads ("The user didn't approve this plan. Their
feedback: …"), the Copilot adapter sends it as the SDK's
`ExitPlanModeResult.feedback`. Other agents see a plain rejection.

## Answer an agent's questions

An external agent can stop mid-turn to ask you for structured input, such as a
choice between approaches or a value it needs. When it does, the thread input is
replaced by a short form in the same compact card, one question at a time:
a small header line (who asks, "Claude Code asks", then which question you're on, its topic and
how long it has waited), the question in larger text, the only large line there is,
its options as compact rows each led by its number key (the
one you pick is highlighted; there are no radio buttons, though questions
where you can pick several have checkboxes), then one row of buttons (**Submit** or **Next** first). Every piece of the agent's text (the question, each option's label and description) shows in full and once, wrapped across as many lines as it needs, with its line breaks kept; agents send plain text, not Markdown. A long form scrolls inside the card so the buttons stay in reach. The thread's row in the nav panel highlights so you can find it
if you're in another thread.

- Pick an option, enter a value, or select several, depending on the question.
  Use **Skip** on optional questions, and **Previous**/**Next** to move around.
- **Previews.** Claude can send what an option would look like: a layout
  drawn in text, or some code. The one for the option you've picked (the first
  one that has a preview, until you pick) shows beside the options, or under them in a narrow
  panel, and changes as you move the pick with `↑`/`↓`. A line under the
  question says so. A big one scrolls
  inside its own box. It's shown as text, never rendered as HTML.
- When a question comes with a free-text box, for an answer that isn't among
  the options or a note on your pick, it sits under them. Where you can pick
  one, what you write in **Something else…** replaces the pick, and a pick
  replaces what you wrote; where you can pick several, it's sent along with them.
- `Enter` with nothing picked or typed doesn't skip a question: the card says
  what's missing, and **Skip** is its own button.
- **Submit** sends your answers to the agent.
- **Decline** tells the agent you don't want to answer. The close button
  dismisses the form without answering, and so does stopping the turn.

The form is keyboard-first, like the permission prompt:

| Key | Does |
|---|---|
| `1`–`9` | pick the question's options in order (toggle them when you can pick several); with nothing to fill in, `1` accepts and `2` declines |
| `↑` / `↓` | move the pick; where you can pick several, move between the options, and `Space` ticks one |
| `Tab` | from the options (one stop) to the preview, the text box and the buttons |
| `Enter` | **Next**, or **Submit** on the last question (**Accept** with nothing to fill in) |
| `Esc` | **Decline** |
| `[` / `]` | step through several open questions ("1 of 3") |

In a text box, numbers and letters type as usual; only `Enter`, `Esc` and
`Tab` act there. If an agent asks several questions at once, they're answered
one at a time, oldest first; stepping to another one drops what you typed into
the one you left.

Full access doesn't apply here — the agent is asking you, not
requesting approval, so a form always waits for you.

### Where an open question or approval is kept

Everything that waits for you is in one list in the backend, oldest first
(`crates/core/src/prompts.rs`): permission requests and forms alike, from when
they're asked until they're answered or the turn is over. Clients follow it as the
topic `prompts` (`store/prompts.ts` in the window) and answer with
`prompts.answer_permission` and `prompts.answer_question`. The first answer counts,
and the others hear that it's settled. A thread's row says what it waits for
(`waitingFor`), so a list of threads doesn't need the prompts themselves. Phones hear
of them through the same list.

### In the transcript

An answered question is one row among the turn's tool calls: "Asked you a
question", then the question, or how many there were. Open it for each question
with your answer under it, or that you skipped or declined it. The answers are
read back from the text the agent's own tool returned (`questionCall` in
`packages/core/src/transcript/questions.ts`), so it works for threads saved
before; a result it can't read for certain shows as the plain call, with its
input and output.

### How a form is read

A question is a plain ACP form (`elicitation/create`), so any agent's works:
an option's `description` is ACP's own. Which of a form's texts is the question
is `elicitationQuestion`'s to say (`packages/ui/src/thread/elicitationForm.ts`):
the message when there's one field, else each field's title. What ACP has no
place for goes in `_meta["sh.pgd.ai-leash"]`, and a form reads right without it:

| Field | On | Is |
|---|---|---|
| `preview` | an option | what it would look like: text for a monospace box |
| `header` | a field | its topic, when its title is the question |
| `otherFor` | a text field | the choice it's the "Something else…" of |
| `isMessageFiller` | the schema | the message says nothing the questions don't |

Our Claude adapter sends all four, and gives Claude the picked option's preview
back with the answer. Copilot's `ask_user` has no previews. The request also
carries the agent's name (`agentLabel`), when AI Leash knows it.

To run a command yourself rather than asking the agent to use a tool, use
shell mode from the thread input when it is available. The input is visibly
marked as shell mode, and the command's output is shown in the thread.

## Sub-agents

For requests with independent parts, the main agent can delegate separate
pieces of work to background sub-agents. For example, it might ask one
sub-agent to inspect the user interface while another checks the service
logic, then combine their findings.

Sub-agents:

- Start in the background, so the main thread does not wait for every
  piece to finish before returning control to you.
- Work from a focused job and their own fresh context.
- Can inspect the project and use the same project tools as the main agent,
  but cannot create more sub-agents or message or read other threads. Their guidance
  says so: they're told they're a job for the thread that spawned them, that
  their last message is the result, and that it may come back with a
  follow-up (see [What the agent is told about its
  thread](./context-and-memory.md#what-the-agent-is-told-about-its-thread)).
  An ACP sub-agent isn't offered AI Leash's sub-agent tools,
  `send_message` or `read_thread` either.
- Run on the owner thread's agent unless the call names another, with the
  model and effort the call picks (the tool tells the agent to pick them
  for the work: a stronger model and more effort for hard work, a cheaper
  one for simple lookups), else that agent's defaults.
- Work in the owner thread's checkout, or in the worktree the call names for
  a job (see [Where a sub-agent works](#where-a-sub-agent-works)).
- Run at the owner thread's permission level, since a sub-agent has no
  message box of its own to answer a request in. Levels map by position,
  least access first: the owner's level is placed on the sub-agent's
  agent's list of levels (its mode option, or AI Leash's own three),
  first to first and last to last, rounding down in between so a
  sub-agent never gets more access than its owner. Full access stays
  Full access on any agent; Auto-review on an agent with five modes is its
  third. An agent whose modes aren't ordered by access (a community
  adapter that lists Plan between others) still gets the right ends.
- Ask you in the owner thread: a sub-agent's permission requests and
  questions show above that thread's message box, marked **from a
  sub-agent**, and its nav panel row shows that it waits.
- Return their final reply to the main agent as the result, automatically,
  and it can then react to it. A sub-agent doesn't send its result with a
  tool call: its final reply is the one thing it says to its owner, so
  there's no second summary.
- Stay available once they finish. The main agent can continue one with
  `message_sub_agent` (its handle is the result's `sub_agent`, and in `list_sub_agents`),
  for example to refine or fix what it did: the sub-agent picks up with
  its whole earlier context, on the same agent and model, and its new
  final reply comes back as another result. The message shows in the
  sub-agent's transcript as it's sent. It can't be messaged while
  it's still running. A native sub-agent reloads its saved transcript;
  an ACP one reconnects and resumes its agent's own session
  (`session/resume`, with its remembered picks). If the agent can't resume
  it, the run ends with an error saying so and the saved session is
  dropped, as a thread's **Start new session** does: messaging it again
  starts a new session without its earlier context.
- Can be continued after the app restarts too. What a sub-agent runs on
  (its agent's id in Settings > Agents, the model, effort and mode values
  it was given, and AI Leash's own permission level for it) is saved as
  JSON on its thread row (`threads.sub_agent_runtime`) when
  it's spawned. `sub_agent_tools::sub_agent_runtime` looks it up: the
  in-memory cache (`AppState::sub_agent_backends`) first, else it rebuilds
  it from that row through the registry, as a thread's agent is, and from
  the owner thread's own row for the agent its results go back through.
  Its checkout is saved beside it (`threads.worktree_path`). If it can't
  be rebuilt, `message_sub_agent` says why: its agent was deleted, turned
  off or can't run here any more, or it was spawned before runtimes were
  saved.
- Show as failed if the app quit while they ran. At startup, every
  sub-agent still `running` is marked `error` (as when its agent's process
  exits mid-turn), finished when it last wrote a message, with "Error:
  Interrupted: AI Leash quit while this sub-agent was running…" as its last
  message, so the Sub-agents tab and the running banner don't show it
  running forever, and `message_sub_agent` continues it. Its owner gets
  that as a **Sub-agent errored** result in its transcript (the same
  `sub_agent_result` a finished one leaves, written straight to the
  database), and an ACP owner also gets it with its next prompt, but no
  turn starts: unlike a sub-agent that finishes or is stopped while the
  app runs, which wakes its owner, nothing launches agents at startup, and
  the owner's own turn the quit cut off isn't resumed either.

### Where a sub-agent works

Each job of `spawn_sub_agent` can name a `worktree`: one of the project's, by
its path, its folder's name or its branch, or `main checkout`. So one thread can
have sub-agents on several branches at a time. Without it a sub-agent works in the
checkout the owner thread is in. The worktree has to be there already; the error
lists those that are, and says how to make one. If one job names a worktree that
isn't there, none of the jobs start.

A sub-agent stays where it was started. When its owner [switches to another
worktree](./tools.md#switch-to-another-worktree) it goes on in the old one, and
`message_sub_agent` continues it there, after a restart of the app too. If that
worktree is gone by then, it works in its owner's checkout, and the agent is told
so. A worktree a sub-agent is running in isn't removed when a task finishes.

What `spawn_sub_agent`, `list_sub_agents`, `read_sub_agent` and
`message_sub_agent` answer says where a sub-agent works when that isn't the
owner's checkout, and so do the Sub-agents tab, the line above its transcript,
and **Tools** on the phone. The sub-agent itself is told in its guidance, and by
`thread_info`. It can't show its files with `open_file`, as the panel shows the
owner's checkout: it's told to give the path in its result instead.

### Following sub-agents

When a sub-agent is started, the `spawn_sub_agent` row says how many it
started. Open the row to see one line per sub-agent: whether it is running,
finished or failed, its job, model, how long it ran and its latest step, and
a button that opens its full transcript in a tab. Multiple sub-agents can run
at once. You can also open a sub-agent's transcript from the Sub-agents view;
see [the UI shell guide](./ui-shell.md). A sub-agent's tab is the same transcript a
thread uses, without the message box: the same grouping, rows, fades,
scroll-to-bottom button and empty / loading / error states, opening at the
end and following new output, whenever it's opened and whichever thread
is. A line pinned at its top, above the
scrolling transcript, shows whether it is running, finished
or failed, its model and effort, and where it works if that isn't its thread's
checkout.

While any sub-agent or background terminal of the thread is running,
one banner sits just above the message box, as the last row of the banner
stack: a spinner and one line, "2 sub-agents and 1 background terminal
running" (naming only what runs; the command count includes commands the
sub-agents started). It starts collapsed each time it appears (and in each thread); its expand button opens a tree of them. Sub-agents
come first, each with its title cut to one line (the full text on hover)
and how long it has run. A sub-agent that stopped on a usage limit stays
listed until it is continued, as "Rate limited · resets 3:05 PM" (its
pending limit, the one a thread's usage-limit banner shows, from
`SubAgent.limitResetsAt`), and the line adds "· 1 sub-agent
rate limited"; once the reset time passes it reads "Was rate limited ·
reset 3:05 PM" and the line "· 1 sub-agent was rate limited". Either way
its row has an X that takes it off the list, for one that isn't needed any
more: `usage.forget_limit` forgets its pending limit (and stops any resume
timer), and it stays a finished sub-agent that can still be continued.
With only rate-limited ones left, the banner shows an hourglass instead
of the spinner. The host tells of the list again when a sub-agent's limit is
recorded or cleared (`rate_limit::publish`). Selecting one opens its transcript in a tab, and its stop icon
stops it (`threads.stop`, as the Sub-agents view does). A
sub-agent that has background terminals of its own has a chevron and shows
them nested beneath it, expanded at first. A sub-agent whose own turn is
over but whose command still runs stays listed as "Waiting" (it isn't
finished while what it started runs), until the command ends.
Then the thread's own background terminals, as in [the terminal
guide](./terminal.md). Rows arrive and leave with a short motion, and so do
the expanded list and the banner itself; the banner is gone as soon as
nothing runs. Starting a sub-agent doesn't switch the side panel to the
Sub-agents view on its own: the banner is the cue. It reads the same live
lists as the Sub-agents view and the commands' output tabs (`useSubAgents`,
`useBgTerminals`, over the topics `sub_agents` and `background_terminals`; a 1s
tick only advances the times), so it works the same for local and ACP
threads. Each command's owner is its `BackgroundTerminal.threadId`,
the thread or sub-agent that started it. It's `banners/RunningBanner.tsx`, which draws the
reusable `RunningTree` (`@ai-leash/ui/panels`); the grouping and the summary
wording are `packages/core/src/workspace/runningItems.ts`.

The main thread may briefly show a background activity indicator again
when a sub-agent finishes and the main agent processes its result. This is an
automatic follow-up, not a new message you need to send. A project indicator
in the nav panel also shows activity when work continues while you view another
project.

A finished sub-agent's result appears in the owner thread as its own
entry, whether the owner is the native agent or an external agent, so the
agent's follow-up reply is attached to it rather than to the previous
message. Sub-agent results are saved with the thread. Clearing the
owner thread also clears its sub-agent history.

Sub-agents are for self-contained pieces of one request; you can watch
them but not talk to them, only the thread that spawned them can. For longer work you want to steer
yourself, put it on the [project board](./project-board.md) as a task
instead: a started task gets a full thread of its own (in its own git
worktree), which you can write in like any other, and which reports back
to the project thread.

## Side threads

A side thread is a throwaway thread for a quick side question about the thread
you're in, so you don't clutter or derail it. Open one from the right-hand
panel's **+** (the **Side thread** card), **Ctrl+Shift+C**, **New side thread**
in the command palette, in any sent thread: a normal thread, a task's thread or
the project thread. Each opens a new one, as a **Side thread** tab in the
right-hand panel. Once the side thread has a title (from your first message,
or the one its agent sets), the tab shows that title instead, as do the tab
while you drag it and the chips that name the side thread (`useTabTitle`,
from its row, which the nav panel's list leaves out). Like any tab it can be dragged into the thread area. A
line at the top of its transcript says which thread it belongs to (its
"main thread"): #83, the project thread, or the thread's title.

- **Cheap context.** It starts with none of the main thread's history in its
  prompt. Its agent is told which thread it's for and reads it on demand with
  [`read_main_thread`](./tools.md#read-the-main-thread-from-a-side-thread): the
  messages and final replies, as you see them outside the "Worked for"
  sections, latest turns first, and `read_main_thread_turn` for one turn's
  tool calls and intermediate text when the question is about how that
  work was done. Tool outputs are never included.
- **Same checkout, starts in Ask first.** It works in the main thread's checkout
  (its worktree, if it has one). It always starts in **Ask first**, whatever the
  main thread uses, so nothing is edited or run without your approval;
  switch its level from its own message box. An external agent starts
  in its default mode, not the main thread's.
- **Same agent to start.** It starts on the main thread's agent. Its model is
  the global side-thread default when one names an agent (it then replaces the main thread's agent), otherwise the default agent; an
  explicit saved side-thread model still wins. Change it from its own picker
  like in any thread.
- **Doesn't touch the main thread.** Nothing it says reaches the main thread
  on its own, and it doesn't change the main thread's task or status: it
  only reads the board (`list_tasks`, `read_task`). When you ask, it can message the main thread with
  `send_message` to `"main"`, which wakes it (see [Messaging between
  threads](./project-board.md#messaging-between-threads)). Like any thread, it
  can also read another thread's whole transcript with `read_thread`.
- **Its own sub-agents.** It can start [sub-agents](#sub-agents) like any
  thread; their results come back to the side thread, not the main one. They
  show in the side thread's own banner and transcript, and in the main
  thread's **Sub-agents** tab, marked with the side thread they're from.
- **Throwaway.** It isn't listed in the nav panel. It stays (with its tab,
  across restarts) until you close the tab, which stops it and deletes it,
  with its sub-agents.
  Deleting the main thread deletes its side threads too; **/clear** in the main
  thread leaves them be.

**/** and the palette's **Focus message box** always go to the main
thread's message box, not a side thread's.

A transcript selection's [**Side thread**](#quote-part-of-the-transcript)
button quotes the selection into the open side thread (the one showing, else
the newest), or opens one when there's none.

How it's built: a side thread is a `threads` row with `role =
'side'`, hidden, owned by the main thread (`owner_thread_id`) and
copying its project and worktree (`db/side_threads.rs`). The frontend mints
its id when the tab opens (`openPanelTab("sidethread")` in `panelSlice.ts`,
a `sidethread` tab with `threadId` = the main thread and `sideThreadId`);
`SideThreadTab.tsx` calls `threads.open_side` on every mount, which writes the
row the first time and registers its checkout for this run, and renders an ordinary
compact `ThreadView` for it, without a checkout bar. The backend gives the new row
its agent (`for_side` in `thread/selection.rs`): the main thread's, with its effort
but not its model or agent mode, unless Settings > Threads has one for side
threads. Its permission level is that of Settings, Ask first if none is set. Its picks are saved like any
thread's. `closeTab` deletes it (`threads.delete`,
which stops its turn and connection, and those of its sub-agents; what a
stopped turn still writes after that is dropped, except its usage:
`db::mark_deleted`). `ThreadContext` gives it the
`ThreadKind::Side` kind, which picks its "This thread" text, its tools
(`read_main_thread`/`read_main_thread_turn` natively and over the bridge, the
read-only board tools) and refusals for anything else
it calls.

## Marking a thread as done

**Mark as done** in a thread's menu moves it to **Done**. If AI Leash made a
worktree for the thread, that's removed with it: one you asked for with
**New worktree…** as you started it, one that was made to start its task, or one
its agent [switched to](./tools.md#switch-to-another-worktree) a new branch in.
Its branch stays, and what still runs in the worktree is stopped first.

- If the worktree has uncommitted changes, or commits that aren't merged
  anywhere, you're asked first: **Remove worktree** goes ahead, and **Keep it
  open** leaves the thread as it was. Commits that were squashed or rebased into
  the main branch count as merged.
- If the worktree can't be removed, you're told why, and the thread isn't
  marked as done.
- A worktree where another thread that isn't done, or a running sub-agent,
  works stays: it goes with the last of those threads.

For a worktree that was there before you picked it, you're asked:
**Remove worktree** or **Keep worktree**. **Do this every time** keeps your
answer for the next ones. Change it in **Settings > Threads**, under **When a
thread is done**: **Ask each time** (the default), **Remove worktree** or **Keep
worktree**. Whichever it is, you're still asked before work is lost. You aren't
asked while another thread works there, or if the worktree is a project in AI
Leash itself, as it stays then.

Finishing a task on the board asks the same for the threads that are done with
it, once for all of them when you finish several. An agent that moves a task to
Done can't ask you: it goes by the setting, and with **Ask each time** the
worktree stays.

A thread you mark as not done again works in the main checkout from then on, if
its worktree was removed.

For threads from before AI Leash kept track of which worktrees it made, you're
asked too, unless they were started for a task.

How it's built: `threads.set_done` answers `loses_work` while `confirmedLoss` is
false. A client that leaves that out can't ask, so the worktree stays if it has
such work. It answers `asks_worktree` for one that wasn't made for the thread
when `pickedWorktree` is `ask` and so is what's set
(`HostPreferences.pickedWorktrees`, the computer's, so phones have it too).
`threads.borrows_worktree` says that a thread's worktree isn't its own
to remove (`thread/worktree.rs`).

## Cleaning up after a thread

Work often leaves something behind that nobody wants to keep: a second
worktree, a copy of some data in a temporary folder, a test table, a service
that still runs. As soon as an agent makes something like that, it marks its
thread as having something to clean up, with its `set_needs_cleanup` tool, and
takes the mark off once nothing is left that has to go. A sub-agent or a side thread marks
the thread it belongs to, and leaves clearing the mark to that thread.

The thread's hover card in the nav panel says so, and its menu has
**Cleanup…**, to have the agent clean up.

When you mark such a thread as done, or finish its task on the board, AI Leash
asks first:

- **Have the agent clean up** sends the thread a message. The agent looks back
  over the thread for what was left, and removes it. The thread isn't marked as
  done; do that once the agent is through.
- **Mark as done anyway** leaves everything as it is.
- **Cancel** does nothing.

Deleting a thread asks too, as nothing reminds you of it afterwards: have the
agent clean up first, or choose **Delete anyway**.

Finishing several tasks at once says which of their threads left something, and
leaves those unticked.

AI Leash marks a thread itself when it leaves a worktree that nothing else would
remove, such as one the agent
[switched away from](./tools.md#switch-to-another-worktree).

It's one flag, `threads.needs_cleanup`, which clients have as
`Thread.needsCleanup`; what was left is only in the thread itself.
`threads.set_done` answers `needs_cleanup` while `confirmedCleanup` is false. A
thread with a task answers with the task's confirmation, as `board.finish_task`
does. A client from before this doesn't send `confirmedCleanup`, and marks a
thread without a task as done without asking.

## Rich replies

When data reads better as a table, chart or a row of figures than as prose,
the agent can show it that way: a sortable table, a bar or line chart, stat
tiles, key/value details, lists, progress bars, status badges, callouts,
cards, tabs, code, and buttons to pick from. Ask for it ("compare these five
models in a table and a chart") or let the agent decide. Its standing
guidance (every thread but a sub-agent, whose replies go to its owner, not
on screen) tells it to use one where part of a reply is data, instead of a
Markdown table, and only for that part: the rest of the reply stays
Markdown (see [Tools](./tools.md)).

It's part of the reply text, so it works the same for the native agent and
for external ACP agents such as Claude Code or Copilot: the agent writes a
fenced code block with the language `ui` holding JSON that describes what to
show, and the transcript renders it with the app's own components instead of
showing the code. For example:

```ui
[
  {"type": "table", "columns": ["Model", "Latency (ms)"],
   "rows": [["A", 320], ["B", 610]]},
  {"type": "chart", "title": "Latency", "labels": ["A", "B"],
   "series": [{"name": "Latency", "values": [320, 610]}], "unit": "ms"}
]
```

The block is one node or an array of nodes shown top to bottom. The node
types are `table` (string or `{key, label, align}` columns; rows as arrays or
objects; click a header to sort), `chart` (`bar` or `line`, `labels` and up
to eight `series`), `stats` (stat tiles with an optional change and tone),
`keyValue`, `list`, `progress`, `badge`, `status`, `heading`, `text`,
`divider`, `callout`, `code`, `card`, `tabs`, `stack` (vertical or
horizontal) and `choices`. Tones are `neutral`, `info`, `success`, `warning`
and `error`. The full field list is in `packages/core/src/text/uiSpec.ts`, which validates
it, and in the built-in `rich-replies` guide (`crates/core/guides/rich-replies.md`)
that agents read with `read_guide` before writing a block; the two are kept
in sync, and a test checks the guide covers every node type.

- **Safe by construction.** The JSON is data only. Nothing in it runs: there
  are no scripts, HTML, styles or links to load, and the agent can't reach
  anything beyond the fixed set of components above. Size limits (nesting
  depth, node, row and point counts) keep a runaway block from slowing the
  transcript down.
- **While streaming**, a `ui` block whose closing fence hasn't arrived yet
  shows a small "Rendering view…" placeholder rather than half-written JSON.
- **Invalid blocks degrade gracefully.** Bad JSON, an unknown node type, or a
  wrong field (for example a chart series with the wrong number of values)
  shows the block's raw source with a one-line note saying what's wrong. A
  block left unclosed when the reply ends is still rendered if its JSON is
  complete. If a valid block somehow fails while rendering, the same raw
  fallback appears instead of breaking the transcript.
- **Choices send a message.** A `choices` node shows buttons; clicking one
  sends its message (or its label) as your next message, exactly as if you
  had typed it. The buttons are disabled while a reply is running, and once one is picked.
- **Copying gives readable text.** The message's **Copy** button replaces
  each valid `ui` block with a plain-text version — tables and charts become
  Markdown tables, stats and key/value items become lines, choices become a
  list — so pasting it elsewhere reads naturally. Invalid blocks are copied as
  written.

Rich blocks render anywhere the app shows an agent's Markdown, including
sub-agent results and task descriptions; the choice buttons only work in a
thread transcript. The renderer is `packages/ui/src/primitives/UiBlock.tsx` (Astryx components
throughout) with a small SVG chart in `packages/ui/src/primitives/Chart.tsx`, since Astryx
has no chart component; both have Storybook stories.

## Send, stop, and queue messages

Press **/** from anywhere in the app, when you aren't typing in a field, to
jump to the message box (also **Focus message box** in the command palette).
While the box is empty and not focused, a dimmed **/** key at the end of its
first line shows the shortcut. It doesn't type the `/`; see
[Keyboard shortcuts](./ui-shell.md#keyboard-shortcuts) for where it applies.

### Quote part of the transcript

Select text anywhere in a thread's transcript, in your messages or the
agent's, and a small **Quote** button floats above the selection (below it
when there's no room above). Click it, or press **R**, to put the selection
in the message box as a Markdown quote: `> ` before every line (a blank line
becomes `>`), then an empty line, with the caret under it ready for your
reply. It goes in at the box's caret as its own paragraph: one empty line
before it (unless it's at the very start of the box) and one after it,
counting the newlines already there, so a caret in the middle of a line
splits that line around the quote and an existing blank line isn't doubled.
The caret lands at the start of whatever follows the quote, and the
selection is cleared. The quote is the
selection's plain text (`Selection.toString()`, trailing whitespace
trimmed, and the zero-width spaces code and shell output blocks pad empty
lines with dropped), not a Markdown copy of the formatting. A selection
across several messages takes the thread's own labels in between (times,
"Worked for …") along with it, as the browser's plain text does.

The button shows once you let go of the mouse, follows the selection while
the transcript scrolls, and goes when the selection is cleared, scrolls out
of view (above the transcript or under the message box) or you press
**Esc** (which clears the selection). A selection outside the transcript
(the message box, the side panel's other tabs, the editor) doesn't show it.
Every thread gets it, a side thread or the board's project thread included; the
quote goes into that thread's own message box.

Beside it, every thread but a side thread also shows a **Side thread** button
(or press **S**): it puts the same quote in the message box of this thread's
open [side thread](#side-threads) (the one showing, else the newest) and brings
its tab forward, or opens a new side thread for it when none is open.

`QuoteSelection` (`packages/ui/src/thread/`; `features/thread/containers/`
binds its shortcuts), mounted inside `ThreadView`'s
transcript element, watches `selectionchange` (and scroll and resize) and
measures the selection's range against that element and the composer's
inset (`COMPOSER_INSET_VAR`). The transcript is virtualized, so rows scrolled
far away unmount; a selection whose nodes go with them collapses, and the
button goes with it. The buttons are `secondary` `sm` Astryx `Button`s with a
`ButtonKbd` key hint, joined in one Astryx `ButtonGroup` (both act on the
same selection, which is what a group is for: one connected control, one Tab
stop, arrow keys between them; `elevation="low"` gives its shadow), on an
opaque popover-coloured backing (the frosted buttons alone are see-through
over the transcript's text), in a fixed-position `useLayer` (top layer, so the
transcript's overflow doesn't clip it), animated in and out with
`useAnimator`; `mousedown` on it is prevented so the click keeps the
selection and the focus. The text is taken when the selection settles, and
`ThreadView` hands it to `ThreadComposer` as its `quote` prop (a new object each
time, cleared through `onQuoteInserted` once it's in, so a remount or a dev
hot reload can't insert it twice), which inserts `insertQuote`'s result (`packages/core/src/text/quote.ts`) at the
message box's selection and focuses the box. **R** and **Esc** are the
`quoteSelection` and `dismissQuote` shortcuts, handled by `QuoteSelection`'s
own `useShortcuts` only while its button shows, so no other thread or
`ShellCommands` claims them. The Side thread button (`quoteInSideThread`, **S**)
is there when `ThreadView` passes `onSideThread`, which it does unless it's a
side thread: the store's `quoteInSideThread` (`panelSlice.ts`) picks the side
thread tab (or opens one), activates it, and parks the text by its side
thread id in `sideThreadQuotes` (in memory only). That side thread's
`ThreadView` takes it as its `quote` as soon as it's mounted (a new tab once
`threads.open_side` is done) and clears it (`clearSideThreadQuote`), so it goes
in once.

While the agent is working, **Stop** cancels the current user-initiated turn.
An operation already in progress, such as a shell command, may finish before
the stop takes effect.

You can prepare another request while a turn is running. Select **Queue** to
place it after the current turn (or press **Ctrl+Enter**). Queued messages
show as chips in a drawer at the top of the message box and are
[sent together](#send-stop-and-queue-messages) when the turn ends. Each chip
has **Send now** and **×** (remove). Hover a
chip for the whole message. Click the drawer's handle to collapse it to a
summary (**2 Queued messages**) and the summary to open it again, as with
the attachments and review comments drawers.

The queue belongs to the thread and is kept by the backend, not the
thread on screen. Switching to another thread, the board or Settings keeps it,
and when the thread's turn ends what's queued goes out even if you
are looking at something else. This works the same for plain threads, task
threads and the project thread, on native and external agents. Each message
goes with the agent, model and effort that were picked when you queued
it, and carries its attachments. The agent's mode, like AI Leash's permission level,
is the one the thread has when the message goes: a stricter one you picked since
holds for it too, and an approved plan doesn't put it back in plan mode.

- **What's queued goes as one message**, in one turn, as in Claude Code's own
  terminal app: the texts in order, a blank line between them, with all their
  attachments. The thread shows it as one message of yours.
- **Another pick waits.** A message queued with another agent, model, effort or
  mode than the one before it ends that message: it and what follows it go when
  the next turn ends.
- **A slash command goes by itself**, since the agent would take any text after
  it as part of the command.
- **Stop** keeps the queue but doesn't send it when that turn
  ends. What's queued waits for **Send now** or the next turn end.
- **A failed turn** holds the queue too: one that ends in an error, a
  [usage limit](#usage-limits) included, or a message that couldn't be sent.
  What's queued would mostly only fail the same way. It goes on when you press
  **Send now** or send another message, or when a later turn of the thread ends
  without failing, such as the one a usage limit's automatic resume starts. A
  command or `/compact` that finishes meanwhile doesn't send it.
- **Send now** on an idle thread sends at once. While a turn is running, it
  stops that turn and sends as soon as it has stopped, however it ends. It
  doesn't wait for the turn to finish: you asked for it now, and waiting would
  make it the same as moving it to the front. On the first chip it sends what
  would go together anyway; on a later one, that message goes first and by
  itself.
- **Sending a message while the queue is held** (after **Stop**, a failure or a
  restart) sends it together with what's held, in the order you wrote them. If
  they can't all go as one message, the new one goes first, by itself. While a
  stopped turn is still ending, it goes as soon as that turn has ended.
- **After a restart** the queue is still there. Nothing is sent on launch
  (the turn it was waiting on ended when the app quit); it goes after that
  thread's next turn ends, or with **Send now**.
- **A message that's refused** right away, as when no model is picked, goes back
  into the message box it was sent from, before anything typed there since, with
  its attachments. If you've gone to another thread by then, it's there when
  you're back. A new thread that couldn't
  start is a new thread again.
- **A failed send** (the agent was turned off or deleted, an attachment is
  gone, the agent process died) puts the message back at the head of the
  queue. Its chip shows an alert icon and its tooltip says why; messages that
  were going together all go back, as they were. A turn that
  fails once it's running already saved the message, so that error shows in
  the thread as usual and the message isn't queued again. The same goes for an
  agent that can't be started once it has the message. Each holds the rest of the
  queue, as above.
- **Attachments** on a queued message are kept by the startup cleanup of
  unused attachments, however long they wait.

How it works (`crates/core/src/thread/queue.rs`): queued messages are rows in
the `queued_messages` table (`db/queued_messages.rs`), ordered by
`position`. Every message goes this way (`threads.send`), also in an idle thread,
where it's sent at once: a client doesn't have to know whether a turn is running,
which could have changed meanwhile. `queue.edit`, `queue.remove`, `queue.move` and
`queue.send_now` change what waits, and the topic `composer` has the thread's whole
queue, told again after every change. Every turn end, native (`agent_loop`) or ACP
(`acp::process`), goes through `board::messaging::on_turn_end`, which first
asks the queue to send what's next. The user's queued messages go before board
messages waiting for that thread; those wait for the next turn end.
`/compact`, `/clear`, **Retry** and `!commands` don't go through the queue. They
claim the thread while they run, so nothing is sent meanwhile, and the queue goes on
when they're done.

No message is sent twice: what goes is taken off the table in one step under
the DB lock, and `QueueGate` lets only one send per thread be on
its way at a time, from when it's taken until its turn starts
(`thread::turn_started`). Any other trigger in between does nothing. The client
makes each message's id (`clientId`), so one that's sent again, because the answer
got lost, is the same message. A message that went with others is saved with all
their ids (`messages.joined_client_ids`; the item in the thread has the last
one's). `threads.stop` marks the thread held, so the stopped
turn's end sends nothing. A failure marks it too (`thread::turn_ended` for a turn,
native and ACP alike), and that mark stays until one of the above clears it. Send
now on a busy thread moves the message to the head and stops the turn without
Stop's mark. These marks are kept while the app runs: after a restart nothing is
held, and nothing is sent either until a turn ends or you send something.

**Starting a thread** is one call too (`threads.start`, `thread/start.rs`): the
project, the checkout (the main one, a worktree there is, or a new one), what's
picked, and the first message. If anything is wrong with it, there's no thread, and
no worktree either. The client makes the thread's id, so asking twice starts one
thread.

Background follow-up turns caused by a completed sub-agent do not block you
from sending another request. Your message waits its turn and is processed
without interrupting the existing thread.

## Mention files with @

Type `@` in the message box (at the start or after a space) to pick a file
or folder from the thread's working directory — its worktree, for a task thread.
Keep typing to filter: the match is fuzzy over the whole relative path
(`src/app/Ap` finds `src/app/AppShell.tsx`) and ranked as fzf ranks file
paths (`nucleo-matcher`, Helix's port): matches in the file name and at the
start of a folder or word come first, then shorter paths. Each word you type
(space-separated) must match; a capital letter makes the search
case-sensitive. The list skips what `.gitignore` ignores,
and lists folders with a trailing `/`. Use the arrow keys and **Tab** or
**Enter** to pick, or **Escape** to close the list. The pick is written into
the message as `@path` (quoted, `@"my file.md"`, when the name has spaces),
which the box shows as a chip (see [Mentions in the message
box](#mentions-in-the-message-box)). You can point at
lines too, by adding them after the path, `@path:12` or `@path:12-18`, as a
review does (see [Send a code review](#send-a-code-review)). The whole file
is still attached, once, however many times it's mentioned.

You can also right-click a file or folder in the Files tab and choose
**Mention in thread**, or drag it from the tree onto the message box. An open
file's tab works the same way: drag it onto a message box, or choose **Mention
in thread** in its right-click menu. That's for a file in the thread's working
directory; the tab of a file outside it only moves.

When you send, every `@path` in the message that names something inside the
working directory goes to the agent with it:

- **Native agent**: the file's current contents (or, for a folder, a
  listing up to three levels deep) are attached to your message. Each file is
  capped at 100 KB with a note that it was cut, and one message's
  attachments at 400 KB; binary files and anything past the cap go as the
  path only. The attachment is part of the thread history, so a retry
  sees the same snapshot.
- **External ACP agents**: the file is added to the prompt as ACP content —
  an embedded `resource` with its text when the agent advertises
  `embeddedContext`, otherwise a `resource_link` (which every ACP agent
  accepts). The message text still names the path either way.

In the sent message, each mention shows in place as a small badge instead of
the `@path` text: the file's name plus its lines when you gave them
(`AppShell.tsx:12-18`), with the full path in its tooltip. Select a file's
badge to open the file in a tab. If the badge has lines, the editor scrolls
to them and selects them. An `@` that doesn't name an attached file stays as
you typed it. A mention that only appears inside code, where it can't be a
badge, shows as a chip under the message instead.

A just-sent message shows its chips before the host's copy is back. The app
looks up what each token names as it sends (`useMentionLookup`, over
`mentionResolver` and `mentionedIn` in
`packages/core/src/text/mentionChips.ts`): in the threads, shells, Actions,
background terminals, tabs and folders it has at that moment. Nothing is
remembered from the pick or drop that wrote the token, so this holds for a
draft written before AI Leash was reopened, or on the phone.

Under the hood, the stored message ends in an `<ai-leash-mentions>` trailer
naming the paths (and, for the native agent, holding the contents). The
transcript hides it and the thread title ignores it. The picker uses
`composer.mentionable_files`; `crates/core/src/mentions.rs` finds the `@path`s and
writes the trailer. Reading the files and handing them to an agent is the
shared `crates/core/src/file_context.rs` (size caps, `native_block` for the
native agent, `acp_blocks` for ACP), which any feature that attaches files
to a prompt should use. The frontend side (`packages/core/src/text/mentions.ts`,
`useMentionPicker`, `MentionMenu`) mirrors the slash-command menu, and
both are built on `ComposerMenu` (`@ai-leash/ui`): the command
palette's own parts (`CommandPaletteItem`, `CommandPaletteGroup`,
`CommandPaletteEmpty`, `CommandPaletteFooter`) used standalone in the
popover above the input, so their rows, highlight and footer match the
palette's. A file row shows the file's tab icon (`features/tabs/fileIcon.ts`:
code or text; a folder for a directory), its name, then its folder muted and
truncating. The same menu lists threads after the files (see [Mention a
thread](#mention-a-thread)), then [terminals and Browser
tabs](#mention-a-terminal-or-a-browser-tab).

## Mentions in the message box

The message box draws each mention it recognises as a chip in the line of text:
the kind's icon and the thing's name (a file's name and lines, a folder's name,
a thread's title, a task's ID and title, a terminal's name such as **Terminal 2**, a Browser tab's page
title). Hovering shows the kind and the full name: a file's path, a tab's
address. The text underneath is still the token (`@terminal:3f9a2c1b`), so
drafts, the host API and what's sent are the same with or without chips.

A chip is one character to the caret: **←** and **→** step over it,
**Backspace** and **Delete** take it whole, copying it copies its token, and a
pasted token becomes a chip. **Ctrl+Z** undoes all of that. A token you type
yourself stays text until you go on past it, so it doesn't turn into a chip
half-written. A pick or a drop writes a space after the token; if deleting a
chip would leave only spaces in the box, they go with it, so the box is empty
again.

- A thread, task, terminal or Browser tab that's gone (a closed shell or tab, a
  deleted thread or task) is a dashed, muted chip with the handle: **Terminal 3f9a2c1b
  (closed)**, **Thread 8d21e0aa (deleted)**.
- A token the app can't place stays text: an `@` naming no file in the working
  directory, or an ordinary `@word`. So do paths the file tree hides, such as
  `node_modules`.

Names are looked up as the box draws, in what the app has now (its threads,
shells, Actions, background terminals, open tabs and folder listings), not in
anything remembered from the pick or drop that wrote the token. A draft written
before AI Leash was reopened has its chips too. The phone's box draws the same
chips; it has none of the computer's Browser tabs, so those show as **Browser
tab** and the handle.

**Ctrl+click** a chip in the box (**⌘+click** on macOS) to [open what it
names](#open-what-a-mention-names), as you do a link in a
[terminal](./terminal.md). A plain click only puts the caret there, so writing
around a chip never takes you away. The phone has no Ctrl key: a tap there puts
the caret, and chips open from sent messages.

While something you can mention is dragged over a message box (a thread, task,
file, terminal or Browser tab, from a tab, the nav panel, the board or the file
tree), the box shows the chip it would add, dashed, at the caret, or at the end if you never put the caret anywhere else. It isn't in
the message until you drop it, which writes it right there. Move away and it
goes. Over its own box a dragged thread shows no chip: the box says **A thread
can't mention itself**, in the placeholder's place or under what you wrote, and
dropping does nothing. A screen reader hears **Drop to mention** and the name,
once.

The box is a CodeMirror field whose document is the plain message
(`packages/ui/src/composer/messageField/`), with each token from
`mentionTokens` replaced by an atomic widget. What a token names comes from the
app as `resolveMention`: `mentionResolver`
(`packages/core/src/text/mentionChips.ts`) over the desktop's
`useMentionLookup` or the phone's (`apps/mobile/src/useMentionLookup.ts`).
`MentionPill` (`@ai-leash/ui/primitives`) is the chip, in the box and in sent
messages.

## Open what a mention names

Select a mention's chip in a sent message, or focus it and press **Enter**
(**Ctrl+click**, or **⌘+click** on macOS, in the message box), and:

- **A thread** opens, as described under [Mention a thread](#mention-a-thread).
- **A file** opens in the side panel, at the chip's lines when it has them. A
  folder's chip opens nothing.
- **A terminal** shows its tab: your shell's, an Action's output or a background
  terminal's. If there's none, one is opened in the side panel. A shell whose tab
  is beside another thread is shown there.
- **A Browser tab** comes forward, in the thread it's beside.
- **A task** opens on its project's board.

A chip for something that's gone (a deleted thread or task, a closed shell or Browser
tab, a background terminal that ended with the app) is dashed and does nothing.
On the phone, threads, tasks, files and terminals open: a terminal as its own screen,
as from **Terminals** or **Actions**, where the phone's access lets it. Browser
tabs aren't on the phone, so their chips only name them.

In the box, `ComposerView`'s `onOpenMention` is told what was Ctrl+clicked, for
a chip `canOpenMention` allows. In the transcript, threads and files open through
the surface's `onOpenThread` and the host's `openPath`, and a terminal,
Browser tab or task through `ThreadSurface.ResolveTabMention`, which looks each one up
with the same rules as the box's chips (`terminalNamed`, `browserTabNamed` in
`packages/core/src/text/mentionChips.ts`). The desktop's are
`features/thread/openMention.ts` and `containers/ResolveTabMention.tsx`, the
phone's `apps/mobile/src/TabMentions.tsx`.

## Mention a terminal or a Browser tab

To show the agent what a terminal says, or point it at a page you have open,
drag that tab onto any thread's message box. It's written in at the caret as
`@terminal:<handle> ` or `@browser:<handle> `, shown as a
[chip](#mentions-in-the-message-box). The terminal can be one of your shells, an Action's output
tab or a background terminal's tab. **Mention in thread** in the tab's
right-click menu does the same, into the message box you used last. While the
tab is over a message box, the box [shows the chip to
be](#mentions-in-the-message-box), and dropping leaves the tab where it was.

Or pick it from the `@` menu, which writes the same. After the files and threads
it lists, each with its tab's icon and name:

- **Terminals**: the shells of the thread's working directory, the Actions there
  that have output (run since AI Leash was started), and the thread's background
  terminals. A side thread's are its main thread's. A tab needn't be open.
- **Browser tabs**: those open on this thread, in the middle or the side panel.

What you type after the `@` is matched against the names. `@terminal:` lists
only terminals and `@browser:` only Browser tabs (`@term` and `@brow` list all
of that kind too), filtered by what follows. The phone's menu has the
terminals, but no Browser tabs, since it has none of the computer's.

When you send:

- **A terminal**: the agent gets what it shows at that moment. For a shell,
  that's its screen and recent scrollback as plain text (and, under a
  full-screen program, both the program's screen and what was there before);
  for an Action or a background terminal, its status and output. The limit is
  the one of a tool's output (20 KB), for each terminal, keeping the newest
  part. The agent can read it again later with `read_terminal`, and can't type
  into it or stop it. An Action stands for its latest run in the thread's
  working directory.
- **A Browser tab**: the agent is told its title and address, and that it can
  use exactly that tab: it selects it with `browser_tabs` (`tab`), then the
  other browser tools act on it (see [Agents in the
  browser](./browser.md#agents-in-the-browser)). This works for a tab of
  another project too.

Both kinds of agent get the same: the native agent in the message itself,
which the history and a retry keep, and an external ACP agent as a text block
each in the prompt. What a mention opens to the agent lasts as long as the
message that has it: retrying from an earlier message or clearing the thread
takes it away. Only your own messages give it, so a token that another thread
sends, or that an agent writes to its sub-agent, opens nothing.

In the sent message the token shows as a chip with the tab's title, which
[shows its tab](#open-what-a-mention-names) while it's there. A token that names
nothing, such as a tab closed before you sent, stays as text.

A draft's mentions still resolve after AI Leash is reopened. A shell that
hasn't been started since is read from what was saved of it, and a Browser tab
is one the window kept: it tells the backend of every saved tab at startup,
shown or not, and the agent's first use of it opens its page again. What ends
with the app stays text: a background terminal, and the shells and tabs of a
new thread that was never sent.

Under the hood, the stored message gets an `<ai-leash-terminal-mentions>` and
an `<ai-leash-browser-mentions>` trailer, after the thread mentions' and before
the file mentions'. Each names what was mentioned
(`items='[{"handle", "title", "kind", "id"}]'`) and, for the native agent,
holds what the agent got. The transcript and thread titles hide them
(`mentions::strip_trailer`, `splitMentions`), and a user entry carries the
chips' handles and titles (`terminals`, `browsers`). The code is
`crates/core/src/tab_mentions.rs`; a handle is the first 8 characters of the
terminal's or tab's id.

## Insert an emoji with :

Type `:` and at least two letters in the message box (at the start, or after a
space or an opening bracket) to pick an emoji by its shortcode, as on GitHub: `:tad`
offers 🎉 `:tada:`. Matches on the shortcode come first, then on a later word in
it, then on its tags (`:hooray` finds 🎉 too). Use the arrow keys and
**Tab** or **Enter** to pick, or **Escape** to close the list. Typing the closing
colon (`:tada:`) leaves just that one. The emoji itself is written into the
message, not the shortcode. Other colons (`16:30`, `std::vec`) don't open the
list, and neither does a `!` shell command.

The list is the `emojibase-data` package's (Unicode 18), loaded the first time
you type a shortcode (`packages/core/src/text/emoji.ts`): GitHub's shortcodes,
plus Emojibase's own, which also cover the emoji GitHub has none for yet. An
emoji newer than your system's emoji font shows as an empty box. `useEmojiPicker` and `EmojiMenu` in
`packages/ui/src/composer/` are the menu, built on `ComposerMenu` like the other
two.

## Mention a task

Drag a card from a project's board onto any thread's message box, such as the
project thread's, or pick **Mention in thread** in the card's **⋯**. Any task can
be mentioned, with or without a thread, also in another project's threads. It's
written as `@task:<handle> ` (the start of the task's id) and shown as a
[chip](#mentions-in-the-message-box) with its ID, or else `Task 12`, and its title.

When you send, the agent gets the task as `read_task` has it: its status,
priority, size, epic, links, description and threads. All of a message's tasks
share the limit of a tool's output (20 KB). For a task of another project it's
told that its own board tools don't reach that board. Selecting the chip [opens
the task](#open-what-a-mention-names).

The stored message gets an `<ai-leash-task-mentions>` trailer, right after the
thread mentions', with `items='[{"handle", "title"}]'`; a user entry carries them
as `tasks`. The code is `crates/core/src/board/task_mentions.rs`. The apps look a
handle up with `board.find_task`.

## Mention a thread

To point the agent at another thread, drag the thread onto any thread's message
box: the main thread, a task thread, a project thread or a side thread, with or
without a project. It's written in at the caret as `@thread:<handle> `, the
thread's handle being the first 8 characters of its id (the one `list_threads`
shows and `read_thread` and `send_message` take), shown as a
[chip](#mentions-in-the-message-box) with the thread's name. You can drag:

- **A nav panel row**: any thread, task thread or projectless thread, from any
  project, and a project's own row (its project thread).
- **A thread tab**: the Agent tab, the Project thread tab, a side thread or a
  sub-agent's transcript tab.

While a thread is over a message box, the box [shows the chip to
be](#mentions-in-the-message-box). Over the dragged thread's own box it says **A
thread can't mention itself** instead, and dropping there does nothing. The same is
on each source's menu as **Mention in thread** (a nav panel row's ⋯,
right-click or Shift+F10 menu, a project's row included; a thread tab's
right-click menu; a task card's ⋯): it goes into the message box you used last that isn't
the thread's own, or says to open another thread when there's none. The nav
panel's row for the thread (or project board) you have open doesn't offer it.

Or pick it from the `@` menu: after the files, the menu lists the threads
whose title matches what you typed after the `@`, under a **Threads** heading
(the files then get a **Files** one). A thread's row has the thread icon and its
name (**Project thread** or its title); a side thread's
says **Side thread**, muted. It lists only the threads of the project you're
typing in (the nav panel's threads there, done ones too, and its project
thread; for a thread without a project, the other threads without one; a new
thread gets the same list for the project it's for) and
the side threads of the thread you're typing in, never that thread itself.
A side thread's box lists its project's threads the same way. The list
comes from `composer.mentionable_threads` (`db::list_mention_threads`; for a new
thread, which has no id yet, by its project), asked each time the menu opens. Type `@thread:` to list only threads,
filtered by what follows. The threads are matched with the command palette's
fuzzy matcher (`packages/core/src/text/fuzzyMatch.ts`) on their name, most recent first among
equals, and capped at 50 like the files (`MAX_SEARCH_RESULTS` in
`mentions.rs`). Picking one writes its `@thread:<handle> `.

You can also type the token yourself, `@thread:` and a thread's handle:
`compare this with @thread:1a2b3c4d`. The thread can be in any project, or in
none. As with `@path`, the token starts at the beginning of the message or
after a space (`mail@thread:…` isn't one), and punctuation after it is
ignored (`@thread:1a2b3c4d.`).

When you send, each token naming a thread other than this one is resolved the
way `read_thread`'s `thread` is (`messaging::readable`): what `send_message`'s
`to` reaches, or else a sub-agent by its handle. The agent gets a short
summary of that thread, not its transcript, which can be huge:

- a first line, "The user mentioned this thread as @thread:1a2b3c4d.";
- `read_thread`'s header: the handle and title, its kind (a task thread's task
  number and status, the project thread, a side thread, a sub-agent and the
  thread that spawned it, a plain thread), its project, its last activity, and
  whether it's mid-turn;
- the text of its latest agent reply. All the replies in one message share
  one budget, the size limit of one tool output (20 KB): a reply past what's
  left is cut with a note, and once the budget is spent, later mentions
  get no reply;
- a line saying to call `read_thread` with the handle for the full transcript,
  and `send_message` (to "Task 12", "project" or the handle) to talk to it.
  `send_message` can't reach a sub-agent, so for one the line says instead
  that only its owner can message it, with `message_sub_agent`; when the
  owner itself sends the mention, it's given the `sub_agent` (its handle or id) to
  continue it with.

The summaries come after one shared preamble, which also says how to mention a
thread in a reply:

```
The user mentioned these threads; a summary of each is attached. To point the user at a thread in your reply, write @thread:<handle> as plain text, not in backticks: the app shows it as a chip.
<thread-mention handle="1a2b3c4d">
The user mentioned this thread as @thread:1a2b3c4d.
Thread `1a2b3c4d`: "Notes"
Kind: plain thread
…
</thread-mention>
```

The native agent gets the summaries appended to your message, inside the
trailer below, so the history and a retry keep the same snapshot. An ACP
agent gets one text content block per thread, after your text (and the
first prompt's "This thread" block), the first one headed by the preamble. The same path serves both ACP protocol
versions. A token for this thread itself, or for an unknown or deleted thread,
stays plain text and nothing is attached.

In the sent message, each `@thread:<handle>` token naming one of the threads it
mentioned shows in place as a small chip instead of the token text: the
thread's icon and its name, **Project thread** or the
thread's title, then its project (**Project thread · *project***) when it isn't
this thread's (a projectless thread's says **No project**). The tooltip has the
full name, and a long one truncates. Selecting the chip opens that thread: a
side thread open in a tab is brought forward there, any other thread is switched
to. A sub-agent's chip has the sub-agent icon and its description (its tab's
title), and its tooltip says **Sub-agent of** the thread that spawned it.
Selecting it switches to that thread, unless it's the one on screen, and opens
the sub-agent's transcript tab there, as the **Sub-agents** tab does (or
brings it forward if it's already open). A thread deleted since shows as a
dashed, muted **deleted thread** chip. A
token the backend didn't resolve (this thread itself, an unknown thread) stays as
typed, and one that only appears inside code shows as a chip under the
message, like a file mentioned there.

Under the hood, the stored message gets an `<ai-leash-thread-mentions>` trailer
right after the text, before any `<ai-leash-mentions>` one:
`<ai-leash-thread-mentions ids='["<full id>", …]'>…</ai-leash-thread-mentions>`. It
names the threads' full ids and, for the native agent, holds the summaries.
The transcript hides it (`splitMentions` in `packages/core/src/text/mentions.ts`
returns the ids as `threads`), and so do the thread title, `read_thread` and a side
thread's `read_main_thread` (`mentions::strip_trailer` strips both trailers). A
summary line that starts with `<ai-leash-` is indented by a space, so a
reply quoting a trailer can't be taken for one. The code is
`crates/core/src/board/thread_mentions.rs`, which shares
`read_thread`'s header (`board/read_thread.rs`).

Dragging works like this, for threads and for the other tabs a message box takes
([files](#mention-files-with-), [terminals and Browser
tabs](#mention-a-terminal-or-a-browser-tab)): every mounted composer registers its dock as a drop target in
`apps/desktop/src/lib/threadDrop.ts` (`useThreadDropTarget`), and each drag reports
its pointer there:

- A nav panel row is an HTML5 drag carrying `THREAD_DRAG_TYPE`
  (`application/x-ai-leash-thread`, the full thread id) and the token as
  `text/plain` (`threadDragSource`). Window `dragover`/`drop` listeners, added
  for that drag only, find the composer under the pointer, so the drop lands
  there rather than as the message box's own text drop.
- A file-tree row is an HTML5 drag too, handled the same way: `FilesPanel` says
  which path is dragged (`onDragMention`, `dragFileMention`), as a drag's data
  can't be read until it's dropped.
- Tabs and task cards drag with dnd-kit, and the board has a `DndContext` of
  its own that the composers aren't in, so the composer is not a dnd-kit
  droppable. `TabDndProvider` and `BoardView` call `moveMentionDrag`/`endMentionDrag`
  from `onDragMove`/`onDragEnd` with the pointer; a drop on a composer skips the
  tab's or card's own move. A tab that a message box takes (`tabMention`) moves
  into the other area on drop instead of as soon as it crosses over, as other
  tabs do: moving it at once would make it that area's selected tab and change
  what's under the pointer. A placeholder in that area's strip shows where it
  will land (see [Moving
  tabs](./ui-shell.md#moving-tabs-between-the-thread-area-and-the-tool-panel)).

A composer under the pointer is told the token a drop would write
(`dropMentionText`), and `ComposerView` passes it to the message box as `drop`:
the ghost is a CodeMirror decoration, not part of the document, drawn with
`MentionPill`. A thread's token is `threadMentionText`
(`packages/core/src/text/mentions.ts`; its length matches
`messaging::HANDLE_LEN`), and `useMentionPicker`'s `insertMention` writes it in
(`insertMentionAt`).

The chips: `splitInlineMentions` (`packages/core/src/text/mentions.ts`) takes the message's
`threads` ids besides its file `mentions` and cuts out each `@thread:<handle>`
token whose handle is a whole id or the start of one (six characters at least,
like `messaging::looks_like_handle`; any case), checked before a file's
`:12` lines so an all-digit handle isn't taken for one. `Markdown` turns
those into `threadmention` elements, drawn through `ThreadMentionBadgeContext`
(`packages/ui/src/primitives/markdownContexts.ts`) by `ThreadMentionChip`
(`packages/ui/src/thread/`). The desktop app looks up the name for it
(`containers/ResolveThread.tsx`) with `useThreadSource` (`features/thread/hooks/useThreadSource.ts`, over the
pure `threadSourceLabel` in `packages/core/src/text/threadSource.ts`), the same hook
the **Message from** line's sender (`FromThread`) uses. It takes the thread's row
if the window has it, a side thread's too, and otherwise asks the host
(`useFoundThread` in `data/threads.ts`, `threads.find`): it may be a thread that
was done long ago, or a sub-agent, which comes with its description and
its owner; the owner's project is the sub-agent's. It calls the thread
deleted only once the host has found nothing. The lookup is refreshed when a
sub-agent starts or finishes, or it or its owner is deleted. "This thread's project" is the transcript's
(`TranscriptProjectContext`, provided by `ThreadView`), else the open thread's.
Opening goes through `showThread` (`features/thread/showThread.ts`), which for a
side thread or a sub-agent waits for `openThread` on the thread it belongs to and
then opens its tab there. The chip and
`showThread` are meant to be reused by Markdown thread links (Task 147). A
just-sent message gets its chips as a file's mention does (above).

### Threads an agent names

The agent can point you at a thread the same way. The summary of a mention
and `read_thread`'s header tell it to write `@thread:<handle>` as plain text, and
in its reply (a sub-agent's transcript and a message from another thread too)
each such token shows as the same chip, which opens the thread. The token rules
are the ones above: at the start or after a space, a hex handle of at least
6 characters, trailing punctuation left as text. Agents often put ids in
backticks, so an inline code span that holds exactly the token
(`` `@thread:1a2b3c4d` ``) becomes a chip too. Fenced code blocks, a code span
with anything else in it, and link text are never touched.

Nothing lists the threads a reply names, so the app resolves each handle itself
(`useThreadHandle`), the way the backend does: a thread the window has
(any project's, or a side thread) whose id starts with the handle,
or else what the host finds by its id's start (`threads.find`). That lookup is cached per handle with React
Query, so a streamed reply re-rendering its chips asks once. A handle that
matches no thread, or more than one, stays exactly as written, as text or as
code. Only agent-written text gets this: your own message's chips are still
just the threads its trailer lists.

Under the hood, a remark step (`remarkThreadMentions`,
`packages/core/src/text/threadMentionTokens.ts`) marks each candidate token, and
`Markdown` draws it through `ThreadMentionContext`, which the transcript
(`ThreadTranscript`) supplies and a user message's bubble turns off. Without a
provider (a file's Preview, the task dialog) tokens aren't looked for.

## Attach images and files

`@` mentions only reach files inside the working directory. To add anything
else, such as a screenshot, a log from elsewhere on disk or a file from your
Downloads folder, attach it:

- **Paste** into the message box: an image on the clipboard, or files copied
  in your file manager.
- **Drop** files from the OS anywhere on the message box's dock.
- Select the **paperclip** button in the box's footer to choose files in the
  system file dialog.

Attached files show in the drawer at the top of the box before you send:
images as thumbnails, other files as a chip with their name and size. Each
has a remove button. The drawer collapses to a summary (**3 Attachments**)
from the handle at its top and opens again from the summary (Astryx's
`ThreadComposerDrawer` with a `count`); dragging files over the dock opens it
so the drop target shows. A new batch of attachments starts open. You can send a message that has attachments and no
text. The same chips show under the sent message. Select an image to view it
in a lightbox with zoom that steps through the message's images. The window
dims, and the image shows at up to its natural size, within a box of
`max(70vw, min(92vw, 720px))` by `max(90vh, min(96vh, 560px))` including
its caption. The viewer opens at once; an image whose bytes haven't loaded
yet says so in its caption, and one that can't be read (its stored copy is
gone, say) shows the error there instead. Select a file to **Open** it with the system's default app, or **Show in
folder** to reveal it in the file manager. A file's tooltip shows its
original path and size.

Each attachment is one of three kinds, decided from its bytes:

- **Image** (PNG, JPEG, WebP, GIF): an image over 2048 px on its long edge or
  over 5 MB is downscaled and re-encoded until it fits 5 MB, and a photo its
  camera stored sideways is turned upright then. A GIF is never
  re-encoded, so one over 5 MB is refused.
- **Text**: anything that decodes as UTF-8, such as source, logs, Markdown,
  JSON or CSV. Only the first 1 MB is kept, and the chip turns yellow with a
  warning when the file was longer.
- **Binary**: anything else is kept as a reference (path, mime type and size)
  without its contents. It's copied when it's 50 MB or smaller, so you can
  still open it later.

Each file is copied into the app's own `attachments` folder (next to the
database, under `~/.config/ai-leash`) the moment you add it, so the transcript
keeps working after the original moves or is deleted. A pasted image has no
path, so that copy is all there is.

How the agent receives attachments depends on its kind. A native agent
(Ollama or OpenAI-compatible) gets them with the message they were attached
to:

- **Images** go as images: an `image_url` content part holding a `data:` URL
  for an OpenAI-compatible host, an entry in the message's `images` for
  Ollama.
- **Text files** are added to the message as a fenced code block labelled
  with the file's path (its name, for pasted text). When the file was cut to
  1 MB, a note after the block says so.
- **Binary files** become a line naming the file's path, mime type and size,
  so the agent can use its own file tools on it.

When the picked model can't see images, a warning above the message box says
so while images are attached. Those images are then sent as a line naming
their path, like a binary file, instead of being dropped. Ollama reports
vision through `/api/show`. An OpenAI-compatible host can't be asked, so the
first image goes through as an image. If the host turns it down (a 4xx that
mentions images), the turn is sent again with path lines, and the model is
remembered as non-vision for the rest of the run, which also shows the
warning. `/compact`'s summary call always gets the path line for an image.

Attachments are read from their stored copies each time a request is built,
and they're stored on their message, so a resumed thread replays them in its
history like the first turn did. A copy that has gone missing is sent as a
line saying the file is no longer available.

An ACP agent gets each one as a content block after the
message text, in the richest form it advertised in `initialize`'s
`promptCapabilities`:

- **Image**: an `image` block (base64, with a `file://` uri to the stored
  copy) if the agent advertises `image`. If it doesn't, the composer won't
  take images for that thread: one you add is dropped with an error, and the
  paperclip's tooltip says so. Before the agent has connected, images are
  let through and go as a `resource_link` if it turns out not to take them.
- **Text**: an embedded `resource` with the file's text (and a note if it
  was cut at 1 MB) if the agent advertises `embeddedContext`, otherwise a
  `resource_link`.
- **Binary**: an embedded blob `resource` if the agent advertises
  `embeddedContext` and the stored copy is 5 MB or smaller, otherwise a
  `resource_link`.

A `resource_link` points at the stored copy (or, for a binary file too big to
copy, the original) with a percent-encoded `file://` URI, plus its name, mime
type and size. It's the baseline every ACP agent accepts. An attachment whose
file is gone from disk is left out.

An image an ACP agent sends back in its reply (an `image` content block in
`agent_message_chunk`) is staged like a pasted one and shows under that
message as an image chip.

Under the hood, `crates/core/src/attachments.rs` stages each file as
`<attachments>/<id>/` (the copy plus a `meta.json` holding its `Attachment`).
It does this through `stage_attachment_path` or `stage_attachment_bytes`, two
commands of the window's own; the
latter takes the raw file as the request body, with the name in an
`x-attachment-name` header. A client elsewhere sends a file in pieces instead
(`uploads.start`, `piece` and `finish`, `crates/core/src/uploads.rs`), and gets the
same attachment. `uploads.discard` drops one that won't be sent, and what a phone
hasn't sent whole goes once it has no connection any more. An attachment says
if it was changed on the way in (`isDownscaled`, `isTruncated`). `threads.send` takes
the ids, loads the files and passes them to `Backend::send`. They're stored with the user message as
`ThreadMessage::attachments`, in the `messages.attachments` JSON column, and
told with its item (`Attachment` in `crates/protocol`). That field isn't serialized into a provider
request: `provider/wire.rs` builds each provider's message list from it,
and also holds the per-model vision cache. `ModelClient::supports_vision`
answers from that cache (asking Ollama when it has no answer yet), and
`agents.sees_images` passes it to the message box
(`useSeesImages`, `NoVisionBanner`). At startup,
`attachments::sweep` removes staged attachments that no message or draft
references and that are more than a day old (removed chips, deleted threads).
Thumbnails and the viewer load an image's stored copy over Tauri's asset
protocol (`convertFileSrc(path)`), so the webview loads, decodes and
caches it natively and both share one URL. The protocol is on in
`tauri.conf.json` with an empty scope; `lib.rs`'s setup allows only
`attachments::root()`, so nothing else on disk is reachable through it. The
URL is in the `<img>` from the first render, and the thumbnail's 64×64 box is
fixed from the start, so nothing in the transcript changes height as images
load. A background `decode()` turns a failed read into an error in the
chip's tooltip and the viewer's caption.
`open_attachment` opens or reveals the file (the original when revealing, if
it still exists, else the copy). On the frontend, `useAttachments` owns the
composer's list along with paste, drop (Tauri's `onDragDropEvent`, hit-tested
against the dock) and the dialog. `AttachmentChips` renders the chips in both
places. Queued messages carry their attachments too.

For ACP agents, `acp/attachments.rs` builds the blocks (`prompt_blocks`, with
`PromptCaps` read from `initialize` in `process.rs`) and stages the agent's
images (`stage_agent_image`). `AcpCommand::Prompt` carries the attachments
next to the `@path` files. An agent without the `image` capability has
`refusesImages` in the topic `composer`, which `useThread` turns into
`imagesUnsupportedReason` for the message box. In `events.rs`, an image goes on
the open assistant run's `attachments` (`db::set_message_attachments` on its
row) and is emitted on `thread://{id}/attachment`, where `appendAttachment`
adds it to the streaming message. A tool call's image output is summarized
as `[image: <mime>]`.

## Send a code review

You can review the agent's work like a pull request. In a file tab, hover the
line numbers and select the **+** beside a line to comment on it, or drag the
**+** up or down to comment on a range of lines (see
[Comment on lines](./editor.md#comment-on-lines)). The same works on the lines
in the [Diff tab](./ui-shell.md#diff). Comments are drafts: they
belong to the thread the file is open in and are kept until you send
them, even across restarts. [Your phone](./mobile.md#what-changed) shows the same ones,
and can add to them.

Draft comments show as chips at the top of the message box, one per comment,
labelled with the file and lines. Select a chip to open its file, or its
**×** to delete the comment. **Send review (N)**, beside Send, posts every
comment as one message, grouped by file: each comment is the file tagged at
its lines, like `@src/app/AppShell.tsx:12-18`, followed by your comment.
Whatever you've typed in the message box goes with it as an overall note.
The code itself isn't pasted in. Each commented file goes with the review
once, the way [`@` mentions](#mention-files-with-) attach files: its
contents for the native agent and an ACP resource for external agents. In
the sent message, each comment's heading shows its file and lines as a badge
(`AppShell.tsx:12-18`); select it to open the file at those lines. There are
three exceptions, which quote the code
they're about: an outdated comment (see below), since its lines now say
something else; a comment on a line the change removed, which the file no
longer has; and a comment on a file outside the thread's working
directory, which can't be attached and is named by its plain path and lines.
Once it's sent, those comments are cleared.

A comment follows its code. If the lines it's on move (say, the agent adds
code above them), it moves with them. If they change, the comment is marked
outdated, stays at its original line, and is sent flagged as outdated with
the code as it was when you commented.

Send review waits for the agent's current turn to finish, like Send.

Under the hood, AI Leash keeps the comments in its database
(`db/review_comments.rs`), so every window or device that shows the thread has
the same ones (the topic `review_comments`). `review.rs` works out where their
lines are now, and says so again when a commented file changes. Sending a review
is `threads.send` with the comments' `commentIds` and the overall note: the host
writes the message from the comments it has, all of each, as a phone may only
have been shown the beginning of a long one (`isCut`, which it can't edit
either). They're gone in the same step that queues the message. If one of them
was sent or deleted elsewhere in the meantime, nothing is sent, so no comment
goes out twice; nor does one that's gone come back when a client says again that
it was left.

## Retry or regenerate

Use **Retry** on the last message when a response was incomplete, incorrect,
or worth trying again with the same request. AI Leash removes the previous
answer and any tool results after the last user message, then runs that
request again. It does not duplicate your message.

Retry is available only for the latest message, because retrying an older
turn would make the later conversation ambiguous. It is available for the
native agent. External ACP agents keep their own conversation state, so
AI Leash does not offer truncate-and-regenerate for those sessions.
The topic `composer` says whether a thread's agent has it (`canRetry`, and
`canCompact` for `/compact`).

## Context and token usage

When usage information is available, the message box's footer, just left of
the send button, shows a small ring of how much of the selected model or
agent's context window the latest turn used, and the percentage next to it
("62%"), or the tokens used when the window's size is unknown. Hover or
focus it to see the used tokens, total context size and a bar of the
percentage. It shows only context: what the thread has spent is on its row's
hover card in the nav panel ([Usage reporting](#usage-reporting)).

This is a snapshot for the latest request, not a lifetime token counter.
Because the conversation is included in later requests, the prompt portion
reflects the history the agent had to process for that turn. Some
OpenAI-compatible providers do not report a context size, so for them it
shows the tokens used without a percentage or total. Counts read as `950`,
`1.2k`, `200k`, `1M` or `1.5M`.

Rust keeps each thread's latest figure in memory
(`AppState::context_usage`, `thread/usage.rs`) for as long as the app is open,
and never writes it to disk. Both backends record it there: the native loop
after each model response, and ACP on the agent's `usage_update` (on v2 a
field it leaves out keeps its last value). An ACP v2 agent's
`usage_update.cost`, the session's cumulative cost as the agent estimates
it, rides along on the same record as `cost` (`{ amount, currency }`), and
feeds the usage ledger (below). Each record
also goes out live with the thread's `info`. Because the figure lives in Rust,
a thread that reported usage while it was off screen (a background task thread,
a queued send) shows it as soon as it's opened.

Clearing or deleting a thread drops its figure, and its sub-agents'
figures too. The `info` then has none and the indicator hides until the
next turn reports. The built-in `/compact` drops the figure as well, since it
measured the transcript the summary replaced. Picking a different ACP model
keeps the used-token count but drops the agent's reported window size, which
may belong to the old model, until the agent reports again.

The native agent's `/compact` command can summarize an existing
conversation so you can continue with a shorter context. The summary
preserves important decisions and unresolved work while replacing the
earlier transcript used as context. This command is not provided by AI Leash
for external agents; an external agent may offer its own `/compact` command.

Every compaction is a `compaction` transcript row whose content is the
summary (empty when the agent kept none it could show), and a live
`thread://{id}/compaction` event (`CompactionEvent`: `compactionId`, the
agent's id, `null` for the built-in `/compact`; `summary`). The built-in
`/compact` (`thread::compact`) summarizes the history the model has been sent,
then clears the transcript and leaves one `compaction` row. When a
thread is loaded for a model (`thread::history`), the latest
`compaction` row with a summary stands in for everything before it, as a
user message ("[Earlier thread compacted to save context]" and the
summary), so the native agent picks up from the summary whether the
compaction was its own or an external agent's before a switch; one without
a summary leaves the history as it was. A compaction's summary also counts
as history an agent would lose (`has_replayable_history`).

For how project instructions, memory, and skills contribute context, see
[context and memory](./context-and-memory.md).

## Slash commands

Type `/` in the thread input to open command suggestions. Continue typing to
filter them. Select a suggestion with the mouse, **Tab**, or **Enter**;
**Escape** dismisses the suggestions without removing what you typed.
Commands can include arguments when the suggestion shows an argument hint.

The suggestions are grouped like the command palette: **Built-in** (AI
Leash's own commands) then **Agent** (the connected agent's). Each row is an
icon, `/name`, its description muted, and its argument hint at the end, with
the palette's ↑↓ / ↵ / Esc key hints underneath. `/help` lists the same
groups, plus **Shell** for the `!` escape, in the same rows.

### Commands provided by AI Leash

These commands are handled by the thread view rather than sent as a normal
prompt:

| Command | What it does |
| --- | --- |
| `/clear` | Deletes the current thread's transcript, including its saved sub-agent history. The next message starts a fresh thread. |
| `/model` | Opens the model and agent picker. |
| `/help` | Shows the local commands and any commands advertised by the active external agent. |
| `/compact` | For the native agent, summarizes the conversation and keeps the summary as the starting context for future messages. |

`/compact` is shown only for the native agent. If an external agent
advertises a command with that name, its version is sent to that agent
instead.

### Commands provided by external agents

An ACP agent can advertise its own commands, such as project-specific
shortcuts or workflows. They appear in the same suggestions menu and in
`/help`, with the description and argument hint supplied by the agent.
Selecting one inserts it into the input; sending it passes the command and
its arguments to that agent.

A message that starts with one of the thread's commands (`/review 12`,
`/acc-def`) shows the command highlighted, both in the message box as you
type it and in the sent message's bubble. Only a command the thread actually
has counts — the built-in ones and those the connected agent advertises
(`availableCommands`, `leadingCommand` in `packages/core/src/text/slashCommands.ts`)
— with its name running to the first space, so `/home/me/notes` or a
command the agent doesn't offer stays plain text. In the bubble it's
Astryx's `ThreadTokenizedText` with the command as its token, drawn inline by
`Markdown`'s `command` prop (`remarkLeadingCommand`); `ThreadView` hands the
transcript the thread's commands (`ThreadTranscript`'s `commands`). In the box,
the same neutral fill is a mark on the command's text in the [message
field](#mentions-in-the-message-box).

A built-in command is never sent to the agent as a prompt. Typed while a
turn is running, it isn't queued either (**Queue** and **Ctrl+Enter**
treat it like **Enter**): it stays in the box and the thread says it runs
once the agent has finished the turn. (On an external agent `/compact` is
the agent's own command, if it offers one, and goes to it as a prompt.)

The available list can change when an external agent connects or updates its
session. Built-in commands take precedence when they have the same name. An agent
only says what commands it has once it runs. Until then the list isn't known, which
isn't the same as having none (`commands` is left out of the topic `composer`).

## Usage reporting

ACP turns are added up on a usage ledger (`usage_ledger`, `db/usage_ledger.rs`,
migration 16), linked to the thread and the turn's opening message.
It keeps two kinds of rows:

- **Reported records**, as the agent sent them: `call` (one model call),
  `turn` (the turn as a whole, e.g. Claude Code's per-model `modelUsage`,
  or the idle state's end-of-turn usage) and `session`. Each has the
  engine, model, sub-agent when known, the token dimensions (input,
  output, reasoning, cache read, cache write), a cost in its unit, premium
  requests, AI credits, duration and time to first token, all optional,
  plus a `details` JSON for what has no column (Copilot's premium-request
  multiplier, the call's initiator, the basis of an estimate).
- **One `turn_total` per turn**, which AI Leash works out when the turn
  ends (`acp/ledger.rs`) and the thread's totals add up. Each figure comes
  from one source, so nothing is counted twice: tokens from the standard
  end-of-turn usage, else the turn's records, else its call records,
  per dimension; money from the growth of the standard cumulative
  `usage_update.cost` over the turn, else the records' estimates; premium
  requests and AI credits from the turn's records, else its calls'.
  Permission denials come from the idle state's `_meta` (the agent's own
  count), else AI Leash counts the permission requests refused in the
  turn. Compactions are the completed `compaction_update`s. A turn that
  reported nothing gets no total. Nothing is filled in that the agent
  didn't report: no price tables, no default rates.

Standard ACP is used wherever it has a field. Where it has none, AI Leash's
adapters send a `_sh.pgd.ai-leash/ledger` notification (`{sessionId,
scope, model, inputTokens, …}`; only to a client that advertises
`_meta["sh.pgd.ai-leash"].ledger` in its capabilities, which AI Leash
does) and put the turn's permission denials on the idle state's
`_meta["sh.pgd.ai-leash"].permissionDenials`. Every ledger notification
also shows in the ACP Events panel.

When a turn ends, its figures go out with the message that opened it (its
item's `report`, next to how long it took), and the topic `usage` says that the thread `spent` something, so the views that add threads up read again. The
report shows in the footer of the turn's last reply,
before **Worked for**; a turn with no reply (stopped, or ended on a
refused or failed tool call) is folded whole into its **Worked for** row,
and shows it there instead (on the turn's last such row, when a compaction
or background result split it). The saved transcript brings the reports back. The native agent
and ACP v1 connections don't report to the ledger.

Rows outlive their thread. Each keeps what it belonged to when it was
recorded: the project, the board task (the thread's, or for a sub-agent or
side thread that of the task thread owning it), the owning thread (a
sub-agent's owner) and the agent's registry id (migration 17, which
fills these in for older rows from their thread as it is now). Clearing or
deleting a thread doesn't delete its rows; it marks them `detached_at`.
A thread's own figures — its turn reports and its hover card's spend — count
only its rows that aren't detached, so a cleared thread starts from nothing,
and a row of a turn in flight when the thread was cleared never joins the
next turn. Settings > Usage counts every row, detached or not
(`usage.report`), so a period's or a project's spend doesn't drop when
its threads go. A turn total also names the model the agent's records gave
for its own calls (a sub-agent's model counts toward it), which the
breakdown groups by; an agent without our ledger records leaves it empty.

`usage.of_thread` adds up a thread with its side threads and sub-agents
(`db::owner_usage`), in parts that don't overlap: the thread's own totals
(`own`), its side threads' (`sideThreads`: rows recorded with the thread as their
owner by a `role = 'side'` thread, and those of the side threads' own
sub-agents), each sub-agent's by its thread id,
and the sub-agents' added up — rows recorded with the thread as their owner
by a sub-agent thread. Which of the two a row came from is kept on
the row (`thread_role`, migration v19), not looked up from the
thread, and deleting a side thread or a sub-agent on its own leaves its
rows attached, so its spend stays in its main thread's figures (a deleted
sub-agent leaves the per-sub-agent list, not the total; a deleted side
thread's sub-agents' rows become its main thread's side-thread rows); deleting
the main thread detaches every row it owned. Like the thread's own figures it
counts only rows that aren't detached. The Sub-agents tab shows each sub-agent's, the
nav panel's thread hover card, under **Cost**, the thread's own, its sub-agents'
total and its side threads' total ([ui-shell.md](ui-shell.md)). A turn's end
(a side thread's or sub-agent's too), clearing or deleting a thread and deleting
a sub-agent tell `spent` on the topic `usage`. One follower for the whole app
(`followUsage`) marks those views (and Settings > Usage) out of date,
so they read again now if showing, else the next time they open: the
hover card isn't mounted while it's closed, and would otherwise show what
it read before the side thread's turn.

## Account quota

An ACP agent that advertises the unstable `quota` capability reports its
account's limits as pools of meters (ACP's `QuotaPool` / `QuotaMeter`:
used percent, used / limit / remaining in a unit, the window's length,
the reset time and a status of `ok`, `warning` or `exceeded`). AI Leash
asks `quota/status` once a session is ready (an agent may read its quota
through a session) and takes every `quota/status_update` push
(`acp/quota.rs`). Nothing is filled in or known per vendor; the one field
outside the standard is our extension's `primary` on a meter
(`_meta["sh.pgd.ai-leash"].primary`), which marks the few meters that sum
the account up: the nav panel shows those as bars, in the agent's order.

Each agent's last snapshot is kept with the time it came in, one row per
agent by registry id (`quota_snapshots`, `db/quota.rs`, migration 18), so
it shows after a restart before any session runs. The topic `usage` starts with
them all and tells each new one, with the reset times in epoch seconds whatever
the agent wrote. An empty snapshot means
the agent has no quota data right now (Claude Code before its first event
or read), so it keeps the last one rather than clearing it. Several threads on
one agent share the snapshot: the limits are the login's.

What AI Leash's adapters send: Claude Code a **Plan usage** pool with the
5-hour and weekly windows (both primary) and the weekly window with
overage, a weekly pool per model, and **Extra usage** (its monthly spend
limit in the account's currency, or unavailable with the reason);
GitHub Copilot a pool per quota type with its allowance, **Premium
requests** primary, and its **Additional usage** when allowed or used. Settings > Usage and the nav panel are in
[ui-shell.md](ui-shell.md#usage).

## Usage limits

When an agent's turn fails because you've hit a usage limit (Claude Code's
5-hour or weekly limit, say), the thread shows a warning banner — "Usage limit
reached" — with the agent's own message (which names the limit) and the time
it resets. The banner is the same for every agent, and it is the only
notice: a turn that failed on a usage limit ends without the generic
**Error** banner (`end_turn` in `acp/process.rs` sends `done` instead of
`error` when `on_prompt_error` recorded a limit). By default the
automatic resume is armed straight away: AI Leash sends a resume message for
you once the limit has reset, the banner counts down to it ("resuming in
1:42:07"), and **Don't resume** turns it off for that limit.

**Settings > Thread > Usage limits > Resume automatically when a limit resets**
(`autoResumeOnLimit`, on by default) controls that. Off, the banner asks
each time instead: **Yes, resume automatically** arms the resume, **No**
leaves it to you. The setting applies to limits hit after it changes; a
limit already pending keeps its state. The backend arms it in
`acp/rate_limit.rs`'s `on_prompt_error`, so a limit hit in a thread that
isn't open (a background task thread, a sub-agent) is armed too.

If the limit is lifted before its time (you had it reset, say), **Already
reset** on the banner resumes the turn right away
(`usage.resume_now`), whether or not a resume was armed. The limit
belongs to the agent's login, so every other thread waiting on a limit of the
same agent then does what it would have done at its reset time: one set to
resume does so now, one that still asks offers **Yes, continue**, and one you
declined stays as it is. All get the usual resume message. If the limit still
holds, the turns fail on it again and their banners come back.

The resume message tells the agent the limit has reset for this thread and for
every other thread that uses the same agent, task threads and sub-agents
included, so it doesn't go on believing (from its history before the limit)
that they're still blocked and do their work itself. It names the thread as a
"thread", "task thread" or "sub-agent". A thread's message also says that task
threads resume on their own, but sub-agents that stopped on the limit don't,
so it should continue them with `message_sub_agent`, or spawn new ones,
for unfinished work.

The limit is read from the failed prompt's ACP (JSON-RPC) error rather than
from the wording of the message: ACP's quota-exceeded error (`-32003`) or
error data with `errorKind: "rate_limit"` marks it. The reset time is the
standard `resetsAt` (RFC 3339), else `rateLimit.resetsAt` (epoch seconds).
If an agent leaves both out, the time printed after "resets" in the message is used
instead ("12:40pm", "1am", "13:05", "Sep 17, 3:30am"). AI Leash saves the
pending limit with the thread, so an armed resume keeps waiting if you
switch threads or quit and reopen the app, and later rows in the
transcript (the error itself, board notes) don't hide it. If the reset time
has already passed when you open it, the banner offers **Yes, continue**
instead. The limit ends when a message goes out — your own, a wake from the
project thread, or the automatic resume — or when a turn completes.

What's [queued](#send-stop-and-queue-messages) waits out the limit: the failed
turn holds it, so it neither runs into the limit nor ends the armed resume.
The resume goes straight to the agent, ahead of the queue, and the queue goes
on once its turn has ended well. A resume needs the thread's agent running;
after a restart it goes once the thread is opened.

The banner shows in every thread but a sub-agent: normal threads, the project
thread and board task threads, each with its own timer. A
[phone](./mobile.md#usage-limits) shows it too, and with **Read & write** has the same
buttons. Resuming starts the thread's agent if it doesn't run (`go_on` in
`acp/rate_limit.rs`), as nobody may have the thread open here.

## Connection status and errors

AI Leash checks that the provider selected for the open thread can be
reached, every few seconds while that thread is open. A response means the
host could be reached; it does not guarantee that an API key is valid or that a
particular model is available.

The thread view warns when that check fails. Check the provider's host or base URL, credentials, model
ID, and whether the service is running. For Ollama, the model picker is
populated from the configured Ollama host. For an OpenAI-compatible service,
the model ID is entered manually because model discovery varies between
services.

If an external ACP agent fails to start, check its installation,
authentication, launch command, and PATH. If the agent cannot restore its
previous session, AI Leash offers **Start new session**; this reconnects it
with a fresh agent-side session while retaining the visible saved transcript
for reference.

Every notice about the thread appears as a banner in one stack directly
above the message box, not over the transcript, so it stays next to the
message it affects and never covers messages as you scroll. The stack is
ordered by severity, top to bottom:

1. **Errors** — something broke: a provider or agent error (including a lost
   connection or an agent process that exited mid-turn), and a session that
   couldn't be restored (**Start new session**). Each has a banner of its
   own, which can be dismissed; the same error shows again the next time it
   happens.
2. **Warnings** — something needs a decision or your attention: earlier
   history not shared with the agent, and an agent's usage limit.
3. **Info** — the `/help` command list.

Permission requests and an agent's questions don't go in the stack: they take
the message box's place until you answer (see
[Tools and permissions](./tools.md)). Toasts, used only to confirm that
something happened, appear at the bottom-right corner of the window; a toast
never asks you anything.

## HTML previews

When an agent writes HTML — a UI prototype, a mockup, a small interactive
demo — the thread shows it rendered, not just as code. This is plain reply
text, so it works the same for the native agent and external agents; both
are pointed at it (the native system prompt and the MCP server's
instructions, `tools/guidance.rs`) and read the built-in `html-previews`
guide (`crates/core/guides/html-previews.md`) with `read_guide`, which asks
for one complete, self-contained document in a fenced block tagged `html`.

- **Preview / Code.** A fenced block tagged `html` (or `htm`) gets a
  **Preview / Code** switch in its header. A whole page (it has a doctype,
  `<html>` or `<body>`) or a block marked ` ```html preview ` opens on its
  preview; a snippet opens on its code. While the reply is still streaming,
  the block stays code until its closing fence arrives, then renders.
- **Size.** The preview sizes itself to its content (the page reports its
  height to the app), up to half the window; taller content gets an
  **Expand** button (up to 85% of the window) and scrolls inside the frame
  past that.
- **Open, Save, Copy.** **Open in a tab** shows it in a tab of its own in
  the side panel, beside the thread; **Save as file** writes it wherever you pick in a Save dialog;
  **Copy** copies the HTML.
- **Files.** The agent can open an `.html` / `.htm` file it wrote in a
  [browser tab](./browser.md#html-files) in the side panel with [`open_file`](./tools.md#show-you-a-file)
  (in the editor, if you've set HTML files to open as source). A tool
  call that wrote (or read) one has a **Preview** button on its row, as does
  [the file's own tab](./editor.md#preview-html), which opens that file from the
  thread's checkout in a browser tab there too, with **Reload** to pick up
  later edits and **View source** to open the file in the editor. One that's already open comes forward where it is, even if
  you dragged it to the centre. Its links, CSS, scripts and images
  from the project work there, and so does what it loads from the web: it doesn't
  run in the sandbox below, but as [a page like any
  other](./browser.md#how-html-files-are-kept-apart).

### The sandbox

A preview runs in an `<iframe srcdoc>` with
`sandbox="allow-scripts allow-forms"` and no `allow-same-origin`, so its
scripts run but in an opaque origin: they can't read the app's DOM, storage,
cookies or Tauri globals (any access to `parent` throws), can't navigate the
app, open windows or show modal dialogs. `allow-forms` is only there so a
prototype's own `submit` handler fires. A Content Security Policy is put in
front of the agent's HTML — inline scripts and styles, `data:`/`blob:`
images, fonts and media, and nothing else:

```
default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';
img-src data: blob:; font-src data:; media-src data: blob:;
form-action 'none'; base-uri 'none'
```

So there is **no network**: no CDN scripts or stylesheets, web fonts, remote
images, `fetch`/XHR/WebSockets/beacons, workers or nested frames. That's
deliberate — a preview is a snapshot of what the agent wrote, it never
reaches out (a `<meta>` CSP in the agent's own HTML can only tighten this,
not loosen it). Link clicks that would leave the page are ignored; a page
that navigates itself by script (`location = …`) or a meta refresh is
stopped, with a **Reload preview** button: the app's own policy
(`frame-src` in `apps/desktop/index.html`) keeps frames off the network, and a
load without the preview's bootstrap script is caught. The app's own IPC also needs an
invoke key only the top frame holds, so a frame couldn't call a command
even if it reached the webview's message handler.

The sandbox was checked in Chromium and WebKitGTK (the engine the Linux app
runs on): every one of the above was blocked, with no request reaching the
network, while the page's own scripts, form handlers and height reporting
kept working. The `HtmlPreview` Storybook story's **Sandbox** example runs a
few of the same checks.

## Thread display and persistence

The panel keeps the visible transcript synchronized while a response is
streaming and restores saved messages when you reopen a project. Streamed
text is applied to the transcript once per animation frame rather than once
per chunk, and only the message that is growing re-renders — earlier
messages aren't re-parsed as a reply streams in, however long the
thread. A sub-agent's stream updates only its own row under the
spawning tool call and its own tab, not the owner thread's
transcript.

A streaming reply (or thinking run) is saved to disk while it arrives, about
twice a second rather than on every chunk, and in full when the run ends —
when a tool call or the other kind of output starts, the turn finishes, or
it fails. If the app quits mid-reply, the saved message keeps everything but
roughly the last half second of text. A
thread receives a fallback title from its first request; an external
agent may later provide a more descriptive title.

The system context used for the thread can be opened from the
**System prompt** line at the top of the transcript (click **Show**) when
available. It includes applicable project instructions,
memory, and skills, and is refreshed for subsequent requests so changes to
those resources can take effect without opening a new thread. See
[context and memory](./context-and-memory.md) for details.
