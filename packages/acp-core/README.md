# @ai-leash/acp-core

The vendor-neutral half of AI Leash's ACP adapters: the engine contract, the
ACP v2 agent connection (with a v1 fallback), event mapping, the three
permission levels, agent profiles (the `agent` option: Default, the built-in
Planner and the client's profiles, `src/profiles.ts`) and the
`sh.pgd.ai-leash` extension. A vendor package
(`@ai-leash/acp-copilot`) supplies an `Engine` and calls `runStdio(engine)`.

## License

AGPL-3.0-only, like the rest of [AI Leash](https://github.com/patheticGeek/ai-leash).
