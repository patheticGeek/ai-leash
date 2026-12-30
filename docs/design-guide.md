# Design guide

How ai-leash should look and behave, written for the agents (and people)
who change its UI. Read it before adding or changing any surface; the
mechanics (Astryx only, StyleX tokens, the theme editor) are in
`apps/desktop/AGENTS.md` and `packages/theme/AGENTS.md` and still apply.

ai-leash is an agentic harness: people hand work to agents and keep them
on a leash — see what they do, steer them, stop them. Every UI decision
should make that easier, faster or calmer.

> **The agent's work is the centre. The leash is always visible. The UI
> stays quiet, fast and out of the way.**

## Principles

Ordered: when two conflict, the earlier one wins.

1. **Keep the leash visible.** Anything an agent does — tool calls,
   Actions, sub-agents, memory writes, files touched, approvals it waits
   on — leaves a trace the user can see, open and stop. Never hide what an
   agent did to save a click.
2. **Speed is a feature.** The UI never waits on the agent. No spinner for
   a local operation; update optimistically. A feature that slows the core
   loop (typing, switching threads, streaming a long transcript) waits until
   it can be fast.
3. **The work is the centre; chrome recedes.** The thread (or board) gets the
   space and the darkest surface. The nav panel, side panel, editor and
   terminal support it and step back.
4. **One good way, by default.** A strong default beats a setting. Add a
   preference only when no single default serves the user; remember state
   the user sets (per project or app-wide) instead of asking again.
5. **Calm over clever.** Hierarchy comes from size, colour and position —
   not weight, decoration or motion. Distinctiveness isn't the goal;
   quality is.
6. **Systems, not one-offs.** Fix a look once at the right level —
   component, token, theme — not per screen.
7. **Keyboard-first.** Every frequent action has a key and shows it;
   power is reachable without being on screen.
8. **Integrated, not bolted on.** A feature works everywhere it applies:
   native and ACP agents, thread and board, main checkout and worktrees,
   both tab areas.
9. **Craft is the floor; cut scope, not quality.** A feature isn't done
   without its empty, loading and error states and its keyboard path.
10. **Evolve, don't upend.** Keep layouts, positions and shortcuts stable;
    every change needs a reason the user would agree with.

## Rules for this app

### Layout

- Three areas: nav panel (full height) | thread or board | side panel. The
  side panel opens and closes (Ctrl+J), on a project's Board too: there
  it holds the **Project thread** tab beside the usual tool tabs, and the
  centre band keeps the Actions and Open-in-editor buttons, acting on the
  project's main checkout.
- No separate title bar. Each pane opens with a **top band**
  (`TopBand` in `@ai-leash/ui/shell`): one fixed height, one divider, so the
  thread's band and the panel's band read as one bar. Tabs sit at the
  band's start, controls at its end; the **window controls** end the
  rightmost band (the panel's, or the thread's when the panel is closed).
  Empty band space drags the window.
- New controls for a pane go in its band's end slot, not in a new row.
- A view that can sit in either area (the board) keeps its own toolbar
  inside its tab, as a second bar under the band (the template's
  `LayoutHeader` + `Toolbar`): view state and filters at its start, tools
  and the primary action at its end. It fits its controls to its own
  width (`boardFit.ts` in `packages/ui/src/board/`): when it runs short, fold the icon
  tools into one ⋯ `MoreMenu`, then drop labels; never wrap onto a second
  line.
- **Rows that mix long and short text** (a title, name, path or branch
  beside a time, count, figure, tag or button) never break the short part.
  - Short metadata — a duration ("1h 24m"), time, "2 of 5", "12 files", a
    figure — is `MetaText` (`packages/ui/src/primitives/MetaText.tsx`): one line at its own width,
    never wrapping at its space or shrinking. A plain `Text` in a flex row
    shrinks along with a long neighbour and then wraps ("1h" over "24m").
  - Buttons, tags and tokens that must stay whole sit in a static
    `<StackItem>` (it never shrinks), or take `flexShrink: 0`; otherwise
    Astryx cuts their label ("Open ch…").
  - The long text is what gives way: `maxLines={1}` (it truncates with a
    tooltip) plus `minWidth: 0`, or it sits in a `StackItem size="fill"`.
    A nested `HStack` holding it needs that too: an `HStack` never sets
    `minWidth: 0`, so without it the title never truncates.
  - Text with no spaces (a branch, a path) that's shown in full gets
    `overflowWrap: "anywhere"` in a box with `minWidth: 0`, or it runs past
    its container.
  - A row of buttons that can run out of width wraps (`wrap="wrap"`)
    rather than cutting them.
- A task's saved thread overrides are stacked in its details rail:
  Model, Effort and Permission. **Settings default** inherits
  Settings > Thread > Task thread; the model picker groups choices by provider,
  just like the thread and Settings pickers. They're label | value rows
  (`MetadataList`), as once the task has started and as its Checkout: each
  picker at its content width, its icon lined up with the other rows'
  values, a long model name truncating.

### Colour

- Surfaces, darkest to lightest: thread/board `surface` (`#0f0f10`) →
  nav panel and side panel `body`/`muted` (`#161617`) → cards, menus,
  popovers `card` (`#1c1c1e`). Use the tokens, never the hex. Board
  columns (and swimlane cells, the Done strip) sit between the first two,
  a `color-mix` of `surface` and `muted` (`columnFill` in `BoardView.tsx`),
  so a column scrolled against the side panel doesn't merge into it.
- Status colours mean one thing each, everywhere (nav panel, tabs, board
  cards, Activity): **blue** = an agent is running, **amber** = waiting on
  the user (approval, question), **red** = failed, **green** = done.
  Nothing else gets those colours.
  The phone's thread rows start with an icon in them (`ThreadStatusIcon`,
  `packages/ui/src/mobile/`); there a usage limit is amber too.
  The one exception is git's own change kinds, which every developer
  already reads in these colours: a changed file in the Files tab
  (`FilesPanel`) is amber for modified, green for added, untracked or
  renamed, red for deleted or conflicted. Its marker letter, name and icon
  take the tone, never the row's background; a folder holding changes
  takes the strongest tone inside it (red over amber over green) on its
  name and icon, with no marker of its own; ignored paths use `disabled`
  text. Future git surfaces (the Diff tab) reuse `gitMarker` in `@ai-leash/core/workspace` rather
  than picking their own.
- Tooltips are popover-coloured (`popover` background, `primary` text,
  `--shadow-low`), set on the `tooltip` part in the theme, never the stock
  inverted light chip, which glares on the near-black app. Don't restyle a
  tooltip per call site.
- Tab icons carry run status: an Action's output tab tints its icon with
  `runState`'s tones through the shared `RunIcon` (amber while running,
  red after a failed run), matching the Actions tab and the top bar's
  Actions button. Only a control changes glyph (the top bar's Stop); a
  status icon keeps its glyph and shows state by colour alone
  (`RunIcon isStatusOnly`).
  A terminal tab does the same: its `SquareTerminal` icon is amber while a
  program runs in it, secondary at an idle prompt.
  An agent's background terminal is agent work, so its output tab's
  `Terminal` icon uses the agent colours (`bgTerminalState`):
  blue while running, green after a clean exit, red after a failure,
  secondary once stopped.
- Code has one palette, the theme's `--color-syntax-*` tokens (set in the
  theme editor, dark mode: raised `#161617` background, dimmed comments and
  punctuation). Every code surface reads it: thread code blocks and tool
  calls (Astryx `CodeBlock`, always through `@ai-leash/ui/primitives`'
  `CodeBlock`, which highlights with the editor's own parsers,
  `codeHighlight.ts` there), the
  file editor (CodeMirror, through `lib/codeTheme.ts`; both take their
  tag-to-colour roles from ui's `syntaxRoles.ts`), the terminal's background, text and 16 ANSI colours
  (`terminalColors`, `@ai-leash/ui/panels`) and the JSON viewer. Don't add a stock editor
  theme (One Dark etc.) or hard-code token colours; change the palette in
  the theme and every surface follows. Diffs are Astryx `CodeBlock` with
  `isDiff` and the file's language (the Diff tab, one block per file), not
  a hand-rolled line renderer. A hunk's `@@` line starts in the +/-
  column, through the one diff rule in `packages/ui/src/styles/page.css` (CodeBlock has no
  prop for it). Markdown source in the editor shows
  hierarchy the same way the app does: prose in `secondary`, headings and
  bold in `primary` (headings stepped by size, weight 500), marks dimmed.
  Rendered Markdown (`packages/ui/src/primitives/Markdown.tsx`, thread and file Preview) does the
  same: headings `primary`, 1.5/1.3/1.15em, weight 500, more space above
  than below; a `--spacing-3` gap between blocks; list items a step apart.
  A file's Preview adds document margins and a rule under h1/h2.
- One brand gradient, in the logo only. No other gradients or accent
  colours in the app UI.

### Type and weight

- Content at the interface size (14px default), chrome (tabs, small
  buttons, pickers) one step down (12px), supporting text muted.
- Weight 500 at most; the board has **no bold at all**, titles included.
  Emphasis is colour (`primary` vs `secondary` text) and size.

### Nav panel rows

- Text hierarchy by colour and size, never weight — three tones, two sizes:
  1. **Title tone, 14px:** an open thread's or task's title at rest
     (`TITLE_TEXT`, most of the way from `disabled` to `primary`) — the
     brightest thing at rest, since threads are what you came for, but short
     of primary's near-white, which glares in a list and is kept for the
     hovered or selected row.
  2. **Secondary, 14px:** navigation around them — project names, Board,
     the menu rows, Settings, the Done header. **Secondary, 12px:** section
     titles (Projects, Threads), labels over their lists, not rows.
  3. **Muted, 12px:** metadata — reply ages, the Done count, the flat
     rows' project · branch line, More projects / Show all. Done threads take
     the muted tone at 14px: kept, not current. The muted tone is
     `MUTED_TEXT`, a third of the way from `disabled` to `primary`. Both are
     `color-mix`es of the theme's tokens, the theme having no such colours.
  Selected and hovered rows stand out by the theme's fill, and a muted row
  turns primary when pointed at or opened.
- Status colour only where something needs you or is running (the blue
  timer, a spinner, the amber attention icons), plus **Update available**,
  green (icon and label, at rest and on hover; it re-points both
  `--color-text-secondary` and `--color-text-primary`) so a new release is
  noticed without shouting. It shows no version number while releases
  aren't versioned for users. No counts on navigation
  rows: the Board rows used to carry in-progress/review badges, which
  competed with the threads for attention; the board shows them.
- The theme sets the `secondary` tone for every `side-nav-item` and can't
  target nested rows, so the thread rows, metadata and done threads set their
  tone themselves with `xstyle` (`threadTitle`, `rowLabel`, `muted`,
  `doneTitle` in `packages/ui/src/nav/tones.ts`). On a `SideNavItem` that re-points
  `--color-text-secondary` rather than setting `color`, as `xstyle` lands on
  the row's wrapper and the theme colours the button inside it. Don't add
  more per-row colours; a change to every row goes through the theme.
- A thread row's end shows its status, one at a time: the blue working timer
  while a turn runs; a small `Spinner` while only its sub-agents or
  background terminals still run (its hover card names them); otherwise how
  long ago the agent last replied (`5m`,
  `2h`, `3d`, `2w`, `formatRelativeAge`), at the timer's size in the
  muted tone. It always sits at the row's right edge: in the flat layout
  the title takes the line's spare width, so a short title doesn't pull it
  left. Relative ages tick on the one shared minute clock
  (`useMinuteNow`), never a timer per row; the hover card gives the exact
  time.
- A row's hover card (a thread's or a project's, both built from
  `hoverCardParts.tsx`) is always the same width (`rowHoverCard`, less only
  where the window has no room), never as wide as what's in it, so a title
  breaks at the same place from row to row. It has one thing at the
  interface size, the title, in two lines at most. Under it, a step smaller:
  a line each for what it waits on, what runs and what's left to clean up;
  label | value rows, secondary against primary, whose values share one edge
  down the card (`HoverCardFact`, not a `MetadataList`, whose rows are as
  tall as a control); then titled parts (**Cost**, **Tasks**), with no
  dividers. A linked task is one line: its ID whole, its title cut. Nothing
  cut in the card has a tooltip: that would be a popover over a popover.
- A Done row is the same `ThreadRow` as an open one: same title
  (`threadTitle`), hover card and status; only its tone and menu
  differ.

### Buttons

Use the stock variants only, by role:

| Variant | Use for | Examples |
|---|---|---|
| `secondary` (frosted) | a chrome entry point the user reaches for often | the **Actions** split button |
| `ghost` | icon tools, toggles and quiet chrome | nav panel **Search** / New thread / Add project (with a hairline outline), open in editor, panel toggle, tab **+**, window controls, row ⋯ |
| `primary` | the one main action of a surface | board **New task**, a dialog's confirm |
| `destructive` | deleting or discarding | delete task, force-delete worktree |

- Neighbours line up: when a button sits among rows (e.g. nav panel
  Search above the thread rows), give it the rows' inline padding so icons,
  labels and shortcut badges form straight columns.
- Secondary actions beside a main one share its line as square ghost
  icon buttons with a tooltip (and shortcut), not rows of their own: the
  nav panel's Search fills its line and New thread and Add project sit at
  its end.
- Optical alignment counts: an icon button's glyph, not its box, lines up
  with the content edge (see the nav panel collapse button's
  negative margin).
- Size controls to their text: a copy/retry button next to a 12px meta
  line is the smallest size, not the default.
- An action on one chip goes inside it, before its ×: a `ghost`, `sm`,
  icon-only Button in the Token's `endContent`, with its label as tooltip
  (the queued message's **Send now**, `SendHorizontal`).

### Icons

- `lucide-react` only, default stroke, Astryx `Icon` sizes.
- An icon names its action: fold/unfold (`FoldHorizontal`) for collapsing
  a column, a chevron pointing toward the edge it folds into for
  collapsing a nav panel or panel (the nav panel and side panel use the same
  registry chevron, mirrored).
- Every tab has its kind's icon at its start; hovering or keyboard-focusing
  a closable tab turns that icon into ×. The Agent tab never closes.
- A foldable nav panel row whose click does something else (a project's
  row opens its board) folds from its icon: hovering or keyboard-focusing
  the row turns its icon into a chevron (right folded, down open), a
  button-role element in the icon slot like a tab's ×, with ArrowRight /
  ArrowLeft on the row as the keyboard path (`ProjectGroup`).

### Tabs

- Underline `TabList`, size sm, inside the band. The selected underline
  lands on the band's divider (`--_tab-indicator-bottom`), never floating
  above it.
- Both tab areas use the same `TabStrip`; a tab's decorations follow its
  kind, not the area it's in.
- A thread tab that waits for the user while another tab is in front swaps
  its kind icon for the nav panel's amber attention icon (`ATTENTION_LOOK`)
  and takes an amber title. It wins over the running shine, and the selected
  tab never has it: its content shows the prompt. In a closed side panel, the
  panel's toggle carries the icon instead.
- A view the thread can't do without is a pinned tab (`isPinnedTab`), never
  a separate layout switch: the Agent tab, and on a board the Board tab
  and the Project thread tab. Pinned tabs don't close; only a thread's Agent
  tab is held to the centre.
- A tab being dragged looks like the tab: the same icon and 12px title,
  in the tab's own box, lifted onto an elevated `Card` (`TabDnd.tsx`). Not
  a one-tab `TabList`: that overflows the box and grows a scroll arrow.
- A thread in a side-panel tab (a side thread) is the whole `ThreadView`,
  compact, never a cut-down copy; only the main thread's box takes `/`.
- A tab's title is at most 32 characters; a longer one is cut with … and
  shown in full in a tooltip below the tab. A file's tab always has one, with
  the file's path in the project (in full when it's outside). Over the × the same tooltip says "Close …", so two
  never show at once.
- A tab you can rename (terminals) opens a small rename `Dialog` on
  double-click and from its right-click `ContextMenu` ("Rename terminal…",
  "Use automatic title" once named, "Close"). No inline editing in the
  strip.
- The strip is one tab stop: ← → Home End move between tabs, Enter or Space
  opens one. A tab's × isn't a stop of its own; Delete or Ctrl+W closes the
  focused tab, and its menu (Shift+F10) ends with **Close**.

### Keyboard and search

- Every shortcut is declared once in `apps/desktop/src/lib/shortcuts.ts`; handlers go
  through `useShortcuts`. Never add a stray `document.addEventListener`
  for a key.
- Show the key wherever the action appears: a `Kbd` badge at the end of
  the row or button, `formatShortcut(keys)` in tooltips, the palette
  row. ⌃ on Linux/Windows, ⌘ on macOS — the registry handles it.
- Key badges are ghost keycaps: transparent, a thin
  `--color-border-emphasized` border all round, `--color-text-secondary`
  text, at a fixed 12px (not the supporting size, which varies by
  surface), so a badge stays a step smaller than the label beside it.
  That's the theme's `kbd-key` part — don't restyle a `Kbd` locally.
- Show modifier keys as symbols (⌃ ⌘ ⇧ ⌥) via `kbdKeys`: pass
  `kbdKeys(keys)` to every `Kbd`, and `formatShortcut(keys)` for a key in a
  string. Never write "Ctrl" in UI text.
- A field a bare key focuses shows that key as a dimmed `Kbd` at its end
  while it's empty and unfocused (the message box's `/`), laid over the
  field so it doesn't move anything.
- A key that only means something while a control is on screen (the
  transcript's **Quote** and **Side thread** buttons: `R`, `S`, `Esc`) is still registered in
  `SHORTCUTS`; the control passes its handler to its own `useShortcuts`
  only while it shows, so the key is free the rest of the time.
- Don't steal keys from the terminal or editor while they have focus
  (only Ctrl+K passes through).
- Anything you can navigate to belongs in the command palette
  (`AppCommandPalette.tsx`); its matching is fuzzy (`packages/core/src/text/fuzzyMatch.ts`),
  so search by any word of a title or project.
- Composer menus (`/` commands, `@` files, threads, terminals and Browser tabs) and the `/help` list share the
  palette's row style: icon, label in primary text, muted secondary text,
  hint or `Kbd` at the end, palette group headings and footer. Build them
  on `ComposerMenu`/`MenuRow` (`@ai-leash/ui`), not a new list.

### Lists and keyboard

Every list of rows (the nav panel, the side panel's tabs, the file tree,
pickers, the board) is **one tab stop**, with the arrows inside it. Tab
never walks *title, ⋯, title, ⋯*. It follows the WAI-ARIA APG listbox, tree
and grid patterns, the way VS Code's lists and Linear behave.

| Key | In any list of rows |
|---|---|
| Tab / Shift+Tab | Enters the list **once**, at the selected row, else the last-focused one, else the first; the next Tab leaves the list. |
| ↑ ↓ · Home End · PgUp PgDn | Move between rows. |
| Typing letters or digits | Jumps to the next row whose label starts with them. Punctuation doesn't start a word, so a bare-key shortcut (`/`) still works from a row. |
| Enter | Opens or activates the row, the same as a click. |
| Shift+F10 · Menu key | Opens the row's menu (the one right-click and ⋯ open), at the row. |
| Esc | Closes the menu; focus is back on the row. |
| → / ← (trees) | → expands a closed node or goes to its first child; ← collapses an open node or goes to its parent. |
| ← → / ↑ ↓ (the board) | ← → hop to the next column with cards, at the nearest row; ↑ ↓ move within a column. Space stays dnd-kit's (lift, move, drop). |
| Row-specific keys | Only where this guide lists them (e.g. Delete → delete, with its usual confirmation). Each shows in the menu next to its item (`RowAction.shortcut`). |

- **A strip of icons is one tab stop too**: the collapsed nav panel is two
  vertical toolbars (`useRowList` with `role: "toolbar"`), its icons and its
  footer's, with ↑ ↓ inside. A project's flyout holds its own list, which
  takes focus when it opens; Esc goes back to the icon. Lists nest: each
  keeps to its own rows and keys.
- **Secondary buttons are never tab stops.** A row's ⋯ and its inline
  buttons (start, stop, mark done…) are `tabIndex={-1}`. They show while the
  row is hovered or focused, or its menu is open, and they work by mouse.
- **Every inline action is also in the row's menu.** A row takes one
  `actions` list; the `isInline` ones also get a button. So the keyboard
  reaches all of them through Shift+F10, and a screen reader hears them in
  the menu (the buttons themselves are `aria-hidden`).
- **Focus is never lost.** Rows are keyed by id: a re-render while
  streaming keeps focus on the same row. When the focused row is deleted,
  focus moves to the next row, else the previous one, including after a
  confirmation dialog. After a dialog a row's menu opened closes, focus is
  back on the row (Astryx's focus return); anything else that takes focus
  away calls `focusRow(id)` on the list when it's done.
- **ARIA:** a list is a `listbox` of `option`s, a tree a `tree` of
  `treeitem`s (`aria-level`, `aria-expanded`, `aria-setsize`,
  `aria-posinset`), the board a `group` of one `listbox` per column. The
  row the user is in is `aria-current` in navigation (the nav panel) and
  `aria-selected` in a picker. Rows carry `aria-keyshortcuts="Shift+F10"`
  when they have a menu.
- **A transcript is one tab stop too**, and its messages are its rows
  (`useTranscriptKeys`). Tab enters at the message focused last if it's in
  view, else the latest one in view, so scrolling up and tabbing in starts
  where you are. ↑ ↓ move between messages, Home / End to the first and
  the latest, PgUp / PgDn a screenful; moves go by index, so a message the
  virtualizer hasn't rendered is scrolled to and then focused. → or Enter
  steps into the message's own controls (tool-call rows, "Worked for", a
  message line's toggle and link, Show more, a footer's Copy and Retry,
  Preview / Open): ↑ ↓ along them (past the last, on to the next message),
  ← or Esc back to the message. None of them is a tab stop. Links, chips
  and code blocks inside a message are its content and keep their own
  stops; Esc from one goes back to its message. A new control in a message
  spreads `transcriptControl`, so a future Branch button is one → away.
- **The message box has one stop per part**: each drawer's rows, the text,
  its controls, Send. The controls (attach, the pickers, context usage, Send
  review, Queue) are a toolbar, ← → Home End inside (`useComposerToolbar`; a
  new control spreads `composerControl`). A drawer's chips are one list
  (`ChipRows`): ← → between them, Enter opens, Delete removes, and removing
  the last puts focus in the text. The `/` and `@` menus are comboboxes:
  focus stays in the text.
- **Which primitive** (all in `@ai-leash/ui/primitives`, never a list of
  your own):
  - `RowList`: a flat list of `SideNavItem` rows (threads, sub-agents,
    Actions, terminals, a picker).
  - `TreeRows`: nested rows (projects → threads → sub-agents, files, the
    running tree), with expansion held by the owner and children that can
    load lazily. A row can take a git `tone`, a `field` in place of its name
    (rename) and a drop-target outline. The file tree looks like the nav
    panel: indentation and folder icons, no guide lines.
  - `useBoardGridFocus`: the board's columns of cards.
  - `ChipRows`: a wrapping row of chips (attached files, queued messages).
  - `useRowList` + `RowFrame`: rows that aren't a `SideNavItem` (two-line
    rows, cards). `RowFrame` draws the menu, the ⋯ and the inline buttons;
    `useRowList` gives the list's and each row's props. A row that isn't an
    Astryx control takes `rowFocusStyles.ring`, Astryx's own focus ring.
    A card that shows its ⋯ at rest passes `isMoreAlwaysShown`; a row whose
    only actions are inline has no use for a ⋯ and passes `isMoreHidden`. In a sortable
    list, dnd-kit's transform goes on an element around the `RowFrame`
    (`TaskCard`), not on the row in it.

### Prompts that need the user

A permission ask, an agent's question, or any new "the agent is waiting on
you" surface follows `PromptCard` (`@ai-leash/ui/thread`):

- It takes the composer's place as one compact card (`Card elevation=low
  padding={3}`, gap 2 inside) with the card's normal border — no amber
  edge or border; the amber icon and label mark it as waiting on you.
- No heading. One small header line: the amber status icon (`ShieldAlert`
  for approval, `QuestionMark` for a question, `xsm`, the same marks the
  nav panel row shows), a short amber label in `sm` ("Wants to run a
  command", "Claude Code asks"), a muted detail ("from a sub-agent",
  "Question 2 of 3", the question's topic), then at the end "1 of N" stepping, the muted `xsm` waiting time
  and any dismiss button.
- Content in `sm`: what the agent wants — the command, path or tool and its
  arguments — in monospace (`Text type="code" size="sm"`, `CodeBlock
  size="sm"`), cut to a few lines with a **Show all**, never hidden; one
  muted line of why or context. Form inputs are `size="sm"`.
- **A question card has exactly one large line, and it's the question.**
  `elicitationQuestion` (`elicitationForm.ts`) says which of a form's texts
  that is; who asks and the topic go in the header line, anything else the
  agent wrote is `sm` secondary under the question, and no text shows twice.
- Its options are one list, `QuestionOptions`: `Item` rows on `useRowList`,
  one tab stop, each led by its number `Kbd`. No radio circles: the picked
  row takes the selected fill. Where several can be picked, each row has a
  checkbox icon instead of the fill. A choice's "Other" answer is just the
  input under them ("Something else…"), no label.
- **What an option looks like** (its preview) shows beside the options where
  the card is wide enough (a container query, 600px), under them where it
  isn't: `OptionPreview`. A muted line under the question, "Pick an option to
  see its preview", says that it changes. It's the agent's text in the code font, never
  rendered as Markdown or HTML; only a fenced block is highlighted. It
  follows the pick, keeps the height of the question's longest preview (an
  option without one says so), so nothing moves, and scrolls inside itself.
  Text with box-drawing characters in it uses the system's monospace font:
  ours doesn't have them, and columns only line up in one font.
- Agent-written text in a prompt (the question, the form's title, each
  question's title and description, an option's label and description) is
  shown in full: wrapped, never truncated or line-clamped, with its `\n`
  kept as line breaks (`whiteSpace: pre-wrap`; it's plain text, not
  Markdown). An Astryx row cuts a plain-string `label`/`description` to one
  line, so pass a `Text type="inherit"` node (`RowText` in
  `QuestionOptions.tsx`); form controls' labels take only strings, so
  hide them (`isLabelHidden`) and show the question above. Only a short
  topic goes in the one-line header. A long prompt scrolls inside
  its body (`maxHeight` 50vh) so the buttons stay in view.
- Buttons: one row of `size="sm"`, start-aligned, primary first — one
  `primary` (allow once, or the recommended choice), `secondary` for the
  alternatives and the refusal, `ghost` only for navigation (Previous) and
  dismiss. Weight 500 at most.
- A key hint inside a button is `ButtonKbd` (`PromptCard.tsx`), never a bare
  `Kbd`: the key's secondary text and dark border vanish on a `primary`
  button's light fill; `ButtonKbd` points Kbd's tokens at the button's own
  foreground, dimmed, so it reads on every variant. Keys go through
  `kbdKeys`.
- Keys, one scheme for every prompt (`promptKeys.ts` in
  `packages/ui/src/thread/`): `Enter` = the
  primary option, `Esc` = refuse (deny, decline), `1`–`9` = the options or
  choices in the order shown, `↑`/`↓` = move the pick in a one-of question
  (in a several-of one, the focus, and `Space` ticks), `[`/`]` = step through several pending prompts. Each option shows its key. No letter keys, so a text
  field inside a prompt types normally; there only `Enter`/`Esc`/`Tab` act.
- The keys a prompt shows work anywhere in its own thread (a click on a
  message takes focus out of the card), except while typing in a field, with a
  dialog or menu open, or on a control reached by keyboard that takes the key
  itself. Elsewhere (Files and the other side-panel tabs, the nav panel,
  Settings) they do nothing. A surface that holds prompts spreads
  `promptScopeProps`; `PromptCard` does the rest, so don't add listeners of
  your own. The card focuses itself when a prompt appears only if the user is
  in its thread or just opened it, and not while they're typing;
  it ignores `Enter` and numbers for a moment after
  appearing (an `Enter` meant for the message box mustn't approve
  anything); answering sends focus back to the message box.
- `Enter` never makes a choice for the user: on an optional question with
  nothing picked or typed it says so in the card. Skipping is a button.
- Several pending: show "1 of 3" with previous/next in the header; answer
  oldest first by default.
- Announce the prompt through `useAnnounce` (what is asked, and which keys
  answer it); the card is a labelled `region`.
- On the phone (`TouchPromptsContext`) the same prompts have `lg` buttons that share a
  line equally, choices as radio or checkbox rows and no key hints. Their buttons wait the
  same moment before they take a tap: the prompt can come up over another app, under a
  finger already on its way down. In a thread they take the message box's place too, at
  most 65% of the screen, so that some of the thread stays above them.
- A prompt about something too big for the composer's place (a plan-mode
  proposal) shows the thing in a side-panel tab (the **Plan** tab) with the
  same `PromptCard` at the tab's bottom, and leaves the message box alone.
  The tab opens by itself when the prompt arrives and its icon turns amber
  while it waits. A refusal that the agent can act on takes the user's
  words: a third option opens a field for them, where `Enter` sends and
  `Esc` goes back.

### On the phone

A phone is used with a thumb and read from further away. Its screens
(`packages/ui/src/mobile/`) are its own, not the desktop's made narrow: what's shared is
what's inside, such as the transcript, a prompt or a diff's lines. The mockups they follow
are in `docs/plans/mobile-mocks/v2/`.

**Sizes** come from the phone's theme (`packages/theme/src/phone/`) and, for what a theme has no
token for, `phone.stylex.ts`. Never write one of your own.

| | |
| --- | --- |
| What a finger hits | 48 × 48px for a screen's own controls |
| A row | 56px with one line, 64px with a second one, 40px when there's nothing to tap |
| The top bar | 56px, with at most two buttons at its end |
| Buttons | 48px and fully round. Two side by side are equally wide |
| Small controls | 32px (`sm`) with a 16px icon, where they belong to a line of text |
| An agent's steps | 28px |
| Icons | 24px in rows and bars, 20px beside text |
| Corners | 24px for sheets and the message box, 16px for cards, 12px for code |
| Room at the sides | 16px for text and rows, 8px for the message box |
| Room between things | 4, 8, 12, 16, 24 or 32px |

**Type** (size/line, in px): 24/32 the one question or title of a screen (`Heading` 1),
18/24 a screen's or sheet's title (`Text type="large"`), 16/24 all that's read and every
row's name, 14/20 the chip and a section's name, 13/18 second lines, times and an agent's
steps (`supporting`), 13/20 code, 13/24 a diff's lines.

- **A control is as big as what it's for.** What a screen is there for (its rows, Send, a
  prompt's buttons) is 48px or more. What belongs to a line of text (a reply's Copy and **⋮**,
  a code block's Copy, **Show 3 more**, the line under the message box) is `sm`: Astryx grows what a
  finger hits past what's drawn.
- **Nothing wraps that isn't for reading.** A button, row, chip or title has one line and is
  cut with "…". If words don't fit, use fewer, or put them on a second line that's meant as one.
- **A list is `PhoneRows`**, or `RadioRows` to pick one, `SwitchRow` for on or off and
  `PhoneSection` for a name over them. The whole row, from edge to edge, is what's tapped. A
  setting's value is under its name.
- **What a desktop has a menu, popover, dropdown or small dialog for is a `PhoneSheet`**: a handle,
  a title and one thing per row. No dropdowns or segmented controls, and nothing opens
  over a sheet: a row that leads on (`hasChevron`) has its page take the sheet's place,
  with Back at the top. Only the question before something is removed does (`AlertDialog`). Search a long list at the top of a `tall` one. A sheet with
  something typed in it (`isForm`) isn't closed by a slip. What takes much writing is a screen.
- Android's Back closes a page, then the sheet, then the screen.
- **What waits by the message box is one row** at the box's top (`MessageStrip`): the
  queue, review comments, a usage limit, an error. Tapping it opens the sheet with the rest.
  Two share the row.
- **The message box** (`MessageBox`) is the text over one row: **+**, the chip with the model
  and effort, right next to it how much the agent asks (a shield and its name, in amber for Full
  access), and Send, or Stop in its place during a turn. Queue comes beside Stop once
  there's something to queue; on a phone held upright only the shield is left of the permission
  then. The model is cut first, then the permission, a button never. The chip keeps a button's
  round ends however short its words are (**Auto**). The box grows from one line
  to six, or 40% of the height over the keyboard. `Enter` is a new line. When it's empty it has the
  desktop's hint without emoji and the keys to send, in full: two lines on a phone.
- **The line under it** (`UnderMessageBox`) is the desktop's checkout bar: the checkout and
  branch. The branch is cut first. Without a message box it's only told, not a button.
  A worktree that can't change for now still opens its sheet, which says why over the
  disabled rows, as a phone has no tooltips; one that never changes is plain text.
- **A reply's footer** is its time, its model, and right after them Copy and **⋮** (`ReplySheet`),
  28px each and side by side.
- **A sub-agent's model** is on its lines in the transcript, in its row in Tools and first in the line
  under its own name: there's no Sub-agents tab beside the thread to look it up in.
- **A terminal is typed into straight**, with `TerminalKeys` over the keyboard for the keys a
  phone lacks: flat buttons in one row that scrolls sideways. **Ctrl** and **Alt** are the
  filled ones once on, and stay on for the next key.
- **What this phone may not do isn't there**, and `AccessLine` says why in one line where its
  buttons would be. What to do about it is in its sheet.
- Hold a row for its menu. That menu is always reachable without holding too.

Check a screen at 390 × 844: nothing scrolls sideways but code and a table, no label has
two lines, and everything tapped is 48px high, or `sm` in a line of text. Check the message box at 360 × 800 too.

### The phone's list

- Grouped by project, a thread is one line of 56px: `ThreadStatusIcon`, its title, the time.
  The icon is the state and has it as its label, so the row says it nowhere else.
- In the flat list it has a second line (`ThreadRowDetail`), as on the desktop: the state, the
  project, and how many sub-agents and background terminals run under it. A done one doesn't.
- Threads that wait for an answer are in **Waiting for you**, over everything, whatever the
  filter leaves out. They keep their place in the lists as well, so nothing jumps away.

- The agents' limits are one row of 40px over Search and New thread (`LimitsRow`): two agents at
  most, each its name, a figure and a thin bar. The name is cut, never the figure, which is when the
  limit resets once it's reached.

### The phone's board

- One column at a time, under a `TabList` of all five with their dot and count. Tabs
  and a sideways swipe change it; nothing else scrolls sideways.
- Which epic's tasks show is a row under them, whose sheet also groups by epic.
- Holding a card (250 ms) lifts it to reorder, so a finger can still scroll the
  column. It never leaves its column: that's **Move to**, in the card's `⋯`.

### The phone's diff

- One list of files that open in place, each with a sideways scroller of its own. The line
  numbers and the comments don't scroll with it; comments have the screen's width.
- One number a line: the current file's, or a removed line's old one. The number is what takes
  a comment, by a tap, or for a range held (250 ms) and dragged. Holding the code selects it.
- A comment is written in a sheet without a scrim: the lines stay lit and in view over it, and
  others can be tapped. It stays open until the computer has it, and says why if it doesn't.

### The phone's files

- A list and a screen for each file, not a split. **Back** finds the tree as it was left.
- A file's own screen has its name as the title, with its folder and what git says of it
  below. Its actions are icons in the bar; what turns the pages of a long one is the footer.
- One this phone may not open stays in the list. Its screen has a lock and says what to
  change on the computer, without **Try again**.
- Code is the diff's: one number a line, which takes a comment, and a sideways scroller.

### The phone's branches

- Tapping a branch switches to it at once, as on the desktop: it loses nothing, and git's
  refusal is a banner over the list. Tapping a worktree starts a thread there.
- A row that can be deleted always shows its bin. It asks once, and offers **Force delete** only
  after git refused.
- What can't be tapped says why under its name ("Checked out in task-12").
- On **Read**, the footer says why nothing can be changed, in the button's place.

### Transcript

- Left is the agent's work; right is what comes into the thread. Your own
  messages are filled bubbles there. Anything that arrives from elsewhere
  (another thread's message or note, a sub-agent's result) goes on the right
  too, as a `MessageLine` (`packages/ui/src/thread/`); what the
  agent sends elsewhere (a message to another thread, a sub-agent's task) is
  the same line on the left, in its turn, at the turn's text edge
  (`isOutgoing`), never folded into Worked for. Don't
  add a new centred line, card or bubble for it.
- A message line is one line with no background or border, and none of
  the incoming text: its kind's icon in secondary text colour, which
  becomes the open/close chevron in primary colour while the line is
  hovered or its toggle has keyboard focus (it is the expand control; no
  Show/Hide button), what it is ("Message from", "Sub-agent finished"),
  then the thread or sub-agent it names as a `LineLink` (muted text, primary
  on hover, no arrow icon, no button) that opens it, then at most one
  small `Token` tag (Not sent). A sub-agent's lines say how it went in
  their label ("errored", "not started"), not in a tag. Clicking the
  line toggles it; opened, the text shows under it in a filled bubble like
  the user's own messages.
- Something the user did that the agent is told about (a follow event:
  "You took over Task 70") is a single muted line on the right, with no card,
  and the agent's text in a tooltip.
- Centred one-line `SystemNotice`s are only for the thread's own state (the
  system prompt). Something that splits the conversation in two, a
  compaction, is a `SystemNotice` with `variant="divider"` ("Context
  compacted" between two rules, no icon), its summary behind Show.
- One icon size down the transcript: a line's icon is the size of a
  `ThreadToolCalls` row's status icon — an `xsm` glyph in a `--spacing-4`
  box, `--spacing-1-5` before the label (`rowIcon` in `turnInset.ts`) —
  so message lines, follow events and notices line up with the tool rows.
  An icon that is also a button (a message line's toggle) keeps its `sm`
  `IconButton` hit area, pulled in to that column (`rowIcon.button`).
- Every `ThreadToolCalls` row (tool steps, **Worked for**) spans the
  transcript's width (`turnInset.fullWidth`), not its content's, so hover
  fills and opened details line up down the turn.
- The parts of a turn (its **Earlier steps** or **Worked for** row, each reply,
  the tool rows, **Working for**) are all one gap apart, --spacing-2, set once on the
  turn in `ThreadTranscript`. A part has no margin of its own (`turnInset.row`).
  A reply's footer is closer, --spacing-1, as it belongs to that reply; turns
  and incoming lines are further apart, --spacing-4, in compact threads too. A
  turn the agent starts on its own is a turn like any other, and the status
  that set it off ("Background task completed") goes with it.
- Every one-line row is as tall as a tool row, --spacing-6 (`turnInset.line`):
  message lines, follow events, notices, **Working for**. An incoming line ends
  where the text of the user's bubbles does, not at their edge.
- **Earlier steps** has a `History` icon in secondary, not a finished tool's
  green tick, which it only gets as **Worked for**.
- An answered question is a tool row too: "Asked you a question" and the
  question as its target ("2 questions" for several), its detail each question
  in `sm` secondary text with the answer under it in primary
  (`QuestionDetail`). A call that can't be read as one keeps its raw input and
  output (`ToolDetail`): never half of it.
- A turn's figures (what it cost, permission denials, compactions) go in
  the footer of its closing reply (`MessageFooter`), each a muted
  supporting `Text` joined by the row's "·", before **Worked for**:
  *10:42 · $0.42 · 1 permission denial · Worked for 2m · copy*. Only a turn
  with no closing reply puts them on its **Worked for** row, after the
  activity summary: a finished turn always folds its work into that row,
  reply or not, so a turn that stopped at a refused or failed tool call
  shows that row (with its time), never its bare steps. The turn
  still running shows the steps running now and under them its latest message,
  which stays put at the end, all below one
  **Earlier steps** row for the rest (`groupRunning`), which becomes the
  **Worked for** row. Never a new row, badge or card for them. Only figures
  the agent reported, and never zero ones; amounts in different units
  (money, premium requests, AI credits) each stand on their own and are
  never added up or converted (`usageFigures.ts`).
- A mention (a file, folder, thread, terminal or Browser tab) is one chip,
  `MentionPill` (`@ai-leash/ui/primitives`): a small `sm` Astryx `Token` with
  its kind's icon and its name, "Kind · full name" in a tooltip, the same in the
  message box and in a sent message. What's gone is that chip dashed and muted,
  never a removed one. In the box it stands for its token in the text and acts
  as one character (the caret steps over it, Backspace takes it whole, copying
  gives the token); don't invent another inline object that behaves otherwise.
- A sent message's mentions are these chips in its text (`MentionToken`,
  `ThreadMentionChip`, `TabMentionChip`), one per thing mentioned. A thread's chip names it
  as the rest of the app does (`useThreadSource`: "Project
  thread" or its title, then its project when it's another one) and opens it
  through `openThread`; a sub-agent's has the sub-agent tab's `Bot` icon and
  its description, and opens its transcript tab in the thread that spawned it;
  one that's gone is the same chip dashed ("deleted thread"), never removed. Reuse them for anything else that points at a file
  or thread in text. An agent's `@thread:<handle>` in its reply (bare, or a code
  span of just the token) is the same `ThreadMentionChip`, via `ThreadHandleChip`; a
  handle that names no one thread stays exactly as the agent wrote it, never a
  gone chip.
- A message that starts with one of the thread's commands (built-in or the
  agent's, `leadingCommand`; never just any `/word`) shows the command as an
  Astryx `ThreadTokenizedText` token (a neutral Badge) once sent, through
  `Markdown`'s `command` prop, and on the same neutral fill in the message
  box while typed (a mark in `MessageField`); don't hand-roll another highlight.

### Context meter

- The composer's context meter (`ContextUsage`, beside Send) is a ghost
  `sm` Button: a `ProgressRing` (`@ai-leash/ui/primitives`, Astryx has no determinate
  circle) for how full the context window is, in `ProgressBar`'s variant
  colours (accent, warning from 75%, error from 90%), and one short
  figure: the context percentage, else the tokens in context. Its
  `HoverCard` has only the context numbers and bar. It never shows spend:
  a thread's spend is on its nav panel row's hover card (a small supporting
  **Cost** title over its own rows of **Thread**, **Sub-agents**
  and **Side threads**, parts that don't overlap, every unit on its own).
  In the Sub-agents tab a row's time sits beside its title and its spend
  starts the second line, never both packed into the end content.

### Quota and spend

- Quota is drawn from what the agent sent, never from what we know about a
  vendor: the nav panel's bars are the meters the agent marked `primary`, in
  its order. A bar is accent at rest (the theme's monochrome accent:
  near-white in dark, near-black in light, so a full bar with no status
  is solid white or black), `warning` when the agent says `warning`,
  `error` once it says `exceeded`; never a threshold of ours (Copilot's
  used-up allowance is amber because its adapter sends `warning` while
  additional usage is billed, not because the desktop knows Copilot).
  Fills use
  `ProgressBar`'s tokens (`--color-accent`, `--color-text-warning`,
  `--color-text-error`).
- The nav panel's quota cards (`UsageNavPanelCards`) sit in Settings' own
  `SideNavSection`, just above Settings, so they take the list's spacing
  rather than a gap of their own:
  small outlined `Card`s side by side, each at most half the row so a
  lone card doesn't span the nav panel, stretched to the tallest card's
  height, each only the agent's name (supporting, secondary, one line) and
  a thin `MeterBar` (`@ai-leash/ui/primitives`, Astryx's `ProgressBar` track can't be made
  thin) per primary meter. No times, labels or percentages on the card.
  Two cards at most: Limits' per-agent **Show in nav panel** is a `sm`
  `CheckboxInput` beside the agent's heading, and once two are checked the
  rest are disabled with a `disabledMessage` saying why.
- The full figures (`QuotaDetails`, in the card's `HoverCard` and in
  Settings > Usage's Limits) are compact: supporting text throughout, a
  supporting medium heading per agent and per pool that needs one, and one
  row per meter on a `Grid` whose columns line up — name (truncates),
  `MeterBar`, figure (tabular, used / limit or %), short reset. Nothing
  wraps to a second line; the status is the bar's colour (and its
  accessible name), not a line of text.
- Spend never adds units together: one tile per unit (money per currency,
  premium requests, AI credits) plus turns, a chart of one unit at a time,
  and a column per unit in the breakdown. Tiles follow `UiBlock`'s stats
  (a `Grid` of `Card`s, supporting label over an `xl` value at weight 500).
  Its filters sit on one wrapping row with the period switch: `sm`
  `secondary` `Selector`s with hidden labels, "All …" first (as the
  board's epic filter), applying to tiles, chart and table together.

### Composer drawers

- What sits above the message box (attachments, review comments, queued
  messages) is one Astryx `ThreadComposerDrawer` each, with `count` and a
  plural `label`, so it collapses to Astryx's own "N Label" summary and
  bar handle. Never a hand-made header or toggle. The state lives in the
  drawer's component, which mounts only while it has items, so a new batch
  starts open; something that must be seen (the attachments' drop target
  during a drag) forces it open through `isCollapsed`.
- A drop that writes into the text (a mention) has no drawer and doesn't
  mark the box: it only shows the chip to be, dashed, where it will go (`MentionPill isGhost`), or says in muted text why there's none.
- The agent's to-do list (`TodoDrawer`) is the one drawer that starts
  collapsed: it's there to glance at while the agent works, so its
  `collapsedSummary` is a live bar (a muted `ListChecks` icon, "2 of 5 done"
  in primary with tabular numbers, the current item in secondary, cut to
  one line) and it sits on top of the other drawers. Expanded, it's the
  same checklist as the transcript's Plan row.

### Things running under X

- What runs under something (a thread's sub-agents and background
  commands, and what each of those started) is a `RunningTree`
  (`@ai-leash/ui/panels`), on `TreeRows`: one tab stop, only indentation and
  the chevron show the hierarchy. What started
  something is a row with its children nested beneath it, expanded at
  first; a row without children has no chevron. A row is its kind's muted
  icon (`Bot` for a sub-agent, `SquareTerminal` for a command), its name
  on one line (`Text maxLines={1}`, the full text on hover), its time in
  tabular numbers ("Rate limited · resets 3:05 PM" for one stopped on a
  usage limit, "Waiting" for one whose own turn is over while what it started runs) and a
  ghost stop icon while hovered or focused (also in its menu); selecting it opens it (a transcript tab, an output
  tab). Rows arrive and leave with `usePresence`'s motion
  (`presenceXstyle`, the leaving rows kept by `useRowPresence`). Feed it
  `RunningNode`s built from `groupRunning` (`@ai-leash/core/workspace`), which also
  gives the counts for a summary line (`runningSummary`: "2 sub-agents and
  1 background terminal running", only naming what there is).
- In a thread it sits inside one banner above the composer (`RunningBanner`):
  an `info` `Banner` with no elevation, a spinner, the summary as its title
  and the tree behind Banner's own expand toggle, collapsed at first; the
  banner and its content come and go with `usePresence`. Hidden while
  nothing runs.

### Floating controls

- An action on a text selection (the transcript's **Quote**, and **Side
  thread** beside it) is a small `secondary` `sm` button with its key
  (`ButtonKbd`); several acting on the same thing join in one Astryx
  `ButtonGroup` (`size="sm"`, `elevation="low"` for its shadow and corners,
  a `label` naming what they act on) on an opaque `popover`-coloured
  backing (the frosted buttons alone let the text behind them show
  through), floating just above the selection (below when there's no room) in a
  fixed `useLayer`. It shows when the mouse is let go, not mid-drag, follows
  the selection on scroll and leaves when the selection clears, scrolls
  away or on Esc. It keeps the selection and focus (`mousedown` prevented).

### Media tabs

A file tab that shows a file rather than editing it (an image, a PDF, an
SVG's Preview: `ImageView` and `PdfView` in `@ai-leash/ui/primitives`,
`MediaFileTab.tsx`)
gives the file the whole tab and floats its few controls over it:

- Top-right corner: what to do with the file — the Preview/Source switch
  (Markdown, SVG) or **Open in default app** (a `ghost` `sm` icon button),
  on an opaque `popover` backing with `--shadow-low`, the same as the
  Markdown switch.
- Bottom-right corner: the viewer's bar (`MediaBar`): what's shown, in muted
  supporting text with tabular numbers (`1920 × 1080 · 245 KB`,
  `Page 3 of 12 · 1.2 MB`), then its controls — `ghost` `sm` icon buttons
  with tooltips naming their key, the zoom as a percentage, and a small
  `SegmentedControl` for **Fit** / **100%**. Never a toolbar row.
- Zoom works the same in every viewer (`packages/ui/src/primitives/zoom.ts`): fit by default,
  steps for the buttons and `+` `-` `0` `1` keys (handled by the focused
  viewer, not a document listener), smooth Ctrl+scroll and pinch.
- States: a `Skeleton` in the content's shape while reading; an
  `EmptyState` that says what went wrong and what to do (Try again, or Open
  in default app) on failure; a calm **Binary file** note for a file that
  can't be shown at all.

### Pages in a tab

The [Browser tab](features/browser.md)'s page is a picture on a canvas, so
menus, dialogs and toasts go over it like over anything else.

- Nothing of the app's floats over the page to stay: it would hide part of a
  site the user came for. Messages about it, and what it asks, go in a row above
  it, which makes the page smaller (the blocked bar, an address error, a page's
  `confirm`).
- What a page asks never opens a dialog of the app's: a page mustn't hold up
  what's outside its tab.

### Motion

- Only to explain cause and effect (something opened, moved, finished),
  short (Astryx duration tokens) and off under `prefers-reduced-motion`.
  For one element popping in and out (the Quote button), use Astryx's
  `useAnimator` — the motion its own layers use, reduced for Reduce Motion
  — and play the exit before hiding it.
- When an action reveals something off-screen, bring it into view (opening
  the board's Done column scrolls to it).
- Something that comes and goes with a value (the pinned to-do list, the
  Plan tab's approval card and its plan) uses `usePresence`
  (`@ai-leash/ui/thread`): it arrives at `--duration-medium` on
  `--ease-entrance`, leaves the same way back at `--duration-exit` on
  `--ease-exit` while still showing its last value, and fades in place
  under Reduce Motion. Never let it vanish without its exit.

### Settings

- One setting, one owner panel. When people look for it elsewhere, that
  panel gets a supporting line with an inline `Link` to the owner, not a
  copy of the control.
- A row that is the current choice among its siblings (the default agent)
  says so with a small `Token` in its control column, left of its switch,
  never a Badge; each enabled sibling shows a ghost "Make default" button
  in that same spot.
- Suggestions for adding things (detected agent CLIs) belong on the add
  form, not the main list.

### States and copy

- A selected character can add its illustration to the new-thread landing
  and the nav panel's heading. Keep it decorative, proportionate and clear of the
  composer, status indicators and permission controls; the default theme
  retains the original layout.
- Every list, panel and column has an empty state that says what goes
  there and how it fills. Loading shows placeholders, not spinners, for
  anything local. Errors say what happened and what to do next, with a
  retry where one makes sense.
- Labels say what happens: "Collapse Done column", not "Hide". Sentence
  case. No exclamation marks.
- Don't offer an action where it doesn't belong (no "add task" on Review
  or Done — tasks arrive there).
- A task's number is written `Task 12`, always through `taskLabel()`
  (`packages/core/src/text/taskLabel.ts`), never as `#12`: `#` is how GitHub numbers PRs and
  issues, and the two appear in the same sentences. The label already
  says "Task", so don't put "task" in front of it ("Finish Task 12",
  not "Finish task Task 12").
- A nav panel section whose way in is a row elsewhere can hide while empty
  instead of showing an empty state: the **Threads** section (threads with no
  project) shows only while it has threads, since **New thread** (with **No
  project** picked) starts one.

- Leaving the app on a click the user may not expect (a Markdown link to a
  file outside the thread's checkout, which opens in the OS's default app)
  asks first in a toast that doesn't auto-hide: what will open and where,
  then `sm` **Open** (`primary`) and **Cancel** (`secondary`) in its
  `endContent` (`MarkdownLinkProvider`). One at a time (`uniqueID`), so a
  second click replaces it.

## Before you finish a UI change

1. Re-read the files: no `className`, `style={{}}`, raw `<div>`/`<span>`,
   hex or px (see `AGENTS.md`).
2. Same job, same look: compare with the nearest existing control
   (variant, size, padding, icon) and match it.
3. Check alignment against neighbours — icon columns, text baselines,
   badge edges, underline on the divider.
4. Empty, loading, error and keyboard paths exist. Lists follow **Lists
   and keyboard** (under Rules): one tab stop, no ⋯ or inline button in
   the tab order, every inline action in the row's menu, focus never lost.
   Try it narrow, with a long title, path or branch: short metadata stays
   on one line and buttons stay whole (see **Rows that mix long and short
   text** under Layout).
5. `pnpm typecheck`, `pnpm exec biome check <files>`, `pnpm test`, **and**
   `pnpm --filter @ai-leash/desktop build` — StyleX errors (e.g. importing
   a non-`.stylex.ts` constant into `stylex.create`) only show up in a real
   build.
6. `pnpm --filter @ai-leash/desktop check:compiler` prints "no compiler
   bailouts" — the React Compiler silently skips (and leaves unmemoized)
   any component or hook it can't compile: refs read or written during
   render, `try`/`finally`, computed-key destructuring.
7. Theme changes: through the theme editor only (run in `packages/theme`),
   then look at the `editor show --png` pictures.
8. Update the matching `docs/features/*.md`.

## Where these ideas come from

Published design thinking from Linear (opinionated defaults, craft as the
bar, reduce scope not quality), Vercel (Web Interface Guidelines,
performance as design), Figma (UI3: keep users in flow, speed is a
feature, respect change), Notion (restraint, "good tools get out of your
way"), Zed (the editor should disappear, no magic, hyper-responsive),
Warp (meet developers where they are, great defaults), Raycast (fast,
simple, delightful; keyboard-first) and Arc (transparency, optimise for
how it feels).
