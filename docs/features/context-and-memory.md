# Instructions, memory, and skills

AI Leash can give the agent useful context beyond the conversation itself. You
can provide standing instructions for a project, let the agent remember
important details, and give it reusable skills for specialized kinds of work.
Together, these features help the agent behave consistently and spend less
time rediscovering how you work.

## AGENTS.md: instructions for a project

`AGENTS.md` is a plain-text instruction file for the agent. Use it to explain
how you want the agent to work in a project and what it should keep in mind
while making changes.

Useful instructions include:

- The purpose of the project and the conventions it follows
- How the project is organized
- Commands the agent should use to check its work
- Rules about formatting, testing, dependencies, or permissions
- Important product, design, or security requirements
- Things the agent should avoid changing

Write instructions as clear, direct guidance. For example, you might tell the
agent to preserve a public API, run a particular test command after changing a
feature, or update the documentation whenever behavior changes.

An `AGENTS.md` at the project level applies throughout that project. You can
also add one in a subfolder when a particular part of the project needs
additional guidance. The more specific instructions add to the broader ones,
so a folder can have its own conventions without repeating everything about
the project.

AI Leash also supports general instructions that apply across your projects.
Use these for preferences such as your preferred writing style or a general
working approach. Keep project-specific details in the project's own
`AGENTS.md`.

The agent reads these instructions as part of its working context. Changes
take effect as the conversation continues, so you can refine the guidance
without having to recreate the project.

## What the agent is told about its thread

Before your `AGENTS.md`, every agent gets AI Leash's own built-in guidance,
in four parts: what AI Leash is, a **This thread** section saying what this
particular thread is for, the rules for its tools (see [Default tools &
permissions](./tools.md#how-the-agent-knows-which-tool-to-use)), and a
one-line pointer to each [built-in guide](#built-in-guides). The
**This thread** section is stated as facts for the one kind of thread it is,
and says nothing about the others:

- **Project thread** (the one beside the board): it coordinates and does
  as little of the work as it can. Changes and any real investigation go
  to task threads (`create_tasks`, `start_task`, `send_message`); it looks
  only enough to scope a task well, and doesn't edit files, run builds or
  tests, or commit unless you ask it to. Task threads it starts report to it
  with `send_message`, and nothing else they say reaches it; you review
  and merge their work.
- **Task thread**: it is Task N (or the task's own ID), with the task's title, and whether it works
  in the task's own worktree and branch (where it commits its work) or in
  the main checkout, or in another worktree it
  [switched to](./tools.md#switch-to-another-worktree). The branch name and worktree path aren't given: the
  agent's working folder is the worktree, and git names the branch. It keeps the task's description current, and when it's done
  sets the task to **Review**, never **Done**, and summarises what it
  changed: if the project thread started the task, as a report to the
  project thread with `send_message`, ending its own reply with one line
  instead of a second summary; if you started it, in its own thread. It changes other tasks only to add links or dependency notes;
  anything bigger, and any blocker, goes to the project thread; work outside the task's scope goes on the
  board as new tasks instead of being done there.
- **Sub-agent**: it's a job for the thread that spawned it, working in that
  thread's worktree or the main checkout, or in another worktree it was given;
  its last message is the result
  (ending with a question if it needs something), that thread may come back
  with a follow-up, and it can't message other threads or start sub-agents
  of its own.
- **Side thread**: it's a throwaway thread for a side question, opened from
  a named thread (the project thread, Task N's thread, or a thread by its title),
  in that thread's checkout. It starts with none of that thread's history and
  reads it with `read_main_thread` when the question needs it, and
  `read_main_thread_turn` only for how a turn's work was done. Nothing it
  says reaches that thread on its own (it messages it with `send_message` to
  `"main"` when you ask), and it only reads the board (see [Side
  threads](./threads.md#side-threads)).
- **Thread without a project**: it belongs to no project, runs in your home
  folder, and has no project instructions, project memory, Actions or
  board. If the conversation turns to a project, it offers to tie the thread
  to it with `attach_to_project` and does so when you agree. Its sub-agents
  and side threads are told they're outside any project, in your home
  folder.
- **Any other thread**: which project it's in, whether it works in a
  worktree of its own or the main checkout, and that it has no role on the
  board.

A thread without a project gets your global `AGENTS.md`, global memory and
global skills, and nothing from the folder it runs in: the home folder
isn't a project, so no `AGENTS.md`, project memory or `.skills` there is
read, and its Actions and board tools are left out (asked for anyway, they
say the thread has no project). The memory tools take only the `global`
scope. The new-thread screen's **The agent starts with** row lists the
same (`composer.starting_context`). In code, `ThreadContext::has_project` (false when the row's
`project_root` is empty) gates `context::build_system_prompt`, the native
tool list (`tools::schema`) and the bridge's (`mcp_bridge::client`).

The native agent's system prompt is rebuilt every turn, so this section
is never lost when a long thread is compacted (unlike a task's first
message, which compaction folds into the summary). External agents
connected over ACP get the same guidance from AI Leash's tool server when
they connect. Because some agents clip or ignore a tool server's
instructions, the first message an external agent gets after each
connect, whether the session is new or resumed, also carries a short
context block: the same **This thread** text, marked as from AI Leash and
not from you, the rule to end each turn that did work with a short summary
(some agents' own prompts tell them not to recap), one line naming the
`read_guide` topics, and the rule to start long-running commands with AI
Leash's `shell` in the background rather than the agent's own background
mode. Later messages
on that connection don't repeat it; a reconnect (the app restarted, or the
agent switched) sends it again with the context as it is then.

An agent that advertises ACP's standard `session.systemPrompt` setup field
(v2) gets the whole guidance there instead, in `append` mode, on every
`session/new` and `session/resume`, and no first-message block. If it also
lists our `systemPromptIncludes` setup field (under
`capabilities._meta["sh.pgd.ai-leash"].sessionSetup`, as AI Leash's own
GitHub Copilot adapter does), the global and project `AGENTS.md` go in too,
and the request's `_meta` says so, so the agent skips its own copy rather
than loading them twice. Memory, Actions and skills stay behind the
bridge's tools either way. This is keyed on what the agent advertises,
never on which agent it is.

The same `_meta` carries `clientProvides` when the agent lists that setup
field too: the bridge tools in this thread that replace the agent's own, so
it turns its own off. Asked in the prompt alone, the model still sometimes
picks its built-in tool (Claude Code took its own `Agent` in 3 of 33 probe
runs; none once it was off). `subAgents` goes out when the thread has
`spawn_sub_agent` (every thread but a sub-agent) and `messaging` when it
has `send_message`, both only with the bridge attached. AI Leash's
adapters then turn off:

- Claude Code: `Agent` (sub-agents); `SendMessage` and `ListAgents`
  (messaging, which reach its own agents and other local Claude sessions).
- GitHub Copilot: `task`, `read_agent`, `write_agent`, `list_agents` and
  the dynamic workflows (sub-agents); `send_inbox` and `read_inbox`
  (messaging). Copilot echoes the change back as a "Disabled tools: …"
  info, which the adapter drops.

How it's built: `crates/core/src/thread_context.rs` reads a `ThreadContext`
(kind, agent, project name and root, and whether it has its own
worktree) from the thread's row — its `role`, linked task and
worktree, and for a sub-agent or side thread the thread that owns it. The backend only
picks the tool rules; the agent isn't told which agent or model it is,
since it knows that itself. One builder,
`tools::guidance::guidance`, makes the text for both kinds of agent from
it: `context::build_system_prompt` folds it into the native system prompt,
and `acp::discovery::mcp_servers_for` passes the context as JSON to the
`--mcp-bridge` process (`AI_LEASH_THREAD_CONTEXT`), which returns it as its
`instructions`. A sub-agent's bridge also leaves the
sub-agent tools out, and only a side thread's lists `read_main_thread` and
`read_main_thread_turn`.
The first-prompt block is `tools::guidance::first_prompt_block`, built from
the same `ThreadContext` (loaded once per connection in
`acp/process.rs`) and the same `this_thread` text; `FirstPromptContext` hands
it to `prompt_blocks` once, as a text content block ahead of your message.
It isn't saved to the transcript, but the ACP Events tab shows it as
`context` on that `session/prompt`. For a `systemPrompt` agent,
`context::acp_system_prompt` builds the text and `acp/connection_v2.rs`
sends it (the ACP Events tab shows its size and whether it carries the
`AGENTS.md` files, not the text); `acp/extension.rs` reads and writes our
namespace's fields.

Both are snapshots: the native one from the start of the turn, the
external agent's from connect time. The `thread_info` tool (see
[tools.md](./tools.md#check-what-its-thread-is-right-now)), offered to every
thread, reads the same facts live, plus the task's status; the always-sent guidance
points at it in one line.

The selected character is separate presentation guidance, not a change to
permissions or tools. It's one of the computer's preferences
(`HostPreferences.character`, changed with `preferences.update`), so background
turns and paired phones have it too (`crates/core/src/character.rs`). A window
that kept a selection in local storage hands it over once, unless the computer
has one already. The native system prompt reads it
each turn and adds nothing when no character is selected. An ACP agent whose
protocol has a setup system prompt (`session.systemPrompt`) gets the
selection there; otherwise it rides on the connection's first prompt as an
AI Leash context block (`CharacterPromptContext` in `crates/core/src/acp/process.rs`), with
an explicit no-character instruction when none is selected, to supersede
older guidance in a resumed session. After that, a block goes with a prompt
only when the selection has changed since the last one sent, so ordinary
turns aren't padded. An external agent owns its history and may not follow that
instruction. Before first migration, background turns have no selection.

## Built-in guides

The longer how-tos for AI Leash's own features aren't in that always-sent
text. They're built-in guides the agent reads with the `read_guide` tool
when it's about to use the feature:

| Topic | Read before |
| --- | --- |
| `rich-replies` | writing a ` ```ui ` block (tables, charts, stat tiles, choice buttons) |
| `html-previews` | showing a prototype or mockup as a ` ```html ` block or `.html` file |
| `board` | planning work as tasks, starting tasks, or finishing one |
| `actions` | running a dev server, watcher or other long-running command |
| `browser` | opening or testing a web page |

They're markdown files in `crates/core/guides/`, compiled into the app with
`include_str!` and listed in `crates/core/src/tools/guides.rs`. Every agent
gets `read_guide`: the native agent as one of its tools, external agents
from the MCP bridge, which answers it itself since it is the same binary.
The guidance names each topic (not only the tool's schema), because Claude
Code only loads an MCP tool's schema when it goes looking for one.

Guides aren't skills: `load_skill` stays for your own project and global
skills.

Why: Claude Code cuts an MCP server's `instructions` off at about 4,096
characters, and with the specs inline the guidance ran past 5,000, so the
end (HTML previews, Actions, skills) never reached it. The bridge's
instructions now give only counts of the project's Actions and skills, with
the tools that list them (`list_actions`; `list_skills` and `load_skill`,
offered when there are skills), and a unit test keeps the worst case — any
thread kind, hundreds of Actions and skills — under 3,000 characters. The
native agent has no such limit, so its system prompt still lists the
Actions and skills in full.

## Memory: useful details that persist

Memory is information the agent records so it can use it again in later
threads. It is useful for details that are easy to forget but helpful
to remember, such as:

- Your preferences for explanations, code style, or collaboration
- The project's architecture and important decisions
- A recurring workflow or release process
- Known constraints, unfinished work, or lessons from earlier tasks

Project memory helps the agent become more familiar with one project over
time. General memory can hold preferences that should carry across projects.

### Where memory is kept

Memory is personal to you and isn't part of the project, so it's kept in
AI Leash's own settings folder (`~/.config/ai-leash` on Linux, the platform's
config folder elsewhere), never in the project where it could be committed:

- General memory: `memory/MEMORY.md`.
- Project memory: `projects/<project>/memory/MEMORY.md`, where `<project>` is
  the project's path with separators turned into `-`, plus a short hash (for
  example `-home-me-code-app-1a2b3c4d`).

A project is identified by its git repository's main checkout, so every
worktree of a repo, and so every board task thread working in one, shares the
project's memory. A folder outside git is identified by its own path.
Development builds keep their own copies (`memory.dev`, `projects.dev`), so
they never change an installed build's memory.

Older versions kept project memory in the project at
`.ai-leash/memory/MEMORY.md`. AI Leash moves that file to the new location the
first time the project's memory is read, unless the new location already has
one. `.ai-leash/actions.json` stays in the project: Actions are shared with
everyone working on it.

In code: `context::memory_path` (location and the one-time move),
`context::project_home` (main checkout via `git::main_checkout`), and
`AppPaths::project_dir` (the folder name).
The agent can update memory when it learns something worth keeping. AI Leash
has no screen for memory: to read or change it, open its `MEMORY.md` file, at
the path under [Where memory is kept](#where-memory-is-kept), and edit it
there. Memory is guidance, not a replacement for source code or project
documentation: keep precise, authoritative information in the project where
everyone can find it.

Because memory is included in the agent’s context on each turn, it can make
better suggestions, follow established preferences, and avoid repeating
questions or mistakes. Only save information that is accurate, useful, and
appropriate to retain. You approve the native agent's memory changes in
the same way you approve other edits; an external agent's `update_memory`
calls are gated by its own permission level instead. For details about edit
permissions, see [Default tools & permissions](./tools.md).

## Skills: reusable expertise

Skills are packaged instructions and workflows for a particular type of task.
A skill might teach the agent how to work with a service, follow a project
workflow, or handle a specialized technical area.

When a skill is available, the agent sees its name and a short description.
It loads the full instructions only when that skill is relevant to the task.
External agents connected over ACP are told how many there are when they
connect, list them with `list_skills` and load one with `load_skill`, both
through AI Leash. Project skills are picked up for them from the
project and general skill folders as of when the agent connected.
This keeps everyday threads focused while making specialized guidance
available when needed.

Skills can be useful when you want the agent to:

- Follow a repeatable process
- Use a particular tool or service correctly
- Apply domain-specific checks and terminology
- Handle a specialized kind of project work consistently

Use a project skill for guidance that belongs to one project, and a general
skill for expertise you want available in multiple projects. A skill should
describe what to do and when to use it; keep permanent project rules and
personal preferences in `AGENTS.md` or memory instead.

Skills complement the agent's normal tools. They provide the instructions for
how to approach a task, while the agent still asks for permission before
operations that can edit files or run commands. See [Default tools &
permissions](./tools.md) for more about those permissions.
