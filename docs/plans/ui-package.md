# Plan: `packages/ui`, the shared UI, and a live web demo

## Goal

One set of UI components that runs in three places:

1. **The desktop app** (`apps/desktop`): it uses them now. It and the mobile app are the only places that talk to Tauri.
2. **A live demo on the website** (`apps/www`): the real UI, running in the browser, playing back a real agent workflow (a thread working, tool calls, a permission prompt, the board with task threads, a side thread, auto-resume). It replaces the five screenshots in the landing page carousel.
3. **A Tauri v2 mobile app, later.** It reuses the same components without another extraction.

The rule behind the whole split:

> **`ui` decides how things look. The app decides where the data comes from.**
> A component in `packages/ui` gets data through props and reports what the user did through callbacks.
> It never imports `@tauri-apps/*`, the zustand store, React Query (`data/*`) or `lib/tauriApi.ts`.

## What the code looks like today

- `apps/desktop/src` has 163 `.tsx` files. 53 of them import Tauri, and 49 import the store.
- **The transcript leaves are already close to pure.** About 35 of the 54 files in `features/chat/components` have no Tauri, store or `data/` imports (`ChatEntryRenderer`, `MessageLine`, `ActivityGroup`, `toolCalls`, `PromptCard`, `ModelPickerPopover`, the banners…). Most of the other files import `lib/tauriApi.ts` only for **types**.
- **The domain types and the Tauri calls share one file.** `lib/tauriApi.ts` (about 1,200 lines) holds `Task`, `Epic`, `ConversationSummary`, `Attachment`… next to the `invoke` wrappers. `lib/generated/chatEvents.ts` holds the ts-rs types and is already pure.
- **The pure logic is already split out and tested.** It lives in `lib/` (`chatEntries`, `mentions`, `format`, `taskLabel`, `uiSpec`, `chatLinks`, `fuzzyMatch`…) and in `features/chat/` (`entryGrouping`, `usageFigures`, `slashCommands`, `chatStreams`).
- `src/ui` already has the hand-written primitives and their Storybook stories.
- **The www site is Next 16 + Nextra with its own plain CSS.** Putting Astryx's global `reset.css` and the theme on that page would restyle the docs.

## Target layout

```
packages/
  core/   @ai-leash/core    pure TS: no React, no DOM, no Tauri
          types/            ts-rs generated types (moved from apps/desktop/src/lib/generated)
                            and the domain types now in tauriApi.ts (Task, Epic, ConversationSummary, …)
          transcript/       chatEntries reducer, entryGrouping, chatStreams' PanelEntry, usageFigures
          text/             mentions, chatLinks, quote, format, taskLabel, fuzzyMatch, uiSpec, slashCommands
          demo/             scenario format + player (see below)
  ui/     @ai-leash/ui      React + Astryx + StyleX, presentational only
          primitives/       today's src/ui (Markdown, CodeBlock, Chart, MetaText, UiBlock, …)
          thread/           transcript (entry list, renderer, messages, tool calls), composer view,
                            popovers, banners, permission/elicitation prompts, plan views
          board/            board columns, TaskCard, TaskMeta, epic tokens
          nav/              nav panel rows, side panel frame, tabs strip
          shell/            workspace shell: nav panel, centre, side panel (the template frame)
          host/             UiHost context (the "ports", below)
          vite.ts           shared Vite preset (StyleX prefix + React Compiler)
  theme/  @ai-leash/theme   unchanged
apps/
  desktop/  containers: hooks + store + Tauri, rendering @ai-leash/ui views
  demo/     NEW, Vite: @ai-leash/ui + scenario player, built static
  www/      embeds the demo build
```

**Why `core` is its own package:** its tests run without jsdom, the DOM-free compile settings (decision 0) make the "no platform code" rule impossible to break, and it keeps "logic" and "looks" from growing back together.

## Key decisions

### 0. Both packages ship TypeScript source

`ui` and `core` ship `.ts` and `.tsx` files, with no `dist/`. Every consumer already compiles TypeScript:

- **Vite** compiles them for desktop, `apps/demo` and the Tauri mobile app.
- **vitest** compiles them for tests.
- **Storybook** compiles them, since it runs on Vite.
- **Node 26** runs `.ts` itself through type stripping, for scripts like `sync-docs.mjs`. pnpm workspace links resolve to `packages/core/…`, not to a path under `node_modules`. Node refuses to strip types inside `node_modules`, so the real path is what makes this work.

For that to hold, `core` is compiled with these `tsconfig` settings:
- **`erasableSyntaxOnly`**: no `enum`, `namespace` or parameter properties, so Node can strip the types.
- **Relative imports carry their `.ts` extension**, via `allowImportingTsExtensions` and `rewriteRelativeImportExtensions`.
- **`lib: ["ES2024"]`** with no DOM and no `@types/node`. Then `core` can't touch `window`, `document` or `fs` at all: it won't type-check, not just fail a lint rule.

We add a `tsc` build only if a package is ever published to npm.

### 1. `ui` is compiled only with Vite

`@ai-leash/ui`'s `exports` point at `.tsx` source. Every consumer is a Vite app: desktop, `apps/demo`, and a Tauri mobile app. Each compiles it with the same preset, exported as `@ai-leash/ui/vite`:

- `stylex.vite({ classNamePrefix: "al" })`. This prefix is load-bearing (see the desktop `AGENTS.md`): there must be exactly **one** StyleX compile with one prefix, never a prebuilt `ui` CSS file next to the app's own.
- `babel({ presets: [reactCompilerPreset()] })`. Without the React Compiler, the transcript re-renders on every streamed chunk.

There's no library build step and no `dist/`. Hot reload in `tauri dev` reaches into the package directly.
Memory note: StyleX resolves only values written in the same file or in a `.stylex.ts` file. Shared tokens such as `chatWidth.stylex.ts` move as `.stylex.ts` files.

### 2. The website embeds the demo in an iframe, not as a React island

`apps/demo` builds to static files. `apps/www`'s `prebuild` copies them to `public/demo/`. The landing page's laptop frame shows `<iframe src="/demo/?scene=…">`, and `/demo/` also works as a full page.

- Astryx's reset and theme stay out of the Nextra docs. The iframe isolates them completely.
- `next.config.mjs` doesn't change, and neither StyleX nor the React Compiler goes into Next/webpack.
- The current screenshots stay as the iframe's poster and as the fallback for no-JS and `prefers-reduced-motion`.

### 3. A `UiHost` context for what isn't data

Some needs aren't props, such as opening a link. `ui` reads them from one context with a small typed interface. Each app provides its own implementation:

| Port | Desktop | Demo |
|---|---|---|
| `openExternal(url)` | `plugin-opener` | `window.open` |
| `openLink(href, base)` | routes Markdown links (`routeLink`): a local file in the side panel, `.html` in the preview | `false`: the link opens as a link |
| `openPath(path, line?)` | opens in the side panel | no-op, or a toast |
| `copyText(text)` | clipboard | clipboard |
| `assetUrl(path)` | `convertFileSrc` | static URL in the scenario |
| `reportError(error, info)` | the backend crash log | `console.error` |
| `now()` / clock | real | the scenario's clock |

Preferences aren't a port: the code font and size are CSS variables the page defines (`--al-code-size`, `--al-font-*`), and a preference that changes what a view does (transcript width, …) is a prop its container reads with `usePreference`. What differs between surfaces of one app (which thread a badge resolves against, sending a ui-block reply to *this* thread) stays a scoped context next to the view; `packages/ui/AGENTS.md` ("UiHost") has the rule.

Each container hook in desktop (`useChatInput`, `useChatSession`, …) **stays in desktop** and feeds the view. For example, `ChatComposer.tsx` (731 lines, 13 hooks) splits into `ui/thread/ComposerView` plus `desktop/features/chat/ChatComposer`, which wires up the hooks.

### 4. The demo replays real recorded threads

- **Scenario format (`core/demo`, `version: 1`):** scenes, each a thread (with optional side threads and board cards) and an ordered list of steps `{ at: ms, kind: "event", event }` or `{ at, kind: "user", action }`. Here `event` is the **same event types the backend already emits**: a `ThreadEvent` (`{ type, payload }`, a `thread://{id}/<type>` payload from `threadEvents.ts`), or a `permission://`/`elicitation://` request. The user actions are scripted: type in the composer, send, approve or deny, answer a form, move a card, open a side thread, open the command palette. `parseScenario` checks a file and says where it's wrong.
- **Player:** `createScenarioPlayer` feeds the events through the same `applyThreadEvent` (`core/transcript`, over the `threadEntries` reducer) the desktop's `threadStreams.ts` uses. That means the demo can't drift from how the real app renders. Core has no timers: the demo passes its clock. Play, pause, speed, seek (rebuilt from the scene's start, so deterministic) and loop.
- **Recorder:** a debug-mode command in desktop, "Export as demo scenario" in a thread's nav panel menu. It turns the thread's persisted messages back into events and user actions, with times made up from the messages' timestamps by a documented rule (`core/demo/record.ts`), optionally scrubbed of the home folder, username and paths outside the project, and saves JSON. Scenarios are then real threads, trimmed by hand, and stored in `apps/demo/scenarios/`.

### 5. Strict boundaries, enforced by tools rather than reviews

Three layers. Each one may only depend on the layers below it:

```
apps/desktop, apps/demo, apps/mobile   data, Tauri, stores; no markup
        ↓
@ai-leash/ui     how things look + keyboard behaviour; no data
        ↓
@ai-leash/core   types + pure logic; no React, no DOM
```

**Rules, and what enforces each one:**

| Rule | Enforced by |
|---|---|
| `core` imports nothing from React, the DOM, Node, Astryx or Tauri | `tsconfig` `lib: ["ES2024"]` with no `@types/node`; `core`'s `package.json` has no such deps (pnpm's strict `node_modules` makes undeclared imports fail); Biome `noRestrictedImports` |
| `ui` has no data access: no `@tauri-apps/*`, `zustand`, `@tanstack/*` or `@ai-leash/desktop` | not in `ui`'s `package.json`, plus Biome `noRestrictedImports` |
| `ui` is consumed only through its public entry points | the `exports` map lists each entry (`@ai-leash/ui/thread`, `/board`, `/nav`, `/shell`, `/primitives`, `/host`, `/vite`), so deep imports of `src/...` fail to resolve |
| **Apps contain no markup.** `apps/*` `.tsx` files render only `@ai-leash/ui` components: no `@astryxdesign/core/*` and no `@stylexjs/stylex` | a Biome override. **Done for desktop** (Task 172): it covers all of `apps/desktop/src/**`, with no exceptions. The allowlist of folders not yet moved, which each extraction task shortened, is gone. A new app gets the same override from its first commit. |
| A view's props are plain data (`core` types) and callbacks. Hooks in `ui` hold only UI state: open/closed, focus, hover, drafts. | review, plus the stories: a view that can't be rendered from a fixture isn't pure |
| Every exported view has a story with fixture data and a **keyboard interaction test** (decision 6) | Storybook play functions run under vitest in CI |
| No `@/` alias in the packages | relative imports or `package.json` `imports` (`#thread/*`) |

- The Astryx-only rules, `lucide-react` only, and the design guide now apply to `packages/ui`. Its own `AGENTS.md` says so, and the ASTRYX agent block moves or is copied there.
- `check:compiler` runs on `packages/ui` too, and must report none.

### 6. Keyboard: one tab stop per list, and arrows inside it

**Today:** every row's ⋯ `MoreMenu` and its inline buttons (play, stop…) are tab stops of their own, so Tab walks *thread title, ⋯, thread title, ⋯…*. The pattern appears in about 20 places: the nav panel (`app/LeftBar.tsx` `RevealRow`), the Sub-agents, Actions and Background terminals tabs, the file tree, the running tree, the board and its cards, the tab strip, the worktree and branch pickers, the epics dialog and the agent settings list. Astryx's `SideNav` and `List` have no keyboard navigation of their own. Its `useListFocus` (with `hasRovingTabIndex`, Home/End, paging and Escape), `useGridFocus` and `useTypeahead` hooks provide the building blocks.

**The model.** It follows the WAI-ARIA APG listbox, tree and grid patterns, the way VS Code's lists and Linear behave.

| Key | In any list of rows |
|---|---|
| Tab / Shift+Tab | Enters the list **once**, at the selected or last-focused row; the next Tab leaves the list. |
| ↑ ↓ · Home End · PgUp PgDn | Move between rows. |
| Typing letters | Typeahead jumps to the first row whose label starts with them. |
| Enter | Opens or activates the row (the same as a click). |
| Shift+F10 · Menu key | Opens the row's menu, the same one right-click and ⋯ open, anchored to the row. |
| Esc | Closes the menu, and focus returns to the row. |
| Row-specific keys | Only where the design guide lists them, e.g. Delete → delete (with its usual confirmation). Each one shows in the menu next to its item. |

**Trees** (the nav panel's projects → threads → sub-agents, the file tree, the running tree) add → to expand or go to the first child, and ← to collapse or go to the parent.

**The board is a grid:** ←/→ move between columns and ↑/↓ within one. Moving a card uses the card menu's "Move to ▸" or dnd-kit's keyboard sensor (Space to lift, arrows to move, Space to drop).

**Secondary buttons are never tab stops.** The ⋯ and the inline row buttons get `tabIndex={-1}`. They still show when a row has focus, and they still work by mouse. **Every inline button also appears as an item in the row's menu**, so the keyboard reaches all of them through Shift+F10.

**Focus is never lost:**
- After a row is deleted, focus moves to the next row, or the previous one if it was the last.
- After a dialog the row opened closes, focus returns to that row.
- A list that re-renders while streaming keeps the focused row by its id, not by its index.

**Where it lives:** `@ai-leash/ui/primitives` gets `RowList`, `TreeRows` and `useRowList`, built on Astryx's `useListFocus`/`useGridFocus` + `useTypeahead`. Each has stories and keyboard play tests. They own `role` (`listbox`/`option`, `tree`/`treeitem`, `grid`) and `aria-*`. Every list in the app is built from them, so the rule is applied once instead of re-implemented 20 times. The design guide gets a "Lists and keyboard" section, and its pre-finish checklist (step 4) links to it.

### 7. Naming

New public exports use the project's terms: **thread**, not chat or conversation, plus **nav panel**, **side panel** and **mention**. Files get renamed when they move (for example `ChatEntryList` → `ThreadTranscript`). That's cheaper than a separate rename later.

## Phases

Tasks 150–154 (Chat references) are merged, so nothing in flight blocks the moves. Keep each move PR mechanical (`git mv` + imports + props): the change is then easy to review and easy to rebase.

1. **Foundations**
   - `@ai-leash/core`: move the generated types (point ts-rs `export_to` at `packages/core/src/types/generated`), the domain types from `tauriApi.ts`, the pure libs and their tests.
   - Scaffold `@ai-leash/ui`: package, `exports` map, Vite preset, boundary lint (including the "no markup in apps" allowlist), Storybook with play tests, vitest and `check:compiler`. Move `src/ui` into it.
   - `UiHost` and its desktop implementation.
   - **Keyboard list primitives** (`RowList`, `TreeRows`, `useRowList`) and the design guide's "Lists and keyboard" section.
2. **Views** (in parallel once phase 1 lands; each builds its lists on the primitives and shrinks the allowlist):
   - thread transcript
   - composer and popovers
   - board (as a grid)
   - nav panel, side panel and shell (as trees)
   - side panel tabs, pickers, settings and dialogs, so the allowlist ends up empty
3. **Demo**: the scenario format, player and recorder, then `apps/demo` with 5 scenes that match today's carousel.
4. **Website**: embed the demo, add the poster fallback and a `/demo/` page, and update the www `AGENTS.md` and the deploy workflow.
5. **Mobile (Tauri v2)**: `apps/mobile`, see below.

Every task updates the `AGENTS.md` files it changes the rules for (root layout, desktop's "`src/ui` holds only…" rule, the new `packages/ui` and `packages/core` ones).

## Mobile: Tauri v2 (decided)

The mobile app is a Tauri v2 iOS/Android app, `apps/mobile`. It runs the same Vite build in a webview, so it reuses all of `@ai-leash/ui` and `@ai-leash/core`. What's left:
- **Touch and narrow-width variants** of the views: the nav panel becomes a drawer, popovers become sheets, and rows get touch-sized targets. These variants live in `ui`, chosen by container width, not by platform.
- **What the phone connects to.** It can't run the agents itself, so it needs a desktop instance or a remote host.
- **Icons.** The desktop `AGENTS.md` currently deletes `src-tauri/icons/{android,ios}`; the mobile app regenerates its own icons.

## Out of scope

- Moving containers, stores or Tauri calls out of desktop.
- Redesigning any surface. The extraction keeps every pixel the same, and a Storybook/screenshot check before and after each move proves it.
- Server-side rendering of `ui`.
