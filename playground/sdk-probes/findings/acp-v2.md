# ACP v2: what the protocol can carry

Probe: `src/acp/01-v2-contract.ts`. A fake v2 agent and a client, wired
in-process through `@agentclientprotocol/sdk@2.15.0`
(`experimental/v2/unstable`), so every message goes through the SDK's
generated schema validation both ways. No model calls. Result: 13/14 checks
passed; the one failure is a finding (below).

## Versions to pin together

| Side | Package | Schema | Notes |
|---|---|---|---|
| Adapters (TS) | `@agentclientprotocol/sdk` 2.15.0 | v2 draft as of schema 1.25 | `experimental/v2/unstable` for cursors, fork, rewind, options, quota |
| Desktop (Rust) | `agent-client-protocol` 5.9.0 | `agent-client-protocol-schema` =1.25.0 | features `unstable_protocol_v2`, `unstable_session_cursors`, `unstable_session_fork`, `unstable_session_rewind`, `unstable_session_options`, `unstable_end_turn_token_usage`, `unstable_quota` |

Schema 1.26.0 (newest on crates.io) renames end-turn usage to
`unstable_token_usage` and is in neither SDK yet. Stay on 1.25 on both sides
and move together.

## Verified round-trips

| Need | v2 construct | Verified |
|---|---|---|
| Per-chat system prompt | `session/new` / `session/resume` / `session/fork` `systemPrompt: {mode: "append", content: [text]}`, gated by `capabilities.session.systemPrompt` | yes |
| Command approval | `session/request_permission` `{title, description, subject: {type: "command", command, cwd, toolCallId}, options[{optionId, name, kind}]}` | yes; outcome `{outcome: "selected", optionId}` |
| Other approvals | `subject: {type: "tool_call", toolCall: ToolCallUpdate}` | by type only |
| Questions | `elicitation/create` `{sessionId, toolCallId, mode: "form", message, requestedSchema}` with single-select (`oneOf` const/title), free text (`string`), multi-select (`array` of `anyOf`), `required` | yes; answer `{action: "accept", content}` / `decline` / `cancel` |
| Cost | `usage_update {used, size, cost: {amount, currency}}` | yes |
| Turn token usage | `state_update {state: "idle", stopReason, usage: {totalTokens, inputTokens, outputTokens, thoughtTokens?, cachedReadTokens?, cachedWriteTokens?}}` | yes |
| Our extras | `_sh.pgd.ai-leash/ledger` notification, advertised in `capabilities._meta["sh.pgd.ai-leash"]` | yes, delivered to a client that registered it |
| Prompt result | `session/prompt` returns `{messageId}` (the user message); the stop reason arrives on the idle `state_update` | yes |
| Timeline positions | `cursor_update {cursorId, anchor: {type: user_message\|agent_message\|agent_thought\|session_message\|tool_call\|compaction, messageId\|toolCallId\|compactionId, position: before\|after}, capabilities: {fork?, rewind?}}` | yes |
| Fork | `session/fork {sessionId, cursorId?, cwd, systemPrompt?, configOptions?}` → `{sessionId}` | yes |
| Rewind (conversation only) | `session/rewind {sessionId, cursorId}`; agent sends `session_rewound {cursorId}` before responding. Spec: "starts no work and does not restore files" | yes |
| Replay | `session/resume {replayFrom: {type: "start"}}` → agent re-sends retained updates, then `replay_complete` | yes |

Other v2 session updates available: `agent_message(_chunk)`,
`agent_thought(_chunk)`, `user_message(_chunk)`, `tool_call_update` (upsert
with patch semantics), `tool_call_content_chunk`, `plan_update`,
`plan_removed`, `subagent_update`, `session_message(_chunk)`,
`compaction_update`, `compaction_summary_chunk`, `notice`,
`config_option_update`, `available_commands_update`, `session_info_update`,
`prompt_suggestions_update`, `terminal_update`, `terminal_output_chunk`.
Agent methods: `session/{new,list,delete,fork,rewind,archive,unarchive,status,options,set_title,resume,close,set_config_option,prompt,cancel}`,
`tool_call/cancel`, `quota/status`; client gets `quota/status_update`.

## Findings

- **`cwd` is not checked for being absolute** by the TS SDK's schema
  (`AbsolutePath` is a plain string). Adapters must validate it themselves.
- **There is no standard way to seed a session with client-held history.**
  `session/new` has no history field; `replayFrom` replays the *agent's*
  history *to* the client. Cross-agent switching needs either an SDK import
  (Copilot) or our own extension carrying a transcript.
- **Rewind is conversation-only by spec.** File restore must be our own
  extension (or a separate action) on top of the SDK's file checkpoints.
- **The protocol router does not translate.** `agentProtocolRouter().withV1(a).withV2(b)`
  picks an implementation per connection; we must supply both a v1 and a v2
  agent. So `acp-core` keeps an internal event model with two emitters (v1,
  v2), and the desktop client stays able to drive third-party v1 agents.
- **Cursors are agent-generated and opaque.** To fork/rewind at "turn N" the
  client must keep the cursor IDs the agent announced; the adapter must map
  each cursor to the SDK's native boundary (Copilot event id, Claude message
  uuid) and keep that mapping across restarts.
