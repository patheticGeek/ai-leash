# packages/client

`@ai-leash/client`: the data side the desktop app (`apps/desktop`) and the phone
app (`apps/mobile`) share: what keeps the live state a view shows, from what a
host tells over the host API (`@ai-leash/core/host`; `crates/AGENTS.md`, "The host
API"). The repo root's `AGENTS.md` has the repo-wide context. Paths here are
relative to `packages/client/`.

```
apps/desktop, apps/mobile   a HostClient each, over a Transport of their own
                            (Tauri's IPC, the phone's link); stores, containers
      ↓               ↓
@ai-leash/client   @ai-leash/ui     state and hooks | views; neither knows
      ↓               ↓             the other
@ai-leash/core              types + pure logic, the host API's client
```

It's a package of its own because the other two can't hold it: core has no React
or timers, and ui has no data access. An app joins the two: it reads a hook from
here and passes what it gives to a view.

## Layout

```
src/threads/   the open threads of a host: createThreadStreams (one per host),
               and the hooks useThreadStream, useThreadStreamField and
               useUserTurn (whether the user waits for what they sent)
src/compose/   what a message box needs: useDraft, useUploads (files on their
               way to the host), useMentionSearch
src/topics/    what the host tells of anything else: createTopicStore (one per
               host), the hook useTopic, and what each topic's events make
               of its state (THREADS, COMPOSER, …). The phone's; the
               desktop has React Query for that (`data/followed.ts`).
               createThreadLoader is for both: the threads a host only
               tells of when asked (pages of done ones, a search)
src/board/     moveTask: a card that's in its new place at once, in
               whatever the app keeps the board in, and back if the host
               says no. The board itself is a topic (BOARD, BOARDS)
src/terminals/ followTerminal (what a terminal on a host says, each byte
               once), terminalInput (typing into it and sizing it, one request
               after the other) and showRun (an Action's run or an agent's
               background terminal in an xterm, which the app makes), and
               watchTerminalSize (when to refit that), and openShell (a shell
               of the user's in an xterm)
src/review/    readReviewFiles and readReviewLines: what changed in a
               checkout, its pages put together (the desktop's too)
src/files/     readFolder, readChanges and readFileBytes: a checkout's
               files, in pages and pieces (the first two the desktop's too)
src/testing/   createFakeHost, a host in memory for tests
```

Consumers import only `@ai-leash/client/threads`, `@ai-leash/client/compose`,
`@ai-leash/client/topics`, `@ai-leash/client/board`, `@ai-leash/client/review`,
`@ai-leash/client/files`, `@ai-leash/client/terminals` and
`@ai-leash/client/testing`. It ships `.ts` source, compiled by each app, as
`@ai-leash/ui` does; relative imports have no extension.

```bash
pnpm --filter @ai-leash/client typecheck
pnpm --filter @ai-leash/client test
pnpm --filter @ai-leash/client check:compiler
```

## Rules

- **Nothing here knows which app it's in.** No Tauri, no app's store, no
  `@ai-leash/ui`, no markup, and nothing of `@ai-leash/core/host-local` (Biome, the
  `packages/client/**` override in the root `biome.jsonc`).
- **A host is a parameter, never a global**: the phone has one per computer, and
  two computers can have a thread of the same id.
- **A host can be far away.** Requests are slow and fail, and a topic starts over
  (`onState`) with each new connection: what's told replaces what was there.
- **The logic is in core.** What a snapshot or an event makes of a thread is
  `transcript/threadState.ts` there; here is who follows it, and for how long.
