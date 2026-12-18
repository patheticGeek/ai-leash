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

The to-do list (`update_todo`, a Markdown checklist) goes out as plan items
(content, status, priority), or as the Markdown when it isn't a checklist,
and plan mode's proposal (`exit_plan_mode`) as a Markdown plan whose `_meta`
says where it stands (`planApproval`: pending, then approved or rejected).
Neither call shows as a tool call (a sub-agent's do). A file change's result
is its diff alone.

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
