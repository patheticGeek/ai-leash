# apps/desktop

The Tauri app, package `@ai-leash/desktop`. The repo root's `AGENTS.md`
has the repo-wide context (product framing, layout, commands, docs and
commit rules); this file adds the rules for the desktop app only. Paths
here are relative to `apps/desktop/`, except `docs/...`, which lives at
the repo root.

## Layout

```
src-tauri/src/    the Tauri shell around the backend (`crates/core`, whose
                  rules are in `crates/AGENTS.md`): lib.rs (startup, exit),
                  commands/ (one file per area), os_notifications.rs, updates.rs
src/              React frontend (Vite): app/, features/, lib/, store/,
                  data/, hooks/
```

The theme (`ai-leash`, its Astryx theme-editor source) and both logo SVGs
(the square app icon, served at `/logo.svg` through Vite's `publicDir`,
and the "ai leash" wordmark @ai-leash/ui's `Logo` shows) live in the
`@ai-leash/theme` package, `packages/theme`. Its `AGENTS.md` has the rules
for changing them: the theme editor, the single-`<path>` gradient rule,
rasterizing to verify, and regenerating `src-tauri/icons/*` from the icon.

## Commands

Run from `apps/desktop/`, or from the repo root as `pnpm --filter
@ai-leash/desktop <script>` (`pnpm --filter @ai-leash/desktop tauri dev`):

```bash
pnpm tauri dev        # app, hot reload
pnpm tauri build      # installer/bundle
pnpm typecheck        # frontend typecheck (tsc --noEmit)
pnpm test             # vitest
pnpm check:compiler   # list components/hooks the React Compiler skips (must be none)
cargo test --workspace   # the backend and the shell

# regenerate src-tauri/icons/* after editing packages/theme/public/logo.svg
pnpm tauri icon ../../packages/theme/public/logo.svg
rm -rf src-tauri/icons/android src-tauri/icons/ios   # we make no Android/iOS apps
```

## Conventions

- **What a phone could do too goes through the host API**: `host` in
  `src/lib/host.ts`, typed from the Rust registry (`crates/AGENTS.md`, "The
  host API"), and so does what only this window may do with the backend.
  `src/lib/tauriApi.ts` has just the shell's own commands: the Browser tab, other
  programs, fonts, the crash log, updates, raw bytes
  (`src-tauri/src/command_list.rs` has the list). `src/lib/useTauriEvent.ts` is
  for the shell's own events.
- **Live state the phone needs too is in `@ai-leash/client`** (its `AGENTS.md`):
  today the open threads. `src/data/threadStreams.ts` has this window's.
- **A `#[tauri::command]` is a thin wrapper** in `src-tauri/src/commands/`:
  it calls the function of the same name in `ai-leash-core` and is listed in
  `lib.rs`'s `generate_handler!`. Only what the desktop does itself (opening
  files in other apps, raw IPC bodies, windows, OS notifications, updates)
  is written here.
- **Read the root `docs/design-guide.md` before any UI change.** It is
  the app's design guide: the principles (keep the leash visible, speed, the work
  is the centre, calm defaults) and the concrete rules that follow from
  them — layout and the top band, colour and status roles, which Button
  variant for which job, icons, tabs, shortcuts, empty/error states — plus
  a checklist to run before finishing. When a change sets a new pattern
  (a new control, a new kind of row), add it to the guide.
- **The UI is Astryx components only** (see the ASTRYX block at the end
  of this file). Start every new surface from its Astryx template
  (`astryx build` → `astryx template`) and keep the template's frame;
  change an existing surface by adding components inside its sections.
  No `<div>`/`<span>`, no `className`, no inline `style`, no imported
  `.css`. Tailwind, shadcn, Radix and cva are gone — don't bring them
  back. (The one `className`, react-markdown's `language-*` class, is in
  @ai-leash/ui's `Markdown`.)
- The ASTRYX block at the end of this file is Astryx's agent docs. Refresh
  it with `pnpm exec astryx init --features agents --agent-docs-path
  AGENTS.md`, run here: without `--agent-docs-path`, init also writes a
  `GEMINI.md` that imports `AGENTS.md`, and we keep no `GEMINI.md` files.
  `pnpm exec astryx upgrade --apply` refreshes the agent docs too; delete
  any `GEMINI.md` it leaves.
- **Styling is component props first, then StyleX** (`xstyle` /
  `stylex.create`) with Astryx tokens from
  `@astryxdesign/core/theme/tokens.stylex` (`colorVars`, `spacingVars`,
  `radiusVars`, …). No raw hex or px values.
- **The theme is Astryx `neutral` (dark), made near-black with smaller
  corners.** Its dark greys are pure neutral with no blue tint. Surface (the
  main region: thread, board) is the darkest, `#0f0f10`; body and muted (the
  nav panel, the side panel via `App.tsx`) are `#161617`; card/popover
  `#1c1c1e`. Corners use the `6px` dial with
  `--radius-container` at 10px. Code uses the theme's `--color-syntax-*`
  palette everywhere (code blocks, editor via `lib/codeTheme.ts`, terminal
  via `terminalColors` in `@ai-leash/ui/panels`); no stock editor themes. Don't recolour or
  respace it further; build each surface from its Astryx template and keep the
  template's frame, gaps and padding. The other theme edits are chrome text on
  the 12px scale step (tabs, small buttons/inputs/selectors), nav panel
  rows at 14px (`side-nav-item` font-size, #55) under 12px section titles at
  weight 500 (`--text-supporting-size` and `--font-weight-semibold` on
  `side-nav-section`, Task 130) and nav panel rows (`side-nav-item`: secondary
  text at weight 500, primary when selected or hovered, #48). The
  nav panel's ghost "More projects"/"Show all" buttons are muted via
  `xstyle` in `packages/ui/src/nav/` (`tones.ts`), and its top line's ghost Search / New thread /
  Add project buttons get a hairline outline (an inset `--color-border`
  shadow) there (`NavMenuLine`), since the theme can't target buttons only
  inside the side nav; likewise the flat layout's two-line thread rows
  (Astryx `Item`, not `SideNavItem`) copy the side-nav-item look with
  `Text` + `xstyle` there, as an `item` theme change would be app-wide; and
  open thread/task title rows set a title tone at rest, and metadata and done
  threads a muted tone (`TITLE_TEXT`/`MUTED_TEXT`, `color-mix`es of the
  primary and disabled tokens), with `xstyle` (Task 130). On a
  `SideNavItem` that `xstyle` must re-point `--color-text-secondary`, not
  set `color`: `xstyle` lands on the row's wrapper while the theme colours
  the button inside it. This is needed because the theme has one
  `side-nav-item` part for every row and can't target the nested thread rows
  apart from project names, Board and the menu rows, which keep the
  theme's secondary tone — change the theme only through `astryx
  experimental theme editor`, with a reason from Astryx's docs.
  The theme is `ai-leash`, in `packages/theme` (`themes/ai-leash/` there
  is the editor's source, `themes/ai-leash/ai-leash.settings.json` its
  checked settings, `src/themes/ai-leash/` the editor's generated app
  copy; run the editor from that folder, see its `AGENTS.md`).
  `@ai-leash/ui` loads it (its generated `src/astryx-themes.ts`) and
  `UiRoot` applies it. Use the stock
  Button variants (`primary` / `secondary` / `ghost` / `destructive`);
  don't add custom ones. The only CSS bridge onto the theme is the
  font-preference one in `@ai-leash/ui/app.css` (`packages/ui/src/styles/page.css`,
  which `src/index.css` imports; families and the interface
  size → `--font-size-base`). The one other rule there lines a diff
  `CodeBlock`'s `@@` rows up with the +/- column (Astryx has no prop for
  it); don't add more. Theme pictures (`editor show ai-leash --png`, run
  in `packages/theme`) need a browser; see `packages/theme/AGENTS.md`.
- **Icons are `lucide-react` only**, at its default stroke — the icon set
  the stock neutral theme's icon registry uses. No heroicons or other
  packs.
- **StyleX `classNamePrefix: "al"`** (`@ai-leash/ui/vite`, which
  `vite.config.ts` uses) is load-bearing:
  with the default `x` prefix our atomic classes collide with Astryx's
  prebuilt ones, and ours are unlayered, so they silently override the
  `astryx-theme` layer for every Astryx element sharing that class.
- **The shared UI lives in `packages/ui` (`@ai-leash/ui`)**, not here:
  the hand-written pieces Astryx has no component for (`Markdown`,
  `CodeBlock`, `UiBlock`, `Chart`, `MetaText`, `MeterBar`,
  `ProgressRing`, `HtmlPreview`, `ImageView`, `PdfView`, `JsonViewer`,
  `Logo`, `ErrorBoundary`…), with their stories and Storybook, are in
  `@ai-leash/ui/primitives`; read `packages/ui/AGENTS.md` before working
  there. Import `CodeBlock` from it, never `@astryxdesign/core/CodeBlock`
  (a lint rule enforces it). New UI goes into `packages/ui` as a view
  that takes data and callbacks; this app keeps the data: hooks, the
  store, React Query, Tauri. Anything else comes from `@astryxdesign/core`
  (pane resizing, for instance, is Astryx `useResizable` +
  `ResizeHandle`, in `@ai-leash/ui/shell`'s `WorkspaceShell` and
  `SidePanel`).
- **No markup in this app** (the plan's decision 5): nothing in `src/**`
  may import `@astryxdesign/*` or `@stylexjs/stylex`, with no exceptions;
  the "No markup in apps" override in the root `biome.jsonc` makes it a lint
  error. Every `.tsx` here is a container: hooks, store and Tauri calls
  around a view from `@ai-leash/ui/*`. A view that doesn't exist yet goes
  into `packages/ui` first, with its story. `main.tsx` renders the app
  inside ui's `UiRoot` (`@ai-leash/ui/shell`: the `UiHost`, the root
  `ErrorBoundary`, the theme, the toasts' layer). xterm and the CodeMirror
  file editor stay here too: the app mounts them into ui's `TerminalBox` and
  `FileEditorFrame` (the message box's own CodeMirror field is ui's). The page CSS (`index.css`) imports Astryx's
  stylesheets.
- **What ui views need from the platform comes from the `UiHost`**
  (`@ai-leash/ui/host`; `packages/ui/AGENTS.md`, "UiHost"): this app's
  is `app/uiHost.ts` (opener, `convertFileSrc`, the crash log), passed to
  `UiRoot` in `main.tsx`; `features/links/MarkdownLinkProvider.tsx`
  refines its `openLink`/`openPath` with the active checkout and toasts. A
  platform capability, the same on every surface, becomes a host port, not
  a prop or a context of its own; what differs per surface (this thread,
  this tab) stays a scoped context.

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
