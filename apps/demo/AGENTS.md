# apps/demo

`@ai-leash/demo`: the web demo, a live AI Leash workspace that plays short
scripted scenes. It renders the desktop app's own views (`@ai-leash/ui`)
from made-up threads (`scenarios/*.json`) replayed by `@ai-leash/core/demo`.
No backend, no agent, no network: a static page. `apps/www` copies
the build to its `/demo/` and frames that on the landing page. The repo root's `AGENTS.md` has the repo-wide context; paths here
are relative to `apps/demo/`.

**Everything here is public.** Never put real user data in it: no exported
thread as it is, no real name, path, address or token. The scenes are
written by hand around a made-up project, `studio` in `/home/you/studio`.
`src/playback/scenes.test.ts` fails on any other home folder and on
anything that looks like an email address.

**It never pretends to run an agent.** What the script did, a visitor may
also do (allow the command, open the side thread, arm auto-resume): that jumps
to the step. Anything else that needs a backend shows a toast saying what
the app would do. Local things just work (drafts, tabs, menus, moving
cards, the palette, resizing).

```bash
pnpm --filter @ai-leash/demo dev             # http://localhost:1430
pnpm --filter @ai-leash/demo build           # dist/, with relative URLs
pnpm --filter @ai-leash/demo preview         # serves dist/
pnpm --filter @ai-leash/demo test            # scenes, director, embed, a render of each scene
pnpm --filter @ai-leash/demo check:compiler  # components the React Compiler skips (must be none)
cd apps/demo && pnpm exec astryx doctor --built dist   # after a build
```

## Layout

```
scenarios/            a scene each, in the recorded format
src/main.tsx          the page: CSS first, the director, what pauses it
src/Root.tsx          the providers (host, theme, toasts); the only file that
                      may import Astryx
src/App.tsx           the workspace, plus the scene switcher when not framed
src/playback/         no React: scenes (loads the files, EPOCH), director
                      (which scene plays), embed (URL options, postMessage),
                      focus, clock
src/workspace/        a scene's state as the views' props: Workspace (the
                      layout), ThreadView, NavPane, BoardPane, SidePane,
                      Palette, Running; useDemo (what the visitor changed and
                      can do); project (threads, epics, Actions, models);
                      files + diff (the Diff tab); sceneData
```

There is no markup here: Biome holds `src/` to the "No markup in apps" rule
as it does the desktop app. If a view can't show something, change the view
in `packages/ui`, with a story. The demo's own chrome, `SceneSwitcher`, is
there too (`@ai-leash/ui/demo`).

## How a scene plays

`playback/director.ts` runs one `createScenarioPlayer` per scene and
publishes its `SceneState`; `useDemo` reads it. Nothing is stored twice: the
transcript is `threads[id].state.entries`, the message box is `composer`
until the visitor types, the sub-agents, running times and board come from
the steps (`sceneData.ts`), and the Diff tab is the thread's finished edits
applied to `files.ts` (`diff.ts`).

At a scene's end the tour goes on to the next, and a pinned scene
(`?scene=`) plays again. Once the visitor presses anything the scene is
*held*: it plays to its end and stays there, until they pick a scene or
press Play. What they changed is dropped when a scene starts. Nothing plays
in a background tab or while the frame is off screen.

With `prefers-reduced-motion` every scene is shown at its end and nothing
plays or changes by itself; the switcher has only Previous, Next and the
scenes.

`UiHost.now` is the scene's own clock, from the fixed `EPOCH`, so times and
countdowns are the same on every visit.

## Writing a scene

The format is `DemoScenario` (`packages/core/AGENTS.md`, "Demo scenarios").

- One file per scene, listed in `playback/scenes.ts` in playing order. The
  `id` is the URL and message name; `title` is what the switcher shows.
- `at` is ms from the scene's start. What the scene opens on goes at
  negative times, so a turn already under way has a real age.
- Set `duration` a few seconds past the last step, to hold the end. The next
  scene starts in the same tick.
- Finish everything: every tool call has a result, every turn a `done`. The
  test checks.
- An `edit_file`'s `old_string` must be in `workspace/files.ts` as the
  earlier edits left it, and a new thread, epic or worktree goes into
  `workspace/project.ts`.
- The board opens at its first column and scrolls to Review shortly before
  the first `move_card` (`BoardPane.tsx`). At 1440px, the width the website
  frames, check that no column is cut off at the left.
- `resetAt` is absolute. Count it from `EPOCH`, well past the scene's end.
- A sub-agent is `sub_agent_start`, its own events with `thread` set to its
  id, and a `sub_agent_result` call in the parent, which is when it's done.
- Text copies the app's own wording. Stream it a few words per `chunk`.

## URL options

- `?scene=<id>`: only this scene, again and again. Ids: `agent`, `board`,
  `side-thread`, `palette`, `auto-resume`. An unknown one starts the tour.
- `?embed=1`: no scene switcher, for a page with its own.

## The postMessage API

For a page that frames the demo. To the frame:

```js
frame.contentWindow.postMessage({ type: "ai-leash-demo:scene", id: "board" }, "*");
```

shows that scene, from its start. An unknown `id`, or none, changes nothing
but is answered too, so a parent that listens late can ask. From the frame,
when it loads and whenever one of these changes:

```js
{ type: "ai-leash-demo:state", scene: "board",
  scenes: [{ id: "agent", title: "Agent thread" }, /* … */],
  isPlaying: true, isStill: false }
```

`isStill` is reduced motion. Only messages from the parent window are read.
There is nothing private in a state message, so it goes to any origin.

The frame doesn't take the focus from the page around it: while the focus
is outside, `playback/focus.ts` ignores the views' own `focus()` calls. Nor
does it keep it: with `?embed=1`, Tab closes the command palette, which would
otherwise hold on to it.

## Size

pdf.js (with its fonts and character maps) and most code languages are in
`dist/` because `@ai-leash/ui` can load them, but nothing here fetches them.
Don't call `preloadCodeLanguages()`, and keep `canOpenFile` false.
