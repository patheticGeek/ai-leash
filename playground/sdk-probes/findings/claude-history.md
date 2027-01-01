# Claude Agent SDK 0.3.352 — history, resume, fork, rewind, seeding

Probes: `src/claude/20-storage-resume.ts` … `26-rewind-resumed.ts` (+ `29-lib.ts` helper).
Real runs against `~/.local/bin/claude` (CLI 2.1.309), model `haiku`,
`settingSources: []`, cwd = scratch. Raw logs under `runs/claude-2*/events.jsonl`.
`bypassPermissions` was used in the probes so tool turns run unattended.

## 1. Storage

* Transcript: `~/.claude/projects/<cwd with every non-alphanumeric → "-">/<sessionId>.jsonl`
  (cwd is the realpath). Confirmed. `SessionStore` default `projectKey` is the same encoded string.
* One JSON object per line. **Far more than user/assistant**. Observed `type`s in one 2-step tool turn:
  `queue-operation`, `user`, `assistant`, `attachment` (environment, model, skill_listing,
  deferred_tools_delta, instructions, session_context incl. the user's email, prompt_snapshot,
  total_tokens_reminder, …), `atis-latch`, `api-request-shape`, `api-request-blob`, `api-request`,
  `last-prompt`, `ai-title`, `custom-title`, `cost-state`, `file-history-snapshot`, `mode`.
  No `summary` record seen (no compaction happened). `tool_use`/`tool_result` are not record types:
  they are content blocks inside `assistant` / `user` records.
* Chain: `uuid` + `parentUuid` (first = `null`). `attachment` records are *in the chain*
  (user → attachment… → assistant). **An assistant API message is split into one record per content
  block** (thinking, tool_use, text) sharing `message.id`, each with its own uuid.
  Tool results are `type:"user"` with `content:[{type:"tool_result",tool_use_id,…}]`
  (+ top-level `toolUseResult` structured output).
* Thinking blocks are persisted with `thinking:""` and a `signature` only (haiku).
* `getSessionMessages(id,{dir})` → `SessionMessage[]` = `{type, uuid, session_id, message, parent_tool_use_id, parent_agent_id}`.
  Follows the parent chain from the leaf, returns only user/assistant (attachments and metadata dropped;
  `includeSystemMessages:true` gave the same 6 here). Tool turn → 6 msgs:
  `user(text) / assistant(thinking) / assistant(tool_use) / user(tool_result) / assistant(thinking) / assistant(text)`.
  `message` is the raw Anthropic MessageParam (typed `unknown`).
* `listSessions({dir})` → `{sessionId, summary, lastModified, fileSize, customTitle?, firstPrompt, gitBranch, cwd, tag?, createdAt, archived?}`.
  Without `dir` it lists every project (all of the user's sessions) — always pass `dir`.
  `summary` = custom title, else `ai-title`, else first prompt.
* **Stability:** the file format is CLI-internal (SDK typings say so explicitly: "CLI-internal and
  not part of the SDK API surface"); it contains the user's memory files, email, system prompt snapshot
  and full API request blobs (~145 KB for a 2-step haiku turn). **Do not read it ourselves**;
  use `getSessionMessages`/`listSessions`. Writing synthetic files works (see §5) but relies on
  undocumented fields.

## 2. Resume & replay

* `query({options:{resume:id}})` appends to the **same** jsonl and keeps the **same session id**
  (39 → 51 lines).
* **No replay.** Stream of the resumed turn: `system/session_state_changed, system/init, assistant,
  rate_limit_event, result/success, system/session_state_changed` — only new messages. (No
  `replay-user-messages` flag was needed or tried; `isReplay` never appeared.)
* Model remembered A=1 and tool output (`alpha`) from the earlier turn.
* To replay history to an ACP client: `getSessionMessages(id,{dir})` and map blocks yourself
  (user text → user_message_chunk, assistant text/thinking → agent_*_chunk, tool_use+tool_result pair →
  tool_call/tool_call_update by `tool_use_id`). Tool structured output is only in the raw jsonl
  (`toolUseResult`), not in `SessionMessage`.
* `resume` of a deleted / `persistSession:false` session → error result
  `No conversation found with session ID: …` (fail loudly; good for "don't silently start blank").
* `continue:true` resumed the most recently modified session in cwd (it picked a fork I had just
  made, not the source) — don't use for deterministic selection.

## 3. Fork

Chat: A=1, B=2, C=3 (6 messages). `a1` = turn-1 assistant message.

| Method | Result |
|---|---|
| `forkSession(id,{dir,upToMessageId:a1})` | New session, 2 msgs (`user1`,`a1`) → **inclusive** boundary. Fork remembers only A=1. |
| `forkSession(id,{upToMessageId:user1})` | 1 msg (the user message) → inclusive for user ids too. |
| `query({resume:id, forkSession:true, resumeSessionAt:a1})` | New session id; model remembers A only. |
| source after all forks | Unchanged (same 6 uuids, still remembers A,B,C). |

* **Contradiction/gotcha:** `forkSession()` **remaps every uuid** (fork msg uuids ≠ source uuids), but writes
  `forkedFrom:{sessionId, messageUuid}` on copied records (visible in jsonl, not via `getSessionMessages`).
  `resume+forkSession+resumeSessionAt` keeps the **same uuids** in the new file. So canonical-event-id →
  native-uuid mapping must be re-read per fork (positional, via `getSessionMessages` on the fork).
* Fork title defaults to `"<title> (fork)"`; `title` option supported. No parent pointer in `SDKSessionInfo`.
* The cut must be a chain-entry uuid: for a tool turn use the **last assistant record** of the turn
  (an assistant message is several records; cutting at the first would leave a dangling tool_use).
  SDK doc: compaction ids behave specially.

## 4. Rewind

* `enableFileCheckpointing:true` + `q.rewindFiles(userMessageId,{dryRun?})`:
  restored `out.txt` v2→v1, deleted `new.txt` created after that message, and rewinding to the first
  message removed the file created in turn 1. `dryRun` returns `{canRewind, filesChanged[], insertions, deletions}` and
  changes nothing. Result `{canRewind:true, skippedLinks:0}`.
* **Only Write/Edit tool changes are tracked.** First attempt used Bash (`printf v2 > out.txt`):
  `canRewind:true, filesChanged:[]`, files not restored. (Silent no-op: surface that in UI.)
* The `userMessageId` is the `uuid` you put on your streamed `SDKUserMessage` (we supplied our own uuid) —
  the SDK honours it, so canonical ids can be used directly. Needs a **live Query** (streaming-input
  generator kept open). Breaking out of `for await` closes it → `Query closed before response received`.
* Works on a resumed query and across queries: rewind to a message from an earlier, closed query succeeded
  (checkpoints are persisted as `file-history-snapshot` records).
* `rewindFiles` does **not** touch the conversation (11 messages still there).
* Conversation rewind: `resume + resumeSessionAt:<uuid>` **without** `forkSession` keeps the same
  session id and **branches inside the same jsonl** (new user record's `parentUuid` = the cut point; old
  branch stays on disk but `getSessionMessages` follows the new leaf: 13 → 6 msgs). It is therefore
  destructive-to-view but not to disk; combine with `forkSession:true` for a non-destructive branch.

## 5. Seeding foreign history (cross-agent switch)

Synthetic transcript: user "write the secret…" / assistant text / assistant `tool_use{Bash, "echo SECRET-42 > x.txt"}` /
user `tool_result` / assistant "Done". Required per record: `parentUuid` chain, `isSidechain:false`, `type`, `uuid`,
`timestamp`, `sessionId`, `cwd`, `version`, `userType`, `message` (assistant needs `id`, `model`, `stop_reason`, `usage`).

* **(a) SessionStore — WORKS.** `options.sessionStore` (alpha) is called with `load(key)` (twice) then
  `listSubkeys`; we appended 5 synthetic entries to an `InMemorySessionStore` under
  `{projectKey: encodedCwd, sessionId: <new uuid>}` and `resume: <that uuid>`. The model answered
  *"SECRET-42, written by `echo SECRET-42 > x.txt` into x.txt"*. `x.txt` never created. No local jsonl was
  created in `~/.claude/projects` (materialised to a temp dir), and the SDK then `append`s the new turn
  (entries incl. `queue-operation,user,attachment…,assistant`, then `last-prompt,mode,cost-state`) —
  i.e. the store is a full dual-write mirror (every turn: ~15 entries, mostly `attachment`s). `getSessionMessages(id,{sessionStore})` also reads it.
  Store-call log: `load → load → listSubkeys → append(12) → append(3)`.
* **(b) Synthetic JSONL on disk — WORKS.** Written to `~/.claude/projects/<enc>/<uuid>.jsonl`;
  `getSessionMessages` and `listSessions` see it (5 msgs), resume answers from it, and with `Bash` enabled the model
  summarised without running anything (0 tool_use blocks, `x.txt` absent).
* **(c) Streaming input — only user text.** `SDKUserMessage.message` must be role `user`; an assistant-role
  message in the stream makes the CLI exit 1 (`Expected message role 'user', got 'assistant'`). So prior assistant
  turns can't be injected there; text handoff (`<handoff>` block in the prompt) works but is user text.
* Edge cases through the SessionStore path:
  * foreign tool name/id (`copilot_shell`, `call_abc123`): accepted, model reads both back correctly.
  * orphan `tool_use` with no result: accepted; model said the call "was interrupted" (no rerun, tools disabled in probe).
  * orphan `tool_result` with no matching `tool_use`: accepted (repaired silently).
  * 400-record history: accepted, model retrieved item 137 correctly.
* Lossiness: thinking is not carried (can't be, foreign); our canonical record must produce `tool_use` input as JSON object;
  structured `toolUseResult`, images/attachments, usage/cost, and Claude's `attachment` context records are not synthesised
  (model-visible content only). Tool names stay foreign; model does not know the tool exists in its own toolset.
  Not tested: image blocks, MCP tools, prompt-cache cost of a big seeded history, forged signatures.
* Caveat: this uses an `@alpha` API and an undocumented entry shape; pin the SDK/CLI and keep a contract test.

## 6. Management

* `renameSession(id,title,{dir})` → `customTitle`/`summary` updated; `tagSession(id,tag|null)`.
* `archiveSession` → still on disk and listed with `archived:true`; **sending a prompt unarchives** it. Rejects `sessionStore`.
* `deleteSession` removes `<id>.jsonl` and `<id>/` subagent dir; `getSessionMessages` → `[]`; resume → error;
  second delete throws "not found". With a store it calls `store.delete` only if implemented.
* `persistSession:false`: no jsonl, `getSessionMessages` → `[]`, resume fails ("No conversation found") — an ACP
  session can't be loaded after restart. Can't be combined with `sessionStore`.
* `options.sessionId` (uuid) is honoured, so AI Leash can pick the native id up front.

## PASS/FAIL vs `acp-sdk-session-spike.md`

| Claim | Verdict |
|---|---|
| `resume`, `listSessions`, `getSessionMessages`, `forkSession(id,{upToMessageId})` support native history/forks | PASS |
| `SessionStore` "is not a documented converter from arbitrary ACP history" | PASS as to documentation; **but it does work as a seeding channel** (see §5a) |
| "Claude has no documented general-purpose [history import] equivalent" | **Partly contradicted**: not documented as import, but `SessionStore.load` + synthetic entries (and a hand-written jsonl) is a working, no-execution path |
| `upToMessageId` meaning unknown ("verify exact meaning") | Inclusive; ids are remapped in `forkSession()` (not in resume+fork) |
| "Local writes, cwd key, subagent entries" of SessionStore need handling | PASS: key = encoded realpath cwd; store is dual-written each turn; `listSubkeys` queried on resume |
| "Do not replay old prompts through the agent" | PASS (resume doesn't replay; seeding doesn't rerun tools) |
| Fork "does not mutate the source" | PASS for `forkSession` and resume+`forkSession:true`; **FAIL for resume+`resumeSessionAt` without fork** (branches the source in place) |

## Implications

* **(a) session/resume + replay:** use `resume` (same id) and `getSessionMessages` to build the ACP replay;
  the SDK itself doesn't replay. Keep the native id + cwd (dir) in the binding; `resume` of a missing session
  errors, so handle by explicit handoff. Pass `dir` always. `persistSession:false` ⇒ not resumable.
* **(b) unstable_session_fork:** `forkSession(id,{upToMessageId: <last assistant record of the turn>})`
  (inclusive). Re-derive native uuids for the fork positionally (they're remapped); title option available.
  For "fork at head" use plain `forkSession(id)`.
* **(c) rewind:** files: `enableFileCheckpointing` + keep one live Query with streaming input and our own message
  uuids; only Write/Edit are covered (warn about Bash/MCP changes). Conversation: `resumeSessionAt`+`forkSession:true`
  (non-destructive); without `forkSession` it overwrites the visible branch of the same session id.
* **(d) cross-agent switching:** feasible without a text handoff: write canonical turns as synthetic entries into
  a `SessionStore` (preferred: no files in `~/.claude`, `load` is the only hook) under a fresh `sessionId`
  (`options.sessionId` / `resume`), then `resume`. Tool calls come through as real tool_use/tool_result history and are not re-executed.
  Mark such sessions as seeded (lossy, foreign tool names) and keep the SDK pinned; fall back to a labelled
  user-text handoff (c) if the store contract changes.
