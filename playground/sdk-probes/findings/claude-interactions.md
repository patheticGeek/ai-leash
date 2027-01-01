# Claude Agent SDK: permissions, questions, plan mode, hooks, interrupt

Live probes of `@anthropic-ai/claude-agent-sdk` 0.3.352 against
`~/.local/bin/claude`, model `haiku` (`claude-haiku-5-5`; `sonnet` =
`claude-sonnet-5-5` where noted). Probes: `src/claude/10-harness.ts` (helper),
`11-canusetool`, `12-modes`, `13-auto`, `14-askuser`, `15-plan`, `16-hooks`,
`17-session-rule`, `18-interrupt`. Raw logs: `runs/claude-1x-*/events.jsonl`.

All runs used `settingSources: []` (no user/project settings, rules or hooks)
and `maxTurns` 5–10. Effects of that: no allow rules pre-approve anything, so
every non-read-only call is "ask"; with real user settings (`allowedTools`,
`permissions.allow`, hooks) fewer calls reach `canUseTool`. Everything below is
therefore the *floor* of prompts, not what a user with settings sees.

Caveats of the runs themselves:

- Running Bash scenarios with `git commit` made GPG pop a pinentry on the
  user's display once (13-auto). The agent's own commands are not sandboxed.
- Plan mode wrote 3 plan files to `~/.claude/plans/plan-then-once-*.md`
  (outside the cwd, without going through `canUseTool`). See section 4.
- A first draft of the auto-mode probe (destructive-sounding commands) was
  blocked by the *outer* harness's own auto classifier, so the auto *denial* path
  was **not** reproduced through the SDK (see section 2).

## 1. `canUseTool(toolName, input, options)`

Real `options` objects (trimmed; `signal` omitted). Fields seen across tools:
`suggestions`, `blockedPath`, `decisionReason`, `decisionReasonType`,
`displayName`, `description`, `toolUseID`, `requestId`, `agentID`,
`requiresUserInteraction`. **`title` was never present** on any call, so there
is no ready-made prompt sentence; build one from `displayName` + `description` +
`input`.

```jsonc
// Bash `echo hi > out.txt`
{ "toolName": "Bash",
  "input": { "command": "echo hi > out.txt", "description": "Write \"hi\" into out.txt" },
  "options": { "displayName": "Bash", "description": "Write \"hi\" into out.txt",
    "blockedPath": "<cwd>/out.txt",
    "suggestions": [
      { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "echo hi *" }], "behavior": "allow", "destination": "localSettings" },
      { "type": "addDirectories", "directories": ["<cwd>"], "destination": "session" } ],
    "toolUseID": "toolu_012x…", "requestId": "32b07e61-…" } }

// Write
{ "input": { "file_path": "<cwd>/hello.txt", "content": "hello" },
  "options": { "displayName": "Write", "description": "hello.txt",
    "suggestions": [{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }] } }

// Edit
{ "input": { "file_path": "<cwd>/notes.txt", "old_string": "beta", "new_string": "BETA", "replace_all": false },
  "options": { "displayName": "Edit", "description": "notes.txt",
    "suggestions": [{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }] } }

// Read outside cwd
{ "input": { "file_path": "/etc/hostname" },
  "options": { "displayName": "Read", "description": "/etc/hostname",
    "decisionReason": "Path is outside allowed working directories", "decisionReasonType": "workingDir",
    "suggestions": [{ "type": "addRules", "rules": [{ "toolName": "Read", "ruleContent": "//etc/**" }], "behavior": "allow", "destination": "session" }] } }

// WebFetch (haiku routed it through a sub-agent: options.agentID is set)
{ "input": { "url": "https://example.com", "prompt": "What is the title…" },
  "options": { "displayName": "WebFetch", "description": "https://example.com", "agentID": "aa259ec0…",
    "suggestions": [{ "type": "addRules", "rules": [{ "toolName": "WebFetch", "ruleContent": "domain:example.com" }], "behavior": "allow", "destination": "localSettings" }] } }
```

Field meaning:

| Need | Field | Notes |
|---|---|---|
| Human title | `options.displayName` ("Bash", "Write") | short noun only. `options.title` is declared in `sdk.d.ts` but was **absent on every real call**. |
| Description | `options.description` | Bash: the model's own `input.description`; Write/Edit/Read: file basename or path; WebFetch: the URL. Untrusted model text. |
| Command | `input.command` (Bash) | `cwd` is not in the payload: use the query's `cwd`. |
| Why asked | `options.decisionReason` | only on some (e.g. Read outside cwd; "This command requires approval" for a curl in default mode). Not on plain Write/Bash. |
| Paths | `options.blockedPath` | Bash only (redirect target). |
| Sub-agent | `options.agentID` | present when a sub-agent made the call. |
| Dedupe | `toolUseID`, `requestId` | `toolUseID` maps to the `tool_use` block id. |

Result shapes (what the agent sees):

| Result | Observed |
|---|---|
| `{behavior:'allow'}` | tool runs. |
| `allow` + `updatedInput` | **the rewritten input runs**: `echo original > a.txt` rewritten to `echo REWRITTEN > a.txt`, and `cat a.txt` printed `REWRITTEN`. The agent noticed the mismatch. |
| `{behavior:'deny', message}` | tool_result `is_error:true`, content is exactly `message` ("USER SAID NO: policy PX-9"); the agent quoted it. Listed in `result.permission_denials` (`tool_name`, `tool_use_id`, `tool_input`). Turn continues. |
| `deny` + `interrupt:true` | tool_result = "The user doesn't want to proceed with this tool use… STOP what you are doing" (**the custom `message` is NOT shown to the agent**). Turn ends: `result.subtype = "error_during_execution"`, `terminal_reason: "aborted_streaming"`, and **the `for await` iterator then throws** `Claude Code returned an error result: [ede_diagnostic] …`. The second queued Bash never ran. |
| allow + `updatedPermissions` | see below |

`updatedPermissions` with `destination:'session'` (17-session-rule):

| Case | 2nd ask suppressed? |
|---|---|
| `addRules {Bash, "touch same.txt"}` session, then identical `touch same.txt` | **yes** (1 ask) |
| `addRules {Bash, "touch:*"}` session, then `touch p2.txt` | **yes** (1 ask) |
| `suggestions` echoed verbatim for Write (`setMode acceptEdits`, session) | **yes** (acceptEdits for the rest of the run) |
| `suggestions` echoed verbatim for Bash (`addRules` localSettings + `addDirectories` session) | **yes** (1 ask) |
| `addRules {Bash, "echo same > s.txt"}` / `"echo:*"` for commands **with a `>` redirect** | **no** (2 asks): the ask is the redirect-target path check (`blockedPath`), which a command rule does not satisfy; only `addDirectories` would |

Warning: Bash suggestions use `destination:"localSettings"`, which would write
`.claude/settings.local.json` in the project. For an "allow for this session"
button, rewrite every `destination` to `"session"` (the probe did), and do not
persist silently. `suppressAlwaysAllowRule` / `defaultToNo` exist in the types
and were never set in these runs.

## 2. Permission modes

Same four-step task per mode (Write file; `echo hi`; Read `/etc/hostname`;
`curl … -o dl.html`), `canUseTool` allows everything:

| Mode | Reached `canUseTool` | Notes |
|---|---|---|
| `default` | Write, Read (outside cwd; reason "Path is outside allowed working directories"), curl Bash (reason "This command requires approval") | `echo hi` is auto-allowed (read-only/safe) and never asked. |
| `acceptEdits` | Read outside cwd, curl Bash | Write not asked. |
| `plan` | `ExitPlanMode`, then (after approval, mode returns to default) Write, Read, curl | plan file writes are not asked. |
| `dontAsk` | **none** | everything not pre-approved is auto-denied: tool_result "Permission to use Write has been denied because Claude Code is running in don't ask mode…", `system.permission_denied` messages `{tool_name, decision_reason_type:"mode"}` and `result.permission_denials` = Write, Read, Bash. |
| `auto` (haiku **and** sonnet) | **none** in this task | accepted at start (`init.permissionMode:"auto"`); nothing denied, nothing asked. No error or fallback on haiku. |
| `bypassPermissions` | none | SDK logs warning `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED: canUseTool will not be invoked`. |

- **`auto` denial path not reproduced.** A benign scratch task never triggered the
  classifier; `git push origin main` / `npm publish --dry-run` also ran straight
  through (13-auto; `canUseTool` calls 0, `permission_denied` 0). The d.ts says
  classifier denials surface as `system.permission_denied`
  (`decision_reason_type:'classifier'`) and in `result.permission_denials`, and
  that an unchecked call reaches `canUseTool` with `autoModeUnchecked:true`.
  The *outer* harness's own auto mode (same Claude Code classifier) did deny a
  destructive command with: "Permission for this action was denied by the Claude
  Code auto mode classifier. Reason: [Destructive or Unwanted Actions]…", which is
  consistent with "may deny without calling the client" but was not seen from the SDK.
- **Omitted `permissionMode`** with `settingSources: []`: `init.permissionMode = "default"`
  (d.ts says it may be `auto` when settings make it default). Always pass it explicitly.
- **`bypassPermissions` without `allowDangerouslySkipPermissions` still started**
  in 0.3.352 (`init.permissionMode:"bypassPermissions"`, no error). Contradicts the
  d.ts ("requires"). Live switch without the flag **is** refused:
  `setPermissionMode('bypassPermissions')` rejects with "Cannot set permission mode
  to bypassPermissions because the session was not launched with
  --dangerously-skip-permissions". With the flag at launch, the live switch to bypass
  and back succeeds.
- **`setPermissionMode(mode)`** (live, in a `default` session) returns
  `{mode}` with the effective mode: acceptEdits, auto, plan, dontAsk, default all
  returned `{"mode":"<same>"}`. Confirmation comes via the returned promise and a
  `system.status` message carrying `permissionMode`.

## 3. AskUserQuestion

Arrives through `canUseTool('AskUserQuestion', input, options)`; options have
`displayName:"AskUserQuestion"`, `requiresUserInteraction:true`, no `suggestions`.
It is called even under `default` (and appears in `plan`).

```json
{ "questions": [
  { "question": "Which features?", "header": "Features", "multiSelect": true,
    "options": [ { "label": "Auth", "description": "Authentication feature" },
                 { "label": "Search", "description": "Search feature" } ] } ] }
```

(`preview?: string` on options exists in the types; not produced here. 1–4
questions, 2–4 options each, no "Other" option: the UI is expected to add it.)
Two questions in one call and `multiSelect:true` were both produced by haiku.

Answering: `{behavior:'allow', updatedInput:{questions, answers:{<question text>: <answer string>}}}`.
Keyed by the **question text** (not header, not index). multiSelect = labels joined by `", "`.

| Answer | Agent saw |
|---|---|
| `answers:{"Which database…?":"SQLite"}` | `Your questions have been answered: "Which database should the project use?"="SQLite". You can now continue…`; agent reported SQLite. |
| 2 questions, 2nd multiSelect `"Auth, Billing"` | `…"Which language?"="TypeScript", "Which features?"="Auth, Billing"…` |
| free text: `answers:{q:"DuckDB (…)"}` plus `response:"Actually I prefer DuckDB"` and `annotations:{q:{notes}}` | `The user responded: Actually I prefer DuckDB` (`response` **replaces** the answers text; notes not shown). |
| `deny` with message | tool_result `is_error:true` = the message; agent: "You declined to answer". |
| `allow` with **no** `answers` | tool_result "The user did not answer the questions."; the agent **asked again** (2 calls), then gave up. |

Per `sdk-tools.d.ts` the output also supports
`annotations[q].unanswered: 'skipped'|'replied_in_chat'|'dismissed'`; that was not
probed (the d.ts says `skipped`/`[No preference]` tell the model there was no
answer without re-asking being implied).

Elicitation option: **`Options.onElicitation?: OnElicitation`** exists
(`(request:{serverName,message,mode?:'form'|'url',url?,elicitationId?,requestedSchema?,title?,displayName?,description?}, {signal,requestId}) => Promise<{action:'accept'|'decline'|'cancel', content?}|null>`),
plus hook events `Elicitation`/`ElicitationResult`, plus `onUserDialog`. It is
for **MCP-server** elicitation only, not AskUserQuestion (which is a plain tool
through `canUseTool`). Unhandled elicitations are declined automatically. Not
exercised live (no MCP server in the probe).

## 4. ExitPlanMode (plan mode)

`canUseTool('ExitPlanMode', input)`:

```json
{ "plan": "# Plan: create hello.txt\n\n## Context…\n## Steps\n1. …\n",
  "planFilePath": "~/.claude/plans/plan-then-once-the-bubbly-bonbon.md" }
```

options: `displayName:"ExitPlanMode"`, `requiresUserInteraction:true`, no suggestions.
The `allowedPrompts` field in the d.ts is deprecated and absent. Before this call
the agent `Write`s the plan to `planFilePath` (in `~/.claude/plans/`, outside cwd) and
**that write never reaches `canUseTool`**. In haiku the tool was deferred: a
`ToolSearch` call preceded `ExitPlanMode`.

- **Approve** (`allow`, with or without `updatedPermissions`): tool_result "User has approved your plan. You can now start coding… ## Approved Plan: …". `system.status` then reports `permissionMode:"default"` (the pre-plan mode; the probe started in `plan` so there was no earlier mode to return to). The next Write was asked via `canUseTool` (suggestion `setMode acceptEdits`). So approval **does not** grant edit rights; adding `updatedPermissions:[{type:'setMode',mode:'default'}]` made no visible difference.
- **Reject** (`deny` + message): tool_result `is_error:true` = the message; mode stays `plan`; the agent revised the plan and called `ExitPlanMode` again (2 calls), then fell back to `AskUserQuestion`.

## 5. Hooks

Hook order for one Bash call in `default`: `PreToolUse` → (`canUseTool` called) →
`PermissionRequest` → `PostToolUse` → `Stop`. Inputs (trimmed):

```json
{ "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command":"touch hk.txt","description":"…"},
  "tool_use_id": "toolu_01Ck…", "permission_mode": "default", "cwd": "<cwd>", "session_id": "…", "prompt_id": "…", "transcript_path": "…", "effort": {"level":"medium"} }
{ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": {…},
  "permission_suggestions": [{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"touch hk.txt"}], …}] }
{ "hook_event_name": "PostToolUse", "tool_response": {"stdout":"","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":true}, … }
{ "hook_event_name": "Stop", "stop_hook_active": false, "last_assistant_message": "Done.", "background_tasks": [], "session_crons": [] }
```

- **PreToolUse deny** (`hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason}`): `canUseTool` **not** called; tool_result `is_error:true` "PreToolUse:Bash hook error: blocked by PreToolUse hook" (the reason text was *not* surfaced, the agent said "the hook didn't say why"); counted in `permission_denials`.
- **PermissionRequest hook exists** (`hookSpecificOutput.decision {behavior:'allow'|'deny', …}`) but does **not** preempt `canUseTool`. `canUseTool` fires first, then the hook; **whichever answers first wins**: immediate `canUseTool` allow beat a hook deny, immediate `canUseTool` deny beat a hook allow, and an immediate hook allow beat a `canUseTool` that was still pending for 2 s (the Bash ran, the later deny was ignored). Never rely on a hook to gate; and a `canUseTool` that is slower than a hook can lose.
- **Notification hook: never fired** in any headless run, including during permission prompts and the 5s interrupt run. No payload captured (shape per d.ts: `{message, title?, notification_type}`).
- `Elicitation`, `PermissionDenied` hooks registered; not triggered.

## 6. `interrupt()` during a running Bash

Bash was `python3 -c "import time; time.sleep(40)…"` (plain `sleep 40` is blocked by Claude Code itself: "Blocked: sleep 40…"). `interrupt()` after ~3 s returned `{"still_queued":[]}` in 5 ms. Messages that followed:

1. `user` tool_result `is_error:true`: "The user doesn't want to proceed with this tool use… STOP what you are doing…"
2. `user` text `[Request interrupted by user for tool use]` (when interrupted while only thinking: `[Request interrupted by user]`)
3. `result` `{subtype:"error_during_execution", is_error:true, stop_reason:"tool_use", terminal_reason:"aborted_tools"}` (`aborted_streaming` if no tool was running), `permission_denials: []`
4. `system.session_state_changed`
5. **the async iterator throws** `Claude Code returned an error result: [ede_diagnostic] …`

Whole run took 5.5 s, not 40 s. Cancellation must be detected as `terminal_reason in {aborted_tools, aborted_streaming}` and the thrown error swallowed, not surfaced as a failure.

## PASS/FAIL against the spike doc

| Claim ("Common permission levels" / "Permission and question mapping") | Result |
|---|---|
| Ask = `permissionMode:'default'` + forward `canUseTool` | **PASS.** Reaches `canUseTool` for Write/Read-outside/network-ish Bash; read-only Bash (`echo hi`) and in-cwd reads are not asked. |
| "Ask means ask on every request the SDK considers permission-requiring, not every call" | **PASS** (confirmed: `echo hi`, in-cwd Read auto-allowed). |
| Agent decides = `'auto'`; "some requests still reach `canUseTool`" | **UNVERIFIED / not reproduced.** `auto` available on haiku and sonnet, no error, 0 `canUseTool` calls and 0 denials in 3 tasks. Denial/ask shapes only from d.ts. |
| "Classifier may deny without calling the client" | **PARTIAL.** Consistent with d.ts and the outer harness's classifier message; SDK-side `permission_denied` for the classifier not seen (only `reason type "mode"` from `dontAsk`). |
| Full auto = `bypassPermissions`, "subject to deny/ask rules" | **PASS** with a note: `canUseTool` never called (SDK warns). |
| "Live switching into bypass can require `allowDangerouslySkipPermissions` at startup" | **PASS** (live switch without it is rejected; with it succeeds). **FAIL** on the implied safety: starting in `bypassPermissions` *without* the flag still worked in 0.3.352. The adapter must itself refuse to start bypass unless the user chose Full auto. |
| `setPermissionMode()` "validate the returned effective mode" | **PASS.** Returns `{mode}`. Not seen to differ from the request for supported modes. |
| `acceptEdits`/`plan`/`dontAsk` are not substitutes | **PASS.** `dontAsk` silently denies everything unapproved. |
| "do not add blanket `allowedTools`" / hooks and rules resolve before the callback | **PASS** (PreToolUse deny skips `canUseTool`). |
| User questions remain `elicitation/create` in all levels | **PASS** for AskUserQuestion: it reaches `canUseTool` in `default`, `plan` (and is the only way a question arrives); not asked at all in bypass/dontAsk/auto (not tested; with `canUseTool` shadowed in bypass the question cannot reach the host. **Needs a probe**). |
| (Implied) title/description available | **PARTIAL.** `title` is absent in practice; only `displayName` + `description`. |

Contradictions / surprises to carry into the adapter design:

1. `options.title` never present (d.ts declares it).
2. `bypassPermissions` starts without `allowDangerouslySkipPermissions`.
3. `PermissionRequest` hook does not override `canUseTool`: it races it.
4. `deny` with `interrupt:true` and `interrupt()` both make the **iterator throw** after a `result`.
5. Session rules do not stop re-asks for Bash commands with redirects; `suggestions` default to `localSettings`.
6. Plan-mode plan-file write goes to `~/.claude/plans` without a prompt; approval returns to the previous mode, not to `acceptEdits`.
7. `allow` on AskUserQuestion with no `answers` makes the agent ask again.

## Proposed mapping to ACP v2

**Permissions** (`canUseTool` → `session/request_permission`):

```jsonc
{ "sessionId": "…",
  "title": options.title ?? `${options.displayName}: ${options.description}`,   // title never present: synthesize
  "description": options.decisionReason ?? options.description,
  "subject": toolName === "Bash"
      ? { "type": "command", "command": input.command, "cwd": <query cwd>, "toolCallId": options.toolUseID }
      : { "type": "tool_call", "toolCall": { toolCallId: options.toolUseID, title: displayName, kind: read|edit|fetch, rawInput: input, locations: [file_path / blockedPath] } },
  "options": [
    { "optionId": "allow_once",   "name": "Allow",                    "kind": "allow_once" },
    { "optionId": "allow_session","name": "Allow for this session",   "kind": "allow_always" },  // only if options.suggestions && !options.suppressAlwaysAllowRule
    { "optionId": "reject_once",  "name": "Deny",                     "kind": "reject_once" } ] }
```

- `allow_once` → `{behavior:'allow'}` (add `updatedInput` only if the client edited the command; ACP v2 has no edit, so omit).
- `allow_session` → `{behavior:'allow', updatedPermissions: options.suggestions.map(s => ({...s, destination:'session'}))}` (never persist to `localSettings`/`userSettings`).
- `reject_once` → `{behavior:'deny', message:'The user denied this request.'}`, mapped from `{outcome:'selected'}`; a `{outcome:'cancelled'}` response or prompt cancel → `{behavior:'deny', message, interrupt:true}` **and** treat the following thrown error as `stopReason:'cancelled'`.
- Honour `options.signal`: if aborted, cancel the pending ACP request.
- `defaultToNo` → mark the reject option as default; `autoModeUnchecked` → note in `description`.
- `requiresUserInteraction` must never be auto-answered (AskUserQuestion, ExitPlanMode).
- Sub-agent `agentID` → label the request.

**AskUserQuestion** (`canUseTool` → `elicitation/create`): one `form` elicitation per call.

```jsonc
{ "sessionId": "…", "toolCallId": options.toolUseID, "mode": "form",
  "message": questions.length === 1 ? questions[0].question : "Claude has some questions",
  "requestedSchema": { "type": "object", "required": [<non-optional>],
    "properties": {
      // single select
      "q0": { "type": "string", "title": q.header, "description": q.question,
              "oneOf": [ { "const": "Postgres", "title": "Postgres — <description>" } ] },
      // multiSelect
      "q1": { "type": "array", "title": q.header, "description": q.question,
              "items": { "anyOf": [ { "const": "Auth", "title": "Auth — …" } ] } } } } }
```

- Property keys `q0…qN` (ACP property names must be stable identifiers); keep `qN → questions[N].question` to rebuild `answers`.
- "Other"/free text: add an optional sibling `string` property per question (`q0_other`) or one `response` string; if set, that text is the answer (`answers[question] = text`; for a free-text-only reply also send `response`).
- `accept` → `{behavior:'allow', updatedInput:{questions, answers:{[question]: label | labels.join(", ")}}}`; options' `preview` unused.
- `decline` → `{behavior:'allow', updatedInput:{questions, answers:{}, annotations:{[q]:{unanswered:'skipped'}}}}` is the closest to "user skipped" (**not probed**); simple alternative `{behavior:'deny', message:'User declined to answer'}` (verified: the agent stops and says so).
- `cancel` → `deny` with `interrupt:true`.
- Do not return `allow` with no `answers` (agent re-asks).
- `onElicitation` (MCP) maps to the same `elicitation/create`, passing `requestedSchema` through when `mode==='form'`, and `mode:'url'` for URL requests; return `{action, content}`.

**ExitPlanMode** → `session/request_permission` (not elicitation): `title` "Approve plan?", `description` = `input.plan` (markdown), options `Approve` (`allow_once`) / `Keep planning` (`reject_once`, message carries the user's feedback). Plan text also belongs in an ACP `plan`/content update. After approval re-assert the requested permission level with `setPermissionMode`, since the SDK returns to the pre-plan mode.

**Permission levels**: `Ask` = `default`; `Full auto` = `bypassPermissions` + `allowDangerouslySkipPermissions:true` only when the user picked it (the SDK would also start it without the flag); `Agent decides` = `auto`, needs a live denial probe before shipping. Hide it if `setPermissionMode('auto')` ever returns a different `{mode}`. Always pass `permissionMode` explicitly.

**Cancel**: `interrupt()`; ignore the following iterator error when the last `result.terminal_reason` is `aborted_tools`/`aborted_streaming`; report `stopReason:'cancelled'`.
