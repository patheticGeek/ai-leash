# packages/client

`@ai-leash/client`: the data side every app shares: what turns a `HostApi`
(`@ai-leash/core/host`) into the live state a view shows. The desktop app
(`apps/desktop`) and the phone app (`apps/mobile`) use it. The repo root's
`AGENTS.md` has the repo-wide context. Paths here are relative to
`packages/client/`.

```
apps/desktop, apps/mobile   a HostApi each (Tauri, the phone's connection);
                            stores, containers
      ↓               ↓
@ai-leash/client   @ai-leash/ui     state and hooks | views; neither knows
      ↓               ↓             the other
@ai-leash/core              types + pure logic, the HostApi interface
```

It's a package of its own because the other two can't hold it: core has no
React, timers or calls to a backend, and ui has no data access. An app joins
the two: it reads a hook from here and passes what it gives to a view.

## Layout

```
src/threads/   an open thread's live state: threadStreams (createThreadStreams,
               one per host: loading, events, catching up), useThreadStream
               (its hooks), frameBatch (updates applied once per frame)
src/compose/   what a message box needs: useQueue, useUploads (files on their way
               to the host), useMentionSearch (in a thread, or where a new one
               would work), fileSource
src/board/     useBoard: a project's board, read again as it changes, and moving its
               cards before the host has answered
src/review/    the comments left on a checkout's changes: createReviewDrafts (one per
               host: shows a change before the host has answered),
               useReviewComments
src/drafts/    what's written in the message boxes: createDrafts (one per host: this
               device's copy, saved a little later), useDraft
src/testing/   createFakeHost, a HostApi in memory for tests
```

Consumers import only `@ai-leash/client/threads`, `@ai-leash/client/compose`,
`@ai-leash/client/board`, `@ai-leash/client/review`,
`@ai-leash/client/drafts` and `@ai-leash/client/testing`. It ships `.ts` source, compiled by each app, as
`@ai-leash/ui` does; relative imports have no extension.

```bash
pnpm --filter @ai-leash/client typecheck
pnpm --filter @ai-leash/client test
pnpm --filter @ai-leash/client check:compiler
```

## Rules

- **Nothing here knows which app it's in.** No Tauri, no app's store, no
  `@ai-leash/ui`, no markup (Biome, the `packages/client/**` override in the
  root `biome.jsonc`). What it asks of the host goes through `HostApi`; what
  it needs of the app, or tells it, is an option (`ThreadStreamsOptions`).
- **A host is a parameter, never a global**: the phone has one per computer.
- **A host can be far away.** Calls are slow, fail, and events get lost with
  the connection: `ThreadListener.onMissed` says so, and whatever follows
  events has to read again what they would have changed.
- **It can give a transcript a page at a time** (`HistoryPage.before`):
  `loadOlder` puts the page before in front, and `olderCount` says how many
  entries that were, for views that know an entry by its index.

## Adding to the HostApi

1. The method's type in `packages/core/src/host/hostApi.ts`, in its group, with
   core's types. Only what a phone can do too.
2. The desktop's in `apps/desktop/src/lib/hostApi.ts`, on `api` (`tauriApi.ts`)
   and Tauri's events; its callers there move to `host`.
3. The phone's in `apps/mobile/src/host/remoteHost.ts`.
4. `createFakeHost` here, and what both apps do with it, with its test.
