# SDK probes

Live probes of the Copilot SDK (`@microsoft/copilot-sdk`) and the Claude Agent
SDK (`@anthropic-ai/claude-agent-sdk`), run against the real runtimes to check
how they actually behave before we write `packages/acp-copilot` and
`packages/acp-claude`. The claims they check come from a spike
doc that was never committed (`acp-sdk-session-spike.md` in the findings).

Not shipped, not part of CI tests. Each probe is a plain TypeScript file run
directly with Node (type stripping):

```bash
cd playground/sdk-probes
pnpm install   # its own, apart from the repo's workspace
node src/copilot/01-basics.ts
PROBE_MODEL=claude-haiku-5.5 node src/copilot/01-basics.ts
```

Probes use your logged-in `copilot` / `claude` and spend real requests. Each run
works in a throwaway project under `scratch/` (never the repo) and writes
`runs/<probe>-<time>/events.jsonl` (everything the SDK sent) and `summary.json`
(the PASS/FAIL checks). Both folders are gitignored. Write-ups per area go in
`findings/`.
