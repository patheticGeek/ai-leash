# Instructions, memory, skills, and agent profiles

AI Leash can give the agent useful context beyond the conversation itself. You
can provide standing instructions for a project, let the agent remember
important details, give it reusable skills for specialized kinds of work, and
describe the roles it can take on as agent profiles.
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

## What the agent is told about its chat

Before your `AGENTS.md`, every agent gets AI Leash's own built-in guidance,
in four parts: what AI Leash is, a **This chat** section saying what this
particular chat is for, the rules for its tools (see [Default tools &
permissions](./tools.md#how-the-agent-knows-which-tool-to-use)), and a
one-line pointer to each [built-in guide](#built-in-guides). The
**This chat** section is stated as facts for the one kind of chat it is,
and says nothing about the others:

- **Project chat** (the one beside the board): it coordinates and does
  as little of the work as it can. Changes and any real investigation go
  to task chats (`create_tasks`, `start_task`, `send_message`); it looks
  only enough to scope a task well, and doesn't edit files, run builds or
  tests, or commit unless you ask it to. Task chats it starts report to it
  with `send_message`, and nothing else they say reaches it; you review
  and merge their work.
- **Task chat**: it is Task N, with the task's title, and whether it works
  in the task's own worktree and branch (where it commits its work) or in
  the main checkout. The branch name and worktree path aren't given: the
  agent's working folder is the worktree, and git names the branch. It keeps the task's description current, and when it's done
  sets the task to **Review**, never **Done**, and summarises what it
  changed: if the project chat started the task, as a report to the
  project chat with `send_message`, ending its own reply with one line
  instead of a second summary; if you started it, in its own chat. It changes other tasks only to add links or dependency notes;
  anything bigger, and any blocker, goes to the project chat; work outside the task's scope goes on the
  board as new tasks instead of being done there.
- **Sub-agent**: it's a job for the chat that spawned it, working in that
  chat's worktree or the main checkout; its last message is the result
  (ending with a question if it needs something), that chat may come back
  with a follow-up, and it can't message other chats or start sub-agents
  of its own.
- **Side chat**: it's a throwaway chat for a side question, opened from
  a named chat (the project chat, Task N's chat, or a chat by its title),
  in that chat's checkout. It starts with none of that chat's history and
  reads it with `read_main_chat` when the question needs it, and
  `read_main_chat_turn` only for how a turn's work was done. Nothing it
  says reaches that chat on its own (it messages it with `send_message` to
  `"parent"` when you ask), and it only reads the board (see [Side
  chats](./agent-chat.md#side-chats)).
- **Chat without a project**: it belongs to no project, runs in your home
  folder, and has no project instructions, project memory, Actions or
  board. If the conversation turns to a project, it offers to tie the chat
  to it with `attach_to_project` and does so when you agree. Its sub-agents
  and side chats are told they're outside any project, in your home
  folder.
- **Any other chat**: which project it's in, whether it works in a
  worktree of its own or the main checkout, and that it has no role on the
  board.

A chat without a project gets your global `AGENTS.md`, global memory,
global skills and global agent profiles, and nothing from the folder it runs in: the home folder
isn't a project, so no `AGENTS.md`, project memory, `.agents/skills` or
`.agents/agents` there is read, and its Actions and board tools are left out (asked for anyway, they
say the chat has no project). The memory tools take only the `global`
scope. The new-thread screen's **The agent starts with** row lists the
same. In code, `ChatContext::has_project` (false when the row's
`project_root` is empty) gates `context::build_system_prompt`, the native
tool list (`tools::schema`) and the bridge's (`mcp_bridge::client`).

The built-in agent's system prompt is rebuilt every turn, so this section
is never lost when a long conversation is compacted (unlike a task's first
message, which compaction folds into the summary). External agents
connected over ACP get the same guidance from AI Leash's tool server when
they connect. Because some agents clip or ignore a tool server's
instructions, the first message an external agent gets after each
connect, whether the session is new or resumed, also carries a short
context block: the same **This chat** text, marked as from AI Leash and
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
field too: the bridge tools in this chat that replace the agent's own, so
it turns its own off. Asked in the prompt alone, the model still sometimes
picks its built-in tool (Claude Code took its own `Agent` in 3 of 33 probe
runs; none once it was off). `subAgents` goes out when the chat has
`spawn_sub_agent` (not a sub-agent or side chat) and `messaging` when it
has `send_message`, both only with the bridge attached. AI Leash's
adapters then turn off:

- Claude Code: `Agent` (sub-agents); `SendMessage` and `ListAgents`
  (messaging, which reach its own agents and other local Claude sessions).
- GitHub Copilot: `task`, `read_agent`, `write_agent`, `list_agents` and
  the dynamic workflows (sub-agents); `send_inbox` and `read_inbox`
  (messaging). Copilot echoes the change back as a "Disabled tools: …"
  info, which the adapter drops.

It also carries `profiles`, the [agent
profiles](#agent-profiles-who-the-agent-is), when the agent lists that
setup field, on `session/new`, `session/resume` and `session/options`
alike (so the agent's `agent` option lists them before the session
exists). They're read from disk at every connect, so an edited profile
applies from the next one. The ACP Events tab shows their names, not their
text.

How it's built: `apps/desktop/src-tauri/src/chat_context.rs` reads a `ChatContext`
(kind, backend, project name and root, and whether it has its own
worktree) from the conversation's row — its `role`, linked task and
worktree, and for a sub-agent or side chat the chat that owns it. The backend only
picks the tool rules; the agent isn't told which agent or model it is,
since it knows that itself. One builder,
`tools::guidance::guidance`, makes the text for both kinds of agent from
it: `context::build_system_prompt` folds it into the native system prompt,
and `acp::discovery::mcp_servers_for` passes the context as JSON to the
`--mcp-bridge` process (`AI_LEASH_CHAT_CONTEXT`), which returns it as its
`instructions`. A sub-agent's or side chat's bridge also leaves the
sub-agent tools out, and only a side chat's lists `read_main_chat` and
`read_main_chat_turn`.
The first-prompt block is `tools::guidance::first_prompt_block`, built from
the same `ChatContext` (loaded once per connection in
`acp/process.rs`) and the same `this_chat` text; `FirstPromptContext` hands
it to `prompt_blocks` once, as a text content block ahead of your message.
It isn't saved to the transcript, but the ACP Events tab shows it as
`context` on that `session/prompt`. For a `systemPrompt` agent,
`context::acp_system_prompt` builds the text and `acp/connection_v2.rs`
sends it (the ACP Events tab shows its size and whether it carries the
`AGENTS.md` files, not the text); `acp/extension.rs` reads and writes our
namespace's fields.

Both are snapshots: the native one from the start of the turn, the
external agent's from connect time. The `chat_info` tool (see
[tools.md](./tools.md#check-what-its-chat-is-right-now)), offered to every
chat, reads the same facts live, plus the task's status; the always-sent guidance
points at it in one line.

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

They're markdown files in `apps/desktop/src-tauri/guides/`, compiled into the app with
`include_str!` and listed in `apps/desktop/src-tauri/src/tools/guides.rs`. Every agent
gets `read_guide`: the built-in agent as one of its tools, external agents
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
chat kind, hundreds of Actions and skills — under 3,000 characters. The
built-in agent has no such limit, so its system prompt still lists the
Actions and skills in full.

## Memory: useful details that persist

Memory is information the agent records so it can use it again in later
conversations. It is useful for details that are easy to forget but helpful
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
worktree of a repo, and so every board task chat working in one, shares the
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
`paths::project_dir` (the folder name).
The agent can update memory when it learns something worth keeping, and you
can review or edit the saved text yourself. Memory is guidance, not a
replacement for source code or project documentation: keep precise,
authoritative information in the project where everyone can find it.

Because memory is included in the agent’s context on each turn, it can make
better suggestions, follow established preferences, and avoid repeating
questions or mistakes. Only save information that is accurate, useful, and
appropriate to retain. You approve the built-in agent's memory changes in
the same way you approve other edits; an external agent's `update_memory`
calls are gated by its own permission mode instead. For details about edit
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
This keeps everyday conversations focused while making specialized guidance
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

### Where skills are kept

Skills follow the [Agent Skills](https://agentskills.io) format, which other
agents read too: one folder per skill, holding a `SKILL.md` (YAML
frontmatter with `name` and `description`, then the instructions) and any
files the skill refers to (`scripts/`, `references/`, …).

- Project skills: `.agents/skills/<name>/SKILL.md` in the project, and in
  any subfolder the agent has worked in, where the deepest one wins over a
  same-named skill further up.
- Your own skills, for every project: `~/.agents/skills/<name>/SKILL.md`.
  A project skill wins over one of yours with the same name.

A skill without a description is skipped, since the agent couldn't tell
when to load it; one without a name takes its folder's. Loading a skill
gives the agent its instructions headed by the skill's folder, so it can
find the skill's other files. Older versions read `.skills/*.md` in the
project and a `skills` folder in AI Leash's settings folder; neither is
read any more, so move those skills into `.agents/skills/<name>/SKILL.md`.

In code: `context::list_skills` and `context::load_skill_body`, with
`frontmatter.rs` parsing the YAML.

## Agent profiles: who the agent is

An agent profile describes a role the agent can take on in a chat: a
tester, a frontend developer, a reviewer. It is one Markdown file: YAML
frontmatter on top, and the instructions for that role as the body.

```markdown
---
name: tester
description: Writes and runs the tests for a change
tools: [Read, Grep, Glob, Bash]
model: sonnet
ai-leash:
  effort: high
  disallowed-tools: [WebFetch]
---

You write tests before you change code, and you run the whole suite
before you say you're done.
```

- Project profiles: `.agents/agents/<name>.md` in the project.
- Your own profiles, for every project: `~/.agents/agents/<name>.md`. A
  project profile wins over one of yours with the same name.

The frontmatter keeps to the fields every agent's own format shares:
`name` (the file's name when left out), `description`, `tools` (the tools
the role may use, as a list or a comma-separated string) and `model`
(`inherit`, as Claude Code's agent files write it, means the chat's own
model). There is no ratified standard for agent files yet (checked
2026-12-20): Claude Code, GitHub Copilot and Gemini each keep the same shape
in a folder of their own, and `.agents/` is the shared root the Agent
Skills guide recommends. What only AI Leash reads sits under one
`ai-leash` key: `effort` (the reasoning effort) and `disallowed-tools`
(tools taken away). Any other key is ignored, so a file written for
another agent still loads. Tool and model names are the agent's own:
`Read` and `sonnet` mean something to Claude Code, not to Copilot.

AI Leash doesn't read the agents' own folders (`.claude/agents`,
`.github/agents`, …), and AI Leash's adapters keep the agents from loading
them: profiles come only from `.agents/agents`.

### Picking a profile

Agents that support profiles offer them as one config option, `agent`:
**Default** (no profile, the agent as it comes), **Planner**, then your
profiles. It can be changed mid-chat. AI Leash's Claude Code and GitHub
Copilot adapters support it; an agent without AI Leash's ACP extension
doesn't get the option. The chat bar doesn't show it yet.

**Planner** is the agent's own plan mode: it writes a plan for you to
approve before it changes anything. It applies on top of the profile you
picked it from, and after the plan is approved the chat goes back to that
profile. When the agent switches into plan mode itself, the option shows
Planner too. A profile of your own named `planner` customizes it: its
instructions, tools and model apply instead of the profile it was picked
from.

What a profile does on each agent:

- **Claude Code**: the profile's instructions join the system prompt
  after AI Leash's guidance and `AGENTS.md`; `tools` becomes Claude Code's
  set of built-in tools (AI Leash's tools stay); `disallowed-tools` are
  turned off; the model applies when it is in Claude Code's model list
  (otherwise a notice says it was kept), and the effort when that model
  has it. Plan mode, model and effort change on the spot; another
  profile's instructions and tools need Claude Code to start again on the
  same session, which keeps the history and happens after the current
  turn if one is running. Profiles with a description are also Claude's
  own sub-agents, except in chats where AI Leash's sub-agents replace
  them.
- **GitHub Copilot**: each profile is a Copilot custom agent, and the
  selected one is active for the turns that follow. `disallowed-tools`
  don't apply (Copilot's custom agents have no deny list). A custom agent
  can bring its own model, which the model picker then shows.

How it's built: `profiles.rs` reads the files (with `frontmatter.rs`),
and `acp/connection_v2.rs` sends them in our `profiles` setup field to an
agent that lists it (`acp/extension.rs`), never by agent. The `agent`
option, Default and Planner live in `packages/acp-core/src/profiles.ts`;
each adapter maps a selection onto its SDK (`packages/acp-claude/src/
profiles.ts`, `packages/acp-copilot/src/profiles.ts`).
