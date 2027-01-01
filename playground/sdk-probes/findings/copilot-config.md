# Copilot SDK session configuration: system prompt, instructions, skills, tools, models, hooks

Live probes against `@microsoft/copilot-sdk` 2.0.15 (runtime `copilotVersion` 1.0.128, in-process),
`CopilotClient({mode:"coding-agent"})` unless stated; model `auto` (routed to `mai-code-2-flash`) or a named model.
Probes: `src/copilot/30-util.ts` (helpers), `32-system-prompt.ts`, `33-instructions-skills.ts`,
`34-instruction-dirs.ts`, `35-tools-mcp.ts`, `36-mcp-followup.ts`, `37-models-modes.ts`, `38-effort-modes.ts`,
`39-setmodel-shape.ts`, `40-hooks.ts`. Raw payloads in `runs/copilot-3x-*/events.jsonl` (gitignored). Claims checked:
`docs/research/acp-sdk-session-spike.md` sections "Configure the session, not the first prompt", "GitHub Copilot SDK",
"Models and dependent settings before the first prompt", "Which model actually ran?".
Limits: one run each (model output is nondeterministic, tool lists below are what the *model reports* plus events);
compaction-confirmation on model switch was not triggered (tiny conversations); `.git`-less layouts for
`instructions.directories` only partly tested.

## Summary table

| # | Claim / question | Result |
|---|---|---|
| 1a | `systemMessage` append / customize / replace reach `system.message` | PASS, all three |
| 1b | customize sections: replace `tone`, remove `code_change_rules` | PASS (model obeyed replaced tone) |
| 1c | system prompt changeable on a live session | PASS, undocumented: `session.rpc.options.update({systemMessage})` replaces it for the next turn (not in the typed `SessionUpdateOptionsParams`; cast needed) |
| 1d | `systemMessage` persists across resume | **FAIL**: not persisted at all, re-supply on every resume (also cold) |
| 1e | resume with a NEW `systemMessage` | replaces the old one wholesale (not merged) |
| 2 | AGENTS.md picked up by default; `skipCustomInstructions`; `directories`; `organizationText` | PASS / PASS / **mostly FAIL** (dirs only load `.github/instructions/*.instructions.md`) / PASS |
| 3 | skills dirs, `disabledSkills`, `includedBuiltinSkills`, `skills_loaded`, invocation | PASS |
| 4 | tool filters, `ToolSet`, `defineTool`+`skipPermission`, MCP stdio | PASS, with naming gotchas; `session.tools_updated` is NOT a tool list |
| 5 | `empty` vs `coding-agent` | differs a lot (below) |
| 6 | models: multiplier, effort, `setModel`, modes | no multiplier on `listModels()`; `setModel` README option shape is wrong; invalid effort is not validated live |
| 7 | hooks | PASS: `onPreToolUse` deny, `onUserPromptSubmitted` context/modify |

## 1. System prompt (`32-system-prompt.ts`)

Section ids come from `SystemMessageSection`. The model's full prompt arrives as ONE `system.message` event per turn
(`data: {role, content, contentBlocks, interactionId, metadata}`), 42.8k chars in coding-agent mode, so every check below
reads that event.

* **customize**: `sections:{tone:{action:"replace",content:"TONEMARK-…"}, code_change_rules:{action:"remove"}}, content:"APPENDMARK-…"`
  - prompt shrank 42807 → 39147 chars; the `# Tone and style` body ("Lead with the outcome…") was gone and replaced by
  `TONEMARK-…`; `<code_change_instructions>` / `<rules_for_code_changes>` gone; top-level `content` appended; model replied
  "Ahoy, matey—hello!" to a "always answer like a pirate" tone.
* **replace**: the whole `system.message` was just the 43-char replacement (vendor tool/safety/env text gone).
* **Live update**: `await session.rpc.options.update({systemMessage:{mode:"append",content:U1}})` → `{"success":true,"pluginHookCount":0}`;
  the next turn's `system.message` contained `U1` and had *lost* the earlier customize TONE/APPEND (it replaced the whole
  config, new mode wins). `rpc.options.update({instructions:{organizationText}})` likewise reached the next turn. A new
  `system.message` is emitted every turn, so there is no staleness. Caveat: `systemMessage` is not in the typed update
  params (`SessionUpdateOptionsParams` has `instructions`, `skills`, `tools`, `inference`, `mcp`, `hooks`…), so this works
  today but is not a contract; version-gate it.
* **Resume**: `createSession({systemMessage: customize(TONE0)+APP0})`, disconnect, `resumeSession(id, {})` → next
  `system.message` has neither. Same with a cold resume on a new client and with `append` mode. So the **`01-basics.ts`
  "persists across resume" PASS was a false positive**: the marker was in turn-1 history, and the model recalled it.
  `resumeSession(id, {systemMessage:{mode:"customize",…TONE2}})` → TONE2 present, TONE0/APP0 gone (replaced).
  `SessionOptionsBase.sessionLifecycleMode` docs also say "Not persisted; supply it again on cold resume", same pattern.

Spike doc: "On `session/new` or `session/resume`, send `systemPrompt`… append" is the right shape, and the adapter must
re-send on **every** resume. "Check whether each SDK can update system context on an existing session" → yes for Copilot
via `rpc.options.update` (untyped), otherwise re-supply on resume.

## 2. Instructions (`33-instructions-skills.ts`, `34-instruction-dirs.ts`)

| setup | result |
|---|---|
| coding-agent, `$WS/AGENTS.md` | PASS: content inside `system.message` (`<custom_instruction>` area) |
| `instructions.skipCustomInstructions:true` | PASS: AGENTS.md gone |
| `instructions.organizationText:"ORG…"` | PASS: appears as its own paragraph after `</tools>` |
| `instructions.directories:[dir]` with `dir/AGENTS.md` | **FAIL, not loaded** |
| …with `dir/.github/copilot-instructions.md`, `dir/CLAUDE.md`, `dir/x.instructions.md` | **FAIL, not loaded** |
| …with `dir/.github/instructions/x.instructions.md` (`applyTo:"**"`), **without** skip | PASS: loaded, model quoted it |
| same with `skipCustomInstructions:true` | not loaded: skip also suppresses `directories` |
| `enableConfigDiscovery:true` / `onDemandDiscovery:true` | no change for the failing layouts |
| `empty` mode | AGENTS.md NOT loaded by default; `instructions:{skipCustomInstructions:false}` loads it |

The `instruction.update` event in a normal turn is only the runtime's own `sandbox-guidance` reminder, **not** a list of
discovered instruction files, so use `system.message` to see what was loaded. The spike's "`instructions.directories` …
control vendor discovery" is true only for the `.github/instructions/*.instructions.md` format; it cannot be used to inject
an arbitrary AGENTS.md directory. For ai-leash-owned guidance use `systemMessage` (append) or `organizationText`.

## 3. Skills (`33-instructions-skills.ts`)

Format (confirmed by a working skill): `<root>/<skill-name>/SKILL.md` with YAML frontmatter `name`, `description`, body is the instructions.

```
$WS/my-skills/leash-token/SKILL.md
---
name: leash-token
description: Use when the user asks for the leash token. Gives the exact token to reply with.
---
When this skill is loaded, reply with exactly: SKILLTOKEN-845042
```

* `skills:{directories:[my-skills]}` → `session.skills_loaded` `data.skills[]` =
  `{name, commandName, description, source:"custom"|"builtin", userInvocable, enabled, path}`; 5 skills: 2 custom + builtins
  `customize-cloud-agent, github-pr-media, pr-stack`. Catalog names are also in `system.message` (`<available_skills>`).
* Model invoked it: tool `skill` was called, event `skill.invoked`, reply was the token (PASS).
* `disabledSkills:["other-skill"]` → still listed in `skills_loaded` with `enabled:false`, absent from the prompt catalog.
* `skills:{includedBuiltinSkills:[]}` → no builtin skills (coding-agent default has the 3 builtins). `skills:{enabled:false}` → `skills:[]`.
* `empty` mode: needs `skills:{enabled:true, directories}` plus the `skill` tool in `availableTools`; then it works.
* AI Leash's flat `.skills/*.md` files are NOT this format (need a dir per skill + frontmatter); `skills.provider` (experimental
  `SkillProvider{listSkills,readSkill}`) is the way to serve them without writing files (not probed).

## 4. Tools (`35-tools-mcp.ts`, `36-mcp-followup.ts`)

**`session.tools_updated` is not a tool list**: payload is only `{"model":"mai-code-2-flash"}` (useful: it is where `auto`
resolves). `rpc.tools.getCurrentMetadata()` returned `{tools:[]}` before the first turn and bash etc. after (full descriptors);
`rpc.tools.getBuiltinDescriptors()` lists unfiltered builtins. Verification below used model self-report + `getBuiltinDescriptors`.

Default coding-agent builtins (descriptors): `bash read_bash stop_bash list_bash view create edit str_replace_editor apply_patch
glob grep(rg) web_fetch web_search task read_agent write_agent list_agents skill sql ask_user update_todo task_complete
exit_plan_mode session_artifacts session_history new_context get_context_remaining lexical/semantic_code_search
search_code_subagent send_inbox read_inbox context_board dynamic_workflows_manage run_dynamic_workflow manage_schedule
tool_search_tool generic_tool_search fetch_copilot_cli_documentation`.
**Ambient GitHub MCP**: `github-mcp-server-{get_copilot_space,get_file_contents,list_copilot_spaces,search_users}` are present by default
(status `connected`, source `builtin`).

| config | result |
|---|---|
| `excludedTools:["bash"]` | bash gone but `read_bash stop_bash list_bash` remain: exclude all four to remove shell |
| `excludedTools:["builtin:bash","builtin:web_fetch"]` | PASS |
| `availableTools: new ToolSet().addBuiltIn(["view","glob","rg"]).addCustom("*").addMcp("*")` | PASS: those + custom + MCP (incl. github-mcp) |
| `availableTools:["view","bash","glob"], excludedTools:["bash"]` | PASS: exclusion wins → `glob, view` |
| `BuiltInTools.Isolated` | `ask_user task_complete exit_plan_mode task read_agent write_agent list_agents send_inbox context_board skill` (no file/shell tools) |
| MCP tool exclusion | tool name is `<server>-<tool>` (`probe-probe_secret`, `tool.execution_start.toolName`; also has `mcpServerName`, `mcpToolName`, `mcpTransport`, `mcpConfigSource`). `excludedTools:["mcp:probe_secret"]` **does not** match; `["mcp:probe-probe_secret"]` and bare `["probe-probe_secret"]` do. Glob suffixes (`mcp:probe-*`) do NOT work; only `mcp:*`/`builtin:*`/`custom:*` source wildcards are documented |
| drop the ambient GitHub MCP | `mcp:{disabledServers:["github-mcp-server"]}` → status `disabled`, tools gone (PASS). `excludedTools:["mcp:github-mcp-server-*"]` does NOT |

Custom tool `defineTool("get_cus_value",{…,skipPermission, handler})` under a reject-all `permissions.onRequest`:
`skipPermission:true` ran (handler called, reply `CUSVAL-…`, no permission request); `skipPermission:false` →
`onRequest({kind:"custom-tool",toolCallId,toolName,toolDescription,args:{},skipPermission:false})`, rejected → handler not
called, model got `probe: denied`.

MCP stdio server (a 20-line node JSON-RPC server, `mcp:{servers:{probe:{type:"stdio",command:"node",args:[…],tools:["*"]}}}`):
events `session.mcp_server_status_changed` (pending→connected, `configSource:"user"`), `session.mcp_server_tools_loaded {serverName,toolCount:1}`,
model called it, permission arrived as `{"kind":"mcp","serverName":"probe","toolName":"probe-probe_secret","toolTitle":"probe_secret","args":{},"readOnly":false}`.
MCP tool descriptions are not in the system prompt (separate tool defs). `mcp.disabledServers:["probe"]` → tool unavailable.
Not probed: HTTP/SSE servers, enabling a disabled server on a live session (spike's "may require a cold start").

## 5. `empty` vs `coding-agent` (`33`, `35`)

`empty` requires `runtime: RuntimeConnection.forDefault({baseDirectory})` (or `sessionFs`) at client construction (throws otherwise)
and `tools.availableTools` per session.

| | coding-agent | empty (`availableTools:["view"]`) |
|---|---|---|
| system.message | 42.8k chars | 17.3k chars (48 → 24 tag-headings); still has vendor persona/safety/tool sections |
| tools (model view) | ~30 builtins + 4 github-mcp | `view`, `multi_tool_use.parallel` only |
| AGENTS.md | loaded | not loaded (`skipCustomInstructions` defaults true) |
| builtin skills | 3 | none (`includedBuiltinSkills` omitted ⇒ none; `skills.enabled` must be set for dirs) |
| github-mcp | connected | not present |
| manage_schedule, agents defaults | on (gated) | off (per types, not probed) |

## 6. Models and modes (`37`, `38`, `39`)

* **Timing**: `client.start()` 28-118 ms (in-process). `client.listModels()` works with **no session**; first call 1.6 s, second 0 ms (cached).
* **`ModelInfo`** keys: `id,name,capabilities{family,limits{max_context_window_tokens,max_prompt_tokens,max_output_tokens,vision},supports{reasoningEffort:boolean,reasoning_effort[],vision,toolCalls,adaptive_thinking}},provider{id,kind},policy{state,terms},defaultReasoningEffort,supportedReasoningEfforts[],vendor,modelPickerCategory,modelPickerPriceCategory,billing,infoMessages`.
  `billing` has only `tokenPrices{inputPrice,outputPrice,cacheReadPrice,…,longContext}` and `promo`; **no `multiplier`** (confirms the first-run gap). `auto` has `billing:{}`.
  Effort support is not uniform: `claude-haiku-4.5` has none; `gpt-6-luna`/`gpt-5.6-luna` include `none`; `gpt-5.3-codex`, `gemini-4-hydrogen`, `grok-4.7` stop at `xhigh`; `mai-code-1.1-flash` is `low/medium/high`; `kimi-k3.1-pro` is `low/high/max`.
* **Premium multiplier**: `session.rpc.model.getSelectionPolicy()` → `models[{modelId,providerId,multiplier,needsEnablement,pickerCategory,priceCategory,reasoningEfforts[],defaultReasoningEffort,contextTiers[{value,name}],defaultContextTier}]`. Right after `createSession` it returns `{ready:false,models:[]}`; after the first turn `ready:true` with 16 entries (`claude-haiku-4.5` ×0.33, all others ×1, auto ×1). It needs a session and a warm catalog, so it is NOT available pre-session. `rpc.model.list()` is a richer, snake_case variant (`billing.{auto_discount,restricted_to[],token_prices}`, `modelPriceCategories`, `auto.tiers[]` with Fusion/promo info, `quotaSnapshots`) and also lacks a multiplier.
* **Create-time effort**: `inference:{reasoningEffort:"low"}` applied (`session.start.reasoningEffort:"low"`, `assistant.usage.reasoningEffort:"low"`). Invalid → `createSession` **throws**: `session construction failed: Model 'gpt-5.6-luna' does not support reasoning effort 'bogus'. Use models.list…`; any effort on a no-effort model throws `…does not support reasoning effort configuration`. Unknown model at create does NOT throw; the turn emits `session.error` `Model "no-such-model-xyz" is not available.`
* **Mid-session**: `session.setModel(id, {reasoningEffort:"high"})` (**flat**) applies: `session.model_change {source:"sdk",previousModel,newModel,previousReasoningEffort,reasoningEffort:"high"}`, next `assistant.usage.reasoningEffort:"high"`. The README's documented shape `{inference:{reasoningEffort}}` is **silently ignored** (usage stayed/reset to `medium`); the d.ts JSDoc example shows the flat shape. `rpc.model.switchTo({modelId,reasoningEffort})` and `rpc.model.setReasoningEffort({reasoningEffort})` both work (`{"reasoningEffort":"low"}` echoed, takes effect next request).
  **No live validation**: `setModel`/`switchTo` with `"bogus"`/`"max"` (unsupported) or an unknown model id return `status:"applied"`; `setReasoningEffort("bogus")` echoes it and the *turn* then fails with `session.error "Reasoning effort 'bogus' is not supported for model 'gpt-5.6-luna'."`. The adapter must validate against `listModels()` itself. Switching to a no-effort model and back resets effort to the model default (`medium`), it is not remembered. `switchModel` result: `{status:"applied"|"unchanged"|"confirmation_required"|"cancelled",deferred,modelId,message,deprecationWarnings,modelState}`.
* **Which model actually ran**: with `auto`, `session.model_change` is NOT emitted; `session.tools_updated.data.model`, `model.call_start.model`, `assistant.usage.data.model` all = concrete id (`mai-code-2-flash`), `assistant.usage` also has `responseModel, provider, modelDisplayName, isAuto, routedAutoTier, reasoningEffort, inputTokens, outputTokens, cacheReadTokens, cost, copilotUsage, apiCallId`; `session.auto_mode_resolved {chosenModel, selectionReason:"Copilot Fusion selected MAI Code 2 Flash since the task has low complexity.", categoryScores}`; `rpc.model.getCurrent()` stays `{modelId:"auto"}`. `isAuto`+`model` on usage PASS the spike's concern ("concrete rather than synthetic ID"). `session.fusion_completed` was never emitted (simple turn); not verified. Utility calls appear as `<model>-utility` model ids in `model.model_call_started` (e.g. `gpt-5.6-luna-utility`), so filter on `assistant.usage` not every model call.
* **Agent modes**: `rpc.mode.get()` → `"interactive"` default; `rpc.mode.set({mode:"plan"|"autopilot"|"interactive"})` → `{status:"unchanged",modelChanged:false,modeApplied:true}` (status text is misleading; `modeApplied` and `mode.get` are authoritative); history gets `session.mode_changed` + `session.mode_notice_delivered`. Plan mode: model wrote a plan (tool calls, no `hello.txt` created). Autopilot (`execution:{autopilot:{continuationEnabled:false,maxContinues:0}}` at create, `mode.set autopilot`): created the file and replied "Done." Autopilot options are policy only: `AutopilotOptions{continuationEnabled?,maxContinues?}` (defaults on / 5), "does not change the session mode"; `SendOptions.agentMode` can override per message.

## 7. Hooks (`40-hooks.ts`)

Available (`SessionHooks`): `onPreToolUse, onPreMcpToolCall, onPostToolUse, onPostToolUseFailure, onUserPromptSubmitted, onUserPromptTransformed, onSessionStart, onSessionEnd, onErrorOccurred, onAgentStop (return {decision:"block",reason} to keep going), onSubagentStart, onSubagentStop`. Passed as `hooks:{handlers}`; must be re-supplied on resume. Fired in the run: SessionStart×1, UserPromptSubmitted×3, UserPromptTransformed×3, AgentStop×3, PreToolUse×2, PostToolUse×1, SessionEnd×1.

* `onPreToolUse(i)` `i = {toolName, toolArgs, toolCallId, sessionId, workingDirectory, timestamp, agentId?}` returning `{permissionDecision:"deny",permissionDecisionReason}` → PASS: `tool.execution_complete {success:false, error:{message:"Denied by preToolUse hook: probe: policy forbids this tool", code:"denied"}}`, `permissions.onRequest` NOT called for the denied `view`; model relayed the reason. (Other tools like `glob` went through the normal permission flow after the hook allowed.) `modifiedArgs`, `additionalContext`, `"ask"` exist in the type but were not probed.
* `onUserPromptSubmitted` `{prompt,…}`: `{additionalContext}` → model used it (PASS); `{modifiedPrompt}` → model saw the modified prompt (PASS). History (`user.message`) keeps the ORIGINAL prompt.

## Contradictions with the spike doc / earlier probes

1. **System message persistence** (01-basics PASS) is false: not persisted; re-supply `systemMessage` on every `createSession` and `resumeSession`. Resume with a new one replaces it.
2. **`listModels()` has no billing multiplier**; it is in `rpc.model.getSelectionPolicy()`, which needs a session and is empty (`ready:false`) until the first turn warms the catalog.
3. **`instructions.directories`** does not do generic AGENTS.md discovery; only `.github/instructions/*.instructions.md`, and not with `skipCustomInstructions:true`.
4. **README `setModel` options shape is wrong** (`inference.reasoningEffort` is ignored; use flat `reasoningEffort`); invalid effort/model are not rejected at `setModel`/`switchTo`, only at create (effort) or turn time.
5. `session.tools_updated` carries only the model, not tool names; MCP exclusions need the `<server>-<tool>` name, and excluding `bash` leaves `read_bash/stop_bash/list_bash`.
6. `coding-agent` mode ships an **ambient `github-mcp-server`** plus 3 builtin skills; the spike warns about "ambient host capabilities" without naming them.
7. Spike's "Config discovery defaults off": consistent with types, but AGENTS.md/skills/github-mcp are loaded regardless (separate flags).

## Recommended adapter defaults

Common: `new CopilotClient({mode:"coding-agent"})` (empty needs a baseDirectory and loses file tools); every `createSession` AND `resumeSession` re-supplies
`systemMessage`, `hooks`, `tools`, `mcp`, `skills`, `instructions`, `permissions`, `workingDirectory`. `systemMessage:{mode:"append", content: <ai-leash guidance>}`
(keeps vendor guardrails; use `rpc.options.update({systemMessage})` for live refresh, guarded). Listen to events from creation (`events` handler before `send`).
`mcp:{servers:{...ai-leash bridge}, disabledServers:["github-mcp-server"]}`. `instructions` left default (vendor reads workspace AGENTS.md) **or**
`skipCustomInstructions:true` + inject AI Leash's merged AGENTS.md in `systemMessage`, never both. `skills:{includedBuiltinSkills:[]}`; do not point `directories` at `.skills/`.
Mode `interactive`. Validate model/effort against `listModels()` before `createSession`/`setModel`; use flat `reasoningEffort`. Capture the concrete model from `assistant.usage.data.model` (+`isAuto`).

| chat type | tools | skills / instructions | mode & model | hooks / permissions |
|---|---|---|---|---|
| **main chat** | defaults (no `availableTools`); `excludedTools:[]`; github-mcp disabled | `skills.includedBuiltinSkills:[]`; AI Leash MCP `list_skills/load_skill`; AGENTS.md via one authority | `interactive`, user-selected model (default `auto`) + effort | `permissions.onRequest` → ACP requests; optional `onPreToolUse` for hard policy |
| **board task chat** | as main chat; add worktree-scoped `workingDirectory`; same permission flow (tasks end in Review) | as main, plus task brief in `systemMessage` append | `interactive` (not autopilot); model per task if set | same; `onAgentStop` could gate "finish with a summary" |
| **sub-agent** (one-shot) | `excludedTools:["bash","read_bash","stop_bash","list_bash"]` only if read-only; always exclude `task`, `write_agent`, `list_agents`, `read_agent`, `ask_user`, `exit_plan_mode` so it cannot spawn or ask; keep AI Leash MCP tool restrictions | skills off (`skills:{enabled:false}`); short `systemMessage` append (task, result format) | `interactive`; cheap model (`claude-haiku-4.5` ×0.33, no effort) or `auto`; consider `execution:{autopilot:{continuationEnabled:false}}`, `maxToolTurns` | `onPreToolUse` deny for forbidden tools; `onPostToolUse` for logging; reject unknown permission kinds |

## 8. Memory (`41-memory.ts`)

Run in scratch folders outside any git repo (plain and a fresh local `git init`), so the ai-leash repo's own
`AGENTS.md` can't leak in. (The other probes' `scratch/` sits inside this repo, and Copilot loaded the repo's
root `AGENTS.md` into them: instructions are discovered up to the git root.)

| variant | memory tools | system prompt mentions | host callback |
|---|---|---|---|
| default (no `state.memory`), plain and git | none | 0 | — |
| `state.memory: {enabled: true}` | `store_memory`, `vote_memory` | 11 | — |
| `state.memory: {enabled: false}` | none | 0 | — |
| `{enabled: true, storeMemory}` | `store_memory` only | 7 | called once: `{sessionId, subject, fact, citations, reason}` |

* Memory is **off by default** for this account/runtime, but that is a runtime/account default that can change:
  set `state.memory: {enabled: false}` explicitly.
* With the built-in backend, `store_memory` writes to **GitHub's Copilot Memory service** (`source: "service_api"`,
  `scope: "user"`, HTTP 201), not to disk. The SDK has no list/delete RPC (only store/import). The probe left one
  memory on the account ("favourite colour is teal") that has to be removed from GitHub's Copilot memory settings.
* `storeMemory` reroutes writes to the host (the runtime then retrieves no memories and drops `vote_memory`): a
  possible bridge into ai-leash memory later. Not needed: agents already have ai-leash's `update_memory` tool.
