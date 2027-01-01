# Copilot SDK 2.0.15: history, fork, rewind, replay, import, sessionFs

Live probes, `mode: "coding-agent"`, model `auto` (resolved to `mai-code-2-flash`), runtime `copilotVersion 1.0.128`.
Probes: `src/copilot/21-journal-fork.ts`, `22-rewind.ts`, `23-replay.ts`, `24-import.ts`, `25-sessionfs.ts` (helpers in `20-common.ts`).
Raw payloads: `runs/copilot-2x-*/events.jsonl`. Claims checked: `docs/research/acp-sdk-session-spike.md`, "Portable history and branching draft" and the Copilot bullets.

## 1. Event journal (`getEvents`, disk)

3-turn chat, each turn "Remember A=1. Reply ok.":

```
session.start → session.auto_mode_resolved → session.info → instruction.update(name=sandbox-guidance)
→ user.message → system.message → assistant.turn_start → assistant.message → assistant.turn_end → session.usage_checkpoint
→ user.message → …(same 6)… → user.message → …
```

- Every event: `{id, parentId, type, timestamp, data}`; `ephemeral` only on ephemeral ones (`session.snapshot_rewind` has `ephemeral:true`).
- **parentId is a strictly linear chain** (each event's parent is the previous event; first is `null`). It is a log order, not a turn tree. With tools, `turnId` inside `data` restarts per model round ("0","1"), so it is **not** a unique turn id; `interactionId` groups one user prompt.
- Live-only (not in `getEvents`): `assistant.usage`, `model.call_*`, `assistant.idle`, `session.idle`, `assistant.reasoning`, `session.mcp_*`, `session.skills_loaded`, `session.title_changed`, `pending_messages.modified`, `commands.changed`, `session.tools_updated`, etc. Persisted types in a plain chat: `session.start, session.auto_mode_resolved, session.info, instruction.update, user.message, system.message, assistant.turn_start, assistant.message, assistant.turn_end, session.usage_checkpoint`. With tools add `tool.execution_start/complete`, `permission.requested/completed`.
- `session.send()` returns `data.messageId` of the `user.message`, **not the event `id`**. Example: send → `7a03fe3e-…`, event id `c0e12625-…`. Fork/rewind/truncate take **event ids**; map messageId → event via `getEvents()`.
- Disk: `~/.copilot/session-state/<id>/` holds `events.jsonl` (88 KB for 3 trivial turns), `workspace.yaml`, `checkpoints/`, `files/`, `research/`, `inuse.<pid>.lock`, `.workspace-fork.lock`. There was **no `session.db`** in the session dir for this session (a global `~/.copilot/session-store.db` exists, not probed). `workspace.yaml`: `id, cwd, git_root, repository, host_type, branch, client_name, last_client_name, name, user_named, summary_count, fork_count, created_at, updated_at`.
- `events.jsonl` line = `{type,data,id,timestamp,parentId}`; `session.start.data` has `version:1, producer:"copilot-agent", copilotVersion`.
- **File ≠ getEvents.** Disk had 24 lines vs 22 from `getEvents`: disk-only `session.tool_baseline` (full tool list) and 3× `session.usage_record` (per-call accounting incl. an opaque usageId); getEvents-only `system.message` (full system prompt, reconstructed, not on disk). Disk `user.message.data` carries the same fields in different order. Order of common ids is not identical because of the injected events.
- `client.rpc.sessions.readPersistedEvents({sessionId})` returns `{events, cursor, hasMore, cursorStatus}` for a cold session without resuming (27 events, includes `usage_record` etc.). Documented as the supported cold-read path ("excludes ephemeral events", paged, snapshots expire in 5 min).
- **Stability verdict:** the event schema is generated and versioned, but the on-disk file is runtime-internal (lock files, extra record types, compaction/rewrite replace the file atomically). Read through `getEvents()` / `readPersistedEvents`, don't parse `events.jsonl`. Our canonical store should not depend on it either.

## 2. Fork (`client.rpc.sessions.fork({sessionId, toEventId?, name?})`)

Source: 3 turns (A=1,B=2,C=3). Results (`runs/copilot-21-*`):

| toEventId | new session events | fork answers "A,B,C?" |
|---|---|---|
| user.message of turn 2 | 12 (start…turn 1…usage_checkpoint, + `session.info`, `session.resume` after we resumed) | `A=1,B=unknown,C=unknown` |
| user.message of turn 1 | 6 | all unknown |
| omitted | 24 | `A=1,B=2,C=3` |
| `"nonexistent-id"` | error `Event nonexistent-id not found in session <id>` | n/a |

- **PASS: `toEventId` is exclusive.** Pass the user.message **event id of the first turn to drop**; omit it to fork the head. To cut "after turn N" use the event id of turn N+1's `user.message` (for the last turn, omit). Passing a non-user event id was not tested.
- Fork **keeps the original event ids** for the copied prefix (first 3 ids identical to source) and a new `sessionId`. So canonical-id → native-id mapping holds across forks. A fork is a persisted session: it must be `resumeSession`ed (not live until then); resume appends `session.info` + `session.resume`.
- **Source not conversation-mutated, but not byte-untouched**: one `session.info` event was appended to the source (`workspace.yaml` has `fork_count`). Source still answered `C=3` afterwards. Fork survives `deleteSession(source)`.
- Fork works on a session that is still connected (we did not disconnect first).
- Verdict vs spike: **PASS** (exclusive boundary, no conversational mutation). Nuance: "not mutated" needs "except an informational `session.info`".

## 3. Rewind (`session.rpc.history.*`)

Session with `filesystem: {trackFileChanges: true}`; turn 2 had a `bash` tool write `made.txt`.

- `listRewindPoints()` → `{fileChangeTrackingEnabled, points:[{eventId (= user.message event id), userMessage, timestamp, canRestoreFiles, fileCount, turnChangedFiles, linesAdded, linesRemoved, isAutopilotContinuation}]}`. Turn 2: `turnChangedFiles:true, linesAdded:1`.
- `previewRewind({eventId})` → `{available:true,fileCount:1,files:[{path,changeType:"created",linesAdded:1,linesRemoved:0}]}`.
- `rewind({eventId: turn3, mode:"conversation"})` → `{outcome:"success", restoredFiles:[], skippedFiles:[], eventsRemoved:6}`. **Rewind is inclusive of the target turn**: the `user.message` with that id and everything after it are removed (opposite sign of fork's cut: fork keeps up to but excluding, rewind removes from and including; in both cases you pass the first turn to drop). File untouched; model then answered `A=1,C=unknown`.
- `rewind({eventId: turn2, mode:"conversation-and-files"})` → `outcome:"success", restoredFiles:[".../made.txt"], eventsRemoved:21`; **`made.txt` deleted** (it was created in that turn). PASS.
- Untracked session + `conversation-and-files` → `outcome:"file-change-tracking-disabled"` (no side effects).
- Errors: eventId not a root user turn → RPC error `Rewind event '<id>' is not a current root user turn` (also for a non-user event). Busy session → `outcome:"session-busy"`.
- **`session.snapshot_rewind`** `{eventsRemoved, upToEventId}` is **live-only and ephemeral**: it reached the handler (`upToEventId` = the rewound user.message id) but is **not in `getEvents()`**. After rewind `getEvents()` simply has the events gone (journal rewritten, parent chain intact). Disk file after rewind was shorter/rewritten, no rewind marker. A client that is not connected at the time cannot learn that a rewind happened except by diffing.
- Not crash-atomic (docs): files restored before truncation.
- Verdict: **PASS** for conversation and file restore; conversation rewind is destructive (no undo). The spike's separation "conversations branch; filesystem does not roll back" is right by default; file rollback is an explicit opt-in mode that needs `trackFileChanges` from the first turn.

## 4. Replay on resume

`resumeSession(id)` with a new client on a finished session (2 turns, one tool call):

- `events.onEvent` handler registered before resume saw **7 events, none historical**: `session.resume, session.title_changed, session.managed_settings_resolved, session.custom_agents_updated, session.skills_loaded, session.indexed_search`. **History is not re-emitted** (matches the spike's "not replayed after resume"). A late `session.on` saw the same.
- Journal gets `session.shutdown` + `session.resume` appended (visible in `getEvents`, `data.eventCount:27, eventsFileSizeBytes, selectedModel, context{cwd,gitRoot,repository}`). With `suppressResumeEvent:true` the handler saw 5 events (no `session.resume`) and no new `session.resume` appeared in `getEvents` (my count check in the probe compared against the first run and is not conclusive about the earlier one; the 0 count after suppress is the evidence).
- **Replay recipe:** `await resumed.getEvents()` (or `readPersistedEvents` cold, no resume needed) and project:
  - `user.message.data.content` (+ `attachments`; `transformedContent` is the model-visible text with injected datetime/system reminders, don't show it)
  - `assistant.message.data {messageId, content, toolRequests:[{toolCallId,name,arguments,toolTitle,intentionSummary}], phase:"final_answer", model, outputTokens}` (tool-calling messages have `content:""`)
  - `tool.execution_start.data {toolCallId, toolName, toolTitle, arguments, shellToolInfo}`
  - `tool.execution_complete.data {toolCallId, success, result:{content, structuredContent}, shellExecution:{exitCode}}` (the call id is the join key: usable for ACP `tool_call`/`tool_call_update`)
  - skip `system.message`, `instruction.update`, `session.*`, `permission.*`, `usage_checkpoint`.
  - `assistant.reasoning` does not appear in getEvents in this probe.
  - Usage/cost is not in the replayable stream (`assistant.usage` ephemeral; disk `session.usage_record` exists but is opaque).
- Verdict: **PASS** on "not re-emitted"; replay must be synthesised by us from the journal. A session loaded only for replay still appends `session.resume`/`session.shutdown` unless `suppressResumeEvent` or the cold `readPersistedEvents` path is used; prefer the latter for `replayFrom`.

## 5. `importConversation`

`session.rpc.history.importConversation({events})`, returns `null`, ~4 ms, fresh session:

Accepted event types: only `user.message{content, attachments?[blob]}`, `assistant.message{messageId (required), content, model?, turnId?, toolRequests?[{name,toolCallId,arguments}]}`, `tool.execution_start{toolCallId, toolName, arguments?, turnId?}`, `tool.execution_complete{toolCallId, success, result?{content}|error?{message,code?}, turnId?}`.

Synthetic chat where Bash "ran" `echo SECRET-42 > x.txt`:

- **`x.txt` absent** after import and after a follow-up. PASS: no tool executes, no permission request.
- **No model call during import**: live events were only `user.message, assistant.message, tool.execution_start, tool.execution_complete, assistant.message` (no `model.call_*`, `assistant.usage`, `assistant.turn_start`, `permission.*`). PASS.
- Runtime assigns ids/timestamps, parentId chain continues the journal; `messageId` and `turnId` from the import preserved; `data.model` preserved.
- **Model sees it**: follow-up "what secret did the tool write to which file? (no tools)" → `SECRET-42 in x.txt`, and no tool call. After disconnect + resume with a new client: "which filename and exact command?" → `x.txt; echo SECRET-42 > x.txt`. PASS. (An earlier variant "repeat the secret" was refused by the model's own safety wording, i.e. not a history loss.)
- Imported user turn is a rewind point.
- Shapes (each on a fresh session):
  - empty `events: []` OK (no-op)
  - assistant first without user: OK
  - tool_complete without start: OK (not validated)
  - failed tool `{success:false, error:{message,code}}`: OK
  - dangling toolRequest without completion: OK (not validated; may confuse the next model call, untested)
  - blob attachment `{type:"blob", mimeType, displayName, data(base64)}`: OK (stored on the user message; model use of image not verified)
  - error `unknown variant 'assistant.reasoning'` (expected one of the 4 types): **reasoning/thinking, system, status cannot be imported**
  - error `unknown variant 'file'` for attachments (only `blob`)
  - error `missing field 'content'`
- **Import appends** to a session's journal; it works on a session that already has turns (we imported into a fresh one; the appended-after-real-turns case was only exercised for `user.message`). It requires an existing session, so cross-agent switching = create session → import → prompt.
- Limits: we send "other agent" tool names verbatim (`Bash`); the Copilot model may not have that tool, harmless since it is history. No `system` role, no thinking, no images other than blob, no ids/timestamps.
- Verdict: **PASS** for all spike hypotheses (no exec, no model call, model-visible, survives cold resume). Still unproven: large histories, compaction interaction, dangling tool requests behaviour on the next model call.

## 6. `sessionFs`

`new CopilotClient({sessionFs:{initialCwd, sessionStatePath:"/session-state", conventions:"posix"}})` + `createSession({state:{createSessionFsProvider: () => provider}})` (note `state.` nesting; resume needs it again):

- Everything session-scoped went to our provider; **`~/.copilot/session-state/<id>` was NOT created**. A turn worked, resume from our store worked with history intact.
- Calls (path relative to `sessionStatePath`): `readFile settings.json`, `readFile workspace.yaml`, `mkdir checkpoints|files|research`, `writeFile checkpoints/index.md`, `writeFile workspace.yaml.tmp.<uuid>` + `rename` → `workspace.yaml`, `readdirWithTypes files`, `readFile plan.md`, `readFile permissions.json`, `readFile events.jsonl` (ENOENT first), then **`appendFile events.jsonl`** (1.7 KB, 47 KB, 13 KB chunks of JSONL lines). Counts for one turn: readFile×8, mkdir×5, writeFile×3, rename×2, appendFile×3, readdirWithTypes×1. 19 calls on resume.
- No sqlite calls (capability not declared; SQL tools/todo tracking are then off). The events file in our store had 13 lines incl. all `getEvents` ids.
- `session.warning` appeared in the live stream when sessionFs was active (content not captured).
- `listSessions()` **does not list** sessions stored in a custom sessionFs (`false`). We must keep our own index.
- Verdict: feasible, and the first real way to own durable bytes (e.g. store events in our SQLite via `appendFile`), but the content of `events.jsonl` is the same runtime-internal format as §1; it solves "where", not "what shape". Treat as an option for later, not a prerequisite.

## 7. deleteSession, names, listSessions

- `createSession({name})`: shows in `workspace.yaml` (`name`, `user_named:true`) and in `listSessions()` as `summary: "<name>"` (there is no `name` field on `SessionMetadata`). Name also makes the session persist before any turn. `client.rpc.sessions.findByName({name})` returned `{matches:[]}` in my call (shape/semantics not resolved; likely needs different params), so don't rely on it.
- `listSessions({workingDirectory})` exact-match filter works (only that cwd's session). Metadata: `{sessionId,startTime,modifiedTime,summary,isRemote,context{workingDirectory,gitRoot,repository,branch},clientName:"sdk",lastClientName}`. Other filters `gitRoot`/`repository`/`branch` not exercised.
- `deleteSession(id)` removes it from `listSessions`, removes the on-disk dir, and `resumeSession` afterwards fails with `Failed to load session events: Session not found: <id>`. Forks are independent copies and survive deleting the source.

## Contradictions / corrections to the spike doc

1. **`send()` returns `data.messageId`, not the journal event `id`.** Fork `toEventId`, rewind `eventId`, truncate `eventId` use event ids. Mapping is needed (spike implies both are "message IDs").
2. Fork is exclusive (confirmed) but **rewind is inclusive of the named user turn** (removes it); both are "the first turn to discard".
3. "Not mutated" for fork: source gets one `session.info` appended. Conversation unchanged.
4. `session.snapshot_rewind` is ephemeral: a disconnected client cannot learn of a rewind from the journal.
5. The on-disk `events.jsonl` is not `getEvents()` (extra `usage_record`/`tool_baseline`, no `system.message`). The doc is right not to rely on it; `readPersistedEvents` is the sanctioned cold reader (not mentioned in the spike).
6. Import is narrower than "structured user/assistant/tool history": exactly 4 event types, blob attachments only, no reasoning/system. Otherwise confirmed.
7. `turnId` repeats ("0") across user prompts, and parentId is a flat chain: not usable as turn identity or branch topology.

## What this means for the adapter

**(a) ACP `session/resume` + `replayFrom`:** `resumeSession(id)` emits no history, so the adapter must read `readPersistedEvents` (cold, no resume side effects) or `getEvents()` and synthesise ACP `session/update`s (user_message_chunk / agent_message_chunk / tool_call + tool_call_update joined by `toolCallId`). Order is the journal order. `replayFrom` can be an event id (ids are stable across resume and fork). Don't expect usage/cost in replay. Resume appends `session.resume`/`session.shutdown` (unless `suppressResumeEvent`). Sessions under a custom sessionFs are invisible to `listSessions`.

**(b) `unstable_session_fork`:** native fork is good. Map ACP "fork at message M" → find M's `user.message` event; to keep turns 1..N pass the event id of turn N+1's user message (omit for head). Prefix event ids are preserved, so a canonical id table stays valid. Resume the new session id to use it.

**(c) Rewind:** `listRewindPoints` maps cleanly to ACP "rewind to turn". Conversation mode is destructive and inclusive; offer `conversation-and-files` only if the session was created with `filesystem.trackFileChanges: true` (cannot be added retroactively for earlier turns). Because the rewound journal has no marker, our own DB must record the rewind. For non-destructive "go back", prefer fork-at-N over rewind.

**(d) Cross-agent switching via import:** viable. New Copilot session → `importConversation` with user/assistant text and tool request/start/complete (tools from another agent are inert history, never executed) → continue; survives resume. Drop thinking and status; non-blob attachments must be inlined or omitted; there is no system-prompt channel (use `systemMessage` option). Tool names are not remapped, so the model sees `Bash` etc. as past facts. Remaining unknowns: huge histories, dangling tool requests, and compaction.
