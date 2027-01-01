# Antigravity ACP spike

2026-12-23, `agy` 1.6.3 (it updated itself from 1.5.29 during the spike).

**Question:** does Antigravity's ACP server do what AI Leash needs, or do we
build our own on a Google SDK?

**Answer:** bare `agy acp`, no adapter, no SDK. The three must-haves work on a
real account; they need a few small additions in the app (see Plan).

## Must-haves, on a real account (`src/04-live.ts`)

| Need | Result |
|---|---|
| Usage at any time | `agy usage --json`: weekly and 5-hour limits, each with `remaining_fraction` and `reset_time`. No model call. Not available with an API key. The JSON shape isn't documented |
| Our sub-agents | With `systemPrompt.append` and `eagerMcpServers`: ours, 2 of 2, directly. With the same words only in the first prompt: ours, 2 of 2, after looking up the lazy tool. With no instruction: agy's own, 2 of 2 |
| Resume | A new process, `session/load`, and it remembered the codeword, 3 of 3 |

The instruction steers the model; it doesn't remove agy's own sub-agent tools.

## Other Google options in JS

- `@google/genai` (model API) and `@google/adk` (agent framework) are official
  JS packages, for API keys or Google Cloud, billed per use. Neither is
  Antigravity's harness.
- `@google/gemini-cli-core` is Gemini CLI's engine. Since 2026-06-18 it no
  longer serves free, Pro or Ultra accounts, and Google says it isn't tuned for
  Gemini 4. Its `gemini-cli-sdk` is in the repo but not on npm.

## Why not the SDK

- `google-antigravity` is Python only (alpha, 0.1.x) and bundles its own Go
  runtime. We found no TypeScript SDK.
- Its docs describe API key or Google Cloud auth only, not a Google account
  plan.
- The [terms](https://antigravity.google/terms/) (section 6) forbid using
  Antigravity credentials in third-party software outside the official
  runtime. They explicitly allow wrapping the unmodified harness over ACP.

## How it was tested

The real `agy acp` in a throwaway home, with `GOOGLE_GEMINI_BASE_URL` pointed
at a local mock of the Gemini API. The harness, tools, permissions and session
store are real; the model's replies are scripted. `04-live.ts` uses the real
account and model instead. **Not tested:** real quota errors on a plan, Auto mode (not offered here), and
AI Leash itself driving it.

    node src/01-explore.ts            # what a session offers, what the model gets
    node src/02-scenarios.ts          # the main suite, about 25 s
    node src/03-followups.ts <case>   # mcp lazy stream daemon compact notools deny usage

Each run writes the raw JSON-RPC to `runs/<name>-<time>/acp.jsonl`.

## Works as is

- Text and thinking, with message ids.
- Model, effort and mode as standard config options; switches reach the model.
- Permission requests, and diffs for writes and edits.
- Questions as elicitation forms, including multi-select and "Other".
- stdio MCP servers.
- Cancel: about 0.3 s, and it stops a running command.
- Sessions: load, resume, list and close, across a process restart.
- Fork, whole or after a given message (`_meta.jetbrains.air.fork.messageId`).
- A prompt sent mid-turn steers that turn.
- Context size and tokens per turn.
- `AGENTS.md` is loaded by agy itself.

## Gaps

| Gap | What happens | Fix |
|---|---|---|
| Usage limits | A 429 becomes chat text and the turn ends `end_turn`, so our banner and auto-resume never fire | After a turn, check `agy usage --json` for a limit at 0 and take its reset time |
| System prompt | `_meta.antigravity.systemPrompt.append` on new and resume works, but our v1 connection doesn't send it | Send it from the v1 connection when advertised |
| Its own sub-agents | Offered next to our `spawn_sub_agent`. The child's work isn't shown, only the parent's call | A `PreToolUse` deny hook works, but lives in the user's or project's `hooks.json`. A custom `--agent` removes the tools, but also cuts agy's system prompt (22k to 14k characters). Neither is clean |
| MCP tools load lazily | The model sees only a generic `call_mcp_tool` | `_meta.antigravity.eagerMcpServers: ["ai-leash"]` (tested) |
| MCP `instructions` | Not in the prompt; agy writes them to a file and mentions it | Put them in the appended system prompt |
| Todos | A plain `update_steps` tool call | map to `plan` |
| Plan mode | The plan is a `plan.md` write outside the project; no approval request | map to a plan proposal, and approve by switching mode and prompting |
| Shell output | Arrives only when the command ends; client terminals are never used | None over ACP |
| Dev servers | The call stays `in_progress` after the turn ends, no terminal id | Partial: show it as background |
| Compaction | `/compact` works but sends no compaction update | a row for manual ones; automatic ones are silent |
| "Always allow" | Only Allow and Deny, once | remember grants itself |
| Rejection feedback | Dropped; the model gets a fixed refusal text | send it as a steering prompt |
| Quota meters | Not over ACP | `agy usage --json` |
| Cost, per-call ledger | Tokens only, no price | Tokens from `usage_update`; no cost |
| Seeding another agent's history | Not supported | Handoff note, as for native agents |
| ACP v2 | Asked for v2, answers v1 | Our v1 path |

## Plan

1. Antigravity preset running `agy acp`.
2. In the v1 connection: send `_meta.antigravity.systemPrompt.append` when
   `initialize` advertises it, and `eagerMcpServers` for our MCP server.
3. Usage: run `agy usage --json` on connect and after each turn, and store it as
   a quota snapshot. A limit at 0 can drive the usage-limit banner.

The rest of the gaps table stays as is unless one of them bothers us.
