# AI Leash

A desktop workspace for coding agents. Run Claude Code, GitHub Copilot,
local models or any ACP agent on the same project, let them work together,
and see what each one is doing. The editor, file tree and terminal are there
to support that work, not the other way around.

It's open source and has no telemetry. It's built on Tauri, so the app is a
small native binary with a Rust backend, not a bundled Chromium.

**[See the live demo →](https://ai-leash.pgd.sh)**

**[Download AI Leash →](https://ai-leash.pgd.sh/download)**

## Table of contents

- [Features](#features)
- [Install](#install)
  - [Linux](#linux)
  - [macOS](#macos)
  - [Windows](#windows)
  - [Android](#android)
- [Building from source](#building-from-source)
- [Project layout](#project-layout)
- [Status](#status)
- [License](#license)

## Features

### Agents that work together

- **[Different agents on one project](./docs/features/threads.md#choose-who-answers)**:
  pick Claude Code, GitHub Copilot, a model from Ollama or an
  OpenAI-compatible service, or any
  [ACP](https://agentclientprotocol.com) agent for each thread.
- **[A board that agents can run](./docs/features/project-board.md)**: plan by
  chatting with the project thread. In a git project, each task you start
  gets its own thread and worktree, so work moves in parallel without
  colliding.
- **[Threads that know about each other](./docs/features/threads.md#mention-a-thread)**:
  drag a thread into the message box, or type `@`, and the agent can read
  what happened there. Threads can message each other too, whichever agent
  each one runs.
- **[Sub-agents](./docs/features/threads.md#sub-agents)**: an agent can hand parts
  of its work to others running at the same time, on the same agent or a
  different one.

### Easy to follow, easy to steer

- **[One line per finished turn](./docs/features/threads.md)**: see what the agent
  is doing now. Earlier steps fold away, and you can open them any time.
- **[Permission levels](./docs/features/tools.md#your-choices)**: Ask first, the
  default, asks before an agent edits files or runs commands. Auto-review lets
  edits inside the project through, and Full access stops asking.
- **[Code review](./docs/features/threads.md#send-a-code-review)**: comment on lines
  in the diff or any file, then send everything as one review.
- **[Side threads](./docs/features/threads.md#side-threads)**: ask about the work
  without interrupting it.
- **[Mockups](./docs/features/threads.md#html-previews) and
  [rich replies](./docs/features/threads.md#rich-replies)**: prototypes run right in
  the reply, in a sandbox with no network access. Agents can answer with
  charts, tables and buttons too.
- **[Usage](./docs/features/ui-shell.md#usage)**: see your Claude Code and Copilot
  limits side by side. When a thread
  [hits a limit](./docs/features/threads.md#usage-limits), it can resume by itself
  after the reset.

### Your project, whichever agent you use

- **[`AGENTS.md`, memory and skills](./docs/features/context-and-memory.md)** belong
  to the project, so they're still there when you switch agents.
- **[Actions](./docs/features/actions.md)**: saved project commands, such as a dev
  server or tests, that both you and your agents can run.
- **[Files and editor](./docs/features/editor.md)**,
  **[terminals](./docs/features/terminal.md)** and
  **[git worktrees and branches](./docs/features/ui-shell.md#worktree-and-branch)**
  beside the thread.
- **[Thread history](./docs/features/thread-history.md)** is saved on your computer.

There's more in the [feature guides](./docs/features), including
[attachments](./docs/features/threads.md#attach-images-and-files),
[notifications](./docs/features/notifications.md) and the
[command palette](./docs/features/ui-shell.md#command-palette).

## Install

**[Download AI Leash](https://ai-leash.pgd.sh/download)**: the latest version
for your computer or phone, and how to install it. Or by hand, as below.

Changes to an app on `master` build and publish it via GitHub Actions
([desktop](./.github/workflows/build-desktop.yml),
[Android](./.github/workflows/build-android.yml)). The desktop app's releases
are the `desktop-v…` ones: grab the latest from the
[Releases page](https://github.com/patheticGeek/ai-leash/releases?q=desktop&expanded=true).

### Linux

#### Debian/Ubuntu

Download the `.deb` package from the
[Releases page](https://github.com/patheticGeek/ai-leash/releases?q=desktop&expanded=true)
and install it:

```bash
sudo apt install ./ai-leash_*.deb
```

#### Arch

Grab the `.tar.gz` archive from the [Releases page](https://github.com/patheticGeek/ai-leash/releases?q=desktop&expanded=true) and install it:

```bash
tar xf ai-leash_*.tar.gz
cd ai-leash-bin
makepkg -si
```

### macOS

Download the `.dmg` from the [Releases page](https://github.com/patheticGeek/ai-leash/releases?q=desktop&expanded=true), open it, and drag `AI Leash` into `Applications`.

It's not notarized, so the first launch needs a right-click → Open (or
`xattr -d com.apple.quarantine /Applications/AI\ Leash.app` if Gatekeeper
still blocks it) instead of a normal double-click.

### Windows

Download the `-setup.exe` installer from the
[Releases page](https://github.com/patheticGeek/ai-leash/releases?q=desktop&expanded=true)
and run it.

It's not signed, so SmartScreen warns first: choose **More info**, then
**Run anyway**. Terminals and agent shell commands run in PowerShell 7
(`pwsh`) if it's installed, else Windows PowerShell.

### Android

The phone app is a [remote for AI Leash on your computer](./docs/features/mobile.md).
On the phone, download the `.apk` from the latest `android-v…` release on the
[Releases page](https://github.com/patheticGeek/ai-leash/releases?q=android&expanded=true)
and open it. Android asks once to allow installing apps from your browser.

## Building from source

You'll need [Rust](https://rustup.rs) and Node 26 with [pnpm](https://pnpm.io) 11 (the exact
versions are pinned in the root `package.json`).

```bash
git clone https://github.com/patheticGeek/ai-leash.git
cd ai-leash
pnpm install

# dev, with hot reload
pnpm --filter @ai-leash/desktop tauri dev

# a real installer/bundle for your current platform
pnpm --filter @ai-leash/desktop tauri build
```

To build the Debian package explicitly:

```bash
pnpm --filter @ai-leash/desktop tauri build --bundles deb
```

On Linux you'll also need the system packages Tauri itself needs —
`libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`,
`libxdo-dev`, plus the usual build toolchain. See the
[build workflow](./.github/workflows/build-desktop.yml) for the exact `apt`
line used in CI.

## Project layout

```
apps/desktop/     the Tauri app
  src-tauri/      the Tauri shell around the backend: window, commands,
                  notifications, updates
  src/            React frontend — app shell, thread, editor, terminal,
                  file tree, settings, and Zustand store slices
crates/core/      Rust backend — agent loop, tools + permission gating,
                  PTYs, actions, SQLite history
crates/protocol/  the event shapes the backend sends the frontend
apps/www/         the website and docs, generated from README.md and
                  docs/features/
apps/demo/        the live demo on the website: the app's own views playing
                  scripted scenes
packages/core/    the types and pure logic every app shares (no UI)
packages/client/  the live state the desktop and phone apps share
packages/ui/      the shared React views, with Storybook
packages/theme/   the Astryx theme and the logos
packages/acp-*/   the built-in Claude Code and GitHub Copilot adapters, and
                  the code they share
docs/features/    per-feature reference docs, kept current with the code
```

It's a pnpm workspace: the root scripts (`pnpm lint`, `pnpm typecheck`,
`pnpm test`, `pnpm build`) cover every package, and an app's own scripts
run with `pnpm --filter <package> <script>`, as above.

## Status

Under active development, breaking changes land on `master` regularly.
Not published to any package registry — build it yourself or grab a CI
build from Releases.

## License

[AGPL-3.0](./LICENSE)
