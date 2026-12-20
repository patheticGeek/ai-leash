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

- Text, thinking and tool calls, each with a real title (`` `npm test` ``,
  `Read src/a.ts`, `Fetch https://…`), with file changes as diffs.
- Permission questions (`canUseTool`) as `session/request_permission`. "Allow
  always" is remembered for the session only, never written to
  `.claude/settings.local.json`.
- `AskUserQuestion` as one `elicitation/create` form; plan approval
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
- Estimated cost (`total_cost_usd`) as `usage_update.cost`, per-model token
  usage (`modelUsage`) in AI Leash's ledger, the context gauge, and Claude
  Code's usage limits (`rate_limit_event`) as `quota/status_update`. A
  refused turn carries `{errorKind: "rate_limit", rateLimit: {rateLimitType,
  resetsAt}}`.
- `session/list`, resume, the standard `session/fork`, and AI Leash's
  history extension (fork points by message).
- Model, effort, permission level (Ask first / Auto-review / Full access)
  and agent profile (`agent`: Default / Planner / the client's profiles)
  as config options, available before the
  first session through `session/options`. Discovery runs a query that
  never sends a message: no session or transcript is created, and no
  settings files (so no hooks) are loaded.
- Claude Code's slash commands, minus the ones that don't work over ACP.
- Agent profiles, the client's (our `profiles` setup field, read from
  `.agents/agents/*.md` by AI Leash), as acp-core's `agent` option. The
  selected profile's instructions join the system prompt's append, its
  `tools` become Claude Code's built-in tool set (`tools`; MCP tools stay)
  and its disallowed tools join `disallowedTools`; its model (when Claude
  Code's list has it) and effort apply too. Planner is Claude Code's
  `plan` permission mode, on top of the profile it was picked from (or a
  client profile named `planner`). Plan mode, model and effort switch
  live; a new profile restarts the query on the same session (Claude
  re-reads the append, keeping the history), after the turn when one is
  running. Profiles with a description are also Claude's own sub-agents
  (`agents`), unless the client's sub-agents replace its `Agent` tool.
  Claude Code's own agent files never load (`settingSources: []`).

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
when the client picks it.

`src/settings.ts` has the full reasoning for each one.

## License

AGPL-3.0-only, like the rest of [AI Leash](https://github.com/patheticGeek/ai-leash).
