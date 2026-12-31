# packages/core

`@ai-leash/core`: the types and pure logic every app shares. Today that is
the desktop app (`apps/desktop`), the web demo (`apps/demo`), the phone app
(`apps/mobile`), the website's download page (`apps/www`) and `@ai-leash/ui`.
The repo root's `AGENTS.md` has the repo-wide context. Paths here are
relative to `packages/core/`.

Core is the bottom layer:

```
apps/desktop, apps/demo, apps/mobile   data, Tauri, stores
        ↓
@ai-leash/client live state over the host API; no Tauri, no markup
@ai-leash/ui     how things look; no data access
        ↓
@ai-leash/core   types + pure logic; no React, no DOM, no Node, no Tauri
```

Code belongs here when it is plain data in, plain data out: the shape of a
thread, task or event, and functions that parse, reduce, group or format
them. Anything that renders goes in `@ai-leash/ui` (`packages/ui`);
anything that listens, stores or calls the backend goes in `@ai-leash/client`
(`packages/client`) when the desktop and the phone share it, and stays in the
app otherwise.

## Layout

```
src/types/        the shapes of the app's data
  generated/      written by ts-rs from the Rust types (don't edit, see
                  below): the host API's host.ts and hostLocal.ts
  threads.ts      messages, attachments, the queue, permission and
                  elicitation requests, sub-agents, thread summaries
  board.ts        tasks, epics, starting and finishing a task
  agents.ts       how the agents are set up, from hostLocal.ts
  workspace.ts    the app's update and font lists
  preferences.ts  the computer's preferences and the window's, as Settings shows
                  them
  connectivity.ts Settings > Connectivity, from hostLocal.ts
  browser.ts      the Browser tab: its page's state, and the input for it
src/transcript/   a thread's transcript as data: an open thread as the host
                  tells of it (threadState: openedThread,
                  applyThreadEvents), what each item shows as
                  (threadEntries: entryOf), its
                  current plans (threadPlans), turn and activity grouping
                  (entryGrouping), an agent's question with its answer, read
                  back from the saved call (questions), PanelEntry, usage
                  figures
src/text/         mentions and `@thread:` tokens, quotes, slash commands, the
                  ```ui rich-reply spec (uiSpec), task labels, formatting,
                  emoji shortcodes, web addresses, fuzzy matching
src/board/        a board's columns, labels, order, where a moved task lands, and
                  what a task's settings start it with
src/workspace/    what the side panel, Settings and the bars show, as data:
                  what runs under a thread (runningItems), Action and
                  terminal states, git markers, what kind a file is
                  (fileKinds), what a link leads to (fileLinks), the Diff tab's sources
                  (diffModel), review comments, quota, spend, `isUsable`,
                  the preferences' bounds, the threads as the host told
                  of them (threadList), the nav panel's lists
                  (navLists) and what a thread in them does
                  (threadActivity); the phone's list uses the last two
src/host/         the host API's client (createHostClient): typed requests and
                  topics over whatever `Transport` the app has; and the message
                  boxes' drafts, this device's first and the host's after
                  (createDrafts); a list told in pages (everyPage)
src/remote/       how the phone app talks to a desktop: the messages, the state
                  they add up to (applyHostMessage) and as the host API has it
                  (pushedLists), what of that API a desktop has (supports), which
                  of the two apps is older (protocol), the address the user
                  types
src/new-thread/   the new-thread screens' hints and what their links write, and a
                  new worktree's branch name
src/releases/     the newest desktop or phone release in GitHub's list, its files,
                  and the visitor's platform: the website's download page and
                  the phone app's About
src/demo/         the web demo's recorded threads: the scenario format and
                  parseScenario (scenario), what happens in a thread and
                  how a host would tell it (script), the player (player), a saved
                  thread as a scenario (record) and its scrubber (scrub)
```

Each folder has an `index.ts` barrel. Tests sit next to their file
(`*.test.ts`) and run in plain Node under vitest, no jsdom.

```bash
pnpm --filter @ai-leash/core typecheck   # tsc --noEmit
pnpm --filter @ai-leash/core test        # vitest run
```

### An open thread: `ThreadState`

`transcript/threadState.ts` is the one place where what the host tells of a
thread (the topic `thread`: `ThreadSnapshot`, then `ThreadEvent`s) becomes what
the views show. `openedThread(state, snapshot)` takes the thread as it's told in
full, and `applyThreadEvents(state, events)` what happened since. It returns
null when some of it is missing: subscribe again. Both keep the thread's items in
order of their ids and make `entries` (`PanelEntry`s) of them with one function,
`entryOf`, whether an item was read back or is still being written; an entry
that didn't change stays the same object. `withOlderItems` puts a page of
`threads.page` before them, and `withPending` shows what the user just sent until
it's saved. Something new in a thread is a new kind of `ThreadItem`, with a case
in `entryOf`, not a listener in an app.

### Demo scenarios: `@ai-leash/core/demo`

The web demo (`apps/demo`) replays threads in one format, which the desktop
app also exports in debug mode (`docs/features/debug-mode.md`). The pieces:

- `DemoScenario` (`scenario.ts`, `version: 2`): scenes, each a thread
  (`DemoThreadMeta`), optional side threads, board cards and `tabs` (the
  terminals and Browser tabs its messages mention, `DemoTab`), and steps
  `{ at, kind: "event", event }` (a `ScriptEvent`, or a
  `permission_request`/`elicitation_request` prompt) or `{ at, kind:
  "user", action }` (`UserAction`: `type`, `send`, `mention_thread` (a drag
  onto the composer, which takes its `ms`), `pick_choice`, `open_thread`, `answer_permission`,
  `answer_elicitation`, `move_card`, `start_task`, `open_work`,
  `open_model_picker`, `pick_model`, `open_handoff`, `open_diff`, `write_comment`, `save_comment`, `send_review`,
  `open_side_thread`, `select_text`, `open_phone`, `scroll_phone`,
  `open_palette`, `close_palette`). `at` is ms from the scene's start,
  negative for what the scene opens on. `start_task` moves a card to In
  progress and gives it its thread; `open_work` opens or folds the last
  finished turn's "Worked for" row; `open_model_picker` opens the composer's
  picker (again, with a longer `query`, to type in it) and `pick_model`
  closes it on the thread's new `agent` and `model`; `open_handoff` opens or
  folds the note on its last `agent_switch`; `open_diff`, `write_comment` (typed, on
  a line or, with `endLine`, a range), `save_comment` and `send_review` review the thread's
  changes, the message being `formatReview`'s; `open_phone` puts the user on
  their phone, on a feed that `scroll_phone` swipes on. A step's optional `thread`
  routes it to a side thread or a sub-agent. A change old files can't be read with bumps `version`.
- `ScriptEvent` (`script.ts`): what happens in a thread, in words that can be
  written by hand (`chunk`, `tool_call`, `done`, …), with no item ids. `play`
  turns each into the `ThreadEvent`s a host would tell and applies those, so the
  demo shows threads through the app's own reducer.
- `parseScenario(json)`: a hand-written guard that throws a
  `ScenarioError` naming the path (`scenes[0].steps[3].event.type: …`) and
  returns the steps sorted by `at`.
- `createScenarioPlayer({ scenario, clock, onState, loop, epoch })`:
  `play`, `pause`, `setSpeed`, `seekToScene`, `seek` (rebuilt from the
  scene's start, so deterministic), `getState`, `dispose`. Core has no
  timers: the caller passes a `DemoClock` (`now()` and `schedule(fn, ms)`
  returning a cancel). `sceneStateAt(scene, ms)` is the same state without
  a player.
- `scenarioFromThread` (`record.ts`) turns a thread's items into a scene,
  with the timing rule its header documents; `scrubScenario` (`scrub.ts`)
  takes the user's home folder, username and paths outside the project
  out of it.

## Public entry points

Consumers import only through the `exports` map in `package.json`:

```ts
import type { Task, ThreadItem } from "@ai-leash/core/types";
import { entryOf, groupEntries } from "@ai-leash/core/transcript";
import { taskLabel, splitInlineMentions } from "@ai-leash/core/text";
import { columnTasks, placeTask } from "@ai-leash/core/board";
import { createScenarioPlayer, parseScenario } from "@ai-leash/core/demo";
import { createHostClient } from "@ai-leash/core/host";
import { applyHostMessage, type HostMessage } from "@ai-leash/core/remote";
import { detectPlatform, newestRelease } from "@ai-leash/core/releases";
```

Deep imports (`@ai-leash/core/src/...`) don't resolve, for TypeScript,
Vite or Node. A new public module goes into its folder's `index.ts`; a new
folder needs its own entry in `exports`. `@ai-leash/core/host-local` is the part
of the host API that only the desktop's window has: no other app imports it.

## It ships TypeScript source

There is no build step and no `dist/`: `exports` points at the `.ts`
files, and every consumer compiles them itself (Vite, vitest, Storybook,
and Node 26's type stripping for scripts). For Node to run it as-is:

- **Erasable syntax only** (`erasableSyntaxOnly`): no `enum`, `namespace`
  or constructor parameter properties. Use string-literal unions and
  plain objects.
- **Type-only imports say so** (`verbatimModuleSyntax`): `import type`, or
  `type` on the name, or Node fails on a name that doesn't exist at runtime.
- **Relative imports carry `.ts`** (`./mentions.ts`), and there's no `@/`
  alias. Biome's `useImportExtensions` flags a missing extension.

Check it with Node directly: `node -e 'import("./src/text/index.ts").then((m) => console.log(m.taskLabel(42)))'`
(run in this folder) prints `Task 42`.

## The boundary, and what enforces it

| Rule | Enforced by |
|---|---|
| No DOM and no Node APIs (`window`, `document`, `localStorage`, `console`, `process`, `fs`…) | `tsconfig.json`: `lib: ["ES2024"]`, `types: []`. They don't type-check here at all. |
| No React, Astryx, StyleX, Tauri, zustand, React Query, `node:*`, and no `@ai-leash/desktop`, `@ai-leash/ui` or `@ai-leash/client` | Biome `noRestrictedImports` (the `packages/core/**` override in the root `biome.jsonc`), and pnpm's strict `node_modules`: a package not in this `package.json` doesn't resolve |
| Only declared runtime dependencies | `package.json` `dependencies` is just `fzf` (for `fuzzyMatch`) and `emojibase-data` (the emoji list, for `emoji`); add one only if it is itself pure |
| Consumers use the public entries | the `exports` map |
| Runs under Node type stripping | `erasableSyntaxOnly`, `verbatimModuleSyntax`, `.ts` relative imports (Biome `useImportExtensions`) |

If something you want to move here needs one of these, it isn't core:
split out the pure part and leave the rest in the app (as `slashCommands.ts`
here and the React `ThreadCommandsContext` in ui are split).

Core is also type-checked as part of each app that imports it, with that
app's `lib` setting: the desktop app's is `ES2023`, so newer built-ins
(`Object.groupBy`…) fail there until its `lib` is raised.

## Generated types

`src/types/generated/` is generated by ts-rs from the Rust types in
`crates/protocol`: `host.ts` and `hostLocal.ts` (the host API's methods and
topics, `crates/AGENTS.md`, "The host API"). Don't edit it by hand: change the Rust type, then run

```bash
UPDATE_TS_TYPES=1 cargo test generated_types_are_current
```

which rewrites the files. Without the variable the same test fails when one
is out of date, so CI catches a stale copy. Biome skips the folder.

The other files in `src/types/` are hand-written mirrors of the backend's
command payloads (camelCase wire shapes); when a Rust payload changes,
change its mirror here. `uiSpec.ts` is also read by the Rust side:
`crates/core/src/tools/guides.rs` checks that the rich-replies guide
documents every node type it declares.
