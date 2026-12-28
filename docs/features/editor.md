# Browse and edit files

The file tree and editor give you a quick way to inspect and make small
changes to the files in the checkout you are working with. This is useful
when an agent is working on a task: you can see the files it is changing,
review its work, and make a correction or adjustment yourself without
leaving the thread.

## Browse your files

Open the file panel to see the folders and files available to the active
thread. Select the arrow beside a folder to expand or collapse it.
Select a file to open it in the editor. Right-click a file or folder and
choose **Mention in thread**, or drag it onto the message box, to add it to
your message as an `@` mention (see
[mention files with @](./threads.md#mention-files-with-)).

With the keyboard, Tab enters the tree once, at the last row you were on.
**↑ ↓** move, **→ ←** open and close folders, typing jumps to a name,
**Enter** opens and **Shift+F10** opens the row's menu.

The tree keeps the usual project clutter out of the way, including dependency,
build, and version-control folders. It also updates when files are changed by
the agent, a terminal command, or another program, so newly created or
modified files appear without requiring you to restart the app.

## Create, rename, move and delete

The Files tab edits the checkout too, one item at a time (the tree has no
multi-select).

- **New file / New folder:** the buttons beside the search box and the
  right-click menu on empty tree space create at the top level; a folder's
  right-click menu creates inside it. Type the name in the new row: Enter
  creates it, Esc cancels. A new file opens in the editor, an `.html` one too.
- **Rename:** right-click **Rename** or press F2 on a row. Enter saves, Esc
  cancels, and leaving the field saves. Open tabs of the file, or of files in
  a renamed folder, follow the new path. If the name is taken, confirm before
  replacing it; the existing item goes to the trash.
- **Delete:** right-click **Delete** or press Delete/Backspace. Items go to
  the OS trash, never deleted for good. A file goes straight away; a folder
  asks first. Tabs of deleted files close; one with unsaved edits stays open
  with a "Deleted from disk" note, and saving writes the file back.
- **Move:** drag a row onto a folder (or the folder a file sits in) to move
  it there; drop outside any row for the top level. The target is
  highlighted. A folder can't go into itself. If the name is taken you're
  asked whether to **Replace** it (the old one goes to the trash), as in
  VS Code. Dragging onto the message box still adds an `@` mention.
- Replacing an item with unsaved edits open is refused until those edits are
  saved or the tab is closed.
- **Open containing folder:** right-click a file or folder to reveal it in
  the operating system's file manager. Right-click empty tree space and choose
  **Open folder** to open the checkout root.

Search results have the same right-click actions. Creating at the root clears
the search so the new row can be named. The list and git status refresh
through the file watcher.

Under the hood, `fs_ops.rs` has `files.create`, `files.create_folder`,
`files.rename`, `files.move` and `files.delete`. Every path must resolve inside
the checkout: `..` escapes and symlinks pointing out are refused, the checkout
root itself is never touched, and a symlink is renamed, moved or deleted as
itself. If a name is taken, the answer is `taken` with the path of what's there,
and nothing happened. Asking again with that path as `confirmedPath` replaces it.

## Open and edit a file

When you select a file, it opens in a tab in the side panel (an `.html` file as
[its page](#preview-html), unless you set it to open as source). You can:

- Read the file without switching away from the thread.
- Edit its contents directly.
- Keep multiple files open and switch between their tabs.
- Close a file with the **×** on its tab.

Code is highlighted in every language the editor knows: about a hundred,
from JavaScript, TypeScript, Python, Rust, Go, Java, C and C++, C#, Kotlin,
Swift, Ruby, PHP and shell to YAML, TOML, SQL, XML, Dockerfile, Lua, Dart,
Scala and Haskell, plus Vue, Svelte, Terraform/HCL, Nix, `.env` files and
`.gitignore`-style ignore files. A file's language comes from its extension
(in any case) or its whole name (`Dockerfile`, `CMakeLists.txt`, `.zshrc`),
and each language loads the first time a file needs it; the file shows as
plain text for that moment, and switching tabs meanwhile never applies a
language to the wrong file. In Markdown source the prose is muted and the
structure stands out: headings are bright and step down in size by level,
bold is bright, the marks themselves (`#`, `*`, `>`, list bullets, fences)
are dimmed, and fenced code sits on a raised background and is highlighted
in its own language (any language the editor knows, loaded the first time a
block needs it), in the same colours as code everywhere else.
Other text files open as plain text. The colours are the app's own code
colours, the same as code blocks in the thread and the terminal
(`lib/codeTheme.ts` maps the theme's syntax tokens onto CodeMirror). The
editor uses the code font and size
from **Settings > Fonts**; see [Fonts](./ui-shell.md#fonts).

Under the hood, `packages/ui/src/primitives/codeLanguages.ts` is the one filename-to-language
mapping: `@codemirror/language-data` plus a few extras (Svelte, Nix and HCL
from their CodeMirror packages, `.env` through the legacy properties mode,
ignore files through a small mode of its own, shell start-up files). The
editor loads the language into a compartment and drops a load that arrives
after the tab has moved on; Markdown fences pick from the same list.

Code blocks everywhere else (thread replies, tool calls, permission prompts,
the [Diff tab](./ui-shell.md#diff)) are highlighted by the editor's own
parsers too, so a piece of code reads exactly the same in a block as in the
editor. They're Astryx `CodeBlock` through `@ai-leash/ui/primitives`'
`CodeBlock`, which hands it a custom language (`createCodeLanguage`, in
`codeHighlight.ts` beside it):
the code is parsed with the same Lezer grammar the editor would load, and
each highlighted range is named by its role through the one tag-to-role
map, `syntaxRoles.ts` (also there), that the editor's colours are built from too.
Astryx's own regex grammars never run (a lint rule stops imports of
`@astryxdesign/core/CodeBlock` anywhere else). A block names its language
by a fence's info string (`ts`, `yml`, `bash`, by name, alias or extension)
or, in the Diff tab, by the file's path. It shows as plain text until that
language has loaded, as the editor does; the languages thread shows most
(TypeScript, JavaScript, JSON, shell, Python, Rust, YAML, diff) load at
start-up. A block only colours text, so Markdown headings and bold in a
block aren't bigger or heavier, as they are in the editor.

Skipped for now: GraphQL (its CodeMirror package pulls in the whole GraphQL
language service), Prisma and Astro (no maintained CodeMirror 6 package)
and Makefiles (no mode).

## Images and PDFs

Images (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO) and PDFs open in a viewer in
their tab rather than the editor, from the file tree, an `@` mention, the
Diff tab or the agent's `open_file` alike.

- **Images** are fitted to the panel (never blown up past their own size).
  A small bar in the bottom corner shows the size in pixels and bytes and
  the zoom, with zoom out and in, **Fit** and **100%**. **Ctrl+scroll** or
  a trackpad pinch zooms around the pointer; with the image focused, `+`
  and `-` zoom, `0` fits and `1` shows it at 100%.
- **SVG** files are text, so they open like Markdown: an image **Preview**
  (the same viewer, following your edits as you type) beside the
  **Source** in the editor, switched in the tab's top-right corner. An SVG
  opens in Preview unless you switched it to Source.
- **PDFs** are drawn inside the app with pdf.js (WebKitGTK, the Linux
  webview, has no PDF viewer of its own, so the app uses the same viewer on
  every platform). Pages sit one under another and scroll; the bar shows
  which page you're on and steps to the previous or next one, and zooms
  like an image, fitting the page width by default. Pages are drawn as they
  come into view, so a long PDF opens quickly. Text in the viewer can't be
  selected: pages are drawn as pictures.
- Every viewer has **Open in default app** in its top-right corner, for a
  PDF that needs a password, a form or text selection, or anything else
  the viewer can't do.
- **Other binary files** (archives, executables, fonts…) show a calm
  **Binary file** note with **Open in default app** instead of garbage text.
  A file counts as binary when it isn't valid UTF-8 or has a NUL byte in its
  first 8 KB, git's own test. In the Files tab clicking such a file or
  pressing Enter on it does nothing (its menu still works), and the
  Diff tab shows no open button for it; the Files tab learns this from its
  listing (`files.list` and `files.search` mark such a file `cannotOpen`, from
  its extension or a look at its first 8 KB). An `@` mention of one still opens
  the note.

When the file changes on disk, the viewer reads it again and keeps your
zoom.

Under the hood, the viewers read the file's bytes with the
`read_file_bytes` command, which applies the same checkout confinement as
the editor's reads (nothing outside the thread's checkout or
worktree), rather than widening the asset protocol's scope. Other clients have
`files.bytes`, in pieces; **Open in
default app** goes through `open_file_externally`, confined the same way.
pdf.js and its data files (CMaps, standard fonts, wasm decoders) are
bundled and load only when a PDF is first opened. The viewers are
`ImageView.tsx` and `PdfView.tsx` in `packages/ui/src/primitives/`;
`features/side-panel/tabs/FileTab.tsx`
picks the viewer, the editor or the binary note for a file tab.

## Preview Markdown

A Markdown file (`.md` or `.markdown`) opens as a rendered preview. A small
**Preview** / **Source** switch floats in the tab's top-right corner, so
neither view loses any room to a toolbar. Preview shows the
document the way it reads, rendered like the agent's thread replies but with
the file's soft-wrapped lines joined into paragraphs, and laid out as a
document: a centred column with side margins, and more space before the top
two heading levels, which get a rule under them. Its text is at most as wide
as the thread's, set by **Settings > Thread > Max transcript width** (see
[Threads](./threads.md)); a narrower pane is filled.
Source is the editor. The tab remembers which one you picked, and the last
one you picked is how the next Markdown file opens (Preview until you
choose), including files an agent opens for you and after a restart.
Jumping to lines always shows Source.

The preview follows the file as it changes: your edits in Source, and
changes on disk such as an agent's edit (see [Working alongside an
agent](#working-alongside-an-agent)). Switching between the two keeps your
place, roughly: you land the same share of the way down the file. Line
comments are made and shown in Source; opening a file at particular lines,
for instance from an `@path:12-18` mention, switches to Source to show them.

Links in the preview to other files open them in the app: a relative link
resolves against the Markdown file's own folder, an `.html` file opens as
[HTML files do](#preview-html), and a `#L12-L20` anchor opens at those lines. Links
outside the checkout open in another app only once you confirm. See [Links to
files](./threads.md#links-to-files).

The agent can open a file here for you, too, typically a spec or plan it
has just written for you to review; Markdown lands in Preview. See [Show you
a file](./tools.md#show-you-a-file).

## Preview HTML

An `.html` or `.htm` file opens as its page, in a [browser
tab](./browser.md#html-files) in the side panel, with **View source** beside the
address to open it in the editor. **Settings > Files > HTML files open by
default as** can make it **Source** instead: the file opens in the editor, with
a **Preview** button in the tab's top-right corner that opens the page. Drag
either tab to the centre to see the two side by side. The page is the saved
file: save, then press **Preview** again (or the page's **Reload**) to see your
edits. Which files and links open this way is listed under [HTML
files](./browser.md#html-files).

The page's tab follows a rename or move of the file, and closes when the file
is deleted, as an editor tab does.

## Save your changes

Edits are held in the open file until you save them. Use **Ctrl+S** on
Windows and Linux, or **Command+S** on macOS, to save the active file.

If something else wrote the file since you opened it, such as an agent or
another app, it isn't saved over that. A note above the file says **Changed on
disk**: **Overwrite** saves your copy anyway, and **Discard my edits** shows the
file as it is on disk. What you type while a file is being saved stays unsaved
until you save again.

A small dot on a file tab means it has unsaved changes. Save before closing
the tab if you want to keep those changes; closing a tab does not provide a
separate unsaved-changes prompt.

## Comment on lines

You can leave review comments on a file's lines for the agent, like comments
on a pull request:

1. Hover the line numbers; a **+** appears beside the line under the pointer.
2. Select the **+** to comment on that line, or press it and drag up or down
   to comment on a range of lines.
3. Type your comment in the box that opens under those lines and select
   **Comment** (or press **Ctrl+Enter**). **Escape** cancels.

The box is as wide as the panel, and stays in view when you scroll long lines
sideways.

Comments show in the file under the lines they're on, and those lines are
highlighted. Use the pencil to edit a comment and the bin to delete it.
If a comment can't be saved, it stays in its box with the reason.
They're drafts until you send them with **Send review** in the thread; see
[Send a code review](./threads.md#send-a-code-review). They belong to the
thread, so a new thread's files can take comments once its first
message is sent.

The [Diff tab](./ui-shell.md#diff) takes comments the same way, and shows the
ones made here on lines it lists.

When the file changes, a comment moves with its lines. If those lines are
edited, it's marked outdated and stays at its original line. The editor does
this as you type; everywhere else goes by the saved file.

## Working alongside an agent

The editor is useful for the final review of an agent's work. Open the files
the agent touched, compare the result with what you asked for, and make
focused edits when needed. You can then save the file and ask the agent to
continue from the updated version.

If an agent or terminal command changes a file that is already open, the
editor loads the new version, unless you have unsaved edits in it: then it
keeps your copy (the tab's dot shows it) and the file tree still refreshes.
When you save, it asks which of the two to keep; see
[Save your changes](#save-your-changes).

Under the hood `files.text` gives the file's `version` along with its text, and
`files.write` takes the version the edits were made in. If the file is another
by then, it answers `changed` with that one's version and writes nothing. The
window reads a changed file one read at a time (`store/projectSlice.ts`): a file
that's written all the time, such as a log, is read again once the last read is
done. What was read while the file was written is shown but stale: the next
change in the checkout has it read again, and a save of it finds that the file
has changed.
