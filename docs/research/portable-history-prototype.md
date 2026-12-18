# Portable history: import and fork boundaries (prototype)

Wave 6 prototype, input to the portable-history design (PLAN.md decision
Q10: the desktop stores the canonical history; adapters are stateless and
their SDK session files are a cache). It answers two questions with code
that runs nothing again:

1. Can an adapter seed a fresh vendor session from vendor-neutral history
   (an agent switch, or a binding the vendor no longer knows)?
2. Can an adapter name the points a session can be forked at, and fork
   there, so the desktop can store those points with its own events?

Everything sits behind our extension namespace (`sh.pgd.ai-leash`), is
advertised in `capabilities._meta`, and only exists on engines that
implement `Engine.history` (today `acp-copilot`). Code:
`packages/acp-core/src/{engine,extension,agent}.ts`,
`packages/acp-copilot/src/history.ts`; tests: the "experimental history"
case in `packages/acp-copilot/test/parity.test.ts` and
`packages/acp-core/test/session-features.test.ts`.

## The wire shape

| Piece | Shape |
| --- | --- |
| Seed | `session/new` with `_meta["sh.pgd.ai-leash"].seedHistory: HistoryEntry[]` (refused on resume and by engines without history) |
| Boundaries | `_sh.pgd.ai-leash/history/boundaries {sessionId}` → `{boundaries: [{cursorId, messageId?, excerpt}]}`, oldest first |
| Fork | `_sh.pgd.ai-leash/history/fork {sessionId, cursorId?}` → `{sessionId}`; resume the new id to use it |

A `HistoryEntry` is a user turn (`{role: "user", text}`) or an assistant
turn (`{role: "assistant", text, toolCalls?: [{id, name, arguments?,
result: {success, text}}]}`). Cursor ids are opaque and minted by the
adapter: Copilot's are `cp:<journal event id>`.

## Copilot, as built

- **Seed** → `rpc.history.importConversation`, which takes exactly four
  event types and executes nothing (`copilot-history.md` §5). Each
  assistant turn becomes an `assistant.message` with `toolRequests`, then a
  `tool.execution_start` and `tool.execution_complete` per call, so the
  model sees what ran and what it returned without anything running.
- **Boundaries** come from `rpc.sessions.readPersistedEvents`, the SDK's
  cold reader (paged; it doesn't resume the session, so nothing is
  appended). There is one boundary before each `user.message`.
- **Fork** → `rpc.sessions.fork({sessionId, toEventId})`, which copies the
  journal up to and excluding that event (`copilot-history.md` §2). No
  `cursorId` forks the whole session.

## What it showed

- **Import is lossy by design.** Reasoning, system text and non-blob
  attachments have no import shape, so `HistoryEntry` doesn't carry them.
  Tool calls survive as request plus result text; structured results
  (diffs, terminals) flatten to text. That is enough for the model to
  continue, not to rebuild the vendor session byte for byte, which fits
  Q10: the vendor files are a cache, our record is the truth.
- **Boundaries are per user turn.** Copilot's journal has finer events,
  but forking mid-turn would leave a tool request without its result. A
  turn boundary is the smallest safe cut, and it lines up with the
  desktop's own user rows (`messageId` is carried when the SDK has one).
- **Cursor ids must stay opaque.** The desktop should store
  `(event row, cursorId)` and hand the cursor back; it must not parse
  `cp:`. A Claude engine would mint its own (`cl:<uuid>`) with the same
  contract.
- **Forks are new vendor sessions.** The fork's id has to be bound to the
  forked conversation like any `session/new` result.

## Not done, for the design

- The desktop doesn't call any of it yet: no storage of cursor ids, no
  seeding on agent switch (the "history truncated" banner still shows).
- `unstable_session_fork` / `session/rewind` are the standard ACP shapes
  for fork and rewind; once the desktop speaks them, `history/fork` should
  map onto them and the extension method should go.
- Seeding from another vendor's transcript needs a mapping from the
  desktop's rows to `HistoryEntry` (including tool names the target model
  won't know; they're history only, never offered as tools).
