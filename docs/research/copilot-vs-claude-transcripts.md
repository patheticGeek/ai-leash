# Copilot CLI vs Claude Code transcripts

Research for Task 126: why Copilot CLI chats (over ACP) read worse than
Claude Code chats in AI Leash, what of that is ours to fix, and what was
fixed. Done on 2026-12-10 with Copilot CLI 1.0.124 and
`@agentclientprotocol/claude-agent-acp@latest`.

## Sources

- **Stored transcripts**: copies of the prod and dev `history.db` (the app
  keeps them in `~/.config/ai-leash/`, not `~/.local/share/…`, which only
  holds webview data). Prod has 125 Claude Code and 24 Copilot chats; dev
  has 32 and 14. Only copies in `/tmp` were queried.
- **Raw ACP traffic**: a small JSON-RPC probe running `copilot --acp` and
  `claude-agent-acp` in scratch folders, logging every message.
- **Copilot's own session logs**: `~/.copilot/session-state/<id>/events.jsonl`
  holds Copilot's system prompt, tool calls and `task_complete` summaries,
  which showed what the model was told and what it sent.

Paths and repo names below are shortened or redacted.

## Findings

### 1. `Info:` lines are untagged chunks sent while a tool call runs

Copilot sends status lines as ordinary `agent_message_chunk` text. On the
wire the only difference is that they have **no `messageId`**, while every
real reply chunk has one:

```json
{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Info: /tmp/scratch/src/a.js"}}
{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Info: /tmp/scratch/src/a.test.js"}}
{"sessionUpdate":"agent_message_chunk","messageId":"992085b2-…","content":{"type":"text","text":"I created `src/a.js` …"}}
```

They come after a file-create permission is granted and before the create
call's terminal `tool_call_update`, so a tool call is always still running.
Copilot also sends `Info: Operation cancelled by user`,
`Info: Response was interrupted due to a server error. Retrying...` and
`Info: Remote index: queued <repo> for indexing` the same way.

We used to append them to the open reply run, so they were saved as reply
text, sometimes glued to each other or to the next sentence:

```text
Info: ~/…/src/lib/newThreadHints.tsInfo: ~/…/src/lib/newThreadHints.test.ts
Info: ~/…/src/ui/json-viewer.tsxNow wiring in the …
```

Prod has 22 such rows (13 in chats still on Copilot, 9 in chats later
switched to Claude Code). Because a sub-agent's result and the board's
turn-end update quote the *last assistant row*, an `Info:` row could become
the quoted reply.

Claude Code tags every chunk with a `messageId` and never sends untagged
text.

**The catch:** Copilot's autopilot end-of-turn summary *also* comes without
a `messageId`, right after its `Task completion` tool call finishes:

```json
{"sessionUpdate":"tool_call","toolCallId":"call_258e…","title":"Task completion","kind":"other","status":"pending"}
{"sessionUpdate":"tool_call_update","toolCallId":"call_258e…","status":"completed"}
{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Created `notes/todo.md` with a 3-item todo list and verified that the file exists."}}
```

So "untagged means status" alone would hide real replies. The rule that
separates the two is timing: untagged **while a tool call is running**
means status, and untagged with nothing running means reply text.

Testing in the running app also showed the rule can't wait for the
connection to send a tagged chunk first: when a turn on a fresh connection
opens with tool calls, the `Info:` lines arrive before any tagged chunk. A
tagged chunk mid-tool-call still counts as reply text.

### 2. Tool results show "(no output)" when only `rawOutput` is sent

27% of Copilot tool results in prod are "(no output)" (904 of 3,380),
against 2% for Claude Code (269 of 12,124). Copilot's `view` and `read`
calls finish with no `content`, only `rawOutput`:

```json
{"sessionUpdate":"tool_call_update","toolCallId":"call_9db8…","status":"completed",
 "rawOutput":{"content":"hello\n","detailedContent":"diff --git …"}}
```

A failed create keeps its proposed diff in `content`, and the reason it
failed is only in `rawOutput`:

```json
{"sessionUpdate":"tool_call_update","toolCallId":"toolu_01Vu…","status":"failed",
 "rawOutput":{"message":"Parent directory does not exist","code":"failure"}}
```

### 3. Tool titles from `tool_call_update` were ignored (both agents)

Claude Code opens a call with a placeholder and names it in a later
update: `"Preparing file…"` → `"Write hello.txt"`, `"Read File"` →
`"Read hello.txt"`. We only stored the first title, so prod has 208 rows
reading "Preparing file…" and 886 reading "Read File". This isn't specific
to Copilot, but it's the same kind of mapping gap.

### 4. Message boundaries

Both agents send a `messageId` on every reply and thought chunk. The ACP
schema says "a change in `messageId` indicates a new message has started";
we ignored it and split runs only on role changes and tool calls.

### 5. Weak final messages are mostly the agent's own behaviour

Turns with three or more tool calls in prod:

| | Claude Code | Copilot |
| --- | --- | --- |
| Turns | 625 | 150 |
| Median final reply | 1,137 chars | 445 chars |
| Final reply under 120 chars | 8.5% | 18% |

Copilot's own logs explain it:

- Its system prompt says: "Lead with the outcome… then stop—no recap,
  optional extras, offer to continue, or follow-up question" and "stay
  terse for simple confirmations".
- In autopilot mode it ends a turn by calling `task_complete` with a
  `summary`, then echoes that summary as the last message. Of 154
  `task_complete` calls, 11 had summaries under 60 characters, such as
  "Acknowledged.", "Acknowledgment complete.", "Happy to help." and "Sent.".
  Over ACP, the call arrives as a `Task completion` tool call with no
  `rawInput`, so the summary only reaches us as the trailing chunk.

**Copilot does get our instructions.** 56 of the 60 Copilot sessions
started from AI Leash have our bridge `instructions` in their system
message, and all get the first-prompt context block. The gap was that
neither said anything about ending a turn.

## What changed

All of these follow protocol rules, with nothing keyed on the agent's name
(`acp/mapping.rs`):

1. **Status lines**: an untagged text chunk (no `messageId`) that arrives
   while a tool call is running becomes a `status` row. It shows as a **Status** row in the turn's activity,
   never goes to a model as history, and is never quoted as the last reply.
   `resource_link` and embedded `resource` blocks in a reply also become
   status rows (they used to be dropped). Running calls are forgotten on
   each new prompt, so a cancelled turn can't affect the next one.
2. **`messageId` boundaries**: a new `messageId` starts a new message row,
   and live as well (`chat://{id}/message_break`).
3. **`rawOutput` fallback**: a call that finishes without `content` shows
   its `rawOutput` (a string, or an object's `content`/`message`/`output`,
   else JSON). A failed call reads `rawOutput` first and is marked `Error:`.
4. **Tool titles**: `tool_call_update.title` renames the call live
   (`chat://{id}/tool_call_title`) and in the DB (`db::update_tool_call`).
5. **Wrap-up rule**: every chat's guidance, and the first-prompt block,
   now says: "End a turn that did work with a short summary: what you did
   and what's left." To keep the worst-case bridge instructions under 3,000
   characters, the project chat no longer gets the generic board rule (its
   own section already says to plan with `create_tasks`), and a few rules
   were tightened.

Tests in `acp/mapping.rs` replay short update sequences in the shapes the
agents sent: Copilot's `Info:` lines, its autopilot ending and
`rawOutput`-only results, Claude Code's title updates, plus a `messageId`
change, a cancelled turn and a resource link.

## What stays the agent's own

- **How good the final summary is.** We now ask for one; Copilot's own
  "no recap" prompt and its `task_complete` habit can still win, so
  autopilot turns can still end on "Acknowledged.". Rewriting or hiding the
  agent's last message would be a hack.
- **`Info:` lines with no tool call running.** A retry notice such as
  `Info: Response was interrupted due to a server error. Retrying...` can
  come between tool calls. On the wire it looks just like the autopilot
  summary (untagged, nothing running), so it stays reply text. Telling them
  apart would mean matching on the text, which is a Copilot-only rule.
- **Old transcripts.** Rows saved before this change keep their `Info:`
  text and old titles; only new turns are mapped this way.
- **`Task completion` rows.** *Since changed:* the call is now dropped
  (`is_turn_end_marker` in `acp/mapping.rs`). As a tool row it ended the
  turn's work, so the summary Copilot wrote before it folded into
  **Worked for** and only the "Done." echo after it stayed on show.

## `acp-copilot` vs `copilot --acp` (Wave 5)

`packages/acp-copilot` is our own ACP agent for Copilot, built on
`@microsoft/copilot-sdk` 2.0.15 and `packages/acp-core`. It sends the
SDK's events as ACP updates itself, instead of relaying Copilot CLI's own
ACP output. Below, the scenarios above are compared on both sides.

- **Fixture-verified**: the `acp-copilot` side is covered by a Vitest
  replay (`packages/acp-copilot/test/replay.test.ts`). The replay feeds
  recorded SDK event streams (`test/fixtures/*.json`, taken from the SDK
  probes and scrubbed) through the real acp-core agent, over v2 and v1.
- **Needs a live run**: the fixtures don't cover it yet. It has to be
  checked with `node packages/acp-copilot/dist/bin.js` set up as a custom
  ACP agent in Settings.

| Task 126 scenario | `copilot --acp` | `acp-copilot` | Status |
| --- | --- | --- | --- |
| 1. `Info:` status lines | Untagged `agent_message_chunk` text, sent while a tool call runs. `mapping.rs` uses timing to tell these apart from replies | `session.info` / `session.warning` become a v2 `notice`, and are left out of v1. They are never `agent_message_chunk` | Fixture-verified (`text-streaming`, `abort-*`). Not yet checked against the live `Info: <path>` lines Copilot CLI prints after a file create, since the SDK may not emit them at all |
| 1b. Autopilot summary without a `messageId` | Untagged chunk after `Task completion` | Every chunk carries the SDK's `messageId`. The summary is a tagged `assistant.message` | Fixture-verified (all fixtures; each one asserts that no chunk is untagged) |
| 2. "(no output)" results | `view` and failed calls finish with only `rawOutput` | Every finished call has `content`: the file text for `view`; what the shell printed, plus the exit code when it isn't 0; a diff for `apply_patch`; the error message for failures | Fixture-verified (`file-edit`, `read-outside`, `shell-*`) |
| 3. Generic tool titles | "Viewing file", "Running command" | Titled from the start: `` `ls` ``, "Read notes.txt", "Edit hello.txt, notes.txt", "Read /etc/hostname", "Fetch <url>" | Fixture-verified for `bash`, `view` and `apply_patch`. `web_fetch`, `glob` and MCP tools need a live run |
| 4. Message boundaries | `messageId` on reply chunks only | `messageId` on every reply and thought chunk. v2 also sends `user_message` with the SDK's user message id | Fixture-verified |
| 5. `Task completion` tool row | A bare tool call that `is_turn_end_marker` drops | `task_complete` never becomes a tool call | Fixture-verified against a synthetic stream in the probe's shape (`task_complete` was seen in plan-mode and cancel probe runs). Needs a live autopilot run |
| Cancel | Status line "Operation cancelled by user" | `abort()`. A pending permission is settled. Calls still open close as `cancelled`. The idle state reports `stopReason: cancelled`, and the next turn runs normally | Fixture-verified (`abort-mid-tool`, `abort-pending-permission`) |
| Permissions | Copilot's own option ids | Our ids: allow-once / allow-always / reject-once. Allow-always is offered only when the SDK can remember the approval, and its label names the scope ("Always allow `rm` in this chat") | Fixture-verified (`shell-*`, `assisted`) |
| Auto-review | n/a | `assisted` mode. We approve when the judge returns `approve` and ask the user otherwise, with the judge's rationale in the description | Approve path fixture-verified. The ask path is tested with the recommendation edited in the fixture; a real non-`approve` judgement needs a live run |
| Token usage | none | Measured per-call tokens go on the idle `state_update.usage` and the `_sh.pgd.ai-leash/ledger` notification. The premium-request multiplier is typed as `billing`, never as `usage_update.cost` | Fixture-verified |
| Model errors | — | `session.error` → error notice + idle `stopReason: error` | Fixture-verified (`model-error`) |

**`mapping.rs` workarounds the adapter makes unnecessary.** For
`acp-copilot` traffic, these never trigger: the untagged-chunk status
rule, the `rawOutput` fallback, title renames (titles are final at
`tool_call` time, apart from failures) and `is_turn_end_marker`. They stay
in `mapping.rs` for `copilot --acp` and other third-party agents.

**Still open for a live run** (not done here: no live Copilot calls in
this wave):

- The Settings custom-agent check against the built bin.
- `Info: <path>` after file creates. The fixtures don't show whether the
  SDK has an equivalent event.
- Sub-agent events: events with an `agentId` are dropped until Wave 6
  (`subagent_update`).
- `session.info` with `infoType: search_subagent_exploration_guidance`
  fires near the start of most sessions. It now shows as an info notice;
  Wave 6 should decide whether to filter it by `infoType`.
