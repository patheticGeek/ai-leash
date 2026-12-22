# Our own ACP bridge over the Copilot and Claude SDKs

Discovery, 2026-12-18. The question: what if, instead of launching
`copilot --acp` and `npx @agentclientprotocol/claude-agent-acp`, ai-leash shipped
its own TypeScript program that speaks ACP on one side and drives the
**GitHub/Microsoft Copilot SDK** and the **Claude Agent SDK** on the other,
with better defaults, more features and real reporting?

Nothing was built. Sources are listed at the end. Version and field
names are from the vendors' docs as of this date. The SDK reference pages
were partly summarised by a fetch tool, so check any field marked *(unverified)*
against the installed package before relying on it.

## TL;DR

- **It's feasible, and the Rust side barely changes.** The bridge is just
  another ACP agent (`leash-agent --acp`). `acp/` keeps its "ACP rules only"
  design. All vendor-specific knowledge moves into the bridge, where it
  belongs, instead of piling up as heuristics in `acp/mapping.rs` and
  `acp/rate_limit.rs`.
- **Copilot gains the most.** `copilot --acp` is a thin surface. We already
  work around its quirks: untagged `Info:` chunks become Status rows, output
  is read from `rawOutput`, and `task_complete` "Acknowledged." summaries get
  through (see `copilot-vs-claude-transcripts.md`). The SDK has a typed event
  for every one of these. It also gives per-call cost and tokens, quota
  snapshots, compaction, sub-agent events and ten hooks. None of that reaches
  us today.
- **Claude gains less, and the cost is higher.** `claude-agent-acp` is
  already rich and moves fast: 0.64 → 0.73 between July and September 2026,
  with terminals, plugins, MCP management, fork/rewind and ACP v2.
  Re-implementing it is a treadmill. The SDK still holds things the adapter
  doesn't pass on to us: `total_cost_usd`, `modelUsage`,
  `permission_denials`, `rate_limit_event`, `maxBudgetUsd`, `outputFormat`.
- **Recommendation:** build the bridge with **pluggable engines**. Ship
  `copilot-sdk` first, as a full engine. For Claude, start with an
  **`acp-proxy` engine** that wraps `claude-agent-acp`: it passes everything
  through, then adds defaults, policy and the ledger. Write a native
  `claude-sdk` engine only if the proxy hits a wall, most likely on
  reporting.
- **One blocker to clear first:** the terms for using the Claude Agent SDK
  with a user's **claude.ai subscription login** from a third-party app
  (see Risks).

## What we have today

| | Claude Code | GitHub Copilot |
|---|---|---|
| Launch (`commands.rs` presets) | `npx -y @agentclientprotocol/claude-agent-acp@latest` | `copilot --acp` |
| Message boundaries | `messageId` on every chunk | Status lines arrive untagged; we infer them (`mapping.rs`) |
| Tool output | `content` | Often only `rawOutput`; we fall back to it |
| Usage | `UsageUpdate` → context used/size only (`events.rs`) | same |
| Cost | `UsageUpdate.cost` exists in ACP, but we drop it | not sent |
| Rate limit | JSON-RPC error `data.errorKind == "rate_limit"` (`rate_limit.rs`) | not handled |
| Plan / todo | `SessionUpdate::Plan` arrives, but we ignore it (`events.rs:336`) | — |
| Defaults | whatever the user's CLI settings say | whatever the user's CLI settings say (autopilot, etc.) |

`@latest` through `npx` also means every launch can pick up a new adapter
version without us noticing.

## Shape of the bridge

```
ai-leash (Rust, acp/)  ──ACP stdio──▶  leash-agent (Node/TS)
                                        ├─ acp/      @agentclientprotocol/sdk AgentSideConnection
                                        ├─ core/
                                        │   defaults.ts   one resolved profile per session
                                        │   policy.ts     cross-vendor tool policy (pre-tool hook)
                                        │   ledger.ts     normalised usage/cost/limit records
                                        │   mapping.ts    engine events → ACP session/update
                                        └─ engines/
                                            copilot-sdk.ts   @microsoft/copilot-sdk (CopilotClient)
                                            claude-sdk.ts    @anthropic-ai/claude-agent-sdk query()   (later)
                                            acp-proxy.ts     any ACP agent, e.g. claude-agent-acp
```

- **One process, many sessions.** ACP is multi-session, so a single bridge
  can serve every thread. It picks the engine from `session/new` config
  options or a launch flag (`leash-agent --engine copilot`). Separate
  presets per engine are simpler and keep today's one-process-per-agent
  model. Start there.
- **Where it lives:** `packages/leash-agent/` in this repo, with its own
  `package.json` and `vitest`. Tests replay recorded engine event streams,
  the same idea as `mapping.rs`'s replay tests.
- **Runtime:** see the distribution question below.

### Engine contract (sketch)

```ts
interface Engine {
  newSession(p: SessionParams): Promise<EngineSession>;
  loadSession?(id: string, p: SessionParams): Promise<EngineSession>;
  listSessions?(cwd: string): Promise<SessionInfo[]>;
  models(): Promise<ModelInfo[]>;          // with effort levels
}
interface EngineSession {
  prompt(blocks: ContentBlock[], signal: AbortSignal): AsyncIterable<LeashEvent>;
  setConfig(key: "model" | "effort" | "mode", value: string): Promise<void>;
  cancel(): Promise<void>;
}
// LeashEvent = text | thinking | tool(start/progress/output/end) | plan
//            | usage | limit | compaction | subagent | ask | notice
```

`core/mapping.ts` turns `LeashEvent`s into ACP, always with clean
`messageId`s and real tool titles, so the Rust mapper's heuristics stop
being needed for bridge-backed agents.

## Better defaults

The rule from project memory applies: **don't invent defaults**. Each
default below comes from a vendor's documented value or an existing
ai-leash behaviour. Each one is a setting, and the bridge reads the setting
values ai-leash passes in at launch.

| Area | Copilot SDK knob | Claude SDK knob | Proposed default and source |
|---|---|---|---|
| Project instructions | `systemMessage` (append) | `systemPrompt: {type:'preset', preset:'claude_code', append}` | Append AGENTS.md and the thread context block, which ai-leash already builds. It stops being a first-prompt prefix, and titles no longer need `strip_context_block`. |
| Settings sources | `filesystem.trustWorkingDirectory` | `settingSources` | Vendor default: all sources. Expose it so a task thread can run "clean". |
| Permissions | `permissions.mode` = `manual`, with `onRequest` → ACP `session/request_permission` | `permissionMode: 'default'`, `canUseTool` | Ask, the same as ai-leash's own Ask. |
| Questions | `interaction.askUserVariant: 'elicitation'` + `onElicitationRequest` | `onElicitation` | Route to ACP elicitation, which `acp/elicitation.rs` already handles. |
| Autopilot | `execution.autopilot` | — | Off unless the thread type says so. This removes the "Acknowledged." summaries. |
| Long sessions | `state.infiniteSessions` (`backgroundCompactionThreshold`, `bufferExhaustionThreshold`) | auto-compact (CLI setting) | The SDK's documented example values (0.8 / 0.95), surfaced as one setting. |
| Spend cap | `session.session_limits_*` (`maxAiCredits`) *(unverified)* | `maxBudgetUsd` | None by default. A per-task budget field on the board. |
| Resilience | `onErrorOccurred` → `retry` | `fallbackModel`, `CLAUDE_CODE_MAX_RETRIES` (default 10) | Vendor defaults. Show retries as Status rows instead of hiding them. |
| Version pinning | `@microsoft/copilot-sdk` pinned in our lockfile | same | Pinned and updated on purpose. No more `npx …@latest` on every launch. |

## More features

Each item notes whether **standard ACP** can carry it to the app, or whether it
needs **our own extension** (see the open question on `_meta`).

1. **Plans and todos** → ACP `Plan` update (standard). Copilot sends
   `exit_plan_mode.requested` and Claude sends a TodoWrite tool call and
   `plans.ts`. The bridge normalises both; the app has to start rendering
   `Plan`.
2. **Sub-agent transcripts.** Copilot tags sub-agent events with the
   envelope's `agentId` and sends `subagent.started/completed/failed`
   (with `totalTokens` and `totalToolCalls`). Claude has `SubagentStart/Stop`
   hooks. These can map onto ai-leash's own Sub-agents tab: standard tool
   calls plus a small extension for the "child of" link.
3. **Session list / resume / fork, the same for both vendors.**
   `client.listSessions()` and `resumeSession` on Copilot,
   `listSessions()` / `forkSession()` / `resumeSessionAt` on Claude →
   ACP `session/list`, `session/load`, and fork where the client asks for it.
   This also fixes the "can't resume after switching agent" gap only where
   the same engine owns both sessions. Cross-vendor resume still isn't possible.
4. **Compaction visible in the transcript.** `session.compaction_complete`
   (tokens before and after, `summaryContent`) and Claude's
   `SDKCompactBoundaryMessage` / `PreCompact` become a Status row saying
   "Compacted 180k → 42k".
5. **Cross-vendor tool policy.** One `policy.ts` runs as Copilot's
   `onPreToolUse` and Claude's `PreToolUse` hook. It can apply the same
   deny list, path guards (worktree-only writes for task threads) and arg
   rewrites to both. This is the "leash" made literal.
6. **Prompt shaping.** `onUserPromptSubmitted` / `UserPromptSubmit` can add
   context per turn, such as current task status from the board, without
   hand-editing the prompt in `process.rs`.
7. **Structured results for board tasks.** Claude's
   `outputFormat: {type:'json_schema'}`: a task thread's final turn can return
   `{status, summary, followUps[]}` instead of us parsing free text for the
   board's turn-end update. Copilot has no equivalent we found, so it falls
   back to text.
8. **MCP health.** `mcpServerStatus()` (`needs-auth`, `failed`, …) on Claude
   and `mcpServerName` on Copilot tool events → a Status row when the
   ai-leash bridge MCP is down. Today that failure is silent (`discovery.rs`
   returns an empty list).
9. **Model catalogue with effort levels.** `supportedModels()`
   (`supportedEffortLevels`) and `client.listModels()` → ACP config options,
   ready before the first prompt (today this waits on discovery).

## Reporting

This is where the SDKs are most ahead of what reaches us over ACP.

**What each SDK reports**

| Signal | Copilot SDK | Claude Agent SDK |
|---|---|---|
| Per model call | `assistant.usage`: `model`, `inputTokens`, `outputTokens`, `reasoningTokens`, `cacheRead/WriteTokens`, `cost` (multiplier), `duration`, `timeToFirstTokenMs`, `initiator`, `quotaSnapshots`, `copilotUsage` | per turn via `stream_event`; per run in the result |
| Per run / turn | `session.usage_checkpoint` (`totalNanoAiu`, `totalPremiumRequests`) | `SDKResultMessage`: `total_cost_usd`, `modelUsage{}` (`costUSD`, cache tokens, `webSearchRequests`, `contextWindow`), `num_turns`, `duration_ms`, `duration_api_ms`, `ttft_ms`, `terminal_reason`, `permission_denials[]` |
| Session end | `session.shutdown`: `totalPremiumRequests`, `totalApiDurationMs`, `codeChanges`, `modelMetrics` | `SessionEnd` hook |
| Context | `session.usage_info` (`tokenLimit`, `currentTokens`) | `getContextUsage()` |
| Limits | `session.error{errorType:'quota'\|'rate_limit'}`, `session_limits_*` | `rate_limit_event{status:'allowed'\|'allowed_warning'\|'rejected', resetsAt, utilization}` |
| Account | — (no auth-status API found) | `accountInfo()` |

**What the bridge would do with it**

- **A normalised ledger.** One record per model call:
  `{conversation, engine, model, in, out, reasoning, cacheRead, cacheWrite,
  costUsd?, premiumRequests?, nanoAiu?, ttftMs, durationMs, initiator
  (main|subagent), taskId?}`. Send it to the app and store it in a new
  `usage_ledger` table, next to today's in-memory `thread::usage`, which only
  holds context size.
- **Rate limits before they bite.** `allowed_warning` + `utilization`
  lets the composer warn at around 80% instead of only reacting to the
  rejection. Copilot's `quota` errors finally feed `rate_limit.rs`'s
  banner and auto-resume. Today only Claude's shape is handled.
- **Turn summary row.** "Worked for 3m · 14 tool calls · $0.42 ·
  2 permission denials · compacted once", built from the result message and
  the ledger. `UsageUpdate.cost` is standard ACP, so the cost part needs no
  extension.
- **Roll-ups.** Per task, per epic and per project spend on the board.
  Premium requests and AI credits for Copilot, USD for Claude. Never add
  the two currencies together.
- **Debug mode.** The bridge mirrors raw engine events next to the ACP
  ones, so the ACP Events panel can show "what the SDK said" against "what
  we mapped".

## Costs and risks

- **Claude subscription login.** Anthropic's Agent SDK docs have said that
  third-party products shouldn't offer claude.ai login or rate limits
  without approval. `claude-agent-acp` (Zed, JetBrains) appears to operate
  under that arrangement. **Verify the current terms before writing a
  `claude-sdk` engine that uses the user's Pro/Max login.** The proxy
  engine sidesteps this, because the user runs the official adapter.
  API-key users aren't affected.
- **Two fast-moving SDKs.** The Copilot SDK is mid-rename
  (`@github/copilot-sdk` → `@microsoft/copilot-sdk`), and its docs
  disagree with themselves on `hooks` vs `hooks.handlers` and
  `onPermissionRequest` vs `permissions.onRequest`. Claude's SDK ships
  about every Claude Code release. Pinning helps, but someone has to bump
  versions on purpose.
- **Parity with `claude-agent-acp`.** A native Claude engine would have to
  re-implement terminals, `/mcp` and `/plugin` through the control API
  (Claude Code refuses them in SDK mode), diff extensions, cursors and
  rewind, plus v1/v2 negotiation. That's the main reason to start Claude
  on the proxy engine.
- **ACP v2 is still Draft** (published 2026-07-20). Target v1 plus the
  capabilities `agent-client-protocol` 2.1 in our Cargo.toml already speaks.
- **Distribution.** The bridge needs Node (^20.19 or ≥22.12 for Copilot).
  The Claude preset already assumes `npx`, so requiring Node is no
  regression. A single-file build (`bun build --compile` or Node SEA) as a
  Tauri `externalBin` is nicer, but both SDKs pull per-platform native
  binaries (the Copilot runtime, the bundled `claude`), so the bundle gets
  large. Option: the bridge uses the user's installed `copilot` / `claude`
  through `COPILOT_CLI_PATH` / `pathToClaudeCodeExecutable`.
- **Billing is unchanged.** Copilot SDK prompts count against the same
  premium-request allowance as the CLI.

## Phased plan

1. **Spike, about 2 days.** `leash-agent` with the `copilot-sdk` engine:
   text, thinking, tools, permissions, cancel, `UsageUpdate` with cost.
   Run it as a custom ACP agent in Settings and compare against
   `copilot --acp` on the Task 126 scenarios.
2. **Copilot engine to parity, plus defaults.** Session list/load,
   elicitation, plan, compaction Status rows, model and effort options,
   system-message context instead of the first-prompt block. Becomes the
   GitHub Copilot preset behind a toggle.
3. **Ledger and reporting.** `usage_ledger` table, turn summary row, Copilot
   quota → `rate_limit.rs`, board spend roll-ups.
4. **`acp-proxy` engine** in front of `claude-agent-acp`, pinned: shared
   policy hook (via ACP permission requests), the ledger from `UsageUpdate`,
   and defaults through the adapter's settings.
5. **Decide on a native `claude-sdk` engine** once the login terms are
   clear and we know what the proxy can't get (`modelUsage`,
   `rate_limit_event` warnings, `outputFormat`).

## Open questions for you

1. **Our own ACP extensions.** Project memory says not to rely on `_meta`
   or per-agent hacks. With the bridge, the extension is ours and the same
   for every engine it hosts. Is a capability-gated `ai-leash/*` namespace
   (ledger records, sub-agent links, structured task results) acceptable,
   or must everything ride on standard ACP (`UsageUpdate.cost`, `Plan`,
   `session/list`) only?
2. **Distribution.** Should we require Node on PATH (like today's `npx`
   preset), or bundle a compiled sidecar and accept the size?
3. **Claude path.** Is proxying `claude-agent-acp` OK as the starting point,
   or do you want the native SDK engine from the start (pending the login
   terms)?
4. **Scope of "reporting".** Is it per-thread and turn summaries only, or
   project and board spend dashboards too?

## Sources

- Copilot SDK: [microsoft/copilot-sdk](https://github.com/microsoft/copilot-sdk)
  (nodejs README), [streaming events](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/streaming-events),
  [hooks](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/hooks)
- Claude: [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp),
  [Agent SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript),
  [ACP registry snapshots](https://cdn.agentclientprotocol.com/registry/v1/v2026.09.03-3006ae2/registry.json)
- ACP: [typescript-sdk](https://github.com/agentclientprotocol/typescript-sdk),
  [session/list](https://agentclientprotocol.com/protocol/v1/session-list),
  [updates](https://agentclientprotocol.com/updates.md)
- In repo: `apps/desktop/src-tauri/src/acp/{events,mapping,rate_limit,discovery}.rs`,
  `apps/desktop/src-tauri/src/commands.rs`, `docs/research/copilot-vs-claude-transcripts.md`
