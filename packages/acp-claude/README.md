# @ai-leash/acp-claude

An [Agent Client Protocol](https://agentclientprotocol.com) agent for Claude
Code, built on `@anthropic-ai/claude-agent-sdk` (pinned to 0.3.352). It is
AI Leash's built-in Claude Code agent: AI Leash ships it inside the app
(bundled into one file, `apps/desktop/scripts/bundle-adapters.mjs`); any
ACP client can run it.

```bash
node packages/acp-claude/dist/bin.js           # from this repo, after pnpm build
npx -y @ai-leash/acp-claude@0.1.0             # if published (optional)
```

It speaks ACP v2 and still serves v1 clients, on Node.js `^20.19.0 ||
>=22.12.0` (`engines`).

## Requirements

- **Claude Code**, installed as `claude` on your `PATH`. The adapter runs
  that executable, so a session gets the same Claude Code version, models and
  sign-in as your terminal. It stops at launch with what to do when `claude`
  isn't on `PATH`. `--claude-executable=bundled` runs the copy that ships
  with the SDK instead, and `--claude-executable=/path/to/claude` runs one
  you name.
- **Authentication Claude Code supports for the Agent SDK**: an Anthropic
  API key (`ANTHROPIC_API_KEY` in the adapter's environment) or a cloud
  provider Claude Code supports (such as Amazon Bedrock or Google Vertex
  AI), set up as Claude Code's documentation describes. A session
  without authentication fails its first turn with that hint.

The SDK installs the bundled Claude Code as an optional platform package
(about 300 MB on Linux x64). Pass `--omit=optional` to npm (or set
`npm_config_omit=optional`) to skip it when you use your own `claude`.
AI Leash's bundle leaves it out, so `--claude-executable=bundled` doesn't
work there.

## What it maps

- Text, thinking and tool calls, each with a real title (`Read src/a.ts`,
  `Fetch https://…`; a command's is its description), with file changes as diffs.
- Permission questions (`canUseTool`) as `session/request_permission`. "Allow
  always" is remembered for the session only, never written to
  `.claude/settings.local.json`.
- `AskUserQuestion` as one `elicitation/create` form, an option's preview in
  its `_meta["sh.pgd.ai-leash"].preview` (the fields are in acp-core's
  `extension.ts`); plan approval
  (`ExitPlanMode`) as a plan update plus a permission question, the plan's
  `_meta` carrying where it stands (`planApproval`: pending, approved,
  rejected). A rejection is a deny Claude reads and revises the plan from,
  with the client's feedback when it sends some (`_meta["sh.pgd.ai-leash"]
  .feedback` on the selected outcome).
- The to-do list as plan items (content, status, priority); an empty list
  removes the plan. Claude Code's to-do tools are now `TaskCreate`,
  `TaskUpdate`, `TaskList` and `TaskGet` (2.1.x; `TodoWrite` is gone), and
  it only offers them when they're named in `allowedTools`, so the adapter
  always names them; the list is rebuilt from their results. Older Claude
  Code's `TodoWrite` maps the same way. Neither these calls nor the
  `ToolSearch` that loads them show as tool calls (a sub-agent's do).
- Sub-agents (the `Agent` tool) as child sessions (`subagent_update`).
  A client that gives Claude its own (`clientProvides: ["subAgents"]` in
  our setup `_meta`) gets `Agent` turned off, and with `"messaging"`,
  `SendMessage` and `ListAgents`.
  Background shells show as notices.
- The client's own file edits (`clientProvides: ["fileEdits"]`, which the
  adapter lists under `replaces`): `Edit` is off, and `Write` refuses all but the
  plan file, as Claude Code writes that with `Bash` otherwise, which plan mode
  blocks. The tools are expected on an MCP server named `ai-leash`:
  `explore` is never asked about, and `edit_files` is allowed at Auto-review
  unless it touches a hidden file or folder.
- Estimated cost (`total_cost_usd`) as `usage_update.cost`, per-model token
  usage (`modelUsage`) as `turn` records in AI Leash's ledger, each API
  message's tokens (its `message_start` / `message_delta` stream events,
  tagged with the sub-agent) as `call` records, the context gauge, and
  Claude Code's usage limits (`rate_limit_event`) as `quota/status_update`.
  The turn's permission denials (the result's `permission_denials`) go on
  the idle state's `_meta["sh.pgd.ai-leash"].permissionDenials`. A refused
  turn ends with ACP's quota-exceeded error (`-32003`, `resetsAt`) and
  carries `{errorKind: "rate_limit", rateLimit: {rateLimitType,
  resetsAt}}`.
- `session/list`, resume, the standard `session/fork`, and AI Leash's
  history extension: fork points by message, and `seedHistory` on
  `session/new`, which starts the session with another agent's conversation
  (written as a Claude Code session and resumed; past tool calls never run
  again).
- Model, effort, permission level (Ask first / Auto-review / Full access)
  and agent mode (Agent / Plan) as config options, available before the
  first session through `session/options`. Discovery runs a query that
  never sends a message: no session or transcript is created, and no
  settings files (so no hooks) are loaded.
- Claude Code's slash commands, minus the ones that don't work over ACP.

The system prompt is Claude Code's own (`claude_code` preset) plus the
client's append, rendered fresh on every start (`snapshot: false`), so a
changed append applies when the session is resumed.

## Launch settings

Every default is set explicitly at launch; pass `--name=value` to change one.

| Flag | Default | Source |
|---|---|---|
| `--claude-executable=path\|bundled\|<path>` | `path` | the installed `claude`, as every SDK probe ran; the SDK's own default is its bundled copy ("Uses the built-in executable if not specified") |
| `--setting-sources=none\|user,project,local` | `none` | AI Leash owns instructions, memory and permissions; leaving the option out loads all three files, their hooks and `CLAUDE.md` |
| `--auto-memory=on\|off` | `off` | AI Leash's memory is the only one; `settingSources: []` alone still loads Claude Code's auto-memory, so off sets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` |
| `--agents-md=on\|off` | `on` | Claude Code never reads `AGENTS.md`; on folds it into the prompt unless the client says its prompt already carries it (`systemPromptIncludes`) |
| `--max-budget-usd=none\|<n>` | `none` | `maxBudgetUsd` is unset by default in the SDK (no cap) |
| `--fallback-model=none\|<model>` | `none` | `fallbackModel` is unset by default in the SDK (no fallback) |
| `--ask-user=elicitation\|off` | `elicitation` | questions as ACP `elicitation/create` forms; off removes `AskUserQuestion` |

The permission mode is always passed explicitly: left out, Claude Code can
choose `auto` on its own. Full access (`bypassPermissions`) is only launched
when the client picks it. Turning it on later restarts Claude Code on the same
session, between turns; the old process's last messages and its exit are
ignored, so they can't touch the next prompt. Pick it in `session/new` or
`session/resume`'s `configOptions` to skip the restart. If Claude Code exits
in the middle of a turn, the turn ends with an error, not as finished.

`src/settings.ts` has the full reasoning for each one.

## License

AGPL-3.0-only, like the rest of [AI Leash](https://github.com/patheticGeek/ai-leash).
