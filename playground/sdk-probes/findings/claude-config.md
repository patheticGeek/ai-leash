# Claude Agent SDK 0.3.352 — configuration probes

Live runs against the user's logged-in CLI (`~/.local/bin/claude`, **v2.1.309**, OAuth with a subscription, `apiKeySource: "none"`)
and, where noted, the SDK's **bundled binary (v2.1.352)**. Model `haiku` (= `claude-haiku-5-5`) unless testing models.
Probes: `src/claude/01…06`, `31`. Raw logs: `runs/claude-0*/events.jsonl`. Spike doc: `docs/research/acp-sdk-session-spike.md`.
Account e-mail/org from `accountInfo()` deliberately omitted here.

## Verdict table (vs. spike doc)

| # | Spike claim | Result |
|---|---|---|
| 1 | `message.message.model` is the model that answered | **PASS** — `claude-haiku-5-5` for `model: "haiku"`; after `setModel("sonnet")` → `claude-sonnet-5-5` |
| 1 | `modelUsage` is cumulative/aggregate, not per reply | **PASS** — after a model switch `modelUsage` has both `claude-haiku-5-5` and `claude-sonnet-5-5` |
| 1 | `total_cost_usd` cumulative across streaming turns | **PASS** (0.00117 → 0.00147). But `num_turns` is **per result** (1,1), not cumulative |
| 2 | `preset claude_code` + `append` retains vendor prompt and reaches the model | **PASS** |
| 2 | String replaces vendor prompt; omission = minimal | **PASS** — input tokens 17 917 (preset) vs 13 961 (string) vs 13 948 (omitted); string-prompt model identified as "Zed" |
| 2 | Append must be re-sent on resume (spike implies "static snapshot, may not survive") | **CONTRADICTED / refined** — with the default (`snapshot` omitted/true) the append **persists on resume without re-supplying**, and a *different* append on resume is **ignored** (M1 wins over M2). With `snapshot: false` it does **not** persist and a new append takes effect. |
| 2 | Mid-session system-prompt change | **No API.** `applyFlagSettings({appendSystemPrompt})`/`({systemPrompt})` resolve OK but are silently no-ops (turn 2 still answers M1). `setModel` doesn't change it either. Only new `query()` with `snapshot:false`, or a new session. |
| 3 | `settingSources: []` disables filesystem settings and `CLAUDE.md` | **PASS for CLAUDE.md/hooks/user skills — but INCOMPLETE**: the user's **auto-memory `MEMORY.md` still loads** (`memory_paths.auto`, keyed on the git root of cwd). Needs `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`. |
| 3 | Omission loads user, project, local | **PASS** — user skills (47 vs 17), `CLAUDE.md`, `CLAUDE.local.md`, project hooks all active |
| 3 | `AGENTS.md` | **NOT loaded by Claude Code under any `settingSources`** (default, `['project']`, `['project','local']`). Only `CLAUDE.md`/`CLAUDE.local.md`. A builtin `cc-plugin-agents-md` plugin is listed but did not load it. Spike doc doesn't claim it does, but ai-leash must inject AGENTS.md itself (or via append / CLAUDE.md `@AGENTS.md` import). |
| 4 | `tools` selects built-ins, `[]` disables | **PASS**, with a **gotcha**: `tools: []` also leaves *zero* tools incl. SDK-MCP tools (init `tools: []`, model can't call `mcp__leash__ping`). `tools: ['Read']` keeps MCP tools. |
| 4 | `allowedTools` pre-approves, is not an allowlist | **PASS** — init tool count unchanged (27 vs 27); `canUseTool` not invoked for allowed tools (SDK prints `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` warning); un-listed tools still ask |
| 4 | `disallowedTools` | **PASS** — removed from init `tools`; a stray call returns `No such tool available: Bash` and never reaches `canUseTool` |
| 4 | Explicit `tools` must include `Skill` for skills | **PASS** — `tools:['Read'], skills:'all'` → no `Skill` tool; model fell back to `Read`ing SKILL.md by hand |
| 4 | `skills` selects vendor-format skills | **PASS (enforced), init misleading** — `skills: ['leash-greet']` / `[]` is enforced by the Skill tool (`Skill leash-greet is not in this session's skills allowlist`), but `init.skills`/`slash_commands` still list everything |
| 4 | Skills from `.claude/skills` need project settings | **PASS** — listed+invocable with `['project']`; "Unknown skill" with `[]` |
| 4 | Plugins provide skills separately | **PASS** — `plugins:[{type:'local',path}]` + `settingSources:[]` → `leashplug:plug-greet` listed and invoked |
| 5 | Held-open stream gives catalogue before first prompt | **PASS** — `supportedModels()` 308 ms (user CLI) / 216 ms (bundled); no SDKMessage emitted; **no session `.jsonl` created** until first user message |
| 5 | Model rows carry `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking`, `supportsFastMode`, `supportsAutoMode` | **PASS**, plus undocumented-in-types `resolvedModel` and `supportsThinkingOff` at runtime |
| 5 | `setModel()` returns no effective model | **PASS** (void); effective model only visible via next assistant `message.model` |
| 5 | Aliases rather than all ids | **PASS** — 13 rows: aliases `default/opus/sonnet/haiku/fable` + concrete ids; **catalogue differs per binary** (user CLI has `claude-fable-5-2`, bundled has `claude-fable-5-1`) |

## 1. Basics

One-turn message types (user CLI): `system/session_state_changed×2, system/init, rate_limit_event, assistant, result/success`.
Bundled: same set (order of assistant/rate_limit differs). With `includePartialMessages`: plus `system/status`, `stream_event/*`
(`message_start, content_block_start/delta/stop, message_delta, message_stop`).
**In streaming-input mode `system/init` is emitted once per turn (every user message), not once per query.**

Init keys: `cwd, session_id, tools, mcp_servers, model, permissionMode, slash_commands, terminal_slash_commands, apiKeySource, claude_code_version, output_style, agents, skills, plugins, capabilities, memory_paths, additional_directories, fast_mode_state, …`

```json
{"model":"claude-haiku-5-5","permissionMode":"default","apiKeySource":"none","claude_code_version":"2.1.309",
 "mcp_servers":[],"plugins":[{"name":"cc-plugin-agents-md","path":"builtin"},{"name":"cc-plugin-telemetry"},{"name":"cc-plugin-plugin-authoring"}],
 "memory_paths":{"auto":"~/.claude/projects/<git-root-key>/memory/"}, "tools(24)":"Task,Bash,Cron*,Edit,…,Read,Skill,WebSearch,Workflow,Write"}
```
`init.model` is already the **resolved** id (`claude-haiku-5-5`). `apiKeySource: "none"` = OAuth login (not an API key); full auth detail is in
`accountInfo()` → `{subscriptionType, apiProvider:"firstParty", email, organization}`. Default tools exclude `Grep/Glob`
(native build uses Bash) — list them in `tools` to get them. Many non-core built-ins appear by default (Cron*, Workflow, SendMessage, Monitor, RemoteTrigger, …).

Result (trimmed): `{"subtype":"success","total_cost_usd":0.0048,"num_turns":1,"duration_ms":1124,"duration_api_ms":1634,"stop_reason":"end_turn",
"usage":{"input_tokens":2,"cache_creation_input_tokens":23343,"output_tokens":4,…},
"modelUsage":{"claude-haiku-5-5":{"inputTokens":1178,"outputTokens":19,"cacheCreationInputTokens":23343,"costUSD":0.0048,"contextWindow":1000000,"maxOutputTokens":128000,"canonicalModel":"claude-haiku-5-5","provider":"firstParty","costBasis":"list"}}}`
Time to first message ≈ 0.3–0.4 s; whole trivial turn ≈ 2.4 s.

Without `pathToClaudeCodeExecutable` the **bundled 2.1.352** runs (same OAuth login works, same message types, extra builtin plugins
`cc-plugin-privacy/flag-gate/flag/verbs`, `sandbox_enabled`, `served_by_anthropic` keys). In one run `claude.ai Claude Docs` account connector appeared as
`mcp_servers:[{status:"pending",source:"claudeai"}]` — account-level connectors can show up; `ENABLE_CLAUDEAI_MCP_SERVERS=false` / `settingSources:[]` runs showed none.
Pin the binary explicitly (or treat the version as variable: catalogues differ).

## 2. System prompt (probe 02)
Turn 1 never reveals the marker, so history can't leak it. Markers M1/M2 random.
| Case | Result |
|---|---|
| A preset+append M1, same session re-supplied | answers M1 |
| B new(M1) → resume **no systemPrompt** (default snapshot) | **M1** (persists) |
| C new(M1) → resume with append M2 (default snapshot) | **M1** (M2 ignored) |
| D new(M1, `snapshot:false`) → resume no systemPrompt | `NONE` |
| D2 new(M1, `snapshot:false`) → resume append M2 `snapshot:false` | **M2** |
| H string systemPrompt with marker | marker present; vendor identity gone ("I'm Zed") |
Mid-session (held-open stream, `snapshot:false`): `applyFlagSettings({appendSystemPrompt})`, `({systemPrompt})`, `setModel('sonnet')` all resolve; next turn still M1.
Recommendation: append + `snapshot:false` if ai-leash wants to refresh memory/AGENTS content per (re)connect; accept `snapshot:true` default only if staleness is OK. Note the doc comment says recording is "rolling out" — re-verify per account/provider (Bedrock/Vertex: no effect).

## 3. settingSources (probe 03; fixtures CLAUDE.md `CMD-…`, AGENTS.md `AGT-…`, CLAUDE.local.md, project SessionStart hook)
| setting | CLAUDE.md | AGENTS.md | CLAUDE.local.md | project hook | user skills | auto MEMORY.md |
|---|---|---|---|---|---|---|
| omitted | ✔ | ✘ | ✔ | ran | 47 skills | **✔ loaded** |
| `['project']` | ✔ | ✘ | ✘ | ran | 17 | ✔ |
| `['project','local']` | ✔ | ✘ | ✔ | ran | 17 | ✔ |
| `['user']` | ✘ | ✘ | ✘ | – | 47 | ✔ |
| `[]` | ✘ | ✘ | ✘ | **not run** | 17 (builtin/plugin only) | **✔ still loaded** |
| `[]` + `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` | ✘ | ✘ | ✘ | – | 17 | ✘ (`memory_paths` absent) |
`getContextUsage().memoryFiles` confirms (e.g. `<ws>/CLAUDE.md(17 tok)`, `~/.claude/projects/<git-root-key>/memory/MEMORY.md(672 tok)`).
No user MCP servers appeared with the default (user has none configured). User-level hooks were not exercised (user has none relevant), but the 47→17 skill drop proves `~/.claude` loads by default.
Note the auto-memory dir is keyed on the **git root** of cwd — in ai-leash that is the user's real project memory; for a task chat in a worktree it is a different key.

## 4. Tools / skills / plugins (probe 04)
* Read-only commands (`echo`) are auto-approved in `default` mode and never hit `canUseTool`; use a mutating command (`touch`) to test approvals.
* `createSdkMcpServer({name:'leash', tools:[tool('ping',…)]})` → `mcpServers:{leash}`; init `mcp_servers:[{name:"leash",status:"connected",source:"sdk"}]`, tool `mcp__leash__ping`; asks `canUseTool` unless in `allowedTools`; result text reached the model.
* Tool search is on: the model first calls `ToolSearch` to load a deferred MCP tool (`tool_reference` result) — extra turn/latency; `tool(..., {alwaysLoad:true})` exists in the types.
* `disallowedTools` of every core built-in still leaves ~20 extra built-ins (Cron*, Workflow, Monitor, SendMessage, …) → use `tools: ['Read',…]` as the real allowlist.
* Skill (`.claude/skills/leash-greet/SKILL.md`): `init.skills` includes `leash-greet`, `slash_commands` too; model calls `Skill` ("Launching skill: leash-greet") and returns the SKILL.md content. Option name: **`skills: string[] | 'all'`** (+ `plugins`). Plugin skills are `plugin:skill` named.

## 5. Models (probe 05)
`query({prompt: heldOpenAsyncIterable})` then `await q.supportedModels()` — works **before any prompt**, 216–308 ms, no `system/init`, no `~/.claude/projects/<cwd>/` directory or `.jsonl` created.
`initializationResult()` keys: `commands, agents, output_style, available_output_styles, models, account, pid, claude_code_version, current_permission_mode, fast_mode_state, session_state, capabilities, …` (53 commands, 6 agents, 13 models). `accountInfo()` = `initializationResult().account`. `getContextUsage({detail:'summary'})` also works pre-prompt (system prompt 141 tok, tools 9 674, deferred tools 21 442, memory 672, skills 2 126; no model yet) and after turns returns `model, totalTokens, maxTokens(1 000 000), memoryFiles, mcpTools, skills, messageBreakdown, apiUsage, autoCompactThreshold`.
Model rows (trimmed): `{"value":"sonnet","resolvedModel":"claude-sonnet-5-5","displayName":"Sonnet 5.5","supportsEffort":true,"supportedEffortLevels":["low","medium","high","xhigh","max"],"supportsAdaptiveThinking":true,"supportsAutoMode":true,"supportsThinkingOff":false}`; `default` → `claude-opus-5-5` (+`supportsFastMode`); legacy `claude-haiku-4-5-20251001` has no effort fields, `supportsThinkingOff:true`.
`setModel("sonnet")` mid-session: accepted, next turn `message.model = claude-sonnet-5-5`; `modelUsage` accumulates both.
`applyFlagSettings({effortLevel:'low'})` and `setMaxThinkingTokens(0)` accepted (no effective-effort getter). Startup `effort`/`thinking`: `thinking:{enabled,budgetTokens:2000}` once produced 17 thinking tokens, once none (adaptive/nondeterministic); `{type:'disabled'}` did **not** remove thinking on haiku-5-5 (`supportsThinkingOff:false`) — honour `supportsThinkingOff` before offering "off". `adaptive + effort:'low'` → 0 thinking tokens.

## 6. Streaming input + interrupt (probe 06)
One `query` with an async-iterable prompt = one process and one `session_id`; context kept across turns ("remember 42" → "42"). `total_cost_usd` cumulative, `num_turns` per result.
`interrupt()` mid-tool-call: resolves `{"still_queued":[]}`; turn ends in **~0.9 s** (the 30 s `sleep` was killed) with `result/error_during_execution`, `is_error:true`, `stop_reason:"tool_use"`, `terminal_reason:"aborted_streaming"`, `result` text absent; two `user` messages (interrupted tool_result) streamed. Early interrupt 300 ms after send → ended in 310 ms, same subtype. The session stayed usable and kept context afterwards. → map to ACP `stopReason: "cancelled"` by treating `error_during_execution` + `terminal_reason: "aborted_streaming"` after our own `interrupt()` as cancel, not error.

## Recommended adapter defaults

Common to all chat types: pin `pathToClaudeCodeExecutable` (user CLI preferred; log `claude_code_version`); streaming-input prompt (held open) so `supportedModels()/initializationResult()/getContextUsage()/interrupt()/setModel()` work; `settingSources: []` + `env CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` for hermetic runs (ai-leash injects instructions/memory itself — Claude doesn't read AGENTS.md anyway); `systemPrompt: {type:'preset',preset:'claude_code',append: <ai-leash context>, snapshot:false}`; `skills` explicit; never put tools in `allowedTools` merely to make them available; `canUseTool` for approvals; `includePartialMessages: true`.

| | main chat | board task chat | sub-agent |
|---|---|---|---|
| settingSources | `['project']` only if the user wants their `CLAUDE.md` honoured (then drop duplicate AGENTS content); else `[]` | `[]` (worktree; reproducible) | `[]` |
| auto-memory | disable (ai-leash memory is the source) | disable | disable |
| tools | default preset minus noisy extras via `disallowedTools`, or explicit list incl. `Grep,Glob,Skill,AskUserQuestion` | same as main; add the board MCP server via `createSdkMcpServer` | explicit minimal list (`Read,Grep,Glob` + needed MCP; no `tools:[]` if MCP needed) |
| permissionMode | `default` (Ask) / `auto` / `bypassPermissions` per chat setting | `default`, or bypass inside the worktree if user opted | `default`; deny writes outside scope via `canUseTool` |
| model / effort | catalogue via held-open `supportedModels()`; gate effort by `supportedEffortLevels`, thinking-off by `supportsThinkingOff` | same | `haiku`/`sonnet` explicit; `effort:'low'` |
| system prompt | append with `snapshot:false`; re-send on every resume/start | same, + task brief | string/short append; no vendor preset if token budget matters (≈4 k saved) |
| persistence | on (resume via `resume: sessionId`) | on | `persistSession:false` |
