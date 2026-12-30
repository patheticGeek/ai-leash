# packages/ui

`@ai-leash/ui`: the shared, presentational React layer, built from Astryx
components and StyleX. Every app renders it: the desktop app
(`apps/desktop`), the web demo (`apps/demo`) and the phone app
(`apps/mobile`). The repo root's `AGENTS.md` has the
repo-wide context. Paths here are relative to `packages/ui/`, except
`docs/...`, which lives at the repo root.

```
apps/desktop, apps/demo, apps/mobile   data, Tauri, stores; no markup
        ↓
@ai-leash/ui     how things look + keyboard behaviour; no data
        ↓
@ai-leash/core   types + pure logic; no React, no DOM
```

**ui decides how things look and how the keyboard moves through them; the
app decides where the data comes from.** A view's props are plain data
(`@ai-leash/core` types) and callbacks. It reads nothing itself: no Tauri,
no store, no React Query, no backend calls, no `@ai-leash/client`. Hooks in ui hold only UI state
(open/closed, focus, hover, drafts). A view you can't render from a fixture
in a story isn't pure yet.

## Layout

```
src/primitives/   the hand-written pieces Astryx has no component for, each
                  with its story: Markdown (+ markdownContexts,
                  HtmlCodeBlock), CodeBlock (+ codeHighlight, codeLanguages,
                  syntaxRoles: the editor's Lezer parsers and tag-to-role
                  map), HtmlPreview (+ htmlPreviewContext,
                  htmlPreviewDocument), UiBlock (+ uiBlockContext), Chart,
                  MetaText, MeterBar, MentionPill, ProgressRing, ImageView, PdfView
                  (+ pdfjs), MediaBar (+ zoom), json-viewer, Logo,
                  ErrorBoundary, useCopyToClipboard, and the list
                  primitives: RowList, TreeRows, ChipRows, useBoardGridFocus,
                  useRowList, RowFrame (+ rowActions). index.ts is the
                  barrel
src/board/        a project's board: BoardView (toolbar, columns, swimlanes),
                  TaskCard, TaskMeta, taskColors, boardFit, boardDrag (drop
                  targets and the keyboard's drag); the dialogs it opens
                  (NewTaskDialog and TaskDetailsDialog on taskModal's frame,
                  StartTaskDialog, FinishTaskDialog, BoardSettingsDialog,
                  EpicsDialog, and CleanupDialog, which a thread's menu opens)
                  and AgentFields, the agent rows in them; what
                  the phone's board shares: EpicFilter, boardEpics (filter and
                  lanes), columnMeta, cards, taskText (title and description
                  fields);
                  boardFixture.ts is the stories' board
src/composer/     the dock under a transcript ("Composer" below):
                  ComposerView and its drawers, menus and pickers,
                  checkout/ (CheckoutBar), the new-thread screen
                  (NewThreadHero, StartsWithRow)
src/panels/       the side panel's tabs (SubAgentsPanel, ActionsPanel,
                  FilesPanel (its rows in fileRows, for the phone too), FileView,
                  DiffPanel, HtmlPreviewPanel, BrowserPanel with its
                  PageView: a page's pictures, and the input over them,
                  PageSizeMenu, and an agent's page's AgentLine and
                  AgentMark),
                  TabStrip, RunningTree, the review drawer, the ACP Events
                  panel, usage cards, the top bar's split buttons and the
                  app's small dialogs. HostBox (TerminalBox, TabSlotBox)
                  is where the app mounts xterm or a tab's live content
src/palette/      ThreadPalette, the command palette
src/settings/     SettingsDialog, a view per panel (values + onChange),
                  the first-run setup, and settingsCatalog: the panels and
                  the search list, checked against the rows by its test
src/host/         the UiHost context (decision 3 of the plan, "UiHost"
                  below): uiHost.ts (the interface, useUiHost,
                  createStaticUiHost), UiHostProvider.tsx
src/thread/       a thread's transcript and what sits around it ("Thread"
                  below): ThreadTranscript and its rows, ThreadBanners,
                  the prompts (a question's: ElicitationPrompt, with
                  QuestionOptions and OptionPreview; questionFixtures.ts is
                  their stories' data), PlanView, QuoteSelection, ThreadPanel
                  (the layout around the composer)
src/nav/          the nav panel: NavPanel (projects, threads, Done, the icon
                  rail) and its rows ThreadRow, ProjectRow, BoardRow,
                  ThreadHoverCard, ProjectHoverCard; tones.ts holds the rows' text colours;
                  navFixtures.ts is the stories' data
src/shell/        the window's frame: WorkspaceShell (slots: navPanel,
                  centre, sidePanel), SidePanel, Pane, TopBand, TabPicker,
                  CentreStates, bandButtons, bandControls (the centre band's
                  end, the window controls), panes (widths and
                  useNavPanelCollapse), and UiRoot, what an app renders
                  inside: host, ErrorBoundary, theme, toasts' layer
src/mobile/       the phone app's screens (`apps/mobile`): ConnectScreen,
                  ThreadsScreen, ComputersSheet, ThreadScreen (a transcript
                  over its MessageBox, with UnderMessageBox, or what the thread waits for) and its
                  sheets (ThreadToolsSheet, OptionsSheet with a page per
                  setting, AttachSheet, QueueSheet, ReplySheet, ReviewSheet,
                  LimitSheet, NoticeSheet), NewThreadScreen (the
                  message first) and its ProjectSheet and CheckoutSheet (ThreadWorktrees
                  opens it in a started thread, to move that),
                  SearchSheet, FilterSheet; BoardScreen (a project's board, a column at a
                  time: TouchTaskList, TouchTaskCard) and its sheets
                  (TaskMenuSheet, StartTaskSheet, BoardFilterSheet, EpicsSheet,
                  BoardToolsSheet), TaskScreen, NewTaskScreen, TaskFields and
                  TaskAgent (what's set for a task, a row each); DiffScreen (what changed in a checkout, with
                  comments: the Diff tab's DiffLines, with DiffNumbers and
                  useLinePicker under TouchPromptsContext, and CommentSheets to write them); FilesScreen (a checkout's
                  tree and search) and FileScreen (one file, with FileLines,
                  Markdown, ImageView or PdfView); GitScreen (branches and worktrees; gitTool is
                  its row in Tools, BranchForm makes one, also in CheckoutSheet);
                  ActionsScreen (a checkout's Actions; ActionSheets has a row's
                  menu and the form), TerminalsScreen, TerminalScreen (a shell,
                  with TerminalKeys over the keyboard and TerminalSheets) and
                  OutputScreen (what an Action or an agent's terminal says),
                  each in an xterm the app makes, with actionsTool and
                  terminalsTool their rows in Tools;
                  ThreadActionsSheets (the menu of what can be
                  done to a thread, for the list and ThreadScreen),
                  ProjectActionsSheets (the same for a project's row) and
                  useThreadDoneToast; MessageSheets are those both message boxes open;
                  TakeoverScreen, MobileSettingsScreen (SettingsComputer: whose
                  settings it shows; AndroidAccess, HomeLimits), on
                  MobileScreen's frame ("Phone" below has what they're made
                  of); UsageParts (context and limits, for a
                  sheet); LimitsRow (the limits at the foot of Home) and its LimitsSheet; ThreadLists (the nav panel for a
                  finger), ThreadStatusIcon. Prompts and settings rows are the
                  desktop's; prompts are sized for a finger under
                  TouchPromptsContext (thread/promptContext.ts)
src/testing/      `@ai-leash/ui/testing`: reading and writing the message box
                  in tests, and happy-dom's setup for it
src/demo/         the web demo's own chrome (`apps/demo`): SceneSwitcher,
                  ThreadDragGhost, a scripted drag of a nav panel row, and
                  DemoPhone, a phone on a made-up video feed
src/styles/       the page CSS: page.css (Astryx's layers and CSS, the
                  fonts, the font bridge, the few rules that reach
                  inside an Astryx component) and app.css (that
                  plus an app window's page), which is `./app.css`
src/vite.ts       the Vite plugins every consumer compiles ui with
src/astryx-themes.ts  generated by `pnpm exec astryx theme add ai-leash
                  --package @ai-leash/theme` (don't hand-edit): the theme
                  UiRoot applies, also for ErrorBoundary's own fallback and
                  for Storybook
src/stories.test.tsx  runs every story's play function under vitest
.storybook/       Storybook config; storybook.css is page.css plus the
                  canvas's backdrop
scripts/check-react-compiler.mjs  the `check-react-compiler` bin
```


## Commands

```bash
pnpm --filter @ai-leash/ui typecheck        # tsc --noEmit
pnpm --filter @ai-leash/ui test             # vitest: unit tests + story play functions
pnpm --filter @ai-leash/ui check:compiler   # components/hooks the React Compiler skips (must be none)
pnpm --filter @ai-leash/ui storybook        # stories, on port 6006
pnpm --filter @ai-leash/ui build-storybook  # static Storybook in storybook-static/
```

## Public entry points

Consumers import only through the `exports` map in `package.json`:

```ts
import { Markdown, CodeBlock, MetaText } from "@ai-leash/ui/primitives";
import { UiHostProvider, useUiHost } from "@ai-leash/ui/host";
import { BoardView } from "@ai-leash/ui/board";
import { ThreadTranscript, ThreadBanners } from "@ai-leash/ui/thread";
import { NavPanel } from "@ai-leash/ui/nav";
import { UiRoot, WorkspaceShell, TopBand } from "@ai-leash/ui/shell";
import { FilesPanel, TabStrip } from "@ai-leash/ui/panels";
import { ThreadPalette } from "@ai-leash/ui/palette";
import { SettingsDialog } from "@ai-leash/ui/settings";
import { ComposerView, CheckoutBar } from "@ai-leash/ui/composer";
import { SceneSwitcher } from "@ai-leash/ui/demo";
import { TakeoverScreen } from "@ai-leash/ui/mobile";
import { aiLeashUiPlugins } from "@ai-leash/ui/vite";
import "@ai-leash/ui/app.css"; // first, in an app's entry
```

Deep imports
(`@ai-leash/ui/src/...`, `@ai-leash/ui/primitives/Markdown`) don't resolve.
A new public piece goes into its folder's `index.ts`; a new folder needs
its own entry in `exports`. Don't add an entry before it has something in
it.

## It ships source, compiled by each app

There is no build step and no `dist/`: `exports` points at `.ts`/`.tsx`
files, and every consumer compiles them together with its own code, with
the plugins from `@ai-leash/ui/vite` (`aiLeashUiPlugins()`): the desktop
app's and the web demo's `vite.config.ts`, Storybook's `viteFinal` and `vitest.config.ts` here.

- **One StyleX compile per app, prefix `al`.** StyleX names atomic classes
  by hashing property and value, so with the default `x` prefix ours would
  be the very classes Astryx's prebuilt CSS uses. Ours are unlayered, so
  they would silently override the `astryx-theme` layer wherever the two
  share a class. A prebuilt ui stylesheet next to an app's own would be a
  second compile; don't ship one.
- **The React Compiler** memoizes every component and hook, so a streamed
  chunk re-renders only the row it changed. `check:compiler` must report
  "no compiler bailouts".
- **StyleX resolves only values written in the same file**, or imported
  from a `.stylex.ts` file. Never import a plain `.ts` constant into
  `stylex.create`. tsc, Biome and check:compiler don't catch it; only a
  Vite build (the desktop build, `build-storybook`) does.
- Relative imports inside the package don't carry extensions (Vite is the
  only thing that runs this code), and there's no `@/` alias.

## The UI rules

These are the desktop app's rules, and they apply here in full:

- **Read `docs/design-guide.md` before any UI change**, and add to it when
  a change sets a new pattern.
- **Astryx components only.** No `<div>`/`<span>`, no `className`, no
  inline `style`, no imported `.css`. Style with component props first,
  then StyleX (`xstyle` / `stylex.create`) with Astryx tokens from
  `@astryxdesign/core/theme/tokens.stylex`. No raw hex or px values. Check
  `pnpm exec astryx search "<query>"` before writing a new piece. The raw
  elements already here (the SVG in Chart, MeterBar and ProgressRing,
  Logo's `<img>`, json-viewer's tree, the few renderers Markdown hands
  react-markdown) are there because Astryx has nothing for them; they
  aren't precedent. The one `className` is react-markdown's `language-*`
  class on fenced code in `Markdown.tsx`, which `CodeBlock` reads (it
  isn't styling).
- **Icons are `lucide-react` only**, at its default stroke.
- The ASTRYX block at the end of this file is Astryx's agent docs. Refresh
  it with `pnpm exec astryx init --features agents --agent-docs-path
  AGENTS.md`, run here (without `--agent-docs-path` init also writes a
  `GEMINI.md`; we keep none, delete it).
- **`CodeBlock` comes from here**, never `@astryxdesign/core/CodeBlock`
  (a lint rule enforces it; `CodeBlock.tsx` and `codeHighlight.ts` are the
  two files allowed to).
- **Every list is built from `RowList`, `TreeRows` or the board grid
  (`useBoardGridFocus`)**, or for rows that aren't a `SideNavItem`, from
  `useRowList` + `RowFrame`, which those three are made of. Never a list of
  your own with buttons in the tab order: a list is one tab stop, a row's ⋯
  and inline buttons are `tabIndex={-1}`, and a row takes one `actions`
  list, so every inline action is also in its menu. The keys and rules are
  `docs/design-guide.md`, "Lists and keyboard" (the plan's decision 6).
- **Every exported view has a story** (`*.stories.tsx` next to it) with
  fixture data, and **a play function**: keyboard first (Tab, arrows,
  Enter, Space, Esc, per the plan's decision 6), then what it shows. Play
  functions run in `pnpm test` (below).

## Live rows

A list whose rows change on their own (a running timer, a branch) takes a
row component instead of the live data: `NavPanel`'s `ThreadRowComponent`,
`ProjectRowComponent` and `BoardRowComponent` default to the plain rows, and the desktop app
passes containers (`app/navRows.tsx`) that read one row's data each and
render the plain row with it, so a turn starting re-renders one row. Such a
row takes its list props from `rowPropsFor` (`useRowList.ts`), which needs
nothing from the list.

## Tests

`pnpm test` runs vitest in happy-dom with the ui Vite plugins:

- `*.test.ts` files next to their modules (plain unit tests);
- `src/stories.test.tsx`, which loads every `*.stories.tsx` through
  Storybook's portable stories (`composeStories`, with the decorators from
  `.storybook/preview.tsx` via `vitest.setup.ts`) and runs each story that
  has a `play`. Use `canvas` and `userEvent` from the play context and
  `expect` from `storybook/test`. No browser, so no Playwright.

## The boundary, and what enforces it

| Rule | Enforced by |
|---|---|
| No data access: no `@tauri-apps/*`, `zustand`, `@tanstack/*`, `@ai-leash/desktop` | not in `package.json` (pnpm's strict `node_modules`), and Biome `noRestrictedImports` (the `packages/ui/**` override in the root `biome.jsonc`) |
| No platform APIs: they go through the `UiHost` | Biome `noRestrictedGlobals` (`navigator`, outside `src/host/`), and review |
| Consumers use the public entries | the `exports` map |
| Apps hold no markup: no `@astryxdesign/*` or `@stylexjs/stylex` in `apps/desktop/src` | the "no markup in apps" override in `biome.jsonc`, on all of it, with no exceptions |
| Props are data and callbacks; hooks hold UI state only | review, and the stories: every view renders from a fixture |
| No compiler bailouts | `check:compiler` |

## Thread

`ThreadTranscript` draws a transcript from data alone: a `ThreadState`'s
`entries` (`@ai-leash/core/transcript`), whether a turn runs (`sending`),
and the user's `width` and `collapseFinishedTurns`. It groups the entries
itself, and names every row, fold and copy button by an entry's `id`, never
its place in the list: older pages come in above (`older`), and what's on
screen stays as it is.

What its rows reach in the app around them is one prop, `surface`
(`ThreadSurface`): looking up a thread they name (`ResolveThread`, a
component, so an app can use its own data hooks per row; `staticThreads`
makes one from a list), the thread's sub-agents, the checkout mentions are
relative to, and what opening each thing does. Leave a callback out and its
control isn't there. It's per transcript, so it isn't the `UiHost`'s.

Each virtual row (a message) spreads `rowProps(key)` from
`useTranscriptKeys`; a message's own button or link spreads
`transcriptControl`, and an Astryx `ChatToolCalls` `transcriptToolRows`, so
the transcript stays one tab stop with → into a message's controls (design
guide, "Lists and keyboard").

`useVirtualRows` uses `@tanstack/virtual-core`, the one `@tanstack` import
allowed here: it positions DOM rows and fetches nothing.

## Composer

`ComposerView` is controlled: the text (`value`, `onChange`), what's
attached and queued, and whether a turn runs (`isRunning`) are all props, so
a script can drive it. It calls `onSend` for whatever is in the box; the app
decides what that means. It holds only what's open and highlighted: the slash
menu is its own (`commands`), the `@` menu's matches are the app's
(`mentions`), and it handles both menus' keys. Parts left out (`attachments`,
`queue`, `toolbar`…) aren't there.

The message box's text is `composer/messageField/`, shared with the phone's
`MessageBox` through `ComposerInput`: a CodeMirror 6 field (not the file
editor, which stays in `apps/desktop`) whose document is the plain message,
drawing each mention token `resolveMention` knows as an atomic chip.
`editor.ts` is the CodeMirror side, `MessageField.tsx` the React one. It isn't a
`<textarea>`, so:

- Code outside reads and writes it through `MessageFieldHandle`
  (`selectionStart`, `setSelectionRange`, `setValue`, "select" events…), not a
  DOM element.
- Tests and play functions use `@ai-leash/ui/testing` (`messageText`,
  `writeMessage`, `selectInMessage`…); there's no `value` to read. Under
  happy-dom add `@ai-leash/ui/testing/happy-dom` to the setup files. What's
  typed reaches the app a moment after the key, so `waitFor` it.
- A chip's tooltip must stay out of the editor's DOM (`MentionPill`'s `into`):
  CodeMirror reads anything else put in a line as typed text.
- It carries `data-message-field`: the app's shortcuts treat every other
  `.cm-editor` as the code editor.

`ThreadPanel` (in `thread`) puts it under a `ThreadTranscript`;
`useComposerInset` tells the transcript how much room to leave. `thread`
never imports `composer`.

## Phone

`docs/design-guide.md`, "On the phone", has the sizes and rules. A phone view is made of:

- `MobileScreen` (the top bar, the body and a footer), `PhoneSheet` with `SheetForm` for what
  isn't rows, and `PhoneRows.tsx`: `PhoneRows`, `RadioRows`, `SwitchRow`, `PhoneSection`,
  `PhoneNote`, `PhoneDivider`. `phoneRow` (`phoneRowStyles.ts`) makes an `Item` of a list of your
  own such a row.
- `phone.stylex.ts` for sizes the theme has no token for. The rest is `phoneTheme`, which the
  app and the stories of `src/mobile` give `UiRoot`.
- A sheet's name is in the screen's `sheet` prop and changes through `OnSheetChange`: the app
  has each as a step in its history. A page of a sheet is a name of its own.
- What a shared view does differently for a finger goes by `TouchPromptsContext`
  (`thread/promptContext.ts`), never by the screen's width: the desktop mustn't change.
- A closed sheet keeps what was in it, so a test looks inside `dialog[open]`.

## UiHost

**ui never calls a platform API.** No `@tauri-apps/*`, no
`navigator.clipboard`, no `window.open`, no `Date.now()` in a view, no
crash logging of its own. What a view needs from the app it runs in that
isn't data comes from one context, `UiHost` (`src/host/uiHost.ts`), read
with `useUiHost()`:

| Port | What for | Desktop (`apps/desktop/src/app/uiHost.ts`) | Static (`createStaticUiHost`) |
|---|---|---|---|
| `openExternal(url)` | a URL outside the app | `plugin-opener`'s `openUrl` | `window.open` |
| `openLink(href, base)` | a click on a link in rendered text; true when handled, false leaves the anchor's default (`#anchors`, the browser) | `MarkdownLinkProvider` (features/links): `routeLink` against the active checkout | `false` |
| `openPath(path, line?, endLine?)` | a local file, in the side panel | the store's `openFile` (with a toast on failure under `MarkdownLinkProvider`) | no-op |
| `copyText(text)` | the clipboard (`useCopyToClipboard`) | `navigator.clipboard` | `navigator.clipboard` |
| `assetUrl(path)` | a URL for a local file (an attachment's stored copy) | `convertFileSrc` | the path as is |
| `reportError(error, info)` | a crash `ErrorBoundary` caught | `reportReactError` (the backend crash log) | `console.error` |
| `now()` | the clock behind every "x ago" / "running for" | `Date.now` | `Date.now` (the demo passes its scenario clock) |

- **Host or scoped context?** A **platform capability**, the same on every
  surface of one app (opening a link or a path, the clipboard, file URLs,
  crash reports, the clock), is a host port. **Per-surface data or
  behaviour**, which differs between places in the same app, stays a
  scoped context next to the view that reads it, provided by the
  container around that surface: which thread a mention or `@thread:` badge
  resolves against (`MentionBadgeContext`, `ThreadMentionBadgeContext`,
  `ThreadMentionTokenContext`), the folder a file Preview's links resolve against
  (`LinkBaseContext`), what a shell block's Run and an html block's
  Open/Save do in this tab (`RunCommandContext`, `HtmlPreviewContext`), and
  sending a ui block's choice to *this* thread (`UiSendContext`). A scoped
  context with no provider turns its feature off (no Run button, no
  chips); the host has no "off".
  One app-wide exception: the Sanrio character theme
  (`CharacterThemeContext`, `primitives/characterTheme.ts`), read by views
  deep in the transcript (the "Worked for" labels) as well as the
  new-thread hero and the nav panel's logo, so a context rather than a prop
  through every row. Both apps provide it: the desktop its own selection
  (`app/DesktopUiRoot.tsx`), the phone the one of the computer it shows
  (`MobileUiRoot.tsx`). With no provider (the web demo, a story) there's no
  theme: the default look and wording.
- **Preferences aren't ports.** The code font and size reach ui as CSS
  variables (`--al-code-size`, `--al-font-*`), whose defaults are in
  `src/styles/page.css`; they change without re-rendering
  anything. A preference that changes what a view does (transcript width,
  collapsing the agent's steps) is a prop, read by the app's container with
  `usePreference`.
- **One host per app, at its root**: `UiRoot`'s `host`, above its
  `ErrorBoundary` (which reports through it). A nested `UiHostProvider` refines it for a
  subtree: spread `useUiHost()` and replace the ports you need, as the
  desktop's `MarkdownLinkProvider` does for links (it needs the store's
  active checkout and toasts, which the root can't reach).
- **`useUiHost()` throws outside a provider**, with a message saying so:
  a silent fallback to the browser's APIs would hide a missing provider
  until the view ran where they don't work. `ErrorBoundary` alone logs to
  the console instead, so the last line of defence never throws.
- **Stories and tests** get `createStaticUiHost()` from
  `.storybook/preview.tsx`. To check what a view asks of the host, wrap
  the story in its own `UiHostProvider` with
  `createStaticUiHost({ port: fn() })` and assert on the spy
  (`Markdown`'s `UsesTheHost`, `ErrorBoundary`'s `ReportsToTheHost`).
- Biome denies the `navigator` global in ui outside `src/host/`; the rest
  is review. A new port goes into `UiHost`, `createStaticUiHost`, the
  desktop host, this table and the plan's decision 3.

<!-- ASTRYX:START -->
Astryx v0.7.17 · 174 components
CLI: run every command as `pnpm exec astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx component <Name>` to read props before using one; `astryx template <Block>` prints a block example to read for a part it lacks. Astryx names differ from other libraries: buttons, badges, tokens and tabs take their text in `label` (Text, Heading and Link take children), booleans start with `is` or `has` (`isOpen`, `isDisabled`), and every input takes `value` and `onChange`.
Changing an existing page? Keep it: skip step 2 and add components inside its sections; read a block example when it helps.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then the xstyle prop / StyleX tokens. No raw hex/px.
- THEMES: palettes and custom colors go through the theme, never :root overrides; so does a denser or roomier app (`editor set <name> spacing tight`), never gap and padding changes page by page. A change to one kind of part (the sidebar, its selected item, the gaps in a form) is a theme change too, not props on one page: `editor how "<ask>"` names the `set … --on <part>` line. No app yet: `astryx experimental theme preview app <dir>` makes a starter app that shows the theme. To make or change a theme (colors, fonts, corners, spacing, a look from a picture), prefer the experimental theme editor over hand-written theme files: `astryx experimental theme editor new <name> --like neutral`, then `editor set <name> <thing> <value>` or `editor how "<what you want>"`; wire it with `astryx theme add <name>`; after each change look at it with `astryx experimental theme editor show <name> --png` (takes pictures of real components) and open the PNGs it writes; a theme change is not done until you have looked at the pictures. In code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any className=, style={{…}}, raw <div>/<span>, imported .css/@apply, or hardcoded #hex/px with the component or the xstyle prop + a token.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
To remove this block, run `astryx init --remove-agents`, which removes it from the agent files at the project root and in the folder you run it in; from any other file it leaves, delete everything from ASTRYX:START to ASTRYX:END.
<!-- ASTRYX:END -->
