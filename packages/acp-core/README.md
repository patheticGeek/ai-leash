# @ai-leash/acp-core

The vendor-neutral half of AI Leash's ACP adapters: the engine contract, the
ACP v2 agent connection (with a v1 fallback), event mapping, the three
permission levels and the `sh.pgd.ai-leash` extension. A vendor package
(`@ai-leash/acp-copilot`) supplies an `Engine` and calls `runStdio(engine)`.

Usage reporting: an engine's `usage` events (one model call or a whole
turn, by `scope`) go to a client that advertises
`_meta["sh.pgd.ai-leash"].ledger` as `_sh.pgd.ai-leash/ledger`
notifications, and its `charge` events (what the turn charged in premium
requests or AI credits) as `turn` records there. The turn's tokens go on
the standard end-of-turn usage (the engine's `turn` records if it sent
any, else its calls added up, never both), and a `TurnReport` on the turn's
end (`permissionDenials`) on the idle state's `_meta["sh.pgd.ai-leash"]`.
A usage-limit error (`errorKind: "rate_limit"`) goes out as ACP's
quota-exceeded error, `-32003`, with `resetsAt` as RFC 3339.

## License

AGPL-3.0-only, like the rest of [AI Leash](https://github.com/patheticGeek/ai-leash).
