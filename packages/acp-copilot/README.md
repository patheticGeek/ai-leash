# @ai-leash/acp-copilot

An [Agent Client Protocol](https://agentclientprotocol.com) agent for GitHub
Copilot, built on `@microsoft/copilot-sdk`. It is the default for AI Leash's
GitHub Copilot preset; any ACP client can run it.

```bash
npx -y @ai-leash/acp-copilot@0.1.0            # published
node packages/acp-copilot/dist/bin.js          # from this repo, after pnpm build
```

It speaks ACP v2 and still serves v1 clients. You need a Copilot
subscription and a signed-in Copilot setup (`copilot login`).

The to-do list goes out as plan items (content, status, priority). Copilot
keeps it in the session database's `todos` table, written with its `sql`
tool, and signals each write with `session.todos_changed`; the adapter then
reads the rows (`rpc.plan.readSqlTodos()`), maps the table's free-text
status (`done` is completed), and hides `sql` calls that only touch the
to-do tables. The older `update_todo` tool (a Markdown checklist) maps the
same way, or as the Markdown when it isn't a checklist. Plan mode's proposal (`exit_plan_mode`) as a Markdown plan whose `_meta`
says where it stands (`planApproval`: pending, then approved or rejected).
Neither shows as a tool call (a sub-agent's do). A file change's result
is its diff alone.

Cancelling ends the turn at once even when a background shell is running:
Copilot reports the abort straight away but holds its session idle until
the shell ends (then the model is told and answers), so the adapter ends
the turn on the abort and keeps that tail out of the next turn.

## Launch settings

Every default is set explicitly at launch; pass `--name=value` to change one.

| Flag | Default | Source |
|---|---|---|
| `--memory=on\|off` | `off` | AI Leash keeps its own memory; Copilot's (`state.memory`) writes to GitHub's cloud memory service |
| `--autopilot=on\|off` | `off` | the SDK defaults autopilot continuations on (`AutopilotOptions`) |
| `--infinite-sessions=on\|off` | `on` | `InfiniteSessionConfig.enabled` "@default true" |
| `--compaction-threshold=<0–1>` | `0.8` | `backgroundCompactionThreshold` "@default 0.80" |
| `--buffer-exhaustion-threshold=<0–1>` | `0.95` | `bufferExhaustionThreshold` "@default 0.95" |
| `--ask-user=elicitation\|off` | `elicitation` | questions as ACP `elicitation/create` forms |

`src/settings.ts` has the full reasoning for each one.

## License

AGPL-3.0-only, like the rest of [AI Leash](https://github.com/patheticGeek/ai-leash).
