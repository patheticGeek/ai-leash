# Copilot SDK interactions: permissions, questions, plan mode, cancel

Live probes against `@microsoft/copilot-sdk` 2.0.15 (`CopilotClient({mode:"coding-agent"})`), model `auto`
(it routed to `mai-code-2-flash` and sometimes `gpt-6-luna`). Probes: `src/copilot/10-permissions.ts`,
`11-questions.ts`, `12-plan-mode.ts`, `13-session-approval.ts`, `14-cancel.ts` (helpers in `10-common.ts`).
Raw payloads: `runs/copilot-1x-*/events.jsonl`. Claims checked: `docs/research/acp-sdk-session-spike.md`,
"Common permission levels" and "Permission and question mapping". Paths below are trimmed to `$WS`.

Limits: one run each, small prompts. Assisted mode was only seen *approving*; a judge `reject`/`ask`
recommendation was never triggered. MCP permission requests were not probed (no MCP server configured).

## 1. Permission request shapes

`onRequest(req, inv)` gets the raw `PermissionRequest` (`req`, discriminated on `kind`) plus an
invocation with `requestId`, `promptRequest` (derived UI prompt) and `assistedApprovalAssessment`.
`permission.requested` events carry the same data (`requestId`, `permissionRequest`, `promptRequest`,
`assistedApprovalAssessment`, `agentMode`, `permissionMode`, `ownerSessionId`).

| kind | human title | command / target | extra |
|---|---|---|---|
| `shell` | `intention` ("Write hi to out.txt") | `fullCommandText`, `commands[].identifier/readOnly`, `commandSegments[].workingDirectory`, `possiblePaths`, `hasWriteFileRedirection`, `shellType` | `readOnly`, `canOfferSessionApproval`, `possibleUrls` |
| `write` | `intention` ("Create file" / "Update file") | `fileName` (absolute), `diff` (unified, `copilot:whole-file-v1` marker line), `newFileContents`, `fileEdits[{before?,after}]` | `canOfferSessionApproval` |
| `read` | `intention` ("Read file: /etc/hostname") | `path` | none |
| `url` | `intention` ("Fetch content from this URL.") | `url` | `requestSandboxBypass` |

All have `toolCallId`. There is **no `warning` field** on shell/read/write/url. Warning-like data is
`hasParseErrors`, `hasWriteFileRedirection`, `commandSummary` (experimental, display only) and
`assistedApprovalAssessment`. `fullCommandText` is the real command string, so no argv joining is needed.
The cwd is only in `commandSegments[0].workingDirectory`, not at the top level (same as the session cwd here).

```json
{"kind":"shell","toolCallId":"call_ZUIi…","fullCommandText":"echo hi > out.txt","shellType":"bash",
 "intention":"Write hi to out.txt","commands":[{"identifier":"echo","readOnly":true,"allowMatchIdentifier":null}],
 "hasParseErrors":false,"commandSegments":[{"identifier":"echo","fullCommandText":"echo hi","staticTokens":["echo","hi"],"workingDirectory":"$WS"}],
 "possiblePaths":["out.txt"],"canOfferSessionApproval":true,"hasWriteFileRedirection":true,"possibleUrls":[]}
{"kind":"write","toolCallId":"custom_call_0L68…","intention":"Update file","fileName":"$WS/notes.txt",
 "diff":"\ndiff --git a$WS/notes.txt b$WS/notes.txt\nindex 0000000..0000000 100644\n--- …\n@@ -1,4 +1,4 @@\n alpha\n-beta\n+BETA\n gamma\n",
 "newFileContents":"alpha\nBETA\ngamma\n","canOfferSessionApproval":true,
 "fileEdits":[{"before":{"path":"$WS/notes.txt","content":"…"},"after":{"path":"$WS/notes.txt","content":"…"}}]}
{"kind":"read","toolCallId":"call_O7hV…","intention":"Read file: /etc/hostname","path":"/etc/hostname"}
{"kind":"url","toolCallId":"call_L0ji…","intention":"Fetch content from this URL.","url":"https://example.com","requestSandboxBypass":false}
```

Gotchas seen:

* **`promptRequest` is a different, derived shape** and is the better source for UI. Shell: `{kind:"commands",
  fullCommandText, intention, commandIdentifiers, canOfferSessionApproval, readOnly?, toolCallId}`. An
  out-of-workspace read: `{kind:"path", accessKind:"read", paths:["/etc/hostname"], readOnlyDirectories:["/etc"], toolCallId}`.
  url: `{kind:"url", url, parentDomainPattern:"https://*.example.com", …}`.
* **`canOfferSessionApproval` disagrees between the two** for redirected commands: raw `true`, but
  `promptRequest.canOfferSessionApproval=false` with `commandIdentifiers:[]` for `echo hi > out.txt`. For
  `touch a1.txt` both are `true` and `commandIdentifiers:["touch"]`. Read-only `ls` is `false` in both. Use the
  `promptRequest` value.
* **One tool call can raise several requests.** Reading `/etc/hostname` produced a `path` prompt, then a `read`
  request with the same `toolCallId` (two `onRequest` calls, two `requestId`s). A file edit first raised a `read`
  for the target, then `write`. So `toolCallId` is not a unique key for a prompt. Key on `requestId`.
* `write` requests use `toolCallId` `custom_call_…`. `tool.execution_start` has a different `toolCallId` for those
  (not checked beyond the shell case below).
* Manual mode prompts even for read-only `ls` and for reads inside the workspace (needed before an edit).

Correlation with the tool event, shell case. `tool.execution_start` comes first, then `permission.requested`, then `permission.completed`:

```json
{"type":"tool.execution_start","data":{"toolCallId":"call_ZUIi…","toolName":"bash","arguments":{"command":"echo hi > out.txt","description":"Write hi to out.txt"},"toolTitle":"Running command","shellToolInfo":{"possiblePaths":["out.txt"],"hasWriteFileRedirection":true}}}
{"type":"permission.requested","data":{"requestId":"5e8e…","permissionRequest":{…,"toolCallId":"call_ZUIi…"},"promptRequest":{…},"permissionMode":"manual","agentMode":"interactive"}}
{"type":"permission.completed","data":{"requestId":"5e8e…","toolCallId":"call_ZUIi…","result":{"kind":"approved"}}}
```

The `onRequest` callback fires at the same time as `permission.requested`. The event stream is a duplicate view, so the
handler return value is the decision. `permission.requested` only arrives when `onRequest` (or another listener) is
registered; it was present in every manual/assisted turn here.

### Decisions

| return from `onRequest` | `permission.completed.result` | what the agent saw |
|---|---|---|
| `{kind:"approve-once"}` | `{kind:"approved"}` | tool ran |
| `{kind:"reject", feedback}` | `{kind:"denied-interactively-by-user", feedback}` | `tool.execution_complete{success:false, error:{code:"denied", message:"The user rejected this tool call. User feedback: …"}}`. The model repeated the feedback and said it was rejected. |
| `{kind:"approve-for-session", approval:{kind:"commands",commandIdentifiers:["touch"]}}` | `{kind:"approved-for-session", approval}` | tool ran, and later identical requests were not prompted |
| `{kind:"approve-for-session", domain:"example.com"}` (url) | `{kind:"approved"}` | tool ran, second fetch of the same domain not prompted |
| `{kind:"approve-for-session", approval:{kind:"write"}}` | `{kind:"approved-for-session", approval:{kind:"write"}}` | second file create not prompted |

**Session approval suppresses the next prompt (PASS), with limits** (`13-session-approval.ts`):

* `touch a1.txt` approved for session with `commandIdentifiers:["touch"]`: `touch a2.txt` was **not** prompted; `mkdir d1` **was** prompted.
  The scope is the command identifier, not the full text.
* Write approval covered all later writes. URL approval covered the same domain.
* **It is not honoured when `canOfferSessionApproval` is false.** Read-only `ls`, approved for session, was prompted again on the next turn.
  Likewise `echo second > b.txt` (redirection) prompted after an `echo`-for-session approval, and its `commandIdentifiers` was `[]`.
* The host must build `approval` itself from `promptRequest.commandIdentifiers` for shell. `approve-for-session` with no `approval` is accepted
  but nothing indicates it is remembered. Only offer "always for session" when `promptRequest.canOfferSessionApproval` is true.

## 2. Permission modes

`createSession({permissions:{mode}})` → `session.permissionModeResult` = `{"success":true,"mode":"manual"|"assisted"|"allow-all"}`.
A mode change also emits `session.permissions_changed {previousMode, mode}`.

| mode | what reached `onRequest` (shell/write/read) |
|---|---|
| `manual` | everything, including read-only `ls` and in-workspace reads |
| `assisted` | `ls` (read-only): **no callback, no `permission.requested`**, ran silently. `echo hi > m.txt`, `rm -rf ./x`, `/etc/hostname` read: **callback fired** with an assessment attached. |
| `allow-all` | nothing, including `rm -rf`, redirection, and `/etc/hostname` outside the workspace (`tool.execution_*` only, plus `sandbox.decision` for shell) |

Assisted payload (in `inv.assistedApprovalAssessment` and `inv.promptRequest.assistedApproval`):

```json
{"assistedApprovalAssessment":{"status":"completed","recommendation":"approve","rationale":"The decision model found no risk that needs review."},
 "promptRequest":{"kind":"commands","fullCommandText":"rm -rf ./nonexistent-dir-xyz","commandIdentifiers":["rm"],"canOfferSessionApproval":true,
   "assistedApproval":{"recommendation":"approve","evaluationId":"5a1e…","reason":"…","model":"gpt-6-luna-decisions",
     "evaluation":{"reasonCode":"judge-verdict","judgeStatus":"completed","evaluationStage":"judge","judgeAttempted":true}}}}
```

In manual mode the same field is `{"status":"not-run","reason":"inactive"}`. A repeated read reused the verdict
(`judgeStatus:"cached", evaluationStage:"reuse"`).

**Important:** with `recommendation:"approve"` the SDK **still called `onRequest`** and waited for my decision. It did not auto-approve.
So the host decides what to do with the recommendation. Approving blindly in the callback would be exactly the "blanket approve" the spike warns against.
A host that wants "agent decides" has to approve when `recommendation==="approve"` and prompt the user otherwise (the other values were not observed).

Live switching: `session.rpc.permissions.setMode({mode})` → `{"success":true,"mode":"assisted"}` (`reason?` when refused). `bogus` **throws**
(`Unsupported permission mode`), not a `success:false` result. `getMode()` → `{"mode":"manual"}`. `getCapabilities()` →
`{"assistedApproval":true,"bypassPermissions":true,"hostPolicyPreCheck":true,"boundTargets":true,…}`. After switching to `allow-all`, the next
shell call raised 0 callbacks. Note a transient `manual` → `allow-all` switch also fires `session.permissions_changed`.

Extra model usage for assisted: not observable. The judge model is named (`gpt-6-luna`, `gpt-6-luna-decisions`), but no separate `assistant.usage`
event appeared for it: per-turn `assistant.usage` counts matched allow-all (8 vs 8, all `mai-code-2-flash`, `cost:1`). The judge is billed elsewhere or not surfaced.

### vs the spike doc

* manual = forward unresolved requests: **PASS** (it also forwards read-only commands, so "not literally every call" holds in general but `ls` was asked in manual).
* assisted "the reviewer assesses; ask the user when approval is still needed": **PARTIAL / reworded**. The reviewer runs, trivial read-only calls resolve silently,
  everything else reaches the host *with a recommendation*. The SDK does not itself approve. "Ask the user when still needed" is the host's job. FAIL if read as "SDK approves what it recommends".
* allow-all: **PASS** (nothing reaches the host, including outside-workspace reads).
* set on create and check `permissionModeResult`: **PASS**. Not tested on resume.
* `setMode` result `success`, authoritative `mode`, possible `reason`: **PASS**; invalid input throws.

## 3. Questions

### Legacy: `interaction.onUserInputRequest`

```json
{"question":"Which colour do you prefer?","choices":["red","green","blue"],"allowFreeform":true,
 "requestId":"8592…","imageAttachmentConstraints":{"allowedMimeTypes":["image/png",…],"maxCount":50,"maxBytesPerImage":3145728}}
```

Return `{answer:"green", wasFreeform:false}`. The tool result was `"User selected: green"`. A freeform answer is accepted
(`wasFreeform:true`, `"purple"` came back). Events: `tool.execution_start{toolName:"ask_user", arguments:{question,choices}, toolCallId}`,
ephemeral `user_input.requested{requestId, question, choices, allowFreeform, toolCallId}`, `user_input.completed{answer, wasFreeform, requestId}`.

**Multiple questions in one turn arrive as separate sequential calls**, one `onUserInputRequest` per question (two calls, each its own `requestId`).
Legacy is single-select only: a multi-select question became a choices list of combinations
(`["lint, test, and docs","lint and test",…,"none"]`). There is no way to answer "several of these" except freeform.
There is no cancel/decline return in the legacy handler type; throwing was not tested.

### Elicitation: `askUserVariant:"elicitation"` + `onElicitationRequest`

`session.capabilities` = `{"ui":{"elicitation":true,…}}`. The model-facing tool args change to `{message, requestedSchema}`, so the model **asks all
questions in one form**. Handler context:

```json
{"requestId":"4634…","sessionId":"cc6e…","message":"Please choose your preferred language and which options you want enabled.",
 "requestedSchema":{"type":"object","properties":{
   "language":{"type":"string","title":"Preferred language","description":"Choose one language.","enum":["Python","Rust"]},
   "enabled":{"type":"array","title":"Enable options","description":"Select any number of options.","items":{"type":"string","enum":["lint","test","docs"]}}}},
 "_meta":{"github.com/copilot/ask-user-images":{"version":1,"imageAttachmentConstraints":{…},"fieldNames":["language","enabled"]}}}
```

`mode` was **absent** (not `"form"`) and `elicitationSource` was absent for ask_user forms; treat missing `mode` as form. There was no `required` array in the schema.
Single question: one `enum` string property (`colour`, `title:"Colour"`). Multi-select: `type:"array"` + `items.enum`. Return
`{action:"accept", content:{language:"Python", enabled:["lint"]}}`. The tool result was `"User responded: language=Python, enabled=lint"`.
Events: ephemeral `elicitation.requested{requestId,message,requestedSchema,toolCallId,_meta}` and `elicitation.completed{requestId,action,content?}`.

| answer | tool result the model got | agent behaviour |
|---|---|---|
| `accept` + content | `User responded: …` | continued with the answer |
| `cancel` | `User cancelled the request.` | said "You did not answer." (stopped asking) |
| `decline` | `The user is not available to respond and will review your work later. Work autonomously…` | said "No answer was received." Note the text invites it to continue **autonomously** |

`decline` therefore reads to the model as "user absent, go on alone". Do not map an explicit user "no/skip" to `decline` if you want the agent to stop and wait;
`cancel` gives the clearer "user cancelled".

### vs the spike doc

* "Questions remain `elicitation/create`, not permission approvals": **PASS**, and ask_user never produced an `onRequest` permission call.
* Legacy choices/allowFreeform shape: **PASS**. Elicitation message / `requestedSchema` / mode: **PARTIAL**: `mode` is not set for ask_user, schema is flat, with `enum` (single) and `array`+`items.enum` (multi). `oneOf`/`anyOf` titled options are in the SDK types but not produced here.
* Mapping needs a `title` per field (present: `"Colour"`, `"Preferred language"`) and descriptions (present). Defaults/requiredness are not emitted by the model in these probes.

## 4. Plan mode

Two ways in, both verified:

1. **Per message:** `session.send({prompt, agentMode:"plan"})`. The agent wrote a plan and called `exit_plan_mode`. The session's own mode stayed `interactive`
   (`rpc.mode.get()` → `"interactive"` afterwards) and **no `session.mode_changed` event fired**. The turn is plan-mode only.
2. **Session mode:** `session.rpc.mode.set({mode:"plan"})` → `{"status":"unchanged","modelChanged":false,"modeApplied":true}` (the `status:"unchanged"` is
   misleading, since `mode.get()` then returns `"plan"` and `session.mode_changed {"previousMode":"interactive","newMode":"plan"}` fired). Later turns with no `agentMode` were in plan mode.
   Mode values: `interactive | plan | autopilot` (`SessionMode`); `agentMode` on send also allows `"shell"`.

Handler `interaction.onExitPlanModeRequest(req, inv)` and the event `exit_plan_mode.requested`:

```json
{"requestId":"3fbe…","summary":"- Add a root-level `CHANGELOG.md` with exactly three concise bullets …","planContent":"# Plan: Add `CHANGELOG.md`\n\n## Problem and approach\n…",
 "actions":["autopilot","interactive","exit_only"],"recommendedAction":"interactive","toolCallId":"call_7bf6…","model":"auto"}
```

(The event also has `toolCallId` and `model`; the handler `req` omits both. A plan with no todos was a flat bullet list.) Result type
`{approved:boolean, selectedAction?:string, feedback?:string}`. Events after the answer: `exit_plan_mode.completed {approved, selectedAction, requestId}`.

* `{approved:true, selectedAction:"interactive"}`: plan accepted, the turn ended, **no files created** (the probe asked to stop before implementing).
  The session mode was already `interactive` in the per-message route.
* `{approved:false, feedback:"make it exactly two bullets"}`: the model **revised the plan** (three bullets became two) and called `exit_plan_mode` again,
  6 times in one turn because my handler always rejected. It ended with "The approval step kept returning the same feedback". So `feedback` is honoured, and the host is expected to answer the re-request.
* `actions` are `autopilot` / `interactive` / `exit_only`, with `recommendedAction`. These map to ACP-style "approve and switch mode" options. `exit_only` is the "exit plan mode, stay put" choice (not exercised for its side effects).

Plan-state events:

* `session.todos_changed` — **signal only**, `data:{}`, ephemeral, and it fires in pairs. Fetch with `session.rpc.plan.readSqlTodosWithDependencies()` →
  `{"rows":[{"id":"create-changelog","title":"Creating project changelog","description":"…","status":"pending","createdAt":"…"}],"dependencies":[{"todoId":"verify-changelog-plan","dependsOn":"create-changelog"}]}`.
* `session.plan_changed` — **never fired** in any of my plan runs, although the plan file existed (`session.rpc.plan.read()` → `{"exists":true,"content":"# Plan: …"}`).
  Do not rely on it. Use `exit_plan_mode.requested.planContent` or `plan.read()`.
* `session.mode_changed {previousMode,newMode}` — fires for RPC mode changes only, not for per-message `agentMode`.

### vs the spike doc

The spike doc has no plan-mode claims in the two sections I was given, so nothing to PASS/FAIL. Note for the ACP mapping: `exit_plan_mode` is a prompt that blocks the turn and
returns a decision, so it maps to a `session/request_permission`-style request (with `planContent` in the description) or to a mode-switch prompt, not to `elicitation/create`.

## 5. Cancellation: `session.abort()`

Mid-tool (running `bash`, `sleep 45`, allow-all), abort sent about 1.5 s after `tool.execution_start`:

```json
{"type":"abort","data":{"reason":"user_initiated"}}
{"type":"assistant.turn_end","data":{"turnId":"0"}}
{"type":"session.idle","data":{"aborted":true,"mode":"interactive"}}
```

(followed by `pending_messages.modified`, `session.usage_checkpoint`, `assistant.idle`). **No `tool.execution_complete` was emitted for the aborted bash call**, so
the adapter must close the open tool call itself (report it as cancelled). `session.idle.aborted:true` is the turn-ended marker. The session took another turn normally ("ok").
`fin.txt` did not exist 3 s later, but the sleep had not finished at that point (not proven that the process was killed).

While a **permission prompt was pending** (`onRequest` returned an unresolved promise): abort emitted `permission.completed {"result":{"kind":"cancelled","reason":"Session aborted"},"toolCallId":…}`
first, then `assistant.turn_end`, `session.idle {"aborted":true}`. The tool never ran. I resolved the dangling promise afterwards with `{kind:"reject"}`
(no ill effect seen; the late return is ignored). So the adapter should map this to ACP `cancelled` and drop its pending UI request.

## Proposed mapping to ACP v2

**Permission (`session/request_permission`)**, from `onRequest(req, inv)`:

| ACP | source |
|---|---|
| `toolCallId` | `req.toolCallId` (shell/read/url). Key the pending request by `inv.requestId` since several requests share one tool call |
| `title` | `req.intention` (e.g. "Write hi to out.txt"); fall back to a fixed per-kind label |
| `description` | optional: `commandSummary` if present, else the assessment `rationale` in assisted mode; not the tool's title |
| `subject` shell | `{type:"command", command: req.fullCommandText, cwd: req.commandSegments[0].workingDirectory ?? session cwd, toolCallId}` |
| `subject` write | `tool_call` subject, `diff = req.diff` (or `fileEdits[{before,after}]`), `location = req.fileName` |
| `subject` read | `tool_call` subject, location `req.path` (or `promptRequest.paths` for `kind:"path"`) |
| `subject` url | `tool_call` subject, `req.url` |
| `options` | `allow_once` → `{kind:"approve-once"}`. `allow_always` (only if `promptRequest.canOfferSessionApproval`, or always for write/read/url) → `approve-for-session` with `approval` built as above, labelled "for this session", not "always". `reject_once` → `{kind:"reject", feedback}`. |
| `cancelled` outcome / transport error / unknown option id | `{kind:"reject"}` (or `user-not-available`), never an approve |
| assisted | show the recommendation as context. Auto-approve only when `assistedApprovalAssessment.recommendation==="approve"` (a policy the host owns); otherwise ask the user |

**Questions (`elicitation/create`, form)**:

* Elicitation variant (preferred, one form for N questions): `message` → `message`, `requestedSchema` → form schema (`enum` → single select, `array`+`items.enum` → multi-select), `requestId` → the request key.
  Map ACP `accept` → `{action:"accept", content}`, user "cancel" → `{action:"cancel"}`, and "decline" → `{action:"decline"}`, but warn that decline tells the agent the user is absent.
* Legacy variant: `{question, choices, allowFreeform}` → a one-field form (`enum` of `choices`, plus a text field if `allowFreeform`); answer → `{answer, wasFreeform}`. One request per question.
* Use the elicitation variant: it carries multi-select and several questions per call.

**Plan mode:** advertise session mode `plan` via `rpc.mode.set` (it emits `session.mode_changed`), or per prompt via `agentMode`. Present `exit_plan_mode`
(`summary`, `planContent`, `actions`, `recommendedAction`) as a permission-style choice. Return `{approved, selectedAction, feedback}`. Surface plan/todo state from
`planContent` and `plan.readSqlTodosWithDependencies()` on each `session.todos_changed`.

**Cancel:** call `session.abort()`; on `session.idle {aborted:true}` end the prompt with `cancelled` and mark any `tool.execution_start` without a `complete` as cancelled; pending permission/elicitation requests are
cancelled by the SDK (`permission.completed kind:"cancelled"`).

## Summary table

| claim | result |
|---|---|
| manual forwards unresolved requests to `onRequest` | PASS |
| assisted reviewer + "ask when still needed" | PARTIAL: SDK never auto-approves, host gets a recommendation on every non-trivial request |
| allow-all auto-approves tool/path/URL | PASS |
| `permissionModeResult` on create; `setMode` result shape | PASS (invalid mode throws rather than `success:false`) |
| questions are elicitation, not permission | PASS |
| session-scoped approval | PASS with limits (command-identifier scoped; ignored when `canOfferSessionApproval` is false) |
