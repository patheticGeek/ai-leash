# @ai-leash/acp-copilot

An [Agent Client Protocol](https://agentclientprotocol.com) agent for GitHub
Copilot, built on `@microsoft/copilot-sdk`. AI Leash ships it inside the
app (bundled into one file, `apps/desktop/scripts/bundle-adapters.mjs`) as
its built-in GitHub Copilot agent; any ACP client can run it.

```bash
node packages/acp-copilot/dist/bin.js          # from this repo, after pnpm build
npx -y @ai-leash/acp-copilot@0.1.0            # if published (optional)
```

It speaks ACP v2 and still serves v1 clients, on Node.js `^20.19.0 ||
>=22.12.0` (`engines`). You need a Copilot subscription and the GitHub
Copilot CLI, installed as `copilot` and signed in (`copilot login`): the
adapter runs it as a child process over stdio
(`RuntimeConnection.forSpawnedStdio({ path })`), so sessions use its login
and config. `COPILOT_CLI_PATH` (the SDK's own override) or
`--copilot-executable=/path/to/copilot` picks another one; without one the
adapter stops at launch with what to do. When the CLI speaks another SDK
protocol than the adapter's SDK (it updated itself, or is older), starting a
session fails with which versions differ and "Update AI Leash or your
Copilot CLI."

The to-do list goes out as plan items (content, status, priority). Copilot
keeps it in the session database's `todos` table, written with its `sql`
tool, and signals each write with `session.todos_changed`; the adapter then
reads the rows (`rpc.plan.readSqlTodos()`), maps the table's free-text
status (`done` is completed), and hides `sql` calls that only touch the
to-do tables. The older `update_todo` tool (a Markdown checklist) maps the
same way, or as the Markdown when it isn't a checklist. Plan mode's proposal (`exit_plan_mode`) as a Markdown plan whose `_meta`
says where it stands (`planApproval`: pending, then approved or rejected);
a rejection passes on the client's feedback (`_meta["sh.pgd.ai-leash"]
.feedback` on the selected outcome) as `ExitPlanModeResult.feedback`.
Neither shows as a tool call (a sub-agent's do). A file change's result
is its diff alone.

A client that gives Copilot its own sub-agents or messaging
(`clientProvides: ["subAgents"]` / `["messaging"]` in our setup `_meta`)
gets Copilot's turned off through `tools.excludedTools`: `task`,
`read_agent`, `write_agent`, `list_agents` and the dynamic workflows, or
`send_inbox` and `read_inbox`. Copilot's "Disabled tools: …" echo of that
setting isn't shown.

Usage goes out as what ACP has a field for, and the rest on AI Leash's
ledger extension (`_sh.pgd.ai-leash/ledger`, sent only to a client that
advertises `_meta["sh.pgd.ai-leash"].ledger`): each model call's tokens,
latency, time to first token, initiator, AI credits
(`copilotUsage.totalNanoAiu` / 10⁹) and the sub-agent that made it
(`assistant.usage`) as a `call` record, and what the turn charged (the
growth of `rpc.usage.getMetrics()`'s `totalPremiumRequestCost` and
`totalNanoAiu` over the turn, from a baseline read when the session is
attached) as a `turn` record. A usage limit, Copilot's rate limit or its
quota error, ends the turn with ACP's quota-exceeded error (`-32003`),
dated by the retry-after or, for a quota, the latest reset of the exhausted
quotas (`rpc.quota.get()`).

Cancelling ends the turn at once even when a background shell is running:
Copilot reports the abort straight away but holds its session idle until
the shell ends (then the model is told and answers), so the adapter ends
the turn on the abort and keeps that tail out of the next turn.

## Launch settings

Every default is set explicitly at launch; pass `--name=value` to change one.

| Flag | Default | Source |
|---|---|---|
| `--copilot-executable=path\|bundled\|<path>` | `path` | the installed `copilot` (`COPILOT_CLI_PATH` first), spawned over stdio; `bundled` is the SDK's in-process runtime, its default with no connection given ("The default when no connection or environment override is supplied") |
| `--memory=on\|off` | `off` | AI Leash keeps its own memory; Copilot's (`state.memory`) writes to GitHub's cloud memory service |
| `--autopilot=on\|off` | `off` | the SDK defaults autopilot continuations on (`AutopilotOptions`) |
| `--infinite-sessions=on\|off` | `on` | `InfiniteSessionConfig.enabled` "@default true" |
| `--compaction-threshold=<0–1>` | `0.8` | `backgroundCompactionThreshold` "@default 0.80" |
| `--buffer-exhaustion-threshold=<0–1>` | `0.95` | `bufferExhaustionThreshold` "@default 0.95" |
| `--ask-user=elicitation\|off` | `elicitation` | questions as ACP `elicitation/create` forms |

`src/settings.ts` has the full reasoning for each one.

## License

AGPL-3.0-only, like the rest of [AI Leash](https://github.com/patheticGeek/ai-leash).
