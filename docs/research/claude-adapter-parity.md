# `acp-claude` vs `claude-agent-acp` (Wave 7)

Wave 7 makes `packages/acp-claude` (on `@anthropic-ai/claude-agent-sdk`
0.3.352 and `packages/acp-core`) the Claude Code preset's default, in place
of the community adapter `@agentclientprotocol/claude-agent-acp` (0.118.1
when this was written, SDK 0.3.347). The rows below are every capability
AI Leash uses with Claude Code today, in the style of the Copilot table in
`copilot-vs-claude-transcripts.md`.

"Fixture" means a Vitest replay in `packages/acp-claude/test`
(`replay.test.ts`, `parity.test.ts`) through the real acp-core agent,
over recorded SDK message streams (`test/fixtures/*.json`, from the SDK
probes in `playground/sdk-probes/runs/claude-*`, scrubbed). "Synthetic"
marks messages written in the SDK's typed shapes (`sdk.d.ts`) because no
probe recorded one. "Live" means a run of the built bin against the
installed Claude Code (2.1.352) with no prompt sent, so nothing was billed.

| Capability | `claude-agent-acp` today | `acp-claude` | Verified by |
| --- | --- | --- | --- |
| Model picker | `model` option from `supportedModels()` | `model` from the same catalog, before any session (`session/options`), from a query that never sends a message; alias rows carry `resolvedModel`, and the model that actually answered is the option's effective value | Fixture (`models.json`, recorded), live (340 ms, no project folder created) |
| Effort picker | `effort` per model | `effort` per model (`supportedEffortLevels`), plus "Default" (Claude Code's own choice, which the SDK doesn't name); a row without effort fields is `unknown`, not guessed; switching to a model without the current level resets it | Fixture |
| Modes | Claude Code's modes (`default`, `acceptEdits`, `plan`, `auto`, `bypassPermissions`, …); starts in `auto` when the model has it | The `mode` picker is the permission level (Ask first = `default`, Auto-review = `auto`, Full access = `bypassPermissions`, decision Q9); Plan is `agent-mode`, as in `acp-copilot`. The mode is always passed explicitly, so Claude Code never picks `auto` on its own | Fixture. **Gap in the desktop**: it shows only the first `mode` option, so Plan can't be picked from the thread bar (same as Copilot) |
| Auto-review per model | Falls back to `acceptEdits` when the model lacks auto mode | A model with `supportsAutoMode: false` refuses Auto-review; switching to one moves the session to Ask first (`config_option_update` + warning notice) | Fixture (synthetic catalog row) |
| Full access | `bypassPermissions` mode | Launched with `allowDangerouslySkipPermissions` only when the level is Full access; turning it on later restarts the query on the same session between turns (Claude Code can't switch to bypass live without the flag); a query that reports `bypassPermissions` otherwise is refused | Fixture |
| Permissions | `canUseTool` → `session/request_permission`; allow-always writes Claude Code's suggestion to `.claude/settings.local.json` (`localSettings`) | Same request with our ids; allow-always keeps Claude Code's rule but scoped to the session (never written to a file), and its label names the rule ("Always allow `echo hi *` in this thread"); a suggestion to switch to bypass is dropped | Fixture (`permission-bash`, recorded options) |
| Denied permission | Deny with a message | Reject → deny with "The user rejected this action." and the turn goes on; a dismissed request (cancel) denies with `interrupt: true` and the turn ends cancelled | Fixture (`permission-deny-*`) |
| Tool titles and results | Real titles, diffs | Real titles from the start (`` `cmd` ``, `Read a.ts`, `Find …`, `Fetch <url>`, `Delegate: …`), Write/Edit as diffs (from Claude Code's `structuredPatch`, or before/after), shell output, `<tool_use_error>` tags stripped | Fixture (`permission-*`) |
| Questions | `AskUserQuestion` → `elicitation/create` | One form per call: a choice (or multi-select) per question plus an optional "Other" text; answers go back keyed by question text, multi-select joined with ", "; decline denies the call and the turn goes on, dismiss denies with `interrupt: true` and the turn ends cancelled | Fixture (`askuser-*`, recorded shapes) |
| Plan mode | `ExitPlanMode` → plan + approval | `plan_update` (Markdown, `_meta` `planApproval` pending, then approved or rejected; the call itself hidden) plus "Approve this plan?" with the plan as its description; approval re-asserts the chosen level (Claude Code itself returns to the pre-plan mode), rejection sends feedback so Claude revises, dismissing the request ends the turn cancelled | Fixture (`plan-approve`, `plan-reject`) |
| To-do list | `TodoWrite` → an ACP `plan` update with one entry per to-do (content, status, priority) | `TodoWrite` → `plan_update` items (content, status, priority "medium" as `claude-agent-acp` sets it) under one plan id, replaced on each call; an empty list is `plan_removed`. The call itself is hidden (a sub-agent's stays a tool call). Claude Code 2.1.x replaced `TodoWrite` with `TaskCreate`/`TaskUpdate`/`TaskList`/`TaskGet`, offered only when named in `allowedTools` (probed on 2.1.352): the adapter names them and rebuilds the list from their results; `claude-agent-acp` (0.113.0) maps them too but starts with the default `tools` preset, so its Claude isn't offered them | Fixture (synthetic) |
| Terminals / background shells | Claude Code runs Bash; a foreground command's output polled with `get_task_output` and a background command's output file tailed into its display terminal (v2 background work), sent as `terminal_output` / `terminal_output_delta` meta on v1 | Claude Code runs Bash; the result is what the shell printed. A foreground command that runs long enough to become a task (`task_started`, `local_bash`, `is_backgrounded: false`, ~3.5 s in) streams its output into its call as `tool_call_content_chunk`, from `get_task_output` every 500 ms, until the result replaces it. A background command is a start notice and an end notice carrying the output tail (`get_task_output` once after its `task_notification`); a foreground command moved to the background (`task_updated`) gets the start notice then | Fixture (`shell-live`, recorded: foreground and background loop with their `get_task_output` reads). **Gap**: a background command's output isn't live (see below) |
| MCP, incl. the AI Leash bridge | `mcpServers` passed through | stdio and http servers passed through as SDK `mcpServers`; calls titled `server: tool`; Claude Code's tool search may defer MCP tools behind a `ToolSearch` call ("Load …") | Fixture (bridge shape) |
| Plugins | Loads the user's Claude Code settings, so installed plugins and skills apply | `settingSources: []` (PLAN.md): Claude Code's settings files, `CLAUDE.md`, hooks and plugins don't load; `--setting-sources=user,project,local` brings them back | Fixture. Deliberate difference |
| Images / attachments | Images as base64, files as `[@name](file://…)`, embedded text as `<context ref>` | The same conversion | Fixture |
| Resume | `resume` | `resume` with every option again; without a model pick the model that last answered in the transcript continues (Claude Code itself falls back to its default); a session that was never prompted has no transcript, so it starts under its own id instead of failing; `session/list` from `listSessions` (scoped to the folder, archived left out) | Fixture |
| Rewind | `_claude`-namespaced rewind and transcript branches | Not offered. The desktop doesn't use rewind with external agents (Retry isn't offered for them) | — (no change for the desktop) |
| Fork | Fork session | Standard `session/fork` (unstable) and our `history/*` extension: boundaries `cl:<uuid>` before each user message, inclusive `upToMessageId` | Fixture. The desktop doesn't fork external agents yet |
| Seeding with another agent's history | — | `session/new` with our `seedHistory`: written as a Claude Code session file (user and assistant text, past tool calls with their results as text), read back through the SDK's `getSessionMessages`, then resumed with the usual options. Nothing runs again, and past tool names aren't callable. The file's format isn't a documented API, so a mismatch fails `session/new` (`portable-history-prototype.md`) | Fixture (read back with the real SDK) and live (2.1.354, Haiku). The desktop doesn't send it yet |
| Turn end | Not checked | Ends it on Claude Code's `session_state_changed` `idle`, with the latest `result`'s outcome: Claude Code can carry on after a `result` (a reminder it injects, background agents it waits on), and ending on it left the rest of the turn streaming into a thread that showed it finished. Claude Code sends those states only with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, which the adapter sets (2.1.352 sends none without it, checked live). When it goes `running` with no prompt open (a background command or agent it waited on finished), that's a turn of its own (`own_turn`), ended on its `idle`. A prompt sent during one joins it, with no `idle` in between, and ends with the run whose `result` names its message (`user_message_uuids`; Claude Code's own run names none and has `origin` `task-notification`); Stop withdraws the message while it still waits (`cancel_async_message`), as an interrupt alone would leave it to run (both probed live on 2.1.354). A CLI that sends no states ends on the `result`; a cancel ends at once | Fixture (`shell-live`, recorded; synthetic result-then-more-work) |
| Cancel | `interrupt()` | `interrupt()`; a pending question is settled, the stream's error after an interrupt is the expected end, the turn ends `cancelled`, the next prompt restarts the query on the same session if Claude Code exited | Fixture (`interrupt-tool`, recorded, iterator throws) |
| Rate limits / auto-resume | `{errorKind: "rate_limit", rateLimit: <SDKRateLimitInfo>}` | `{errorKind: "rate_limit", rateLimit: {rateLimitType, resetsAt}}` (Unix seconds), the shape `acp-copilot` sends and `acp/rate_limit.rs` and the usage-limit banner read | Fixture (synthetic rejected event) |
| Quota | `quota/status_update` from events plus the experimental usage read | The same: `quota/status_update` and `quota/status` from `rate_limit_event`s (with `unifiedWindows` and the overage fields) and the experimental usage read after each event and on `quota/status`, a failed read keeping the last good one; `claude-agent-acp`'s pools, labels and windows, plus our `primary` mark on the 5-hour and weekly meters | Fixture (recorded event), unit tests for the read |
| Sub-agents | Native sub-agents | `Agent` calls → `subagent_update` with a child session each (its own text and tools); `task_progress` as tool progress on the spawning call; the end state from `task_notification`. With the client's `clientProvides: ["subAgents"]`, `Agent` is turned off (`disallowedTools`; with `"messaging"`, `SendMessage` and `ListAgents` too) so the model can't pick it over the client's tool; `claude-agent-acp` has no equivalent | Fixture (`permission-webfetch`, recorded sub-agent). The desktop shows start and finish only |
| Usage / cost / context | `usage_update` with cost | `usage_update.cost` = cumulative estimated `total_cost_usd` (labelled estimated); per-model token usage per turn on the ledger (`estimated_usd` billing, `costBasis`); context gauge from the last call and `contextWindow` | Fixture |
| Slash commands | Claude Code's, minus a hidden list | The same hidden list (credited in `engine.ts`) and Claude Code's terminal-only ones; commands with spaces (MCP prompts) left out; `local_command_output` (`/context`) shown as the reply | Fixture |
| Compaction | Compaction updates | `status: compacting` / `compact_boundary` → `compaction_update` (in progress, completed with the `PostCompact` hook's `compact_summary`, failed) | Fixture (synthetic) |
| Thread context and AGENTS.md | First-prompt block; Claude Code doesn't read AGENTS.md | The standard `systemPrompt` (guidance plus AGENTS.md through `systemPromptIncludes`), appended to Claude Code's `claude_code` preset with `snapshot: false`, so it is applied again on every create and resume; Claude Code's auto-memory off | Fixture |
| Missing executable / auth | npm installs the SDK's bundled Claude Code | The installed `claude` (bundled with `--claude-executable=bundled`); without one, the bin exits before speaking ACP with what to do; unauthenticated, the turn ends with an error naming `ANTHROPIC_API_KEY` or a cloud provider, and Claude Code's "Not logged in" line isn't shown as a reply | Live (both, no prompt billed) |

**Bundled vs installed Claude Code.** With the installed CLI 2.1.352 and
the bundled one (SDK 0.3.352) the catalog was the same; an older installed
CLI (2.1.309 during the probes) gave a different one, which is why the
installed `claude` is the default: the session matches the user's
terminal. The bundled binary still installs as the SDK's optional platform
package (about 300 MB), as with `claude-agent-acp`; `--omit=optional`
skips it.

**Gaps that remain:**

- **Plan mode in the thread bar** (desktop UI, shared with Copilot).
- **Claude Code's task tools** (`TaskCreate`, `TaskUpdate`, …) still show
  as tool calls, not as plan items.
- **Live output of a background command.** Claude Code ends the Bash call
  that starts it at once ("Command running in background with ID …"), so
  there's no running call to stream into, and acp-core closes a turn's
  open calls when it ends. `claude-agent-acp` shows it as ACP v2
  background work: a display terminal listed in `state_update.background`
  and kept current with terminal output. AI Leash's desktop ignores
  `background` and has no view for agent terminals outside a tool call,
  so that needs the desktop to render background work first. Until then,
  the end notice carries what the command printed.
- **Rewind**: not offered; the desktop doesn't use it for external agents.
- **Plugins and `CLAUDE.md`** are off by design (settings files aren't
  loaded); a flag brings them back.
